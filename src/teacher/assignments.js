// T2 숙제 관리 (TC-01 만들기, TC-03 복사) — 선생님과 원장이 같이 씀
import t from '../i18n/ko.js';
import { h, fill, say } from '../ui.js';
import { db, uploadFile, removeFile, signedUrl } from '../api.js';
import { audioField } from '../audio/field.js';
import { when, toLocalInput, fromLocalInput } from '../format.js';

const T = t.hw;
const FILTER_KEY = 'hw_class_filter';
const COLS = 'id,class_id,title,type,reference_text,prompt_question,due_at,min_sec,max_sec,max_attempts,status,model_audio_path';
const DEFAULTS = { type: 'reading', min_sec: 5, max_sec: 300, max_attempts: 3 };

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
    db(`students?select=id&is_active=eq.true&class_id=eq.${filter}`),
  ]);
  if (!hw.ok || !st.ok) return fill(el, h('p', { className: 'error', textContent: t.err.server_error }));
  const ids = hw.data.map((a) => a.id);
  const subs = ids.length ? await db(`submissions?select=assignment_id,status&is_latest=eq.true&assignment_id=in.(${ids})`) : { ok: true, data: [] };
  const stat = (id) => {
    const mine = (subs.data ?? []).filter((s) => s.assignment_id === id);
    return T.stat(mine.length, st.data.length, mine.filter((s) => ['review_ready', 'needs_check'].includes(s.status)).length);
  };

  const sel = h('select', { ariaLabel: T.classLabel }, ...cls.data.map((c) => h('option', { value: c.id, textContent: c.name, selected: c.id === filter })));
  sel.onchange = () => { try { localStorage.setItem(FILTER_KEY, sel.value); } catch { /* 무시 */ } showAssignments(el); };
  const reload = () => showAssignments(el);

  fill(el,
    h('label', { className: 'inline' }, h('span', { textContent: T.classLabel }), sel),
    h('button', { className: 'primary', textContent: T.newHw, onclick: () => showForm(el, cls.data, { ...DEFAULTS, class_id: filter }, reload) }),
    hw.data.length ? null : h('p', { className: 'muted', textContent: T.noHw }),
    h('ul', { className: 'rows' }, ...hw.data.map((a) => h('li', { className: 'row' },
      h('div', {},
        h('strong', { textContent: a.title }),
        h('span', { className: 'badge', textContent: T.status[a.status] }),
        h('p', { className: 'muted', textContent: `${T.types[a.type]} · ${T.due} ${when(a.due_at)}` }),
        a.status === 'published' ? h('p', { className: 'muted', textContent: stat(a.id) }) : null),
      h('div', { className: 'actions' },
        h('button', { className: 'small-btn', textContent: T.edit, onclick: () => showForm(el, cls.data, a, reload) }),
        h('button', { className: 'small-btn', textContent: T.copy,
          onclick: () => showForm(el, cls.data, { ...a, id: undefined, due_at: undefined, status: undefined }, reload, true) }))))),
  );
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
    onDone();
  }

  // 결과: { wav } | 'remove' | null(그대로) | false(복사할 음성을 못 받음)
  async function modelValue() {
    const v = model.value();
    if (v !== null || !copying || !a.model_audio_path) return v;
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
        await db(`assignments?id=eq.${id}`, { method: 'PATCH', body: { model_audio_path: null } });
        continue;
      }
      const up = await uploadFile('model-audio', `${id}.wav`, v.wav, { upsert: true });
      if (!up.ok) return false;
      const p = await db(`assignments?id=eq.${id}`, { method: 'PATCH', body: { model_audio_path: `${id}.wav` } });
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
