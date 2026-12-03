// TC-02 원어민 자동 예시 음성. 선생님이 숙제를 저장하면 부름: { assignment_id } → { ok, made?, skipped? }
// - 부른 사람이 이 숙제를 고칠 수 있는지(원장 또는 그 반 선생님)는 can_edit_assignment로 그 사람 로그인으로 확인.
// - 선생님이 직접 녹음한 예시({id}.wav)가 있으면 손대지 않음. 자동 음성은 따로 {id}.tts.wav → 서로 덮어쓰지 않음.
// - 따라 읽기가 아니거나 문장이 없으면 자동 음성을 지움. 문장이 그대로면 다시 만들지 않음.
// - 파일 이름은 표에 적힌 값을 믿지 않고 항상 여기서 정함(표 값을 쓰면 다른 파일을 지울 수 있음).
// - Azure 키(AZURE_SPEECH_KEY, AZURE_SPEECH_REGION)는 이 서버 환경변수에만. 목소리는 AZURE_TTS_VOICE(기본 en-US-JennyNeural).
const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const AZ_KEY = Deno.env.get('AZURE_SPEECH_KEY');
const AZ_REGION = Deno.env.get('AZURE_SPEECH_REGION');
const VOICE = Deno.env.get('AZURE_TTS_VOICE') || 'en-US-JennyNeural'; // 비어 있어도 기본 목소리
const svc = { apikey: KEY, Authorization: `Bearer ${KEY}` };
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
// SSML에 넣을 수 없는 제어 문자(워드·PDF에서 복사한 글)는 빼고, 특수 문자는 바꿔 씀
const xml = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]!));

type Hw = { id: string; type: string; reference_text: string | null; model_audio_path: string | null; model_audio_tts: boolean; model_audio_text: string | null };

// 자동 음성 줄만 고침(그사이 선생님이 직접 녹음을 올렸으면 0줄) → 고친 줄 수
async function patchTts(id: string, body: Record<string, unknown>) {
  const res = await fetch(`${URL_}/rest/v1/assignments?id=eq.${id}&or=(model_audio_path.is.null,model_audio_tts.is.true)`, {
    method: 'PATCH', headers: { ...svc, 'Content-Type': 'application/json', Prefer: 'return=representation' }, body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`patch ${res.status}`);
  return (await res.json()).length as number;
}
const removeTts = (path: string) => fetch(`${URL_}/storage/v1/object/model-audio/${path}`, { method: 'DELETE', headers: svc });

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
    const res = await fetch(`${URL_}/rest/v1/assignments?id=eq.${id}&select=id,type,reference_text,model_audio_path,model_audio_tts,model_audio_text`, { headers: svc });
    const [hw]: Hw[] = res.ok ? await res.json() : [];
    if (!hw) return reply({ ok: false, reason: 'forbidden' }, 403);

    const path = `${id}.tts.wav`;
    if (hw.model_audio_path && !hw.model_audio_tts) { // 선생님 녹음 있음 → 남은 자동 음성 파일만 정리
      await removeTts(path);
      return reply({ ok: true, skipped: 'teacher_audio' });
    }
    const text = hw.type === 'reading' ? (hw.reference_text ?? '').trim() : '';
    if (!text) { // 자동 음성이 필요 없어짐 → 있던 자동 음성 지움
      if (hw.model_audio_tts) {
        await removeTts(path);
        await patchTts(id, { model_audio_path: null, model_audio_tts: false, model_audio_text: null });
      }
      return reply({ ok: true, skipped: 'no_text' });
    }
    if (hw.model_audio_tts && hw.model_audio_path && hw.model_audio_text === text) return reply({ ok: true, skipped: 'same' });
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
    if (!tts.ok) { console.error('azure tts', tts.status); return reply({ ok: false, reason: tts.status === 429 ? 'busy' : 'tts_failed' }, 502); }
    const wav = await tts.arrayBuffer();

    const up = await fetch(`${URL_}/storage/v1/object/model-audio/${path}`, {
      method: 'POST', headers: { ...svc, 'Content-Type': 'audio/wav', 'x-upsert': 'true' }, body: wav,
    });
    if (!up.ok) { console.error('upload', up.status); return reply({ ok: false, reason: 'upload_failed' }, 502); }
    if (!(await patchTts(id, { model_audio_path: path, model_audio_tts: true, model_audio_text: text }))) {
      await removeTts(path); // 만드는 사이 선생님이 직접 녹음을 올림 → 선생님 녹음 유지
      return reply({ ok: true, skipped: 'teacher_audio' });
    }
    return reply({ ok: true, made: true });
  } catch (e) {
    console.error(e);
    return reply({ ok: false, reason: 'server_error' }, 500);
  }
});
