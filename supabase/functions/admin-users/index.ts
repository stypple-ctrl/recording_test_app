// AD-03 선생님 계정 관리. 원장만 쓸 수 있음 (부른 사람의 로그인 정보로 확인).
// { action: 'list' }                                   → { ok, staff: [{ profile_id, name, role, email, active, joined }] }
// { action: 'invite', email, name, via, redirect_to }  → { ok, link? }   via: 'email'(메일 발송) | 'link'(링크만 만들기)
// { action: 'set_active', profile_id, active }         → { ok }
const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const svc = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function call(path: string, { method = 'POST', body, headers = {} }: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const res = await fetch(`${URL_}${path}`, {
    method, headers: { ...svc, ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw Object.assign(new Error(`${path} ${res.status} ${text}`), { status: res.status, data });
  return data;
}

// 부른 사람이 원장인지 확인
async function adminProfile(req: Request) {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
  const res = await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: KEY, Authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  const user = await res.json();
  const [p] = await call(`/rest/v1/profiles?select=id,role&user_id=eq.${user.id}`, { method: 'GET' });
  return p?.role === 'admin' ? p : null;
}

const isActive = (u: { banned_until?: string | null }) => !u.banned_until || new Date(u.banned_until) < new Date();

async function list() {
  const staff = await call('/rest/v1/profiles?select=id,user_id,name,role&role=in.(teacher,admin)&order=role,name', { method: 'GET' });
  const { users } = await call('/auth/v1/admin/users?per_page=1000', { method: 'GET' });
  const byId = new Map(users.map((u: { id: string }) => [u.id, u]));
  return reply({ ok: true, staff: staff.map((p: { id: string; user_id: string; name: string; role: string }) => {
    const u = byId.get(p.user_id) as { email?: string; banned_until?: string; last_sign_in_at?: string } | undefined;
    return { profile_id: p.id, name: p.name, role: p.role, email: u?.email ?? '', active: u ? isActive(u) : false, joined: !!u?.last_sign_in_at };
  }) });
}

async function invite(email: string, name: string, via: string, redirectTo: string) {
  email = String(email ?? '').trim().toLowerCase();
  name = String(name ?? '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return reply({ ok: false, reason: 'bad_email' });
  if (!name || name.length > 30) return reply({ ok: false, reason: 'bad_name' });
  let userId: string; let link: string | undefined;
  try {
    if (via === 'link') {
      const r = await call('/auth/v1/admin/generate_link', { body: { type: 'invite', email, redirect_to: redirectTo } });
      userId = r.id ?? r.user?.id; link = r.action_link ?? r.properties?.action_link;
    } else {
      const r = await call(`/auth/v1/invite?redirect_to=${encodeURIComponent(redirectTo)}`, { body: { email } });
      userId = r.id;
    }
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 422) return reply({ ok: false, reason: 'exists' });
    if (status === 429) return reply({ ok: false, reason: 'too_many' });
    throw e;
  }
  // 아직 가입 안 한 선생님을 다시 초대하면 새 링크만 만들고 계정 정보는 그대로 둠
  await call('/rest/v1/profiles?on_conflict=user_id', { body: [{ user_id: userId, role: 'teacher', name }],
    headers: { Prefer: 'resolution=ignore-duplicates' } });
  return reply({ ok: true, link });
}

async function setActive(me: { id: string }, profileId: string, active: boolean) {
  const [p] = await call(`/rest/v1/profiles?select=user_id,role&id=eq.${profileId}`, { method: 'GET' });
  if (!p || p.role !== 'teacher' || profileId === me.id) return reply({ ok: false, reason: 'not_teacher' });
  await call(`/auth/v1/admin/users/${p.user_id}`, { method: 'PUT', body: { ban_duration: active ? 'none' : '876000h' } });
  return reply({ ok: true });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const me = await adminProfile(req);
    if (!me) return reply({ ok: false, reason: 'admin_only' }, 403);
    const b = await req.json();
    if (b.action === 'list') return await list();
    if (b.action === 'invite') return await invite(b.email, b.name, b.via, String(b.redirect_to ?? ''));
    if (b.action === 'set_active') return await setActive(me, String(b.profile_id), b.active === true);
    return reply({ ok: false, reason: 'bad_request' }, 400);
  } catch (e) {
    console.error(e);
    return reply({ ok: false, reason: 'server_error' }, 500);
  }
});
