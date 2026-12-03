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
  return out.filter((r) => r.some((c) => c.trim()));
}

// 엑셀이 저장한 CSV는 UTF-8일 수도, 옛 한글(EUC-KR)일 수도 있음 → { keys(칸 이름), rows }
// headers: { '엑셀 칸 이름(띄어쓰기 없이)': '내부 이름' }
export async function readCsvFile(file, headers) {
  const buf = await file.arrayBuffer();
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('euc-kr').decode(buf); }
  const [head, ...body] = parseCsv(text.replace(/^﻿/, ''));
  const keys = (head ?? []).map((x) => headers[x.replace(/\s/g, '')]);
  return { keys, rows: body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()]).filter(([k]) => k))) };
}

// 양식 파일 내려받기 (엑셀에서 한글이 안 깨지게 BOM 붙임)
export function downloadCsv(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
