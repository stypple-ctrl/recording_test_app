// T2 숙제 관리 (TC-01 만들기, TC-03 복사) — 선생님과 원장이 같이 씀
import t from '../i18n/ko.js';
import { h, fill, say } from '../ui.js';
import { db, uploadFile, removeFile, signedUrl, callFunction } from '../api.js';
import { audioField } from '../audio/field.js';
import { when, toLocalInput, fromLocalInput } from '../format.js';
import { readCsvFile, downloadCsv, csvCell } from '../csv.js';
import { HW_HEADERS, MAX_ROWS, checkHomeworkRows, markDuplicates } from './hw-csv.js';

const T = t.hw;
const FILTER_KEY = 'hw_class_filter';
const COLS = 'id,class_id,title,type,reference_text,prompt_question,due_at,min_sec,max_sec,max_attempts,status,model_audio_path,model_audio_tts';
const DEFAULTS = { type: 'reading', min_sec: 2, max_sec: 300, max_attempts: 3 };
const PAGE = 1000; // 서버가 한 번에 주는 최대 줄 수

// 1000줄 넘어도 끝까지 받기 (order 필수: 페이지가 겹치거나 빠지지 않게)
async function allRows(path) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const r = await db(`${path}&limit=${PAGE}&offset=${from}`);
    if (!r.ok) return r;
    out.push(...r.data);
    if (r.data.length < PAGE) return { ok: true, data: out };
  }
}

// 원어민 자동 음성: 하나씩 차례로 (애저 무료 등급은 1분에 약 20건). 실패하면 3초 쉬고 한 번 더.
// → 못 만든 개수. 애저 설정 전이면 조용히 0. 음성이 안 돼도 숙제 저장은 이미 끝난 뒤라 막지 않음.
async function makeTts(ids, show) {
  let failed = 0;
  for (const [i, assignment_id] of ids.entries()) {
    show?.(T.ttsProgress(i + 1, ids.length));
    let r = await callFunction('tts-model-audio', { assignment_id });
    if (r.reason === 'not_configured') return 0;
    if (!r.ok && r.reason !== 'forbidden') {
      await new Promise((ok) => { setTimeout(ok, 3000); });
      r = await callFunction('tts-model-audio', { assignment_id });
    }
    if (!r.ok) failed += 1;
  }
  return failed;
}

