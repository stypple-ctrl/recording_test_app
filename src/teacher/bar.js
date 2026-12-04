// TC-05 색깔 막대 (원장님 결정 2026-12-05: 3가지)
// speech = 영어로 알아들은 말, unknown = 소리는 있는데 영어로 못 알아들음(한국어·노래·잡음 의심), silence = 무음
const STEP = 0.1; // 0.1초 단위

// 16kHz 모노 16비트 WAV → 0.1초마다 음량(RMS, 0~1)
export function wavLevels(buf) {
  const v = new DataView(buf);
  let o = 12;
  while (o + 8 <= v.byteLength) {
    const size = v.getUint32(o + 4, true);
    if (String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3)) === 'data') {
      const n = Math.floor(Math.min(size, v.byteLength - o - 8) / 2), per = 16000 * STEP, out = [];
      for (let s = 0; s < n; s += per) {
        let sum = 0, c = 0;
        for (let i = s; i < Math.min(s + per, n); i++, c++) { const x = v.getInt16(o + 8 + i * 2, true) / 32768; sum += x * x; }
        out.push(Math.sqrt(sum / c));
      }
      return out;
    }
    o += 8 + size + (size & 1);
  }
  return [];
}

// 음량 + Azure 단어 시간(100나노초 단위) → [{ kind, start, end }] (초)
export function barSegments(levels, words, silenceRms = 0.01) {
  const spoken = new Uint8Array(levels.length);
  for (const w of words ?? []) {
    const a = Math.floor(w.offset / 1e7 / STEP), b = Math.ceil((w.offset + w.duration) / 1e7 / STEP);
    for (let i = Math.max(0, a); i < Math.min(b, levels.length); i++) spoken[i] = 1;
  }
  const segs = [];
  levels.forEach((lv, i) => {
    const kind = spoken[i] ? 'speech' : lv > silenceRms ? 'unknown' : 'silence';
    const last = segs.at(-1);
    if (last?.kind === kind) last.end = +((i + 1) * STEP).toFixed(1);
    else segs.push({ kind, start: +(i * STEP).toFixed(1), end: +((i + 1) * STEP).toFixed(1) });
  });
  // 0.3초보다 짧은 "못 알아들음"은 단어 사이 숨소리로 보고 앞 구간에 붙임
  return segs.reduce((out, s) => {
    const last = out.at(-1);
    if (last && (last.kind === s.kind || (s.kind === 'unknown' && s.end - s.start < 0.3))) last.end = s.end;
    else out.push({ ...s });
    return out;
  }, []);
}

// 무작위 확인 3곳: 10초씩, 겹치지 않게 앞·가운데·뒤 3등분에서 하나씩
export function spotChecks(sec, rand = Math.random) {
  if (sec <= 10) return [0];
  const third = sec / 3;
  return [0, 1, 2].map((i) => Math.floor(i * third + rand() * Math.max(0, third - 10)));
}
