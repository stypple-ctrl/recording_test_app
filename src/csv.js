// CSV 읽기 (학생 일괄 등록 AD-02, 숙제 일괄 등록 TC-01 공용)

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
  return out; // 빈 줄도 남김 → 엑셀 줄 번호를 맞추려고 (빈 줄은 csvRows에서 뺌)
}

// 칸 이름 줄 + 내용 → { keys(칸 이름), rows, lines(엑셀 줄 번호: 빈 줄이 있어도 엑셀과 같게) }
// headers: { '엑셀 칸 이름(띄어쓰기 없이)': '내부 이름' }. 같은 내부 이름 칸이 둘이면(예: 문장·질문) 빈칸이 아닌 값을 씀
export function csvRows(text, headers) {
  const all = parseCsv(text.replace(/^\uFEFF/, ''));
  const blank = (r) => !r.some((c) => c.trim());
  const head = all.findIndex((r) => !blank(r));
  const keys = head < 0 ? [] : all[head].map((x) => headers[x.replace(/\s/g, '')]);
  const rows = []; const lines = [];
  all.forEach((r, i) => {
    if (i <= head || blank(r)) return;
    const o = {};
    keys.forEach((k, j) => { const v = (r[j] ?? '').trim(); if (k && (v || !(k in o))) o[k] = v; });
    rows.push(o); lines.push(i + 1);
  });
  return { keys, rows, lines };
}

// 엑셀이 저장한 CSV는 UTF-8일 수도, 옛 한글(EUC-KR)일 수도 있음
export async function readCsvFile(file, headers) {
  const buf = await file.arrayBuffer();
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('euc-kr').decode(buf); }
  return csvRows(text, headers);
}

// 양식에 넣는 값: 쉼표·따옴표·줄바꿈이 있으면 따옴표로 감쌈
export const csvCell = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

// 양식 파일 내려받기 (엑셀에서 한글이 안 깨지게 BOM 붙임)
export function downloadCsv(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
