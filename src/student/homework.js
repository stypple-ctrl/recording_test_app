// S2 내 숙제(ST-02), S3 숙제 보기(ST-03)와 예시 듣기(ST-04), S4 제출 완료·내 제출·다시 제출(ST-10~12)
import t from '../i18n/ko.js';
import { h, fill } from '../ui.js';
import { db, rpc, signedUrl } from '../api.js';
import { when } from '../format.js';
import { recordPanel } from './record.js';

const S = t.st;

// 학생에게 보이는 상태 배지
export function badge(hw) {
  if (!hw.latest_status) return hw.block_reason === 'deadline_passed' ? ['closed', S.badge.closed] : ['todo', S.badge.todo];
  if (hw.latest_status === 'approved') return ['feedback', S.badge.feedback];
  if (hw.latest_status === 'needs_check') return ['check', S.badge.check];
  return ['done', hw.latest_is_late ? S.badge.late : S.badge.done];
}

// 마감까지 남은 날: "D-3", "오늘 마감 21:00", "지각 제출 가능 · 12/9(화) 21:00까지", "마감됨"
export function dueLabel(hw, now = new Date()) {
  const due = new Date(hw.due_at);
  if (now <= due) {
    const day = (d) => Math.floor((d - d.getTimezoneOffset() * 60e3) / 86400e3);
    const n = day(due) - day(now);
    return n === 0 ? S.dueToday(when(hw.due_at).split(' ')[1]) : S.dday(n);
  }
  return now <= new Date(hw.late_until) ? S.lateOk(when(hw.late_until)) : S.closed;
}

const todo = (hw) => !hw.latest_status && !hw.block_reason;

export async function showHomeworkList(root, session, onLogout) {
  const body = h('div', { className: 'admin-body' });
  fill(root,
    h('header', { className: 'bar' }, h('strong', { textContent: t.hello(session.name ?? '') }),
      h('button', { className: 'link', textContent: t.logout, onclick: onLogout })),
    body);
  fill(body, h('p', { className: 'muted', textContent: t.loading }));
  const r = await rpc('my_homework', {});
  if (!r.ok) return fill(body, h('p', { className: 'error', textContent: r.error === 'network' ? t.err.network : t.err.server_error }),
    h('button', { className: 'small-btn', textContent: S.retry, onclick: () => showHomeworkList(root, session, onLogout) }));
  const list = [...r.data.filter(todo), ...r.data.filter((x) => !todo(x)).reverse()]; // 낼 숙제 먼저(마감 빠른 순), 나머지는 최근 것부터
  fill(body,
    h('h1', { textContent: S.listTitle }),
    list.length ? null : h('p', { className: 'muted', textContent: S.empty }),
    h('ul', { className: 'rows' }, ...list.map((hw) => {
      const [kind, label] = badge(hw);
      return h('li', {}, h('button', { className: `hw-card ${kind}`, onclick: () => showHomework(root, hw, () => showHomeworkList(root, session, onLogout)) },
        h('span', { className: `badge b-${kind}`, textContent: label }),
        h('strong', { textContent: hw.title }),
        h('span', { className: 'muted', textContent: `${t.hw.types[hw.type]} · ${dueLabel(hw)}` })));
    })));
}

// done: 방금 낸 제출(있으면 맨 위에 "제출 완료 · 시각")
export async function showHomework(root, hw, back, done = null) {
  const [, label] = badge(hw);
  const free = hw.type === 'free_talk';
  const model = hw.model_audio_path ? await signedUrl('model-audio', hw.model_audio_path) : null;
  let player = null;
  if (model) {
    const audio = h('audio', { controls: true, src: model, preload: 'metadata' });
    const speed = h('button', { className: 'small-btn', type: 'button', textContent: S.slow });
    speed.onclick = () => {
      audio.playbackRate = audio.playbackRate === 1 ? 0.75 : 1;
      speed.textContent = audio.playbackRate === 1 ? S.slow : S.normal;
    };
    player = h('section', { className: 'panel' }, h('h2', { textContent: S.model }), audio, speed);
  }
  const blocked = hw.block_reason ? h('p', { className: 'error', textContent: S.block[hw.block_reason] }) : null;

  // ST-11 내 제출: 회차별 다시 듣기 (최신이 위, "최종" 표시)
  const subs = hw.latest_status
    ? await db(`submissions?select=attempt_no,audio_path,submitted_at,is_latest&assignment_id=eq.${hw.id}&order=attempt_no.desc`)
    : { data: [] };
  const urls = await Promise.all((subs.data ?? []).map((x) => signedUrl('recordings', x.audio_path)));
  const mine = subs.data?.length ? h('section', { className: 'panel' }, h('h2', { textContent: S.mine }),
    ...subs.data.map((x, i) => h('div', { className: 'attempt' },
      h('p', {}, h('strong', { textContent: S.attempt(x.attempt_no) }),
        x.is_latest ? h('span', { className: 'badge', textContent: S.final }) : null,
        h('span', { className: 'muted', textContent: ` ${when(x.submitted_at)}` })),
      urls[i] ? h('audio', { controls: true, src: urls[i], preload: 'none' }) : h('p', { className: 'muted', textContent: S.noAudio })))) : null;

  // ST-10 제출 직후 확인
  const banner = done ? h('div', { className: 'done-banner', role: 'status' },
    h('strong', { textContent: S.done(when(done.submitted_at)) }),
    done.is_late ? h('p', { textContent: S.doneLate }) : null,
    done.status === 'needs_check' ? h('p', { textContent: S.doneCheck }) : null) : null;
  const afterSubmit = async (row) => {
    const r = await rpc('my_homework', {});
    const fresh = (r.ok && r.data.find((x) => x.id === hw.id)) || hw;
    await showHomework(root, fresh, back, row);
    window.scrollTo(0, 0);
  };
  fill(root,
    h('button', { className: 'link back', textContent: S.backToList, onclick: back }),
    banner,
    h('h1', { textContent: hw.title }),
    h('p', { className: 'muted', textContent: `${t.hw.types[hw.type]} · ${label} · ${t.hw.due} ${when(hw.due_at)}` }),
    h('section', { className: 'panel script' },
      h('h2', { textContent: free ? S.answerThis : S.readThis }),
      h('p', { className: 'script-text', textContent: free ? hw.prompt_question : hw.reference_text })),
    player,
    mine,
    h('p', { textContent: S.left(hw.attempts_left, hw.max_attempts) }),
    blocked,
    // ST-12 낼 수 있으면(마감·횟수·승인 확인은 서버가 계산한 block_reason) 녹음 칸, 이미 냈으면 [다시 제출] 뒤에
    hw.block_reason ? null : recordPanel(hw, afterSubmit, { closed: !!hw.latest_status }),
  );
}
