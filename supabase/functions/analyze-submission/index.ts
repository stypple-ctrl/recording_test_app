// SY-03 AI 분석. DB가 부름(제출 직후, 1분마다 재시도, [다시 분석]): { job_id } + x-job-secret 머리말
// 녹음 → Azure 발음 평가(25초 조각) → 2차 점검 → Claude 피드백 초안 → 저장. 실패하면 DB가 1분·5분 뒤 다시 부름.
// 키는 이 서버 환경변수에만: AZURE_SPEECH_KEY, AZURE_SPEECH_REGION, ANTHROPIC_API_KEY, CLAUDE_MODEL, JOB_SECRET
import { readWav, writeWav, splitSamples, mergeAzure, compareToReference, weakWords, secondCheck, stars, costUsd } from './logic.js';
import { VERSION, SYSTEM, SCHEMA, userMessage } from './prompt_v1.js';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const env = (k: string) => Deno.env.get(k) ?? '';
const svc = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

class Busy extends Error {} // 429: 횟수 안 세고 잠시 뒤 다시
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

async function rpc(name: string, args: unknown) {
  const res = await fetch(`${URL_}/rest/v1/rpc/${name}`, { method: 'POST', headers: svc, body: JSON.stringify(args) });
  if (!res.ok) throw new Error(`${name} ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

// 무료 요금제는 동시에 여러 건이면 429 → 3·6·12초 기다렸다 다시, 그래도면 DB 재시도로
async function azure(wav: Uint8Array<ArrayBuffer>, ref: string | null): Promise<Record<string, unknown> | null> {
  for (const wait of [3000, 6000, 12000]) {
    try { return await azureOnce(wav, ref); } catch (e) {
      if (!(e instanceof Busy)) throw e;
      await new Promise((ok) => setTimeout(ok, wait + Math.random() * 2000));
    }
  }
  return azureOnce(wav, ref);
}

// ref: 따라 읽기 본문. 주면 Azure가 그 문장을 기대하고 들어서 비슷한 소리를 엉뚱한 말로 받아 적지 않음
// (기준 문장 없이 받아 적으면 cucumbers → cooking burgers, of my year → over my ear 처럼 틀림, 2026-12-05 확인)
async function azureOnce(wav: Uint8Array<ArrayBuffer>, ref: string | null) {
  const opts = { GradingSystem: 'HundredMark', Granularity: 'Word', Dimension: 'Comprehensive', EnableProsodyAssessment: 'True' };
  const pa = btoa(unescape(encodeURIComponent(JSON.stringify(ref ? { ...opts, ReferenceText: ref, EnableMiscue: true } : opts))));
  const res = await fetch(`https://${env('AZURE_SPEECH_REGION')}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=en-US&format=detailed`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': env('AZURE_SPEECH_KEY'),
      'Content-Type': 'audio/wav; codecs=audio/pcm; samplerate=16000',
      Accept: 'application/json',
      'Pronunciation-Assessment': pa,
    },
    body: wav,
    signal: AbortSignal.timeout(60_000),
  });
  if (res.status === 429) throw new Busy('azure_busy');
  if (!res.ok) throw new Error(`azure ${res.status}`);
  const d = await res.json();
  if (d.RecognitionStatus === 'Success') return d.NBest?.[0] ?? null;
  if (['NoMatch', 'InitialSilenceTimeout', 'BabbleTimeout'].includes(d.RecognitionStatus)) return null; // 말이 없음
  throw new Error(`azure ${d.RecognitionStatus}`);
}

async function claude(text: string) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env('ANTHROPIC_API_KEY'), 'anthropic-version': '2026-10-21', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: env('CLAUDE_MODEL'), // 모델 이름은 설정(서버 환경변수)에서
      max_tokens: 2000,
      thinking: { type: 'disabled' },
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      system: SYSTEM,
      messages: [{ role: 'user', content: text }],
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (res.status === 429 || res.status === 529) throw new Busy('claude_busy');
  if (!res.ok) throw new Error(`claude ${res.status}`);
  const d = await res.json();
  if (d.stop_reason !== 'end_turn') throw new Error(`claude ${d.stop_reason}`);
  return { draft: JSON.parse(d.content.find((c: { type: string }) => c.type === 'text').text), usage: d.usage };
}