export async function showAssignments(el) {
  fill(el, h('p', { className: 'muted', textContent: t.loading }));
  const cls = await db('classes?select=id,name&is_active=eq.true&order=name');
  if (!cls.ok) return fill(el, h('p', { className: 'error', textContent: t.err.server_error }));
  if (!cls.data.length) return fill(el, h('p', { className: 'muted', textContent: T.noClass }));
  let filter = '';
  try { filter = localStorage.getItem(FILTER_KEY) ?? ''; } catch { /* 무시 */ }
  if (!cls.data.some((c) => c.id === filter)) filter = cls.data[0].id;

  const [hw, st] = await Promise.all([
    db(`assignments?select=${COLS}&class_id=eq.${filter}&order=due_at.desc&limit=100`),
    db(`students?select=id,name,consent_status&is_active=eq.true&class_id=eq.${filter}&order=name`),
  ]);
  if (!hw.ok || !st.ok) return fill(el, h('p', { className: 'error', textContent: t.err.server_error }));
  const ids = hw.data.map((a) => a.id);
  const subs = ids.length ? await allRows(`submissions?select=id,assignment_id,student_id,status&is_latest=eq.true&assignment_id=in.(${ids})&order=id`) : { ok: true, data: [] };
  const stat = (id) => {
    const mine = (subs.data ?? []).filter((s) => s.assignment_id === id);
    return T.stat(mine.length, st.data.length, mine.filter((s) => ['review_ready', 'needs_check'].includes(s.status)).length);
  };
  // TC-09 분석 실패한 제출 → [다시 분석] (하나씩 차례로 다시 맡김)
  const retry = (id) => {
    const failed = (subs.data ?? []).filter((s) => s.assignment_id === id && s.status === 'failed');
    if (!failed.length) return null;
    const btn = h('button', { className: 'small-btn', textContent: T.reanalyze(failed.length) });
    btn.onclick = async () => {
      btn.disabled = true;
      for (const s of failed) {
        const r = await db('rpc/reanalyze_submission', { method: 'POST', body: { p_submission: s.id } });
        if (!r.ok && r.error === 'network') { btn.disabled = false; return alert(t.err.network); }
      }
      alert(T.reanalyzeStarted);
      reload();
    };
    return btn;
  };
  // AI 분석 결과 미리 보기 (펼칠 때 불러옴). ponytail: M4 검토 화면(T5)이 생기면 그쪽으로 옮기고 지움
  const results = (id) => {
    const mine = (subs.data ?? []).filter((s) => s.assignment_id === id);
    if (!mine.length) return null;
    const box = h('div', { className: 'ai-list' });
    const d = h('details', { className: 'missing' }, h('summary', { textContent: T.ai.open(mine.length) }), box);
    d.ontoggle = () => { if (d.open) showResults(box, mine, st.data); };
    return d;
  };
  // 안 낸 학생 명단 (지금 이 반 학생 기준). 동의서가 안 된 학생은 낼 수 없으니 따로 표시
  const missing = (id) => {
    const done = new Set((subs.data ?? []).filter((s) => s.assignment_id === id).map((s) => s.student_id));
    const left = st.data.filter((x) => !done.has(x.id));
    if (!left.length) return h('p', { className: 'muted', textContent: T.allDone });
    return h('details', { className: 'missing' }, h('summary', { textContent: T.missing(left.length) }),
      h('p', { textContent: left.map((x) => ({ agreed: x.name, refused: T.refused(x.name) })[x.consent_status] ?? T.noConsent(x.name)).join(', ') }));
  };

  const sel = h('select', { ariaLabel: T.classLabel }, ...cls.data.map((c) => h('option', { value: c.id, textContent: c.name, selected: c.id === filter })));
  sel.onchange = () => { try { localStorage.setItem(FILTER_KEY, sel.value); } catch { /* 무시 */ } showAssignments(el); };
  const reload = () => showAssignments(el);

  // 이 반의 임시저장 숙제 중 마감이 안 지난 것 → [모두 게시] (일괄 등록 뒤 한 번에 내기)
  const drafts = hw.data.filter((a) => a.status === 'draft' && new Date(a.due_at) > new Date());
  const publishAll = drafts.length ? h('button', { className: 'small-btn', textContent: T.publishAll(drafts.length) }) : null;
  // 게시 전에 제목을 보여 줌(일부러 게시 취소한 숙제가 섞였는지 확인) + 예시 음성 없는 따라 읽기는 먼저 음성 만들기
  if (publishAll) publishAll.onclick = async () => {
    if (!confirm(T.publishAllConfirm(drafts.map((a) => a.title)))) return;
    publishAll.disabled = true;
    const noAudio = drafts.filter((a) => a.type === 'reading' && !a.model_audio_path).map((a) => a.id);
    const failed = await makeTts(noAudio, (s) => { publishAll.textContent = s; });
    const r = await db(`assignments?id=in.(${drafts.map((a) => a.id)})`, { method: 'PATCH', body: { status: 'published' } });
    if (!r.ok) { publishAll.disabled = false; publishAll.textContent = T.publishAll(drafts.length); return alert(r.error === 'network' ? t.err.network : t.err.server_error); }
    if (failed) alert(T.publishAllTts);
    reload();
  };
  const csvInput = h('input', { type: 'file', accept: '.csv,text/csv', className: 'visually-hidden' });
  csvInput.onchange = async () => {
    const file = csvInput.files[0];
    csvInput.value = '';
    if (file) await previewBulk(el, cls.data, await readCsvFile(file, HW_HEADERS), reload);
  };

  fill(el,
    h('label', { className: 'inline' }, h('span', { textContent: T.classLabel }), sel),
    h('button', { className: 'primary', textContent: T.newHw, onclick: () => showForm(el, cls.data, { ...DEFAULTS, class_id: filter }, reload) }),
    h('div', { className: 'actions' },
      h('button', { className: 'small-btn', textContent: T.bulk.upload, onclick: () => csvInput.click() }),
      h('button', { className: 'link', textContent: T.bulk.sample, onclick: () => downloadCsv(T.bulk.sampleFile, T.bulk.sampleText(csvCell(cls.data.find((c) => c.id === filter).name), sampleDue())) }),
      csvInput, publishAll),
    hw.data.length ? null : h('p', { className: 'muted', textContent: T.noHw }),
    h('ul', { className: 'rows' }, ...hw.data.map((a) => h('li', { className: 'row' },
      h('div', {},
        h('strong', { textContent: a.title }),
        h('span', { className: 'badge', textContent: T.status[a.status] }),
        h('p', { className: 'muted', textContent: `${T.types[a.type]} · ${T.due} ${when(a.due_at)}` }),
        a.status === 'published' ? h('p', { className: 'muted', textContent: stat(a.id) }) : null,
        a.status === 'published' ? missing(a.id) : null,
        results(a.id),
        retry(a.id)),
      h('div', { className: 'actions' },
        h('button', { className: 'small-btn', textContent: T.edit, onclick: () => showForm(el, cls.data, a, reload) }),
        h('button', { className: 'small-btn', textContent: T.copy,
          onclick: () => showForm(el, cls.data, { ...a, id: undefined, due_at: undefined, status: undefined }, reload, true) }))))),
  );
}

