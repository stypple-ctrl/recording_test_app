// SY-03 AI 분석 계산 부분 (인터넷 없이 돌아감)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readWav, writeWav, splitSamples, mergeAzure, compareToReference, secondCheck, stars, costUsd, weakWords }
  from '../supabase/functions/analyze-submission/logic.js';

// 설정 표(app_settings) 기본값과 같은 값
const S = {
  check_min_words: 3, check_min_completeness: 50,
  star_read3_pron: 85, star_read3_completeness: 90, star_read2_pron: 70,
  star_free3_pron: 80, star_free2_pron: 65, free_short_words: 10,
  claude_usd_in_mtok: 0.1, claude_usd_out_mtok: 0.5, azure_usd_per_hour: 0,
};

test('WAV 쓰고 다시 읽기', () => {
  const s = new Int16Array([0, 100, -100, 32767]);
  assert.deepEqual([...readWav(writeWav(s))], [...s]);
  assert.throws(() => readWav(new Uint8Array(50)), /not_wav/);
});

test('조각내기: 25초 이하로, 조용한 곳에서, 빠짐없이', () => {
  const sec = 16000;
  const s = new Int16Array(70 * sec).fill(1000);
  s.fill(0, 22 * sec, 22 * sec + sec / 5); // 22초쯤 조용한 곳
  const parts = splitSamples(s, 25);
  assert.ok(parts.every((p) => p.length <= 25 * sec));
  assert.equal(parts.reduce((n, p) => n + p.length, 0), s.length);
  assert.ok(Math.abs(parts[0].length / sec - 22.1) < 0.2, `첫 조각 ${parts[0].length / sec}초`);
  assert.equal(splitSamples(new Int16Array(10 * sec)).length, 1);
});

test('Azure 조각 결과 합치기: 길이로 가중 평균, 단어 시간 밀기', () => {
  const m = mergeAzure([
    { sec: 20, nbest: { Display: 'Hello there.', AccuracyScore: 90, FluencyScore: 80, ProsodyScore: 70, PronScore: 80, Words: [{ Word: 'hello', Offset: 0 }] } },
    { sec: 10, nbest: { Display: 'Bye.', AccuracyScore: 60, FluencyScore: 50, ProsodyScore: 40, PronScore: 50, Words: [{ Word: 'bye', Offset: 1e7 }] } },
    { sec: 5, nbest: null }, // 말 없는 조각은 점수에서 빠짐
  ]);
  assert.equal(m.transcript, 'Hello there. Bye.');
  assert.equal(m.accuracy, 80);
  assert.equal(m.pron_score, 70);
  assert.equal(m.words[1].Offset, 21e7);
});

test('따라 읽기(본문 함께 보냄): 조각마다 붙는 "안 읽은 나머지 본문"은 빠뜨림·점수에서 빠짐', () => {
  const w = (Word, AccuracyScore, ErrorType = 'None') => ({ Word, AccuracyScore, ErrorType, Offset: 0 });
  const ref = 'She grows cucumbers. I love my year.';
  // 2026-12-05 실제 Azure 모양: 앞 조각은 뒷문장을, 뒤 조각은 앞문장을 Omission(0점)으로 붙이고 정확도·발음 종합을 깎음
  const m = mergeAzure([
    { sec: 20, nbest: { Display: 'She grows cucumbers.', AccuracyScore: 45, FluencyScore: 90, ProsodyScore: 80, PronScore: 60,
      Words: [w('she', 90), w('grows', 80), w('cucumbers', 70, 'Mispronunciation'), w('I', 0, 'Omission'), w('love', 0, 'Omission'), w('my', 0, 'Omission'), w('year', 0, 'Omission')] } },
    { sec: 10, nbest: { Display: 'I love my year.', AccuracyScore: 50, FluencyScore: 100, ProsodyScore: 90, PronScore: 55,
      Words: [w('She', 0, 'Omission'), w('grows', 0, 'Omission'), w('cucumbers', 0, 'Omission'), w('i', 100), w('love', 100), w('my', 100), w('year', 100)] } },
  ], { scripted: true });
  assert.equal(m.words.length, 7);
  assert.equal(m.accuracy, 86.7); // (80×20 + 100×10) / 30
  assert.equal(m.pron_score, 86); // 앞 조각 80×0.6+(80+90)×0.2=82, 뒤 조각 100 → (82×20+100×10)/30
  const cmp = compareToReference(ref, m.words.map((x) => x.Word));
  assert.deepEqual([cmp.completeness, cmp.omitted, cmp.inserted], [100, [], []]);
  // 기준 문장 없이(자유 말하기) 합칠 때는 Azure 점수 그대로
  assert.equal(mergeAzure([{ sec: 1, nbest: { AccuracyScore: 45, PronScore: 60, Words: [] } }]).accuracy, 45);
});

