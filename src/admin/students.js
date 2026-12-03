// AD-02 학생 관리: 한 명 추가, CSV 일괄 등록, 반 이동, 퇴원 처리, PIN 재발급과 PIN 카드 인쇄
import t from '../i18n/ko.js';
import { h, fill, say } from '../ui.js';
import { db, rpc } from '../api.js';
import { dbError } from './classes.js';

const A = t.admin;
const FILTER_KEY = 'admin_class_filter';
const HEADERS = { 이름: 'name', 학년: 'grade', 학교: 'school', 반: 'class_name', 학부모연락처: 'parent_phone', 연락처: 'parent_phone' };

// 따옴표("a,b")를 지원하는 작은 CSV 읽기
export function parseCsv(text) {
  const out = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); out.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out.filter((r) => r.some((c) => c.trim()));
}

// 엑셀이 저장한 CSV는 UTF-8일 수도, 옛 한글(EUC-KR)일 수도 있음
async function readCsvFile(file) {
  const buf = await file.arrayBuffer();
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('euc-kr').decode(buf); }
  const [head, ...body] = parseCsv(text.replace(/^﻿/, ''));
  const keys = (head ?? []).map((x) => HEADERS[x.replace(/\s/g, '')]);
  if (!keys.includes('name') || !keys.includes('class_name')) return { error: A.csvNeedHeaders };
  return { rows: body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()]).filter(([k]) => k))) };
}

function importError(error, rows) {
  const m = /row_error:(\d+):(\w+)/.exec(error ?? '');
  if (!m) return error === 'too_many_rows' ? A.err.too_many_rows : dbError(error);
  const row = rows[m[1] - 1] ?? {};
  return A.err.row(m[1], row.name ?? '', A.err[m[2]] ?? m[2]);
}

// PIN 카드: 이 화면을 닫으면 PIN을 다시 볼 수 없음
function showPinCards(el, cards, onClose) {
  fill(el, 
    h('h2', { className: 'no-print', textContent: A.pinCardsTitle(cards.length) }),
    h('p', { className: 'error no-print', textContent: A.pinCardsWarn }),
    h('div', { className: 'no-print actions' },
      h('button', { className: 'primary', textContent: A.print, onclick: () => print() }),
      h('button', { className: 'link', textContent: A.close, onclick: () => confirm(A.closeConfirm) && onClose() })),
    h('div', { className: 'pin-cards' }, ...cards.map((c) => h('div', { className: 'pin-card' },
      h('p', { textContent: t.appName }),
      h('strong', { textContent: c.name }),
      h('p', { textContent: `${A.cardClass} ${c.class_name ?? ''}` }),
      h('p', { textContent: `${A.classCode} ` }, h('b', { textContent: c.class_code ?? '' })),
      h('p', { textContent: `${A.cardPin} ` }, h('b', { textContent: c.pin })),
      h('p', { className: 'muted', textContent: A.cardHelp })))),
  );
}

