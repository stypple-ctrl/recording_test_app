// SY-03 AI 분석의 계산 부분 (서버·자동 테스트 공용, Deno·Node 둘 다에서 돌아감)
// 녹음 조각내기, Azure 결과 합치기, 기준 문장 비교, 별점, 2차 점검, 비용

const RATE = 16000;

// 16kHz 모노 16비트 WAV → 샘플(Int16Array). 'data' 덩어리를 찾아 읽음
export function readWav(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o) => String.fromCharCode(...bytes.subarray(o, o + 4));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not_wav');
  let o = 12;
  while (o + 8 <= bytes.length) {
    const size = v.getUint32(o + 4, true);
    if (tag(o) === 'data') {
      const len = Math.min(size, bytes.length - o - 8) >> 1;
      return new Int16Array(bytes.slice(o + 8, o + 8 + len * 2).buffer);
    }
    o += 8 + size + (size & 1);
  }
  throw new Error('not_wav');
}

export function writeWav(samples) {
  const out = new Uint8Array(44 + samples.length * 2);
  const v = new DataView(out.buffer);
  const str = (o, s) => [...s].forEach((c, i) => (out[o + i] = c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  out.set(new Uint8Array(samples.buffer, samples.byteOffset, samples.length * 2), 44);
  return out;
}

// Azure 발음 평가(REST)는 30초 넘는 뒷부분을 버림(2026-12-04 실제 확인) → maxSec 이하 조각으로.
// 자르는 곳: 조각 끝 5초 안에서 가장 조용한 0.1초 (말 중간에 안 자르게)
export function splitSamples(samples, maxSec = 25) {
  const max = maxSec * RATE, win = RATE / 10, look = 5 * RATE;
  const parts = [];
  let start = 0;
  while (samples.length - start > max) {
    let best = start + max, bestE = Infinity;
    for (let w = start + max - look; w + win <= start + max; w += win) {
      let e = 0;
      for (let i = w; i < w + win; i++) e += samples[i] * samples[i];
      if (e < bestE) { bestE = e; best = w + win / 2; }
    }
    parts.push(samples.subarray(start, best));
    start = best;
  }
  parts.push(samples.subarray(start));
  return parts;
}

const AZ_TICK = 1e7; // Azure 시간 단위: 100나노초

// 따라 읽기는 조각마다 본문 전체를 기준 문장으로 줌(scripted). 그 조각에서 안 읽은 나머지 본문은 Azure가
// "Omission"으로 붙이고 조각 정확도·발음 종합에 섞음 → 그 단어는 버리고, 정확도는 읽은 단어 평균으로,
// 발음 종합은 기준 문장 없을 때와 같은 식(가장 낮은 점수 60% + 나머지 20%씩, 2026-12-05 Azure 값으로 확인)으로 다시 셈.
// 빠뜨린 단어는 조각들을 합친 뒤 compareToReference가 셈.
function scriptedChunk(nbest) {
  const said = (nbest.Words ?? []).filter((w) => w.ErrorType !== 'Omission');
  if (!said.length) return null;
  const acc = said.reduce((s, w) => s + (w.AccuracyScore ?? 0), 0) / said.length;
  const [lo, ...rest] = [acc, nbest.FluencyScore ?? 0, nbest.ProsodyScore ?? 0].sort((a, b) => a - b);
  return { ...nbest, Words: said, AccuracyScore: acc, PronScore: lo * 0.6 + (rest[0] + rest[1]) * 0.2 };
}

// 조각별 Azure 결과(NBest[0]) → 하나로. 점수는 조각 길이로 가중 평균, 단어 시간은 앞 조각 길이만큼 밀어 줌
export function mergeAzure(parts, { scripted = false } = {}) {
  const words = [], texts = [];
  const sum = { AccuracyScore: 0, FluencyScore: 0, ProsodyScore: 0, PronScore: 0 };
  let total = 0, offset = 0;
  for (const part of parts) {
    const nbest = part.nbest && scripted ? scriptedChunk(part.nbest) : part.nbest;
    const { sec } = part;
    if (nbest) {
      texts.push(nbest.Display ?? '');
      for (const k of Object.keys(sum)) sum[k] += (nbest[k] ?? 0) * sec;
      total += sec;
      for (const w of nbest.Words ?? []) words.push({ ...w, Offset: (w.Offset ?? 0) + offset * AZ_TICK });
    }
    offset += sec;
  }
  const avg = (k) => (total ? Math.round((sum[k] / total) * 10) / 10 : null);
  return {
    transcript: texts.filter(Boolean).join(' '),
    accuracy: avg('AccuracyScore'), fluency: avg('FluencyScore'),
    prosody: avg('ProsodyScore'), pron_score: avg('PronScore'),
    words,
  };
}

const norm = (s) => (s ?? '').toLowerCase().replace(/[’']/g, "'").match(/[a-z0-9']+/g) ?? [];

// 기준 문장 ↔ 인식된 단어 비교 (가장 긴 공통 부분). 조각마다 본문 전체를 주므로 빠뜨림은 조각을 합친 뒤 여기서 셈.
export function compareToReference(reference, spokenWords) {
  const ref = norm(reference), said = spokenWords.flatMap(norm);
  const n = ref.length, m = said.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      L[i][j] = ref[i] === said[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const omitted = [], inserted = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && ref[i] === said[j]) { i++; j++; }
    else if (j < m && (i === n || L[i][j + 1] >= L[i + 1][j])) inserted.push(said[j++]);
    else omitted.push(ref[i++]);
  }
  const completeness = n ? Math.round((L[0][0] / n) * 1000) / 10 : null;
  return { completeness, omitted, inserted };
}

// 발음이 약한 단어 (점수 낮은 순)
export function weakWords(words, below = 60, limit = 8) {
  return words.filter((w) => (w.AccuracyScore ?? 100) < below)
    .sort((a, b) => a.AccuracyScore - b.AccuracyScore).slice(0, limit)
    .map((w) => ({ word: w.Word, score: w.AccuracyScore }));
}

// 2차 점검 (PRD 6-1 ④): 이유를 돌려주고, 괜찮으면 null
export function secondCheck({ type, wordCount, completeness }, s) {
  if (wordCount < s.check_min_words) return 'too_few_words';
  if (type === 'reading' && completeness != null && completeness < s.check_min_completeness) return 'low_completeness';
  return null;
}

// 별점 (PRD 6-3) — 내가 정한 것: 확인 필요면 ★. 자유 말하기의 "질문에 맞게 대답함"은 Claude가 판단(answered_question)
export function stars({ type, pron, completeness, answered, wordCount, check }, s) {
  if (pron == null || check) return 1; // 확인 필요(딴 얘기·다른 문장·거의 안 말함)는 ★ 하나
  if (type === 'reading') {
    if (pron >= s.star_read3_pron && (completeness ?? 0) >= s.star_read3_completeness) return 3;
    return pron >= s.star_read2_pron ? 2 : 1;
  }
  const short = wordCount < s.free_short_words;
  if (pron >= s.star_free3_pron && answered && !short) return 3;
  return pron >= s.star_free2_pron ? 2 : 1;
}

// 비용(달러): Claude 토큰 + Azure 음성 시간
export function costUsd({ inTok = 0, outTok = 0, audioSec = 0 }, s) {
  const usd = (inTok * s.claude_usd_in_mtok + outTok * s.claude_usd_out_mtok) / 1e6
    + (audioSec / 3600) * s.azure_usd_per_hour;
  return Math.round(usd * 1e6) / 1e6;
}
