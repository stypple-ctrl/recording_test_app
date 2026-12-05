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

test('자동 멈춤: 기침 한 번엔 안 켜지고, 말한 뒤 조용하면 안내 → 멈춤, 다시 말하면 처음부터', async () => {
  const { autoStopper } = await import('../src/audio/autostop.js');
  const rule = { silence_rms: 0.01, auto_stop_voice_sec: 0.75, auto_stop_silent_sec: 5, auto_stop_grace_sec: 3 };
  const run = (judge, rms, sec) => { let s; for (let t = 0; t < sec; t += 0.25) s = judge(rms, 0.25); return s; };
  let j = autoStopper(rule);
  run(j, 0.1, 0.25); // 기침 한 번(0.25초)
  assert.equal(run(j, 0, 20).state, 'waiting', '말소리가 충분하지 않으면 계속 기다림');
  j = autoStopper(rule);
  run(j, 0.1, 2); // 2초 읽음
  assert.equal(run(j, 0, 4.75).state, 'quiet');
  const w = j(0, 0.25);
  assert.equal(w.state, 'warn'); assert.equal(w.left, 3);
  run(j, 0.1, 0.25); // 다시 말함 → 처음부터
  assert.equal(run(j, 0, 4.75).state, 'quiet');
  const s = run(j, 0, 3.25);
  assert.equal(s.state, 'stop'); assert.equal(s.quiet, 8);
  j = autoStopper(rule);
  run(j, 0.1, 2);
  assert.equal(j(0, 30).state, 'quiet', '화면이 숨겨졌다 돌아와도 한꺼번에 30초로 세지 않음');
});

test('노래방 자막: 들린 말 따라 본문 위치 옮기기', async () => {
  const { follower } = await import('../src/audio/follow.js');
  const f = follower('She grows tomatoes, cucumbers, and beautiful sunflowers.');
  assert.equal(f([]), 0);
  assert.equal(f(['she grows']), 2);
  assert.equal(f(['She grows tomatoes cooking']), 3); // 잘못 들린 말은 건너뜀
  assert.equal(f(['She grows tomatoes cooking burgers and beautiful']), 6); // 못 알아들은 단어 하나는 따라잡음
  assert.equal(f(['She grows']), 6); // 중간 결과가 줄어도 뒤로 안 감
  assert.equal(f(['She grows tomatoes, cucumbers and beautiful sunflowers.']), 7);
});
