// 따라 읽기 실시간 자막(노래방 자막)용 Azure 임시 통행증. 로그인한 사람만: {} → { ok, token, region }
// Azure 키는 이 서버에만 두고, 화면에는 10분짜리 통행증만 줌 (키가 화면에 노출되지 않게).
const URL_ = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const AZ_KEY = Deno.env.get('AZURE_SPEECH_KEY');
const AZ_REGION = Deno.env.get('AZURE_SPEECH_REGION');
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return reply('ok');
  // 로그인 확인: 부른 사람 토큰으로 Supabase에 "나 누구?"를 물어봄 (학생 PIN 로그인도 여기 통과)
  const me = await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: ANON, Authorization: req.headers.get('Authorization') ?? '' } });
  if (!me.ok) return reply({ ok: false, reason: 'auth' }, 401);
  if (!AZ_KEY || !AZ_REGION) return reply({ ok: false, reason: 'not_configured' });
  const res = await fetch(`https://${AZ_REGION}.api.cognitive.microsoft.com/sts/v1.0/issueToken`, {
    method: 'POST', headers: { 'Ocp-Apim-Subscription-Key': AZ_KEY, 'Content-Length': '0' },
  });
  if (!res.ok) return reply({ ok: false, reason: 'azure' });
  return reply({ ok: true, token: await res.text(), region: AZ_REGION });
});
