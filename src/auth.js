// 로그인 정보 보관과 자동 갱신. 학생 로그인은 30일 유지 (PRD ST-01).
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const KEY = 'sb_session';
const KEEP_DAYS = 30;

const load = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const save = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 저장 불가 기기: 이번만 로그인 */ } };

export function setSession(session, name, role = 'student') {
  save({ ...session, name, role, logged_in_at: Date.now() });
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

// ── T1 선생님·원장 로그인 (이메일 + 비밀번호) ──
const authFetch = (path, { method = 'POST', token, body } = {}) => fetch(`${SUPABASE_URL}${path}`, {
  method,
  headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
  body: body && JSON.stringify(body),
}).then(async (res) => ({ status: res.status, data: await res.json().catch(() => ({})) }))
  .catch(() => ({ status: 0, data: {} }));

const failReason = (r) => (r.status === 0 ? 'network' : r.status === 429 ? 'too_many'
  : ['weak_password', 'same_password'].includes(r.data.error_code ?? r.data.code) ? (r.data.error_code ?? r.data.code)
  : r.status === 400 ? 'wrong_login' : 'server_error');

// 로그인 뒤 역할·이름 확인. 학생 계정이면 선생님 화면에 못 들어옴.
async function staffLogin(session) {
  const r = await authFetch(`/rest/v1/profiles?select=role,name&user_id=eq.${session.user.id}`, { method: 'GET', token: session.access_token });
  const p = Array.isArray(r.data) ? r.data[0] : null;
  if (!p || p.role === 'student') return { ok: false, reason: r.status === 0 ? 'network' : 'not_staff' };
  setSession(session, p.name, p.role);
  return { ok: true };
}

export async function teacherLogin(email, password) {
  const r = await authFetch('/auth/v1/token?grant_type=password', { body: { email, password } });
  return r.status === 200 ? staffLogin(r.data) : { ok: false, reason: failReason(r) };
}

// 비밀번호 재설정 메일. 있는 메일인지 알려 주지 않으려고 성공/실패를 구분하지 않음(429·오프라인만 알림).
export async function requestReset(email) {
  const back = encodeURIComponent(location.origin + location.pathname);
  const r = await authFetch(`/auth/v1/recover?redirect_to=${back}`, { body: { email } });
  return r.status === 0 || r.status === 429 ? { ok: false, reason: failReason(r) } : { ok: true };
}

// ── 구글로 로그인 (선생님·원장) ──
// 원장님이 등록해 둔 이메일과 같은 구글 계정만 들어옴. 처음 보는 구글 계정은 서버가 막음(새 가입 꺼 둠).
const GOOGLE_FLAG = 'sb_google';

export function googleLogin() {
  try { sessionStorage.setItem(GOOGLE_FLAG, '1'); } catch { /* 저장 불가 기기: 오류 문구만 일반 문구로 나옴 */ }
  const back = encodeURIComponent(location.origin + location.pathname);
  location.assign(`${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${back}`);
}

// 구글에서 돌아온 뒤: 누구인지 확인하고, 선생님·원장이 아니면 바로 로그아웃시킴.
export async function finishGoogleLogin(link) {
  const r = await authFetch('/auth/v1/user', { method: 'GET', token: link.access_token });
  if (r.status !== 200) return { ok: false, reason: r.status === 0 ? 'network' : 'google_failed' };
  const done = await staffLogin({ ...link, user: r.data });
  if (!done.ok) await authFetch('/auth/v1/logout', { token: link.access_token });
  return done;
}

// 메일 링크(재설정·초대)나 구글 로그인으로 들어왔을 때 주소 뒤의 정보를 읽고 지움.
export function readAuthLink() {
  const q = new URLSearchParams(location.hash.slice(1));
  const qs = new URLSearchParams(location.search);
  let google = false;
  try { google = sessionStorage.getItem(GOOGLE_FLAG) === '1'; sessionStorage.removeItem(GOOGLE_FLAG); } catch { /* 무시 */ }
  const errCode = q.get('error_code') || qs.get('error_code') || q.get('error') || qs.get('error');
  const fromGoogle = q.has('access_token') && !q.has('type');
  if (!q.has('type') && !errCode && !fromGoogle) return null;
  history.replaceState(null, '', location.pathname + (qs.has('error') ? '' : location.search));
  if (errCode) return { error: !google ? 'link_expired' : errCode === 'signup_disabled' ? 'google_not_registered' : 'google_failed' };
  const tokens = { access_token: q.get('access_token'), refresh_token: q.get('refresh_token'), expires_at: Number(q.get('expires_at')) };
  if (fromGoogle) return { ...tokens, google: true };
  if (!['recovery', 'invite'].includes(q.get('type'))) return null;
  return tokens;
}

export async function setNewPassword(link, password) {
  const r = await authFetch('/auth/v1/user', { method: 'PUT', token: link.access_token, body: { password } });
  return r.status === 200 ? staffLogin({ ...link, user: r.data }) : { ok: false, reason: failReason(r) };
}
