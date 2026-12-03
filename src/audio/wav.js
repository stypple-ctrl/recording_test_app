// SY-01 오디오 표준화: 어떤 녹음·파일이든 16kHz 모노 16비트 WAV로 바꿈 (분석 엔진 입력 통일)
export const RATE = 16000;

// 16kHz 모노로 다시 그리기. 결과: Float32Array 샘플
export async function decodeMono16k(blob) {
  const buf = await blob.arrayBuffer();
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  let decoded;
  try {
    decoded = await new Promise((ok, fail) => ctx.decodeAudioData(buf, ok, fail)); // 옛 Safari는 콜백 방식만
  } finally {
    ctx.close?.();
  }
  const length = Math.max(1, Math.ceil(decoded.duration * RATE));
  const off = new OfflineAudioContext(1, length, RATE); // 채널 1개로 그리면 여러 채널이 자동으로 섞임
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  return (await off.startRendering()).getChannelData(0);
}

// Float32 샘플 → WAV 파일
export function encodeWav(samples, rate = RATE) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const str = (o, s) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  str(36, 'data'); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([view], { type: 'audio/wav' });
}

// 한 번에: 원본(여러 개면 이어 붙임 — 끊겼다 이어 녹음한 경우) → { wav, duration }
export async function toWav16k(...blobs) {
  const parts = [];
  for (const b of blobs) parts.push(await decodeMono16k(b));
  const samples = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { samples.set(p, at); at += p.length; }
  return { wav: encodeWav(samples), duration: samples.length / RATE, samples };
}

// SY-02 음량 점검: 전체 평균 음량(RMS)과 "조용한" 0.05초 구간의 비율. 기준값은 app_settings 표에서 받음
export function loudness(samples, silenceRms, rate = RATE) {
  const win = Math.round(rate * 0.05);
  let total = 0; let quiet = 0; let windows = 0;
  for (let i = 0; i < samples.length; i += win) {
    const end = Math.min(i + win, samples.length);
    let sum = 0;
    for (let j = i; j < end; j++) sum += samples[j] * samples[j];
    total += sum;
    windows++;
    if (Math.sqrt(sum / (end - i)) < silenceRms) quiet++;
  }
  return {
    rms: samples.length ? Math.sqrt(total / samples.length) : 0,
    silentRatio: windows ? quiet / windows : 1,
  };
}
