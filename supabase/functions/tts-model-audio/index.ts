// TC-02 원어민 자동 예시 음성. 선생님이 숙제를 저장하면 부름: { assignment_id } → { ok, made?, skipped? }
// - 부른 사람이 이 숙제를 고칠 수 있는지(원장 또는 그 반 선생님)는 그 사람 로그인으로 숙제 표를 고쳐 보며 확인(RLS 그대로).
// - 선생님이 직접 녹음한 예시가 있으면 손대지 않음. 따라 읽기가 아니거나 문장이 없으면 자동 음성을 지움.
// - Azure 키(AZURE_SPEECH_KEY, AZURE_SPEECH_REGION)는 이 서버 환경변수에만. 목소리는 AZURE_TTS_VOICE(기본 en-US-JennyNeural).
const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const AZ_KEY = Deno.env.get('AZURE_SPEECH_KEY');
const AZ_REGION = Deno.env.get('AZURE_SPEECH_REGION');
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const VOICE = Deno.env.get('AZURE_TTS_VOICE') || 'en-US-JennyNeural'; // 비어 있어도 기본 목소리
const svc = { apikey: KEY, Authorization: `Bearer ${KEY}` };
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const xml = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]!));

type Hw = { id: string; type: string; reference_text: string | null; model_audio_path: string | null; model_audio_tts: boolean };

async function patch(id: string, body: Record<string, unknown>) {
  const res = await fetch(`${URL_}/rest/v1/assignments?id=eq.${id}`, {
    method: 'PATCH', headers: { ...svc, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`patch ${res.status}`);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return reply('ok');
  try {
    const { assignment_id: id } = await req.json().catch(() => ({}));
    if (!/^[0-9a-f-]{36}$/.test(String(id))) return reply({ ok: false, reason: 'bad_request' }, 400);

    // 고칠 권한 확인: 부른 사람 로그인으로 can_edit_assignment (원장 또는 그 반 선생님만 true)
    const can = await fetch(`${URL_}/rest/v1/rpc/can_edit_assignment`, {
      method: 'POST',
      headers: { apikey: ANON, Authorization: req.headers.get('Authorization') ?? '', 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_id: id }),
    });
    if (!can.ok || (await can.json()) !== true) return reply({ ok: false, reason: 'forbidden' }, 403);
    const res = await fetch(`${URL_}/rest/v1/assignments?id=eq.${id}&select=id,type,reference_text,model_audio_path,model_audio_tts`, { headers: svc });
    const [hw]: Hw[] = res.ok ? await res.json() : [];
    if (!hw) return reply({ ok: false, reason: 'forbidden' }, 403);

    if (hw.model_audio_path && !hw.model_audio_tts) return reply({ ok: true, skipped: 'teacher_audio' });
    // 파일 이름은 표에 적힌 값을 믿지 않고 항상 {숙제id}.wav (표 값을 쓰면 다른 파일을 지울 수 있음)
    const path = `${id}.wav`;
    const text = hw.type === 'reading' ? (hw.reference_text ?? '').trim() : '';
    if (!text) { // 자동 음성이 필요 없어짐 → 있던 자동 음성 지움
      if (hw.model_audio_tts) {
        await fetch(`${URL_}/storage/v1/object/model-audio/${path}`, { method: 'DELETE', headers: svc });
        await patch(id, { model_audio_path: null, model_audio_tts: false });
      }
      return reply({ ok: true, skipped: 'no_text' });
    }
    if (!AZ_KEY || !AZ_REGION) return reply({ ok: false, reason: 'not_configured' }, 503);

    const ssml = `<speak version='1.0' xml:lang='en-US'><voice name='${xml(VOICE)}'>${xml(text)}</voice></speak>`;
    const tts = await fetch(`https://${AZ_REGION}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': AZ_KEY,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'riff-24khz-16bit-mono-pcm',
        'User-Agent': 'speaking-box',
      },
      body: ssml,
    });
    if (!tts.ok) { console.error('azure tts', tts.status); return reply({ ok: false, reason: 'tts_failed' }, 502); }
    const wav = await tts.arrayBuffer();

    const up =await fetch(`${URL_}/storage/v1/object/model-audio/${path}`, {
      method: 'POST', headers: { ...svc, 'Content-Type': 'audio/wav', 'x-upsert': 'true' }, body: wav,
    });
    if (!up.ok) { console.error('upload', up.status); return reply({ ok: false, reason: 'upload_failed' }, 502); }
    await patch(id, { model_audio_path: path, model_audio_tts: true });
    return reply({ ok: true, made: true });
  } catch (e) {
    console.error(e);
    return reply({ ok: false, reason: 'server_error' }, 500);
  }
});