async function showResults(box, subs, students) {
  const A = T.ai;
  fill(box, h('p', { className: 'muted', textContent: t.loading }));
  const ids = subs.map((s) => s.id).join(',');
  const [sub, an, fb] = await Promise.all([
    db(`submissions?select=id,student_id,status,attempt_no,audio_path,submitted_at&id=in.(${ids})&order=submitted_at.desc`),
    db(`analyses?select=submission_id,pron_score,accuracy,fluency,prosody,completeness,transcript,word_details,raw&submission_id=in.(${ids})`),
    db(`feedbacks?select=submission_id,stars,ai_draft&submission_id=in.(${ids})`),
  ]);
  if (!sub.ok || !an.ok || !fb.ok) return fill(box, h('p', { className: 'error', textContent: t.err.server_error }));
  const name = (sid) => students.find((x) => x.id === sid)?.name ?? '';
  const line = (label, text) => (text ? h('p', {}, h('strong', { textContent: `${label} ` }), text) : null);
  const items = await Promise.all(sub.data.map(async (s) => {
    const a = an.data.find((x) => x.submission_id === s.id);
    const f = fb.data.find((x) => x.submission_id === s.id);
    const dr = f?.ai_draft;
    const url = await signedUrl('recordings', s.audio_path);
    const w = a?.word_details ?? {};
    return h('div', { className: 'ai-item' },
      h('p', {}, h('strong', { textContent: name(s.student_id) }), h('span', { className: 'badge', textContent: A.status[s.status] ?? s.status }),
        f?.stars ? h('span', { className: 'stars', textContent: ` ${'★'.repeat(f.stars)}` }) : null),
      url ? h('audio', { controls: true, preload: 'none', src: url }) : null,
      a ? h('p', { className: 'muted', textContent: A.scores(a) }) : h('p', { className: 'muted', textContent: A.notYet }),
      s.status === 'needs_check' ? h('p', { className: 'error', textContent: A.check[a?.raw?.check] ?? A.check.auto }) : null,
      line(A.transcript, a?.transcript),
      line(A.omitted, w.omitted?.join(', ')), line(A.inserted, w.inserted?.join(', ')),
      line(A.weak, w.weak?.map((x) => `${x.word}(${x.score})`).join(', ')),
      dr ? h('div', { className: 'ai-draft' },
        line(A.praise, dr.praise), line(A.improvements, dr.improvements?.join(' / ')),
        line(A.practice, dr.practice_words?.join(', ')), line(A.content, dr.content_feedback), line(A.better, dr.better_expression),
        line(A.note, dr.teacher_note)) : (a ? h('p', { className: 'muted', textContent: A.noDraft }) : null));
  }));
  fill(box, h('p', { className: 'muted', textContent: A.help }), ...items,
    h('button', { className: 'small-btn', textContent: A.refresh, onclick: () => showResults(box, subs, students) }));
}

