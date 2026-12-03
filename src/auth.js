// 로그인 정보 보관과 자동 갱신. 학생 로그인은 30일 유지 (PRD ST-01).
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const KEY = 'sb_session';
const KEEP_DAYS = 30;

const load = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const save = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 저장 불가 기기: 이번만 로그인 */ } };

export function setSession(session, name) {
  save({ ...session, name, logged_in_at: Date.now() });
}

export function logout() {
  try { localStorage.removeItem(KEY); } catch { /* 무시 */ }
}

// 유효한 로그인 정보를 돌려줌. 만료가 가까우면 갱신, 30일 지나면 로그아웃.
export async function getSession() {
  const s = load();
  if (!s) return null;
  if (Date.now() - s.logged_in_at > KEEP_DAYS * 86400e3) { logout(); return null; }
  if (s.expires_at * 1000 - Date.now() > 60e3) return s;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: s.refresh_token }),
  }).catch(() => null);
  if (!res) return s; // 오프라인: 일단 기존 정보로 화면은 보여 줌
  if (!res.ok) { logout(); return null; }
  const fresh = await res.json();
  const next = { ...s, ...fresh };
  save(next);
  return next;
}

// 학생 로그인 서버 함수 호출
export async function studentLogin(body) {
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/student-login`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return await res.json();
  } catch {
    return { ok: false, reason: 'network' };
  }
}