export async function showStudents(el) {
  fill(el, h('p', { className: 'muted', textContent: t.loading }));
  let filter = '';
  try { filter = localStorage.getItem(FILTER_KEY) ?? ''; } catch { /* 무시 */ }
  const cls = await db('classes?select=id,name&is_active=eq.true&order=name');
  if (!cls.ok) return fill(el, h('p', { className: 'error', textContent: dbError(cls.error) }));
  if (!cls.data.some((c) => c.id === filter)) filter = '';
  const cols = 'id,name,grade,school,class_id,parent_phone,is_active,locked_until';
  const st = await db(`students?select=${cols}&order=is_active.desc,name${filter ? `&class_id=eq.${filter}` : ''}`);
  if (!st.ok) return fill(el, h('p', { className: 'error', textContent: dbError(st.error) }));

  const reload = () => showStudents(el);
  const msg = h('p', { className: 'error', role: 'alert' });
  const classSelect = (value, extra) => h('select', {}, ...(extra ? [h('option', { value: '', textContent: extra })] : []),
    ...cls.data.map((c) => h('option', { value: c.id, textContent: c.name, selected: c.id === value })));

  const filterSel = classSelect(filter, A.allClasses);
  filterSel.onchange = () => { try { localStorage.setItem(FILTER_KEY, filterSel.value); } catch { /* 무시 */ } reload(); };

  const checks = new Map();
  const list = h('ul', { className: 'rows' }, ...st.data.map((s) => {
    const check = h('input', { type: 'checkbox', className: 'check', ariaLabel: s.name });
    checks.set(s.id, check);
    const move = classSelect(s.class_id, cls.data.some((c) => c.id === s.class_id) ? null : (s.class_id ? A.stoppedClass : A.none));
    move.ariaLabel = A.moveClass;
    move.onchange = async () => {
      const r = await db(`students?id=eq.${s.id}`, { method: 'PATCH', body: { class_id: move.value } });
      say(msg, r.ok, r.ok ? A.moved(s.name) : dbError(r.error));
    };
    const locked = s.locked_until && new Date(s.locked_until) > new Date();
    return h('li', { className: `row${s.is_active ? '' : ' off'}` },
      h('label', { className: 'who' }, check, h('strong', { textContent: s.name }),
        locked ? h('span', { className: 'badge', textContent: A.locked }) : null,
        s.is_active ? null : h('span', { className: 'badge', textContent: A.left })),
      h('p', { className: 'muted', textContent: [s.grade, s.school, s.parent_phone].filter(Boolean).join(' · ') }),
      h('div', { className: 'actions' }, move,
        h('button', { className: 'small-btn', textContent: s.is_active ? A.markLeft : A.markBack, onclick: async () => {
          if (s.is_active && !confirm(A.markLeftConfirm(s.name))) return;
          const r = await db(`students?id=eq.${s.id}`, { method: 'PATCH', body: { is_active: !s.is_active } });
          r.ok ? reload() : (msg.textContent = dbError(r.error));
        } })));
  }));

  const reissue = h('button', { className: 'small-btn', textContent: A.reissue, onclick: async () => {
    const ids = [...checks].filter(([, c]) => c.checked).map(([id]) => id);
    if (!ids.length) { msg.textContent = A.pickFirst; return; }
    if (!confirm(A.reissueConfirm(ids.length))) return;
    const r = await rpc('issue_pins', { p_student_ids: ids });
    r.ok ? showPinCards(el, r.data, reload) : (msg.textContent = dbError(r.error));
  } });

  const csvInput = h('input', { type: 'file', accept: '.csv,text/csv', className: 'visually-hidden' });
  csvInput.onchange = async () => {
    const file = csvInput.files[0];
    if (!file) return;
    const r = await readCsvFile(file);
    if (r.error) { msg.textContent = r.error; return; }
    previewImport(r.rows);
  };

  fill(el, 
    h('div', { className: 'actions' },
      h('button', { className: 'primary', textContent: A.addStudent, onclick: () => addOne() }),
      h('button', { className: 'small-btn', textContent: A.csvUpload, onclick: () => csvInput.click() }),
      h('button', { className: 'link', textContent: A.csvSample, onclick: downloadSample }), csvInput),
    h('label', { className: 'inline' }, h('span', { textContent: A.showClass }), filterSel),
    msg,
    st.data.length ? h('div', { className: 'actions' }, h('span', { className: 'muted', textContent: A.count(st.data.length) }), reissue)
      : h('p', { className: 'muted', textContent: A.noStudents }),
    list,
  );

  async function runImport(rows, errEl, btn) {
    btn.disabled = true; errEl.textContent = t.loading;
    const r = await rpc('import_students', { p_rows: rows });
    btn.disabled = false;
    if (!r.ok) { errEl.textContent = importError(r.error, rows); return; }
    showPinCards(el, r.data, reload);
  }

  function previewImport(rows) {
    const err = h('p', { className: 'error', role: 'alert' });
    const go = h('button', { className: 'primary', textContent: A.importNow(rows.length) });
    go.onclick = () => runImport(rows, err, go);
    fill(el, 
      h('h2', { textContent: A.csvPreview(rows.length) }),
      h('ol', { className: 'preview' }, ...rows.slice(0, 50).map((r) =>
        h('li', { textContent: [r.name, r.grade, r.school, r.class_name, r.parent_phone].filter(Boolean).join(' · ') }))),
      rows.length > 50 ? h('p', { className: 'muted', textContent: A.andMore(rows.length - 50) }) : null,
      err, go,
      h('button', { className: 'link', textContent: t.back, onclick: reload }),
    );
  }

  function addOne() {
    const f = {
      name: h('input', { className: 'text-input', required: true, maxLength: 30 }),
      grade: h('input', { className: 'text-input', maxLength: 10 }),
      school: h('input', { className: 'text-input', maxLength: 30 }),
      class_name: classSelect(filter),
      parent_phone: h('input', { className: 'text-input', type: 'tel', inputMode: 'tel', placeholder: '010-0000-0000' }),
    };
    if (!cls.data.length) { msg.textContent = A.makeClassFirst; return; }
    const err = h('p', { className: 'error', role: 'alert' });
    const save = h('button', { className: 'primary', type: 'submit', textContent: A.saveAndPin });
    const form = h('form', { className: 'admin-form' },
      ...Object.entries(f).map(([k, input]) => h('label', {}, h('span', { textContent: A.studentFields[k] }), input)), err, save);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const row = Object.fromEntries(Object.entries(f).map(([k, input]) => [k, input.value.trim()]));
      row.class_name = cls.data.find((c) => c.id === f.class_name.value)?.name ?? '';
      runImport([row], err, save);
    });
    fill(el, h('h2', { textContent: A.addStudent }), form,
      h('button', { className: 'link', textContent: t.back, onclick: reload }));
    f.name.focus();
  }

  function downloadSample() {
    const sample = `이름,학년,학교,반,학부모 연락처\n홍길동,초5,가나초,${cls.data[0]?.name ?? '반 이름'},010-1234-5678\n`;
    const a = h('a', { href: URL.createObjectURL(new Blob(['﻿' + sample], { type: 'text/csv' })), download: A.sampleFile });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
}
