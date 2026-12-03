// CSV 읽기 확인 (엑셀이 만드는 따옴표·줄바꿈 모양)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv } from '../src/admin/students.js';

test('CSV: 따옴표 안 쉼표, 따옴표 두 번, CRLF, 빈 줄', () => {
  const text = '이름,학교\r\n"김, 철수","가나""초"\r\n\r\n이영희,다라초';
  assert.deepEqual(parseCsv(text), [['이름', '학교'], ['김, 철수', '가나"초'], ['이영희', '다라초']]);
});
