// M5 예약 작업. DB(pg_cron)가 부름: { job: 'sms' | 'cleanup' } + x-job-secret 머리말
// sms     (SY-04): 대기 중인 미제출 알림 문자를 솔라피로 보냄. 시험 모드거나 키가 없으면 보내지 않고 기록만.
// cleanup (SY-05): 보관 기간이 지난 녹음 파일만 지움 (점수·피드백·제출 기록은 남김)
// 키는 이 서버 환경변수에만: SOLAPI_API_KEY, SOLAPI_API_SECRET, SOLAPI_SENDER, JOB_SECRET
// SMS_ALLOW_ONLY(선택): 이 번호로만 실제 발송, 다른 번호는 "skipped" (M5 시험은 원장님 번호로만 — 계약서 12-5)

const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const env = (k: string) => Deno.env.get(k) ?? '';
const svc = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

// 학부모에게 가는 문자 문구 (원장님이 고칠 곳)
const DAYS = '일월화수목금토';
function smsText(name: string, title: string, dueIso: string) {
  const d = new Date(new Date(dueIso).getTime() + 9 * 3600e3); // 한국 시간
  const due = `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${DAYS[d.getUTCDay()]}) ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  return `[Speaking Box] ${name} 학생 영어 말하기 숙제 "${title}" 아직 제출 전이에요. 마감 ${due}`;
}

async function rest(path: string, init: RequestInit = {}) {
  const res = await fetch(`${URL_}${path}`, { ...init, headers: { ...svc, ...(init.headers ?? {}) } });
  if (!res.ok) throw new Error(`${path.split('?')[0]} ${res.status} ${(await res.text()).slice(0, 200)}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}
const setting = async (key: string) => Number((await rest(`/rest/v1/app_settings?select=value&key=eq.${key}`))[0]?.value ?? 0);

async function hmacHex(secret: string, msg: string) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// 솔라피 한 건 보내기 → 메시지 id
async function solapi(to: string, text: string) {
  const date = new Date().toISOString();
  const salt = crypto.randomUUID().replaceAll('-', '');
  const sig = await hmacHex(env('SOLAPI_API_SECRET'), date + salt);
  const res = await fetch('https://api.solapi.com/messages/v4/send', {
    method: 'POST',
    headers: { Authorization: `HMAC-SHA256 apiKey=${env('SOLAPI_API_KEY')}, date=${date}, salt=${salt}, signature=${sig}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { to, from: env('SOLAPI_SENDER'), text } }),
    signal: AbortSignal.timeout(20_000),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`solapi ${res.status} ${d.errorCode ?? ''}`);
  return String(d.messageId ?? d.groupId ?? '');
}

async function sendSms() {
  // 대기 → 보내는 중으로 먼저 바꿔 가져감 (두 번 불려도 한 번만 보냄)
  const list = await rest('/rest/v1/notifications?status=eq.queued&select=id,phone,students(name),assignments(title,due_at)', {
    method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ status: 'sending' }),
  });
  const test = (await setting('sms_test_mode')) === 1 || !env('SOLAPI_API_KEY') || !env('SOLAPI_SENDER');
  const only = env('SMS_ALLOW_ONLY').replace(/\D/g, '');
  let sent = 0;
  for (const n of list) {
    const text = smsText(n.students?.name ?? '', n.assignments?.title ?? '', n.assignments?.due_at);
    const phone = String(n.phone ?? '').replace(/\D/g, '');
    let patch: Record<string, unknown>;
    if (test) patch = { status: 'test' };
    else if (only && phone !== only) patch = { status: 'skipped' };
    else {
      try { patch = { status: 'sent', provider_msg_id: await solapi(phone, text), sent_at: new Date().toISOString() }; sent++; }
      catch (e) { console.error(e); patch = { status: 'failed' }; }
    }
    await rest(`/rest/v1/notifications?id=eq.${n.id}`, { method: 'PATCH', body: JSON.stringify({ ...patch, message: text }) });
  }
  console.log(`sms: ${list.length} handled, ${sent} sent${test ? ' (test mode)' : ''}`);
}

async function cleanup() {
  const months = await setting('audio_keep_months');
  if (!(months >= 1)) return; // 설정이 이상하면 아무것도 안 지움
  const before = new Date(); before.setMonth(before.getMonth() - months);
  for (;;) {
    const old = await rest(`/rest/v1/submissions?select=id,audio_path&audio_deleted_at=is.null&submitted_at=lt.${before.toISOString()}&limit=500`);
    if (!old.length) break;
    await rest('/storage/v1/object/recordings', { method: 'DELETE', body: JSON.stringify({ prefixes: old.map((s: { audio_path: string }) => s.audio_path) }) });
    await rest(`/rest/v1/submissions?id=in.(${old.map((s: { id: string }) => s.id)})`, { method: 'PATCH', body: JSON.stringify({ audio_deleted_at: new Date().toISOString() }) });
    console.log(`cleanup: ${old.length} recordings deleted`);
  }
}

Deno.serve(async (req) => {
  const secret = env('JOB_SECRET');
  if (!secret || req.headers.get('x-job-secret') !== secret) return reply({ ok: false }, 403);
  const { job } = await req.json().catch(() => ({}));
  const run = job === 'sms' ? sendSms : job === 'cleanup' ? cleanup : null;
  if (!run) return reply({ ok: false }, 400);
  EdgeRuntime.waitUntil(run().catch((e) => console.error(job, e)));
  return reply({ ok: true, started: job }, 202);
});