// 새 숙제 / 고치기 / 복사. 새로 만들거나 복사할 때는 반을 여러 개 고를 수 있음(반마다 숙제 1개씩 생김).
async function showForm(el, classes, a, onDone, copying = false) {
  const oldUrl = a.model_audio_path ? await signedUrl('model-audio', a.model_audio_path) : null;
  const model = audioField({ existingUrl: oldUrl });
  const editing = !!a.id;
  const classBoxes = classes.map((c) => h('input', { type: 'checkbox', className: 'check', value: c.id,
    checked: c.id === a.class_id, disabled: editing }));
  const type = h('select', {}, ...Object.entries(T.types).map(([v, label]) => h('option', { value: v, textContent: label, selected: v === a.type })));
  const f = {
    title: h('input', { className: 'text-input', required: true, maxLength: 80, value: a.title ?? '' }),
    text: h('textarea', { className: 'text-input', rows: 5, required: true, maxLength: 3000,
      value: (a.type === 'free_talk' ? a.prompt_question : a.reference_text) ?? '' }),
    due_at: h('input', { className: 'text-input', type: 'datetime-local', required: true, value: a.due_at ? toLocalInput(a.due_at) : '' }),
    min_sec: h('input', { className: 'text-input', type: 'number', min: 0, max: 299, required: true, value: a.min_sec }),
    max_sec: h('input', { className: 'text-input', type: 'number', min: 10, max: 300, required: true, value: a.max_sec }),
    max_attempts: h('input', { className: 'text-input', type: 'number', min: 1, max: 10, required: true, value: a.max_attempts }),
  };
  const textLabel = h('span');
  const setTextLabel = () => { textLabel.textContent = type.value === 'free_talk' ? T.question : T.sentence; };
  type.onchange = setTextLabel; setTextLabel();
  const msg = h('p', { className: 'error', role: 'alert' });
  const form = h('form', { className: 'admin-form' },
    h('fieldset', { className: 'boxes' }, h('legend', { textContent: editing ? T.classLabel : T.pickClasses }),
      ...classes.map((c, i) => h('label', { className: 'who' }, classBoxes[i], h('span', { textContent: c.name })))),
    h('label', {}, h('span', { textContent: T.title }), f.title),
    h('label', {}, h('span', { textContent: T.type }), type),
    h('label', {}, textLabel, f.text),
    h('label', {}, h('span', { textContent: T.due }), f.due_at),
    h('div', { className: 'three' },
      h('label', {}, h('span', { textContent: T.minSec }), f.min_sec),
      h('label', {}, h('span', { textContent: T.maxSec }), f.max_sec),
      h('label', {}, h('span', { textContent: T.attempts }), f.max_attempts)),
    h('fieldset', { className: 'boxes' }, h('legend', { textContent: T.model }), model.el),
    msg);

  // 한 번 만들어진 뒤에는(예시 음성만 실패해도) 다시 저장하면 새로 만들지 않고 고침 → 중복 숙제 방지
  let savedIds = editing ? [a.id] : null;
  let busy = false;
  async function save(status) {
    if (busy) return;
    busy = true; buttons.forEach((b) => { b.disabled = true; });
    try { await trySave(status); } finally { busy = false; buttons.forEach((b) => { b.disabled = false; }); }
  }

  async function trySave(status) {
    if (!form.reportValidity()) return;
    const picked = classBoxes.filter((b) => b.checked).map((b) => b.value);
    if (!picked.length) return say(msg, false, T.err.noClass);
    const min = Number(f.min_sec.value); const max = Number(f.max_sec.value);
    if (min >= max) return say(msg, false, T.err.minMax);
    const due = fromLocalInput(f.due_at.value);
    if (status === 'published' && new Date(due) < new Date() && !editing) return say(msg, false, T.err.pastDue);
    const free = type.value === 'free_talk';
    const body = {
      title: f.title.value.trim(), type: type.value, due_at: due, min_sec: min, max_sec: max,
      max_attempts: Number(f.max_attempts.value), status,
      reference_text: free ? null : f.text.value.trim(), prompt_question: free ? f.text.value.trim() : null,
    };
    say(msg, true, t.loading);
    // 복사할 원래 음성은 숙제를 만들기 전에 받아 둠 (실패하면 아무것도 안 만듦)
    const audio = await modelValue();
    if (audio === false) return say(msg, false, T.err.model);
    const r = savedIds
      ? await db(`assignments?id=in.(${savedIds})`, { method: 'PATCH', body })
      : await db('assignments?select=id', { method: 'POST', body: picked.map((class_id) => ({ ...body, class_id })), returning: true });
    if (!r.ok) return say(msg, false, r.error === 'network' ? t.err.network : t.err.server_error);
    savedIds ??= r.data.map((x) => x.id);
    classBoxes.forEach((b) => { b.disabled = true; });
    if (!(await saveModel(savedIds, audio))) return say(msg, false, T.err.model);
    // 따라 읽기는 원어민 자동 음성 (서버가 필요 여부 판단). 자유 말하기로 바꾼 숙제는 남은 자동 음성 정리용으로만 부름.
    // 음성이 안 돼도 숙제는 이미 저장됐으니 알리고 목록으로 돌아감
    if (!free || a.model_audio_tts) {
      say(msg, true, T.ttsMaking);
      if (await makeTts(savedIds, (s) => say(msg, true, s))) alert(T.err.tts);
    }
    onDone();
  }

  // 결과: { wav } | 'remove' | null(그대로) | false(복사할 음성을 못 받음)
  async function modelValue() {
    const v = model.value();
    if (v !== null || !copying || !a.model_audio_path || a.model_audio_tts) return v; // 자동 음성은 복사 대신 새로 만듦
    const url = await signedUrl('model-audio', a.model_audio_path); // 폼을 오래 열어 둬도 되게 새 주소로
    const res = url ? await fetch(url).catch(() => null) : null;
    return res?.ok ? { wav: await res.blob() } : false;
  }

  // 예시 음성: 숙제마다 model-audio/{숙제id}.wav 하나. 복사할 때는 원래 음성도 함께 복사.
  async function saveModel(ids, v) {
    if (v === null) return true;
    for (const id of ids) {
      if (v === 'remove') {
        await removeFile('model-audio', `${id}.wav`);
        await db(`assignments?id=eq.${id}`, { method: 'PATCH', body: { model_audio_path: null, model_audio_tts: false } });
        continue;
      }
      const up = await uploadFile('model-audio', `${id}.wav`, v.wav, { upsert: true });
      if (!up.ok) return false;
      const p = await db(`assignments?id=eq.${id}`, { method: 'PATCH', body: { model_audio_path: `${id}.wav`, model_audio_tts: false } });
      if (!p.ok) return false;
    }
    return true;
  }

  const buttons = editing && a.status === 'published'
    ? [h('button', { className: 'primary', type: 'button', textContent: T.save, onclick: () => save('published') }),
      h('button', { className: 'small-btn', type: 'button', textContent: T.unpublish, onclick: () => confirm(T.unpublishConfirm) && save('draft') })]
    : [h('button', { className: 'primary', type: 'button', textContent: T.publish, onclick: () => save('published') }),
      h('button', { className: 'small-btn', type: 'button', textContent: T.saveDraft, onclick: () => save('draft') })];

  fill(el,
    h('h2', { textContent: editing ? T.editTitle : copying ? T.copyTitle : T.newTitle }),
    copying ? h('p', { className: 'muted', textContent: T.copyHelp }) : null,
    form, ...buttons,
    h('button', { className: 'link', textContent: t.back, onclick: onDone }));
  f.title.focus();
}