Deno.serve(async (req) => {
  const secret = env('JOB_SECRET');
  if (!secret || req.headers.get('x-job-secret') !== secret) return reply({ ok: false }, 403);
  const { job_id } = await req.json().catch(() => ({}));
  if (!/^[0-9a-f-]{36}$/.test(String(job_id))) return reply({ ok: false }, 400);

  const job = await rpc('claim_analysis_job', { p_job: job_id }).catch((e) => { console.error(e); return null; });
  if (!job) return reply({ ok: true, skipped: true }); // 이미 누가 하는 중이거나, 할 때가 아니거나, 하루 한도
  // 부른 쪽(DB)은 몇 초만 기다림 → 바로 답하고 분석은 뒤에서 계속
  EdgeRuntime.waitUntil(analyze(job_id, job));
  return reply({ ok: true, started: true }, 202);
});

// deno-lint-ignore no-explicit-any
async function analyze(job_id: string, job: any) {
  const t0 = Date.now();
  try {
    const s = job.settings;
    const file = await fetch(`${URL_}/storage/v1/object/recordings/${job.audio_path}`, { headers: svc });
    if (!file.ok) throw new Error(`audio ${file.status}`);
    const samples = readWav(new Uint8Array(await file.arrayBuffer()));
    const audioSec = samples.length / 16000;

    const scripted = job.type === 'reading' && !!job.reference_text?.trim();
    const parts = [];
    for (const p of splitSamples(samples, s.azure_chunk_sec)) parts.push({ sec: p.length / 16000, nbest: await azure(writeWav(p), scripted ? job.reference_text : null) });
    const m = mergeAzure(parts, { scripted });
    const wordCount = m.words.length;
    const cmp = job.type === 'reading'
      ? compareToReference(job.reference_text, m.words.map((w: { Word: string }) => w.Word))
      : { completeness: null, omitted: [], inserted: [] };
    let check = secondCheck({ type: job.type, wordCount, completeness: cmp.completeness }, s);
    const weak = weakWords(m.words);

    // 말이 거의 없으면 Claude는 안 부름 (돈 아낌) → 선생님이 듣고 직접 씀
    let draft = null, usage = { input_tokens: 0, output_tokens: 0 };
    if (check !== 'too_few_words') {
      ({ draft, usage } = await claude(userMessage({ ...job, scores: m, completeness: cmp.completeness, omitted: cmp.omitted, inserted: cmp.inserted, weak, transcript: m.transcript })));
      draft.improvements = draft.improvements.slice(0, 2);
      draft.practice_words = draft.practice_words.slice(0, 5);
    }
    // 내가 정한 것: 자유 말하기에서 AI가 "질문에 안 맞는 대답"이라 하면 확인 필요 (딴 얘기·한국어·질문만 따라 말함)
    if (!check && job.type === 'free_talk' && draft?.answered_question === false) check = 'off_topic';
    const star = stars({ type: job.type, pron: m.pron_score, completeness: cmp.completeness, answered: draft?.answered_question, wordCount, check }, s);

    await rpc('finish_analysis_job', {
      p_job: job_id,
      p_analysis: {
        mode: scripted ? 'scripted' : 'unscripted',
        accuracy: m.accuracy, fluency: m.fluency, prosody: m.prosody, pron_score: m.pron_score, completeness: cmp.completeness,
        transcript: m.transcript,
        word_details: {
          words: m.words.map((w: Record<string, unknown>) => ({ word: w.Word, offset: w.Offset, duration: w.Duration, accuracy: w.AccuracyScore, error: w.ErrorType })),
          omitted: cmp.omitted, inserted: cmp.inserted, weak,
        },
        raw: { chunks: parts.length, audio_sec: audioSec, ms: Date.now() - t0, model: draft ? env('CLAUDE_MODEL') : null, usage },
        cost_estimate: costUsd({ inTok: usage.input_tokens, outTok: usage.output_tokens, audioSec }, s),
      },
      p_draft: draft ? { ...draft, stars: star } : null,
      p_prompt_version: draft ? VERSION : null,
      p_stars: star,
      p_check: check,
    });
  } catch (e) {
    console.error('analyze', job_id, e);
    await rpc('fail_analysis_job', { p_job: job_id, p_error: String((e as Error).message ?? e).slice(0, 300), p_busy: e instanceof Busy })
      .catch((e2) => console.error('fail_analysis_job', e2));
  }
}
