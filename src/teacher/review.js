// T5 피드백 검토 (TC-05 검토·승인, TC-07 재도전·다시 녹음 요청, TC-08 다음 학생, TC-09 다시 분석)
// queue: [{ id: 제출 id, name: 학생 이름 }], i: 지금 볼 순서, back: 현황판으로
import t from '../i18n/ko.js';
import { h, fill, say } from '../ui.js';
import { db, rpc, signedUrl } from '../api.js';
import { when } from '../format.js';
import { wavLevels, barSegments, spotChecks } from './bar.js';

const R = t.rv;
let stopPing = () => {};
let stopKeys = () => {};

export async function showReview(el, queue, i, back) {
  stopPing(); stopKeys();
  const opened = Date.now(); // 검토 시간 지표 (PRD 11장)
  const item = queue[i];
  const go = (j) => (j < queue.length ? showReview(el, queue, j, back) : (stopPing(), stopKeys(), back()));
  fill(el, h('p', { className: 'muted', textContent: t.loading }));

  const sub = (await db(`submissions?select=id,assignment_id,student_id,attempt_no,audio_path,status,is_late,submitted_at,duration_sec&id=eq.${item.id}`)).data?.[0];
  if (!sub) return fill(el, h('p', { className: 'error', textContent: t.err.server_error }), h('button', { className: 'link', textContent: R.back, onclick: back }));
  const [asg, an, fb, prev, job, set] = await Promise.all([
    db(`assignments?select=title,type,reference_text,prompt_question&id=eq.${sub.assignment_id}`),
    db(`analyses?select=pron_score,accuracy,fluency,prosody,completeness,transcript,transcript_edited,word_details,raw&submission_id=eq.${sub.id}`),
    db(`feedbacks?select=ai_draft,final,stars,status&submission_id=eq.${sub.id}`),
    db(`submissions?select=attempt_no,audio_path,submitted_at&assignment_id=eq.${sub.assignment_id}&student_id=eq.${sub.student_id}&id=neq.${sub.id}&order=attempt_no.desc`),
    db(`analysis_jobs?select=state&submission_id=eq.${sub.id}`),
    db('app_settings?select=value&key=eq.silence_rms'),
  ]);
  const hw = asg.data?.[0] ?? {};
  const a = an.data?.[0];
  const f = fb.data?.[0];
  const free = hw.type === 'free_talk';
  const d = f?.status === 'approved' ? { ...f.ai_draft, ...f.final } : f?.ai_draft ?? {};
  const w = a?.word_details ?? {};

  // ── 왼쪽: 녹음·점수·단어 ──
  const url = await signedUrl('recordings', sub.audio_path);
  const audio = h('audio', { controls: true, src: url ?? '', preload: 'auto' });
  let stopAt = null;
  audio.ontimeupdate = () => { if (stopAt != null && audio.currentTime >= stopAt) { audio.pause(); stopAt = null; } };
  const play = (from, to = null) => { audio.currentTime = from; stopAt = to; audio.play(); };
  const speeds = h('div', { className: 'actions' }, ...[1, 1.25, 1.5].map((r) =>
    h('button', { className: 'small-btn', type: 'button', textContent: `${r}x`, ariaPressed: String(r === 1), onclick: (e) => {
      audio.playbackRate = r;
      speeds.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.target)));
    } })));
  const bar = h('div', { className: 'seg-bar', role: 'group', ariaLabel: R.barLabel });
  const spots = h('div', { className: 'actions' });
  if (url) drawBar(url, w.words, set.data?.[0]?.value ?? 0.01, bar, spots, play);

  const line = (label, text, cls = '') => (text ? h('p', { className: cls }, h('strong', { textContent: `${label} ` }), text) : null);
  const transcript = h('textarea', { className: 'text-input', rows: 3, value: a?.transcript_edited ?? a?.transcript ?? '', ariaLabel: R.transcript });
  const tMsg = h('p', { className: 'ok', role: 'status' });
  const saveT = h('button', { className: 'small-btn', type: 'button', textContent: R.saveTranscript, onclick: async () => {
    const r = await db(`analyses?submission_id=eq.${sub.id}`, { method: 'PATCH', body: { transcript_edited: transcript.value.trim() } });
    say(tMsg, r.ok, r.ok ? R.saved : t.err.server_error);
  } });
  const prevList = await Promise.all((prev.data ?? []).map(async (p) => h('div', {},
    h('span', { className: 'muted', textContent: `${R.attempt(p.attempt_no)} · ${when(p.submitted_at)}` }),
    h('audio', { controls: true, preload: 'none', src: (await signedUrl('recordings', p.audio_path)) ?? '' }))));

  const left = h('section', { className: 'panel' },
    h('p', { className: 'muted', textContent: free ? `${R.question} ${hw.prompt_question ?? ''}` : `${R.reference} ${hw.reference_text ?? ''}` }),
    audio, speeds, bar,
    h('p', { className: 'seg-legend muted' }, ...['speech', 'unknown', 'silence'].map((k) => h('span', { className: `seg-key ${k}`, textContent: R.seg[k] }))),
    spots,
    a ? h('p', { textContent: R.scores(a) }) : h('p', { className: 'muted', textContent: R.noAnalysis[job.data?.[0]?.state] ?? R.noAnalysis.none }),
    sub.status === 'needs_check' ? h('p', { className: 'error', textContent: R.check[a?.raw?.check] ?? R.check.auto }) : null,
    line(R.omitted, w.omitted?.join(', ')), line(R.inserted, w.inserted?.join(', ')),
    line(R.weak, w.weak?.map((x) => `${x.word}(${x.score})`).join(', ')),
    a ? h('label', {}, h('strong', { textContent: R.transcript }), transcript) : null,
    a ? h('div', { className: 'actions' }, saveT, tMsg) : null,
    prevList.length ? h('details', { className: 'missing' }, h('summary', { textContent: R.prev(prevList.length) }), ...prevList) : null);

  // ── 오른쪽: 초안 고치기·별점·승인 ──
  let stars = f?.stars ?? d.stars ?? 2;
  const starBtns = [1, 2, 3].map((n) => h('button', { className: 'star-btn', type: 'button', textContent: '★', ariaLabel: R.starsLabel(n),
    onclick: () => { stars = n; paint(); } }));
  const paint = () => starBtns.forEach((b, k) => { b.classList.toggle('on', k < stars); b.setAttribute('aria-pressed', String(k + 1 === stars)); });
  paint();
  const area = (label, value, rows = 2) => {
    const x = h('textarea', { className: 'text-input', rows, value: value ?? '' });
    return [x, h('label', {}, h('strong', { textContent: label }), x)];
  };
  const [praise, praiseL] = area(R.praise, d.praise);
  const [imp1, imp1L] = area(R.improve(1), d.improvements?.[0]);
  const [imp2, imp2L] = area(R.improve(2), d.improvements?.[1]);
  const words = h('input', { className: 'text-input', value: (d.practice_words ?? []).join(', ') });
  const [content, contentL] = area(R.content, d.content_feedback);
  const [better, betterL] = area(R.better, d.better_expression);
  const msg = h('p', { className: 'error', role: 'alert' });

  const approve = h('button', { className: 'primary', type: 'button', textContent: i + 1 < queue.length ? R.approveNext : R.approve });
  approve.onclick = async () => {
    approve.disabled = true;
    const final = {
      praise: praise.value.trim(),
      improvements: [imp1.value, imp2.value].map((x) => x.trim()).filter(Boolean),
      practice_words: words.value.split(',').map((x) => x.trim()).filter(Boolean),
      content_feedback: free ? content.value.trim() || null : null,
      better_expression: free ? better.value.trim() || null : null,
      teacher_note: d.teacher_note ?? null,
    };
    const r = await rpc('approve_feedback', { p_submission: sub.id, p_final: final, p_stars: stars,
      p_review_sec: Math.round((Date.now() - opened) / 1000) });
    approve.disabled = false;
    if (!r.ok) return say(msg, false, R.err[r.error] ?? (r.error === 'network' ? t.err.network : t.err.server_error));
    go(i + 1);
  };
  // 재도전 열기(승인 뒤 +1) / 다시 녹음 요청(장난·노래 등, 횟수 안 깎음): 둘 다 3일 열림
  const extra = (reason) => async () => {
    if (!confirm(R.extraConfirm[reason](item.name))) return;
    const r = await db('extra_attempts', { method: 'POST', body: { assignment_id: sub.assignment_id, student_id: sub.student_id, reason } });
    say(msg, r.ok, r.ok ? R.extraDone : t.err.server_error);
  };
  const reanalyze = async () => {
    const r = await rpc('reanalyze_submission', { p_submission: sub.id });
    say(msg, r.ok, r.ok ? R.reanalyzed : R.err[r.error] ?? t.err.server_error);
  };

  const right = h('section', { className: 'panel' },
    h('div', { className: 'stars-pick' }, h('strong', { textContent: R.stars }), ...starBtns),
    praiseL, imp1L, imp2L, h('label', {}, h('strong', { textContent: R.words }), words),
    free ? contentL : null, free ? betterL : null,
    d.teacher_note ? h('p', { className: 'muted' }, h('strong', { textContent: `${R.note} ` }), d.teacher_note) : null,
    f?.ai_draft ? null : h('p', { className: 'muted', textContent: R.noDraft }),
    msg,
    h('div', { className: 'actions' }, approve,
      h('button', { className: 'small-btn', type: 'button', textContent: R.next, onclick: () => go(i + 1) })),
    h('div', { className: 'actions' },
      h('button', { className: 'link', type: 'button', textContent: R.reanalyze, onclick: reanalyze }),
      h('button', { className: 'link', type: 'button', textContent: R.redo, onclick: extra('redo_request') }),
      sub.status === 'approved' ? h('button', { className: 'link', type: 'button', textContent: R.retry, onclick: extra('manual') }) : null));

  const busy = h('p', { className: 'error', role: 'status' });
  fill(el,
    h('div', { className: 'actions' },
      h('button', { className: 'link', textContent: R.back, onclick: () => { stopPing(); stopKeys(); back(); } }),
      h('span', { className: 'muted', textContent: R.pos(i + 1, queue.length) })),
    h('h1', { textContent: `${item.name} · ${hw.title ?? ''}` }),
    h('p', { className: 'muted', textContent: `${R.attempt(sub.attempt_no)} · ${when(sub.submitted_at)}${sub.is_late ? ` · ${R.late}` : ''} · ${t.rv.status[sub.status] ?? sub.status}` }),
    busy,
    h('div', { className: 'review' }, left, right));

  // TC-05 검토 중 표시: 30초마다 "내가 보는 중" 알리고, 다른 선생님이 보고 있으면 이름 표시
  const ping = async () => { const r = await rpc('review_ping', { p_submission: sub.id }); busy.textContent = r.ok && r.data ? R.busy(r.data) : ''; };
  ping();
  const timer = setInterval(ping, 30e3);
  stopPing = () => clearInterval(timer);
  // TC-08 → 키로 다음 학생 (글 쓰는 중에는 안 넘어감)
  const onKey = (e) => {
    if (e.key === 'ArrowRight' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) go(i + 1);
  };
  addEventListener('keydown', onKey);
  stopKeys = () => removeEventListener('keydown', onKey);
}

// 녹음을 받아 색깔 막대와 무작위 확인 버튼을 그림 (막대를 누르면 그 구간 재생)
async function drawBar(url, words, silenceRms, bar, spots, play) {
  try {
    const levels = wavLevels(await (await fetch(url)).arrayBuffer());
    const total = levels.length / 10;
    if (!total) return;
    for (const s of barSegments(levels, words, silenceRms)) {
      bar.append(h('button', { type: 'button', className: `seg ${s.kind}`, title: `${R.seg[s.kind]} ${s.start}~${s.end}${R.sec}`,
        ariaLabel: `${R.seg[s.kind]} ${s.start}~${s.end}${R.sec}`, style: `flex-grow:${s.end - s.start}`, onclick: () => play(s.start, s.end) }));
    }
    spots.append(h('strong', { textContent: R.spot }),
      ...spotChecks(total).map((from, k) => h('button', { className: 'small-btn', type: 'button', textContent: R.spotN(k + 1, from),
        onclick: () => play(from, from + 10) })));
  } catch { /* 막대 없이도 검토 가능 */ }
}
