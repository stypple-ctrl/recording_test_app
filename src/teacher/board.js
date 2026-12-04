// T4 제출 현황판 (TC-04) + 일괄 승인 (TC-06). 칸을 누르면 T5 검토 화면
import t from '../i18n/ko.js';
import { h, fill } from '../ui.js';
import { db, rpc } from '../api.js';
import { showReview } from './review.js';

const B = t.bd;
const FILTER_KEY = 'hw_class_filter'; // 숙제 탭과 같은 반을 기억
const COLS = 8; // 최근 숙제 몇 개까지 보여 줄지

// 제출 상태 → 표 칸 종류
const kind = (s) => (!s ? 'none' : ['uploaded', 'analyzing'].includes(s.status) ? 'analyzing' : s.status);

export async function showBoard(el) {
  fill(el, h('p', { className: 'muted', textContent: t.loading }));
  const cls = await db('classes?select=id,name&is_active=eq.true&order=name');
  if (!cls.ok) return fill(el, h('p', { className: 'error', textContent: t.err.server_error }));
  if (!cls.data.length) return fill(el, h('p', { className: 'muted', textContent: t.hw.noClass }));
  let classId = '';
  try { classId = localStorage.getItem(FILTER_KEY) ?? ''; } catch { /* 무시 */ }
  if (!cls.data.some((c) => c.id === classId)) classId = cls.data[0].id;

  const [hw, st] = await Promise.all([
    db(`assignments?select=id,title,due_at&class_id=eq.${classId}&status=eq.published&order=due_at.desc&limit=${COLS}`),
    db(`students?select=id,name&is_active=eq.true&class_id=eq.${classId}&order=name`),
  ]);
  if (!hw.ok || !st.ok) return fill(el, h('p', { className: 'error', textContent: t.err.server_error }));
  const ids = hw.data.map((a) => a.id);
  const subs = ids.length
    ? await db(`submissions?select=id,assignment_id,student_id,status,is_late&is_latest=eq.true&assignment_id=in.(${ids})&limit=1000`)
    : { ok: true, data: [] };
  if (!subs.ok) return fill(el, h('p', { className: 'error', textContent: t.err.server_error }));
  const cell = (aid, sid) => subs.data.find((s) => s.assignment_id === aid && s.student_id === sid);
  const name = (sid) => st.data.find((x) => x.id === sid)?.name ?? '';

  const sel = h('select', { ariaLabel: t.hw.classLabel }, ...cls.data.map((c) => h('option', { value: c.id, textContent: c.name, selected: c.id === classId })));
  sel.onchange = () => { try { localStorage.setItem(FILTER_KEY, sel.value); } catch { /* 무시 */ } showBoard(el); };
  const show = h('select', { ariaLabel: B.filter }, ...Object.entries(B.filters).map(([v, label]) => h('option', { value: v, textContent: label })));

  // 검토 순서: 이 숙제의 제출을 학생 이름 순으로 (확인 필요·검토 대기 먼저)
  const back = () => showBoard(el);
  const order = { needs_check: 0, review_ready: 0, failed: 1, analyzing: 1, approved: 2 };
  const openReview = (aid, subId) => {
    const q = subs.data.filter((s) => s.assignment_id === aid)
      .sort((x, y) => (order[kind(x)] - order[kind(y)]) || name(x.student_id).localeCompare(name(y.student_id), 'ko'))
      .map((s) => ({ id: s.id, name: name(s.student_id) }));
    showReview(el, q, q.findIndex((x) => x.id === subId), back);
  };

  // TC-06: 검토 대기 칸에 체크 → [선택한 n건 승인] (AI 초안 그대로, 확인 필요는 체크 못 함)
  const picked = new Set();
  const bulk = h('button', { className: 'primary', type: 'button', disabled: true, textContent: B.approveSel(0) });
  const refresh = () => { bulk.disabled = !picked.size; bulk.textContent = B.approveSel(picked.size); };
  bulk.onclick = async () => {
    if (!confirm(B.approveConfirm(picked.size))) return;
    bulk.disabled = true;
    const r = await rpc('approve_many', { p_submissions: [...picked] });
    if (!r.ok) { refresh(); return alert(r.error === 'network' ? t.err.network : t.err.server_error); }
    alert(B.approved(r.data));
    showBoard(el);
  };

  const table = h('table', { className: 'board' },
    h('thead', {}, h('tr', {}, h('th', { textContent: B.student }),
      ...hw.data.map((a) => h('th', { scope: 'col' }, h('span', { textContent: a.title }))))),
    h('tbody', {}, ...st.data.map((x) => h('tr', {}, h('th', { scope: 'row', textContent: x.name }),
      ...hw.data.map((a) => {
        const s = cell(a.id, x.id);
        const k = kind(s);
        const td = h('td', { className: `st-${k}` });
        if (!s) { td.textContent = B.status.none; return td; }
        const btn = h('button', { type: 'button', className: 'cell-btn', textContent: B.status[k] + (s.is_late ? B.late : ''),
          onclick: () => openReview(a.id, s.id) });
        td.append(btn);
        if (k === 'review_ready') {
          const box = h('input', { type: 'checkbox', className: 'check', ariaLabel: B.pick(x.name, a.title) });
          box.onchange = () => { box.checked ? picked.add(s.id) : picked.delete(s.id); refresh(); };
          td.prepend(box);
        }
        return td;
      })))));
  // 필터: 해당 상태가 아닌 칸은 흐리게
  show.onchange = () => table.querySelectorAll('td').forEach((td) => {
    td.classList.toggle('dim', show.value !== 'all' && !td.classList.contains(`st-${show.value}`));
  });
  const pickAll = h('button', { className: 'small-btn', type: 'button', textContent: B.pickAll, onclick: () => {
    table.querySelectorAll('td.st-review_ready input').forEach((b) => { b.checked = true; b.onchange(); });
  } });

  const done = subs.data.length, total = st.data.length * hw.data.length;
  const waiting = subs.data.filter((s) => ['review_ready', 'needs_check'].includes(s.status)).length;
  fill(el,
    h('label', { className: 'inline' }, h('span', { textContent: t.hw.classLabel }), sel),
    h('p', { className: 'rate', textContent: B.rate(total ? Math.round((done / total) * 100) : 0, done, total, waiting) }),
    hw.data.length ? h('div', { className: 'actions' }, h('label', { className: 'inline' }, h('span', { textContent: B.filter }), show), pickAll, bulk) : null,
    hw.data.length ? h('div', { className: 'board-wrap' }, table) : h('p', { className: 'muted', textContent: B.noHw }),
    h('p', { className: 'muted', textContent: B.help }));
}
