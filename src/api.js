// 로그인한 사람 이름으로 DB 읽고 쓰기 (열쇠 규칙이 서버에서 권한을 검사함)
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { getSession } from './auth.js';

// 결과: { ok, data } 또는 { ok:false, error: 'network' | 'auth' | 서버 메시지 }
export async function db(path, { method = 'GET', body, returning = false } = {}) {
  const s = await getSession();
  if (!s) return { ok: false, error: 'auth' };
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      method,
      headers: {
        apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${s.access_token}`,
        // 기본은 결과를 돌려받지 않음 (학생 표는 숨긴 칸 때문에 전체 돌려받기가 막힘). 필요하면 returning + ?select=칸
        'Content-Type': 'application/json', Prefer: returning ? 'return=representation' : 'return=minimal',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    return res.ok ? { ok: true, data } : { ok: false, error: data?.message ?? String(res.status) };
  } catch {
    return { ok: false, error: 'network' };
  }
}

export const rpc = (fn, body) => db(`rpc/${fn}`, { method: 'POST', body });

// 서버 함수(Edge Function) 부르기. 결과: 함수가 돌려준 { ok, ... } 또는 { ok:false, reason }
export async function callFunction(name, body) {
  const s = await getSession();
  if (!s) return { ok: false, reason: 'auth' };
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${s.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return await res.json();
  } catch {
    return { ok: false, reason: 'network' };
  }
}

// AD-03 선생님 계정 서버 함수 (원장만)
export const adminUsers = (body) => callFunction('admin-users', body);

// ── 저장소 (비공개 버킷) ──
// 파일 올리기. onProgress(0~1)로 진행률을 알려 줌(ST-09). 결과: { ok } 또는 { ok:false, error }
export async function uploadFile(bucket, path, blob, { onProgress, upsert = false } = {}) {
  const s = await getSession();
  if (!s) return { ok: false, error: 'auth' };
  return new Promise((done) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${SUPABASE_URL}/storage/v1/object/${bucket}/${path}`);
    xhr.setRequestHeader('apikey', SUPABASE_ANON_KEY);
    xhr.setRequestHeader('Authorization', `Bearer ${s.access_token}`);
    xhr.setRequestHeader('Content-Type', blob.type || 'audio/wav');
    if (upsert) xhr.setRequestHeader('x-upsert', 'true');
    xhr.timeout = 120000; // 2분 안에 안 끝나면 실패로 보고 [다시 시도]
    xhr.ontimeout = () => done({ ok: false, error: 'network' });
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => done(xhr.status < 300 ? { ok: true } : { ok: false, error: String(xhr.status) });
    xhr.onerror = () => done({ ok: false, error: 'network' });
    xhr.send(blob);
  });
}

// 잠깐(기본 1시간) 들을 수 있는 주소
export async function signedUrl(bucket, path, expiresIn = 3600) {
  const s = await getSession();
  if (!s) return null;
  try {
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/${bucket}/${path}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${s.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn }),
    });
    if (!res.ok) return null;
    return `${SUPABASE_URL}/storage/v1${(await res.json()).signedURL}`;
  } catch {
    return null;
  }
}

export async function removeFile(bucket, path) {
  const s = await getSession();
  if (!s) return { ok: false };
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}/${path}`, {
    method: 'DELETE', headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${s.access_token}` },
  }).catch(() => null);
  return { ok: !!res?.ok };
}
