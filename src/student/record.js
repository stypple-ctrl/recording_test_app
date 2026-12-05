// S3 숙제 하기 — 바로 녹음(ST-05), 파일 올리기(ST-06), 미리 듣기와 [다시 녹음]/[제출하기](ST-07)
// 녹음은 1초마다 기기에 저장(draft.js) → 전화·새로고침으로 끊겨도 이어서 녹음. 제출에 성공하면 지움.
// 제출 전 자동 점검 경고(ST-08), 보내는 중 %·[다시 시도]·보낼 때까지 기기 보관(ST-09), 음량 계산(SY-02).
import t from '../i18n/ko.js';
import { h, fill, say } from '../ui.js';
import { db, rpc, uploadFile } from '../api.js';
import { startRecording } from '../audio/recorder.js';
import { loudness, encodeWav, RATE } from '../audio/wav.js';
import { autoStopper } from '../audio/autostop.js';
import { liveCaption } from '../audio/live.js';
import { follower } from '../audio/follow.js';
import { standardize, audioErrorText, fileSeconds, MAX_FILE, FILE_TYPES, mmss } from '../audio/field.js';
import { saveChunk, loadDraft, clearDraft, savePending, loadPending, clearPending } from './draft.js';

const R = t.st.rec;
const A = t.audio;

