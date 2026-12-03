// ST-05 녹음 임시 저장: 녹음 조각을 1초마다 기기(IndexedDB)에 저장 → 전화·새로고침으로 끊겨도 이어서 녹음.
// 조각 하나 = 레코드 하나 (key: [숙제키, 묶음번호, 순번]). 묶음 = 녹음 버튼을 한 번 눌러 멈출 때까지.
// 기기 저장이 안 되는 브라우저(사생활 보호 모드 등)에서는 조용히 넘어가고 녹음은 그대로 됨.
const STORE = 'drafts';
let dbp = null;

function open() {
  dbp ??= new Promise((ok, fail) => {
    const req = indexedDB.open('speakingbox', 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  return dbp;
}

const range = (key) => IDBKeyRange.bound([key], [key, []]);

async function run(mode, fn) {
  try {
    const db = await open();
    return await new Promise((ok, fail) => {
      const tx = db.transaction(STORE, mode);
      const out = fn(tx.objectStore(STORE));
      tx.oncomplete = () => ok(out?.result);
      tx.onerror = () => fail(tx.error);
    });
  } catch {
    return undefined; // 기기 저장 불가 → 무시
  }
}

// 조각 저장. sec: 이 조각까지의 전체 녹음 길이(초)
export async function saveChunk(key, part, seq, mime, blob, sec) {
  const buf = await blob.arrayBuffer(); // 옛 Safari는 Blob 저장이 불안정해서 바이트로 저장
  return run('readwrite', (s) => s.put({ mime, buf, sec }, [key, part, seq]));
}

// 저장된 녹음: { parts: [Blob], seconds } 또는 null
export async function loadDraft(key) {
  const rows = await run('readonly', (s) => s.getAll(range(key)));
  if (!rows?.length) return null;
  const keys = await run('readonly', (s) => s.getAllKeys(range(key)));
  const parts = new Map();
  keys.forEach((k, i) => {
    const p = parts.get(k[1]) ?? { mime: rows[i].mime, bufs: [] };
    p.bufs.push(rows[i].buf);
    parts.set(k[1], p);
  });
  return {
    parts: [...parts.values()].map((p) => new Blob(p.bufs, { type: p.mime })),
    count: parts.size,
    seconds: Math.max(...rows.map((r) => r.sec)),
  };
}

export const clearDraft = (key) => run('readwrite', (s) => s.delete(range(key)));

// ST-09 보내는 중인 녹음: 제출 버튼을 누른 순간 WAV를 저장 → 실패·새로고침해도 [다시 보내기]. 성공하면 지움.
const pendingKey = (key) => `pending:${key}`;
export async function savePending(key, wav, info) {
  const buf = await wav.arrayBuffer();
  return run('readwrite', (s) => s.put({ buf, info }, pendingKey(key)));
}
export async function loadPending(key) {
  const row = await run('readonly', (s) => s.get(pendingKey(key)));
  return row ? { wav: new Blob([row.buf], { type: 'audio/wav' }), ...row.info } : null;
}
export const clearPending = (key) => run('readwrite', (s) => s.delete(pendingKey(key)));