test('기준 문장 비교: 빠뜨림·추가·완성도', () => {
  const r = compareToReference('I think the weather is nice.', ['i', 'think', 'they', 'weather', 'is', 'very', 'nice']);
  assert.deepEqual(r.omitted, ['the']);
  assert.deepEqual(r.inserted, ['they', 'very']);
  assert.equal(r.completeness, 83.3);
  assert.equal(compareToReference('Hello', []).completeness, 0);
});

test('2차 점검: 단어 3개 미만, 따라 읽기 완성도 50 미만', () => {
  assert.equal(secondCheck({ type: 'free_talk', wordCount: 2 }, S), 'too_few_words');
  assert.equal(secondCheck({ type: 'reading', wordCount: 10, completeness: 40 }, S), 'low_completeness');
  assert.equal(secondCheck({ type: 'reading', wordCount: 10, completeness: 60 }, S), null);
  assert.equal(secondCheck({ type: 'free_talk', wordCount: 10, completeness: null }, S), null);
});

test('별점 (PRD 6-3)', () => {
  assert.equal(stars({ type: 'reading', pron: 86, completeness: 95 }, S), 3);
  assert.equal(stars({ type: 'reading', pron: 86, completeness: 80 }, S), 2);
  assert.equal(stars({ type: 'reading', pron: 69, completeness: 100 }, S), 1);
  assert.equal(stars({ type: 'free_talk', pron: 85, answered: true, wordCount: 20 }, S), 3);
  assert.equal(stars({ type: 'free_talk', pron: 85, answered: false, wordCount: 20 }, S), 2);
  assert.equal(stars({ type: 'free_talk', pron: 85, answered: true, wordCount: 4 }, S), 2);
  assert.equal(stars({ type: 'free_talk', pron: 60, answered: true, wordCount: 20 }, S), 1);
  assert.equal(stars({ type: 'reading', pron: null }, S), 1);
  assert.equal(stars({ type: 'reading', pron: 92, completeness: 0, check: 'low_completeness' }, S), 1, '확인 필요면 ★');
});

test('약한 단어, 비용', () => {
  assert.deepEqual(weakWords([{ Word: 'a', AccuracyScore: 90 }, { Word: 'b', AccuracyScore: 40 }, { Word: 'c', AccuracyScore: 20 }]),
    [{ word: 'c', score: 20 }, { word: 'b', score: 40 }]);
  assert.equal(costUsd({ inTok: 1000, outTok: 200, audioSec: 60 }, S), 0.0002);
});

// ── M4 / TC-05 색깔 막대 ──
import { wavLevels, barSegments, spotChecks } from '../src/teacher/bar.js';
import { writeWav as wavBytes } from '../supabase/functions/analyze-submission/logic.js';

test('색깔 막대: 알아들은 말 / 못 알아들은 소리 / 무음, 무작위 확인 3곳', () => {
  const s = new Int16Array(16000 * 3); // 3초: 0~1초 말, 1~2초 소리(못 알아들음), 2~3초 무음
  s.fill(8000, 0, 32000);
  const b = wavBytes(s);
  const lv = wavLevels(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  assert.equal(lv.length, 30);
  const segs = barSegments(lv, [{ offset: 0, duration: 1e7 }]);
  assert.deepEqual(segs.map((x) => [x.kind, x.start, x.end]), [['speech', 0, 1], ['unknown', 1, 2], ['silence', 2, 3]]);
  const spots = spotChecks(60, () => 0.5);
  assert.equal(spots.length, 3);
  assert.ok(spots.every((x, i) => x >= i * 20 && x + 10 <= (i + 1) * 20 + 0.01));
  assert.deepEqual(spotChecks(8), [0]);
});
