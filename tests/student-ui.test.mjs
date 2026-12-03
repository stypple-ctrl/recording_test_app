// 학생 숙제 카드의 배지와 마감 표시
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { badge, dueLabel } from '../src/student/homework.js';

test('배지: 미제출 / 마감 / 제출 완료 / 지각 / 선생님 확인 중 / 피드백 도착', () => {
  const b = (x) => badge(x)[1];
  assert.equal(b({ latest_status: null, block_reason: null }), '미제출');
  assert.equal(b({ latest_status: null, block_reason: 'deadline_passed' }), '마감');
  assert.equal(b({ latest_status: 'analyzing', latest_is_late: false }), '제출 완료');
  assert.equal(b({ latest_status: 'review_ready', latest_is_late: true }), '지각 제출');
  assert.equal(b({ latest_status: 'needs_check' }), '선생님 확인 중');
  assert.equal(b({ latest_status: 'approved' }), '피드백 도착');
});

test('마감 표시: D-day, 오늘 마감, 지각 가능, 마감됨', () => {
  const now = new Date(2026, 11, 3, 10, 0);
  const at = (d, hh) => new Date(2026, 11, d, hh, 0).toISOString();
  assert.equal(dueLabel({ due_at: at(6, 21) }, now), '마감 D-3');
  assert.equal(dueLabel({ due_at: at(3, 21) }, now), '오늘 21:00 마감');
  assert.equal(dueLabel({ due_at: at(4, 0) }, now), '마감 D-1');
  assert.equal(dueLabel({ due_at: at(2, 21), late_until: at(5, 21) }, now), '지각 제출 가능 · 12/5(토) 21:00까지');
  assert.equal(dueLabel({ due_at: at(1, 21), late_until: at(2, 21) }, now), '마감됨');
});