// closed: 이미 낸 숙제면 [다시 제출] 버튼만 보이다가 누르면 열림. 보내지 못한·이어 할 녹음이 있으면 바로 열림(ST-12)
export function recordPanel(hw, onSubmitted, { closed = false } = {}) {
  const box = h('section', { className: 'panel rec-panel' }, h('p', { className: 'muted', textContent: t.loading }));
  const msg = h('p', { className: 'error', role: 'alert' });
  const max = hw.max_sec;
  let key = null; let sid = null; let busy = false;
  const rule = { silence_rms: 0.01, silent_ratio_max: 0.9, auto_stop_voice_sec: 0.75, auto_stop_silent_sec: 5, auto_stop_grace_sec: 3 }; // 설정 표(app_settings) 값으로 덮어씀
  const autoStop = hw.type === 'reading'; // 조용하면 자동 멈춤은 따라 읽기만(자유 말하기는 생각하느라 멈출 수 있음)

  const fileInput = h('input', { type: 'file', accept: 'audio/*,.m4a,.mp3,.wav,.webm,.ogg,.aac', className: 'visually-hidden' });
  fileInput.onchange = async () => {
    const f = fileInput.files[0];
    fileInput.value = '';
    if (!f) return;
    if (f.size > MAX_FILE) return say(msg, false, A.err.too_big);
    if (!FILE_TYPES.test(f.name) && !f.type.startsWith('audio/')) return say(msg, false, A.err.bad_type);
    if ((await fileSeconds(f)) > max + 1) return say(msg, false, A.tooLong(mmss(max)));
    await convert([f], { source: 'upload', filename: f.name });
  };
  const uploadLink = () => h('button', { className: 'link', type: 'button', textContent: R.orUpload, onclick: () => fileInput.click() });

  // 처음 화면: 저장된 녹음이 있으면 [이어서 녹음] / [여기까지 듣기] / [처음부터 다시]
  async function idle() {
    say(msg, true, '');
    const pending = await loadPending(key); // 보내다 실패한 녹음이 먼저
    if (pending) {
      preview(pending, pending, null);
      return say(msg, false, R.pending);
    }
    const draft = await loadDraft(key);
    if (!draft) {
      return fill(box, h('h2', { textContent: R.title }), h('p', { className: 'muted', textContent: R.limit(mmss(max)) }),
        h('button', { className: 'primary rec-big', type: 'button', textContent: R.start, onclick: () => record(null) }),
        uploadLink(), fileInput);
    }
    const full = draft.seconds >= max - 0.5;
    fill(box, h('h2', { textContent: R.title }),
      h('p', { textContent: full ? R.full : R.interrupted }),
      h('p', { className: 'muted', textContent: R.saved(mmss(draft.seconds)) }),
      full ? null : h('button', { className: 'primary rec-big', type: 'button', textContent: R.resume, onclick: () => record(draft) }),
      h('div', { className: 'actions' },
        h('button', { className: 'small-btn', type: 'button', textContent: R.listenSaved, onclick: () => convert(draft.parts, { source: 'record' }) }),
        h('button', { className: 'small-btn', type: 'button', textContent: R.restart,
          onclick: async () => { if (confirm(R.restartConfirm)) { await clearDraft(key); idle(); } } })),
      uploadLink(), fileInput);
  }

  async function record(draft) {
    if (busy) return; // 두 번 눌러도 녹음은 하나만
    busy = true;
    const before = draft?.seconds ?? 0;
    const part = draft?.count ?? 0;
    const saving = [];
    let seq = 0; let sec = before; let interrupted = false; let rec = null;
    const time = h('strong', { className: 'timer', textContent: mmss(before) });
    const stop = h('button', { className: 'primary rec-big stop', type: 'button', textContent: R.stop });
    const hint = h('p', { className: 'muted', role: 'status', textContent: R.recording }); // 자동 멈춤 안내를 화면 읽기 프로그램도 읽어 줌
    // 말소리가 충분히 쌓인 뒤 조용한 시간이 쌓이면 안내 → 그래도 조용하면 멈춤(autostop.js). 다시 말하면 처음부터 셈
    const judge = autoStopper(rule);
    let trimSec = 0; // 자동으로 멈췄으면 끝의 조용한 구간을 잘라 냄(말 끝나고 1초만 남김)
    const onLevel = (rms, dt) => {
      const s = judge(rms, dt);
      if (s.state === 'talking' && hint.className !== 'muted') { hint.textContent = R.recording; hint.className = 'muted'; }
      if (s.state === 'warn') { hint.textContent = R.autoStopSoon(s.left); hint.className = 'warn'; }
      if (s.state === 'stop' && !stop.disabled) { trimSec = Math.max(0, s.quiet - 1); stop.disabled = true; rec?.stop(); }
    };
    // 따라 읽기: 노래방 자막 — 읽은 단어는 색, 지금 읽을 단어는 밑줄. 안 되면 글만 그대로 보임(녹음은 상관없음)
    const script = hw.type === 'free_talk' ? hw.prompt_question : hw.reference_text;
    const words = hw.type === 'reading' && script ? script.split(/\s+/).filter(Boolean) : null;
    const spans = words?.map((w) => h('span', { textContent: w })) ?? [];
    const liveNote = h('p', { className: 'muted small' });
    let live = null;
    if (words) {
      const follow = follower(script);
      let shown = -1;
      live = liveCaption(script, {
        onWords: (texts) => {
          const at = follow(texts);
          if (at === shown) return;
          shown = at;
          spans.forEach((sp, i) => { sp.className = i < at ? 'said' : i === at ? 'now' : ''; });
          spans[at]?.scrollIntoView({ block: 'nearest' });
        },
        onFail: () => { liveNote.textContent = R.liveOff; },
      });
    }
    try {
      rec = await startRecording({
        maxSec: max - before,
        onTick: (s) => { sec = before + s; time.textContent = mmss(sec); if (!box.isConnected) rec?.stop(); },
        onChunk: (blob, mime) => saving.push(saveChunk(key, part, seq++, mime, blob, sec)),
        onInterrupt: () => { interrupted = true; },
        onLevel: autoStop ? onLevel : undefined,
        onPcm: live ? (d, r) => live.push(d, r) : undefined,
      });
    } catch (e) { live?.stop(); busy = false; return say(msg, false, audioErrorText(e)); }
    say(msg, true, '');
    // 읽을 문장(질문)을 녹음 화면 안에 크게 → 위아래로 스크롤하지 않고 보며 읽기
    fill(box, h('p', { className: 'rec-dot' }, A.recording, ' ', time),
      words ? h('p', { className: 'script-text rec-script karaoke' }, ...spans.flatMap((sp, i) => (i ? [' ', sp] : [sp])))
        : script ? h('p', { className: 'script-text rec-script', textContent: script }) : null,
      liveNote, hint, stop);
    box.scrollIntoView({ block: 'start', behavior: 'smooth' });
    stop.onclick = () => { stop.disabled = true; rec.stop(); };
    const blob = await rec.finished;
    live?.stop();
    await Promise.all(saving);
    busy = false;
    if (!box.isConnected) return; // 화면을 떠났으면 기기에 저장된 것만 남김
    if (interrupted) return idle();
    await convert([...(draft?.parts ?? []), blob], { source: 'record', trimSec });
  }

  async function convert(blobs, meta) {
    say(msg, true, A.converting);
    let v;
    try {
      v = await standardize(...blobs);
    } catch (e) { await idle(); return say(msg, false, audioErrorText(e)); }
    if (meta.trimSec > 0) { // 자동 멈춤 뒤 조용한 꼬리 잘라 냄 → "소리가 작아요" 오경고·분석 비용 줄임
      const s = v.samples.subarray(0, Math.max(0, v.samples.length - Math.round(meta.trimSec * RATE)));
      v = { wav: encodeWav(s), duration: s.length / RATE, samples: s };
    }
    if (v.duration > max + 1) { await idle(); return say(msg, false, A.tooLong(mmss(max))); }
    say(msg, true, '');
    // ST-08·SY-02 자동 점검: 너무 짧거나(숙제 최소 길이) 조용한 구간이 기준 비율을 넘으면 경고
    const { rms, silentRatio } = loudness(v.samples, rule.silence_rms);
    const warn = [v.duration < hw.min_sec ? R.short(hw.min_sec) : null,
      silentRatio > rule.silent_ratio_max ? R.quiet : null].filter(Boolean);
    preview({ wav: v.wav, duration: v.duration, rms, silentRatio }, meta, warn);
  }

  // 미리 듣기. warn: 점검 경고 목록(있으면 [다시 녹음]을 앞에), null이면 보내다 실패한 녹음
  function preview(v, meta, warn) {
    const url = URL.createObjectURL(v.wav);
    const send = h('button', { className: warn?.length ? 'small-btn' : 'primary', type: 'button',
      textContent: warn === null ? R.retry : warn.length ? R.submitAnyway : R.submit });
    const again = h('button', { className: warn?.length ? 'primary' : 'small-btn', type: 'button', textContent: R.again });
    const lock = (on) => { send.disabled = on; again.disabled = on; };
    again.onclick = async () => {
      URL.revokeObjectURL(url);
      await clearPending(key);
      if (meta.source === 'record') await clearDraft(key);
      idle();
    };
    send.onclick = async () => {
      lock(true);
      const info = { source: meta.source, filename: meta.filename ?? null, duration: v.duration, rms: v.rms, silentRatio: v.silentRatio };
      await savePending(key, v.wav, info); // 보내기 성공 전까지 기기에 보관(새로고침해도 남음)
      say(msg, true, '');
      send.textContent = R.progress(0);
      // 같은 회차 번호에 다시 올리면 덮어씀(아직 제출 안 된 파일만, 서버 규칙)
      const path = `${hw.id}/${sid}/${hw.attempts_used + 1}.wav`;
      const up = await uploadFile('recordings', path, v.wav, { upsert: true,
        onProgress: (p) => { send.textContent = R.progress(Math.min(99, Math.round(p * 100))); } });
      const fail = (text) => { lock(false); send.textContent = R.retry; say(msg, false, text); };
      if (!up.ok) return fail(R.err.upload);
      const r = await rpc('submit_attempt', { p_assignment_id: hw.id, p_source: info.source,
        p_original_filename: info.filename, p_duration_sec: Math.round(info.duration * 10) / 10,
        p_rms_avg: Math.round(info.rms * 1e4) / 1e4, p_silent_ratio: Math.round(info.silentRatio * 1e3) / 1e3 });
      if (!r.ok) {
        const code = Object.keys(R.err).find((k) => r.error?.includes(k));
        if (code) await clearPending(key); // 다시 보내도 안 되는 이유(기간 끝 등)면 보관하지 않음
        return fail(code ? R.err[code] : r.error === 'network' ? R.err.upload : t.err.server_error);
      }
      send.textContent = '100%';
      await clearPending(key);
      await clearDraft(key);
      URL.revokeObjectURL(url);
      onSubmitted(r.data);
    };
    fill(box, h('h2', { textContent: R.preview(mmss(v.duration)) }),
      meta.filename ? h('p', { className: 'muted', textContent: R.fromFile(meta.filename) }) : null,
      h('audio', { controls: true, src: url, preload: 'metadata' }),
      warn?.length ? h('div', { className: 'warn', role: 'status' },
        ...warn.map((w) => h('p', { textContent: w })), h('p', { className: 'muted', textContent: R.warnNote })) : null,
      h('div', { className: 'actions' }, ...(warn?.length ? [again, send] : [send, again])));
  }

  // 내 학생 번호(저장 경로에 씀). 학생 표 읽기 규칙상 내 줄만 보임
  Promise.all([db('students?select=id'), db('app_settings?select=key,value')]).then(async ([r, set]) => {
    sid = r.ok ? r.data[0]?.id : null;
    if (!sid) return fill(box, h('p', { className: 'error', textContent: r.error === 'network' ? t.err.network : t.err.server_error }));
    if (set.ok) set.data.forEach((x) => { rule[x.key] = Number(x.value); });
    key = `${sid}:${hw.id}`;
    if (closed && !(await loadPending(key)) && !(await loadDraft(key))) {
      return fill(box, h('button', { className: 'primary', type: 'button', textContent: R.resubmit, onclick: idle }));
    }
    idle();
  });
  return h('div', { className: 'rec-wrap' }, box, msg);
}
