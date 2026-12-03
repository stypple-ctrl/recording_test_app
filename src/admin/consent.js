// AD-04 녹음 동의 관리: 학생별 대기 / 동의 / 거부와 동의 날짜
import t from '../i18n/ko.js';
import { h, fill, say } from '../ui.js';
import { db } from '../api.js';
import { dbError } from './classes.js';

const A = t.admin;
const FILTER_KEY = 'admin_class_filter';
const today = () => new Date().toLocaleDateString('sv'); // YYYY-MM-DD (내 기기 날짜)

export async function showConsent(el) {
  fill(el, h('p', { className: 'muted', textContent: t.loading }));
  let filter = '';
  try { filter = localStorage.getItem(FILTER_KEY) ?? ''; } catch { /* 무시 */ }
  const cls = await db('classes?select=id,name&is_active=eq.true&order=name');
  if (!cls.ok) return fill(el, h('p', { className: 'error', textContent: dbError(cls.error) }));
  if (!cls.data.some((c) => c.id === filter)) filter = '';
  const st = await db(`students?select=id,name,class_id,consent_status,consent_at&is_active=eq.true&order=name${filter ? `&class_id=eq.${filter}` : ''}`);
  if (!st.ok) return fill(el, h('p', { className: 'error', textContent: dbError(st.error) }));

  const msg = h('p', { className: 'error', role: 'alert' });
  const sel = h('select', {}, h('option', { value: '', textContent: A.allClasses }),
    ...cls.data.map((c) => h('option', { value: c.id, textContent: c.name, selected: c.id === filter })));
  sel.onchange = () => { try { localStorage.setItem(FILTER_KEY, sel.value); } catch { /* 무시 */ } showConsent(el); };
  const className = (id) => cls.data.find((c) => c.id === id)?.name ?? '';
  const counts = { pending: 0, agreed: 0, refused: 0 };
  st.data.forEach((s) => { counts[s.consent_status]++; });

  const list = h('ul', { className: 'rows' }, ...st.data.map((s) => {
    const status = h('select', { ariaLabel: A.consentOf(s.name) }, ...Object.entries(A.consent).map(([v, label]) =>
      h('option', { value: v, textContent: label, selected: v === s.consent_status })));
    const date = h('input', { type: 'date', className: 'text-input date', ariaLabel: A.consentDate,
      value: s.consent_at ? new Date(s.consent_at).toLocaleDateString('sv') : '', max: today() });
    const save = async () => {
      const agreed = status.value === 'agreed';
      if (agreed && !date.value) date.value = today();
      date.hidden = !agreed;
      const r = await db(`students?id=eq.${s.id}`, { method: 'PATCH',
        body: { consent_status: status.value, consent_at: agreed ? date.value : null } });
      say(msg, r.ok, r.ok ? A.consentSaved(s.name, A.consent[status.value]) : dbError(r.error));
    };
    date.hidden = s.consent_status !== 'agreed';
    status.onchange = save;
    date.onchange = save;
    return h('li', { className: 'row' },
      h('div', {}, h('strong', { textContent: s.name }), h('span', { className: 'muted', textContent: ` ${className(s.class_id)}` })),
      h('div', { className: 'actions' }, status, date));
  }));

  fill(el,
    h('p', { className: 'muted', textContent: A.consentHelp }),
    h('label', { className: 'inline' }, h('span', { textContent: A.showClass }), sel),
    h('p', { textContent: A.consentCounts(counts) }),
    msg,
    st.data.length ? list : h('p', { className: 'muted', textContent: A.noStudents }));
}