// 양식 예시 마감일: 다음 주 같은 요일
function sampleDue() {
  const d = new Date(Date.now() + 7 * 86400e3);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// TC-01 일괄 등록 미리보기: 줄마다 확인 → 틀린 줄이 있으면 저장 버튼 없음. 저장은 한 번에(서버가 한 줄이라도 거절하면 전부 안 됨), 모두 임시저장.
async function previewBulk(el, classes, csv, onDone) {
  const B = T.bulk;
  const back = h('button', { className: 'link', textContent: t.back, onclick: onDone });
  if (!csv.keys.includes('class') || !csv.keys.includes('title') || !csv.keys.includes('text') || !csv.keys.includes('due')) {
    return fill(el, h('p', { className: 'error', textContent: B.needHeaders }), back);
  }
  if (!csv.rows.length) return fill(el, h('p', { className: 'error', textContent: B.empty }), back);
  if (csv.rows.length > MAX_ROWS) return fill(el, h('p', { className: 'error', textContent: B.tooMany(MAX_ROWS) }), back);
  const checked = checkHomeworkRows(csv.rows, classes, DEFAULTS, new Date(), csv.lines);
  // 이미 있는 숙제와 겹치는지 (같은 반·제목·마감)
  const rows = checked.filter((x) => x.body);
  if (rows.length) {
    fill(el, h('p', { className: 'muted', textContent: t.loading }));
    const since = new Date(Math.min(...rows.map((x) => new Date(x.body.due_at)))).toISOString();
    const ex = await allRows(`assignments?select=class_id,title,due_at&class_id=in.(${[...new Set(rows.map((x) => x.body.class_id))]})&due_at=gte.${since}&order=id`);
    if (!ex.ok) return fill(el, h('p', { className: 'error', textContent: ex.error === 'network' ? t.err.network : t.err.server_error }), back);
    markDuplicates(checked, ex.data);
  }
  const bad = checked.filter((x) => x.errors.length);
  const msg = h('p', { className: bad.length ? 'error' : 'muted', role: 'alert', textContent: bad.length ? B.fixFirst(bad.length) : B.draftNote });
  const go = bad.length ? null : h('button', { className: 'primary', textContent: B.save(checked.length) });
  if (go) go.onclick = async () => {
    go.disabled = true;
    say(msg, true, t.loading);
    const r = await db('assignments?select=id,type', { method: 'POST', body: checked.map((x) => x.body), returning: true });
    // 인터넷 끊김: 서버엔 저장됐을 수도 있음 → 다시 확인 화면으로(겹치는 줄은 "이미 있음"으로 걸러짐)
    if (r.error === 'network') { alert(t.err.network); return previewBulk(el, classes, csv, onDone); }
    if (!r.ok) { go.disabled = false; return say(msg, false, B.serverRejected); }
    // 저장 성공 → 다시 눌러도 또 만들지 않게 버튼을 없앰. 따라 읽기는 원어민 자동 음성 (하나씩 차례로)
    go.remove();
    const reading = r.data.filter((x) => x.type === 'reading').map((x) => x.id);
    if (await makeTts(reading, (s) => say(msg, true, s))) alert(B.ttsSome);
    onDone();
  };
  fill(el,
    h('h2', { textContent: B.preview(checked.length) }),
    h('ol', { className: 'preview' }, ...checked.map((x) => h('li', { className: x.errors.length ? 'error' : '' },
      h('span', { textContent: `${B.row(x.row)} ${x.className} · ${x.title || '-'}` }),
      x.body ? h('span', { className: 'muted', textContent: ` · ${T.types[x.body.type]} · ${T.due} ${when(x.body.due_at)}` }) : null,
      x.errors.length ? h('div', { textContent: x.errors.map((e) => B.err[e]).join(' / ') }) : null))),
    msg, go, back);
}
