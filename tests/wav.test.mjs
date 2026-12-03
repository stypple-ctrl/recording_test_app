// SY-01: WAV 머리말이 16kHz 모노 16비트로 맞게 쓰이는지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeWav, loudness } from '../src/audio/wav.js';

test('WAV: 16kHz 모노 16비트, 길이와 값 범위', async () => {
  const samples = new Float32Array([0, 0.5, -1, 2]); // 2는 1로 잘려야 함
  const v = new DataView(await encodeWav(samples).arrayBuffer());
  const s = (o, n) => String.fromCharCode(...new Uint8Array(v.buffer, o, n));
  assert.equal(s(0, 4) + s(8, 4), 'RIFFWAVE');
  assert.deepEqual([v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true)], [1, 16000, 16]);
  assert.equal(v.getUint32(40, true), 8);
  assert.deepEqual([1, 2, 3].map((i) => v.getInt16(44 + i * 2, true)), [16383, -32768, 32767]);
});

test('음량 점검: 조용한 구간 비율과 평균 음량', () => {
  const rate = 16000;
  const samples = new Float32Array(rate); // 1초: 앞 0.25초만 소리(0.5), 나머지 무음
  for (let i = 0; i < rate / 4; i++) samples[i] = i % 2 ? 0.5 : -0.5;
  const r = loudness(samples, 0.01, rate);
  assert.equal(r.silentRatio, 0.75); // 0.05초 구간 20개 중 15개가 조용함
  assert.ok(Math.abs(r.rms - 0.25) < 1e-6); // sqrt(0.25 × 0.25)
  assert.equal(loudness(new Float32Array(0), 0.01).silentRatio, 1);
});
