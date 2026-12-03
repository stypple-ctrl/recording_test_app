// ST-01 학생 간편 로그인. 브라우저 → 이 함수 → (서버 키로) DB·로그인 처리.
// { action: 'roster', class_code }                 → { ok, students: [{ student_id, name }] }
// { action: 'login', class_code, student_id, pin } → { ok, session } 또는 { ok: false, reason }
const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const svc = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function call(path: string, body?: unknown, extra: Record<string, string> = {}) {
  const res = await fetch(`${URL_}${path}`, {
    method: 'POST', headers: { ...svc, ...extra }, body: JSON.stringify(body ?? {}),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw Object.assign(new Error(`${path} ${res.status} ${text}`), { status: res.status, data });
  return data;
}

async function login(classCode: string, studentId: string, pin: string) {
  const r = await call('/rest/v1/rpc/check_student_pin',
    { p_class_code: classCode, p_student_id: studentId, p_pin: pin });
  if (!r.ok) return reply(r);

  // 학생마다 로그인용 계정 1개 (이메일은 내부용, 실제로 메일 안 감)
  const email = `${studentId}@student.speakingbox.example.com`;
  if (!r.profile_id) {
    try {
      await call('/auth/v1/admin/users', {
        email, email_confirm: true, password: crypto.randomUUID() + crypto.randomUUID(),
      });
    } catch (e) {
      if ((e as { status?: number }).status !== 422) throw e; // 이미 있음 → 계속
    }
  }
  const link = await call('/auth/v1/admin/generate_link', { type: 'magiclink', email });
  const userId = link.id ?? link.user?.id;
  const hash = link.hashed_token ?? link.properties?.hashed_token;

  if (!r.profile_id) {
    const [p] = await call('/rest/v1/profiles?on_conflict=user_id',
      [{ user_id: userId, role: 'student', name: r.name }],
      { Prefer: 'resolution=merge-duplicates,return=representation' });
    const res = await fetch(`${URL_}/rest/v1/students?id=eq.${studentId}`, {
      method: 'PATCH', headers: svc, body: JSON.stringify({ profile_id: p.id }),
    });
    if (!res.ok) throw new Error(`link student ${res.status} ${await res.text()}`);
  }

  const session = await call('/auth/v1/verify', { type: 'magiclink', token_hash: hash });
  return reply({ ok: true, session, name: r.name });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const b = await req.json();
    const code = String(b.class_code ?? '').trim().toUpperCase();
    if (!/^[0-9A-Z]{6}$/.test(code)) return reply({ ok: false, reason: 'bad_code' });
    if (b.action === 'roster') {
      const students = await call('/rest/v1/rpc/class_roster', { p_class_code: code });
      return reply(students.length ? { ok: true, students } : { ok: false, reason: 'bad_code' });
    }
    if (b.action === 'login') {
      if (!/^[0-9a-f-]{36}$/i.test(String(b.student_id))) return reply({ ok: false, reason: 'not_found' });
      if (!/^[0-9]{4}$/.test(String(b.pin ?? ''))) return reply({ ok: false, reason: 'wrong_pin' });
      return await login(code, String(b.student_id), String(b.pin));
    }
    return reply({ ok: false, reason: 'bad_request' }, 400);
  } catch (e) {
    console.error(e); // 비밀 키는 로그에 안 남김 (요청 경로·상태만)
    return reply({ ok: false, reason: 'server_error' }, 500);
  }
});
