// AD-01 반 관리: 만들기·수정·운영 중지, 반 코드(자동), 담임·원어민, 피드백 강도
import t from '../i18n/ko.js';
import { h, fill } from '../ui.js';
import { db } from '../api.js';

const A = t.admin;
const COLS = 'id,name,level,schedule_text,class_code,homeroom_teacher_id,native_teacher_id,feedback_level,is_active';

export function dbError(error) {
  if (error === 'network') return t.err.network;
  if (/classes_active_name/.test(error)) return A.err.dupClass;
  return t.err.server_error;
}

export async function showClasses(el) {
  fill(el, h('p', { className: 'muted', textContent: t.loading }));
  const [cls, staff] = await Promise.all([
    db(`classes?select=${COLS}&order=is_active.desc,name`),
    db('profiles?select=id,name&role=in.(teacher,admin)&order=name'),
  ]);
  if (!cls.ok || !staff.ok) return fill(el, h('p', { className: 'error', textContent: dbError(cls.error ?? staff.error) }));
  const nameOf = (id) => staff.data.find((p) => p.id === id)?.name ?? A.none;

  const list = h('ul', { className: 'rows' }, ...cls.data.map((c) => h('li', { className: `row${c.is_active ? '' : ' off'}` },
    h('div', {},
      h('strong', { textContent: c.name }),
      h('span', { className: 'code', textContent: c.class_code, title: A.classCode }),
      c.is_active ? null : h('span', { className: 'badge', textContent: A.inactive }),
      h('p', { className: 'muted', textContent: [
        c.level, `${A.homeroom} ${nameOf(c.homeroom_teacher_id)}`, `${A.native} ${nameOf(c.native_teacher_id)}`,
        `${A.feedbackLevel} ${A.levels[c.feedback_level]}`].filter(Boolean).join(' · ') })),
    h('button', { className: 'small-btn', textContent: A.edit, onclick: () => edit(c) }))));

  const empty = cls.data.length ? null : h('p', { className: 'muted', textContent: A.noClasses });
  fill(el, h('button', { className: 'primary', textContent: A.newClass, onclick: () => edit({}) }), empty, list);

  function edit(c) {
    const teacherSelect = (value) => h('select', {}, h('option', { value: '', textContent: A.none }),
      ...staff.data.map((p) => h('option', { value: p.id, textContent: p.name, selected: p.id === value })));
    const f = {
      name: h('input', { className: 'text-input', required: true, maxLength: 40, value: c.name ?? '' }),
      level: h('input', { className: 'text-input', maxLength: 40, value: c.level ?? '' }),
      schedule_text: h('input', { className: 'text-input', maxLength: 80, value: c.schedule_text ?? '' }),
      homeroom_teacher_id: teacherSelect(c.homeroom_teacher_id),
      native_teacher_id: teacherSelect(c.native_teacher_id),
      feedback_level: h('select', {}, ...Object.entries(A.levels).map(([v, label]) =>
        h('option', { value: v, textContent: label, selected: v === (c.feedback_level ?? 'normal') }))),
    };
    const msg = h('p', { className: 'error', role: 'alert' });
    const save = h('button', { className: 'primary', type: 'submit', textContent: A.save });
    const form = h('form', { className: 'admin-form' },
      ...Object.entries(f).map(([k, input]) => h('label', {}, h('span', { textContent: A.classFields[k] }), input)),
      h('p', { className: 'muted', textContent: A.feedbackHelp }), msg, save);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      save.disabled = true; msg.textContent = t.loading;
      const body = Object.fromEntries(Object.entries(f).map(([k, input]) => [k, input.value.trim() || null]));
      const r = c.id ? await db(`classes?id=eq.${c.id}`, { method: 'PATCH', body }) : await db('classes', { method: 'POST', body });
      save.disabled = false;
      if (!r.ok) { msg.textContent = dbError(r.error); return; }
      showClasses(el);
    });
    const toggle = c.id ? h('button', { className: 'link', textContent: c.is_active ? A.deactivate : A.reactivate, onclick: async () => {
      if (c.is_active && !confirm(A.deactivateConfirm(c.name))) return;
      const r = await db(`classes?id=eq.${c.id}`, { method: 'PATCH', body: { is_active: !c.is_active } });
      if (!r.ok) { msg.textContent = dbError(r.error); return; }
      showClasses(el);
    } }) : null;
    fill(el, 
      h('h2', { textContent: c.id ? A.editClass(c.name) : A.newClassTitle }),
      c.id ? h('p', { className: 'muted', textContent: `${A.classCode}: ${c.class_code}` }) : null,
      form, toggle,
      h('button', { className: 'link', textContent: t.back, onclick: () => showClasses(el) }),
    );
    f.name.focus();
  }
}
