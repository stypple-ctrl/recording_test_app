// 로그인한 사람 이름으로 DB 읽고 쓰기 (열쇠 규칙이 서버에서 권한을 검사함)
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { getSession } from './auth.js';

// 결과: { ok, data } 또는 { ok:false, error: 'network' | 'auth' | 서버 메시지 }
export async function db(path, { method = 'GET', body } = {}) {
  const s = await getSession();
  if (!s) return { ok: false, error: 'auth' };
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      method,
      headers: {
        apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${s.access_token}`,
        // ponytail: 쓰고 나서 결과를 돌려받지 않음 (학생 표는 숨긴 칸 때문에 전체 돌려받기가 막힘)
        'Content-Type': 'application/json', Prefer: 'return=minimal',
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

// AD-03 선생님 계정 서버 함수 (원장만)
export async function adminUsers(body) {
  const s = await getSession();
  if (!s) return { ok: false, reason: 'auth' };
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/admin-users`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${s.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return await res.json();
  } catch {
    return { ok: false, reason: 'network' };
  }
}
