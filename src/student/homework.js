// S2 내 숙제(ST-02), S3 숙제 보기(ST-03)와 예시 듣기(ST-04), S4 제출 완료·내 제출·다시 제출(ST-10~12), S5 피드백(ST-13)
import t from '../i18n/ko.js';
import { h, fill } from '../ui.js';
import { db, rpc, signedUrl } from '../api.js';
import { when } from '../format.js';
import { recordPanel } from './record.js';
import { mmss } from '../audio/field.js';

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
    ? await db(`submissions?select=id,attempt_no,audio_path,submitted_at,is_latest,duration_sec&assignment_id=eq.${hw.id}&order=attempt_no.desc`)
    : { data: [] };
  // ST-13 선생님이 승인한 피드백 (가장 최근 회차 것)
  const fbs = subs.data?.length ? await rpc('student_feedbacks', {}) : { data: [] };
  const fb = (subs.data ?? []).map((x) => fbs.data?.find((f) => f.submission_id === x.id)).find(Boolean);
  const feedback = fb ? feedbackCard(fb, subs.data.find((x) => x.id === fb.submission_id).attempt_no) : null;
  const urls = await Promise.all((subs.data ?? []).map((x) => signedUrl('recordings', x.audio_path)));
  const mine = subs.data?.length ? h('section', { className: 'panel' }, h('h2', { textContent: S.mine }),
    ...subs.data.map((x, i) => h('div', { className: 'attempt' },
      h('p', {}, h('strong', { textContent: S.attempt(x.attempt_no) }),
        x.is_latest ? h('span', { className: 'badge', textContent: S.final }) : null,
        h('span', { className: 'muted', textContent: ` ${when(x.submitted_at)}` }),
        x.duration_sec ? h('span', { className: 'muted', textContent: ` · ${mmss(Math.round(x.duration_sec))}` }) : null),
      urls[i] ? h('audio', { controls: true, src: urls[i], preload: 'none' }) : h('p', { className: 'muted', textContent: S.noAudio })))) : null;

  // ST-10 제출 직후 확인. 잘 낸 숙제는 축하(색종이), 확인이 필요한 녹음은 차분하게
  const check = done?.status === 'needs_check';
  const banner = done ? h('div', { className: check ? 'done-banner calm' : 'done-banner', role: 'status' },
    check ? null : h('strong', { className: 'cheer', textContent: S.cheer }),
    h(check ? 'strong' : 'p', { textContent: S.done(when(done.submitted_at)) }),
    h('p', { textContent: check ? S.doneCheck : S.cheerNote }),
    done.is_late ? h('p', { textContent: S.doneLate }) : null) : null;
  const afterSubmit = async (row) => {
    const r = await rpc('my_homework', {});
    const fresh = (r.ok && r.data.find((x) => x.id === hw.id)) || hw;
    await showHomework(root, fresh, back, row);
    window.scrollTo(0, 0);
  };
  fill(root,
    done && !check ? confetti() : null,
    h('button', { className: 'link back', textContent: S.backToList, onclick: back }),
    banner,
    h('h1', { textContent: hw.title }),
    h('p', { className: 'muted', textContent: `${t.hw.types[hw.type]} · ${label} · ${t.hw.due} ${when(hw.due_at)}` }),
    feedback,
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

// S5 피드백: 별점, 칭찬, 고칠 점, 연습 단어, (자유 말하기) 내용·더 좋은 표현
function feedbackCard(fb, attemptNo) {
  const f = fb.final ?? {};
  const item = (title, ...kids) => (kids.some(Boolean) ? h('div', {}, h('h3', { textContent: title }), ...kids) : null);
  return h('section', { className: 'panel fb-card' },
    h('h2', { textContent: S.fb.title(attemptNo) }),
    h('p', { className: 'fb-stars', ariaLabel: S.fb.stars(fb.stars), textContent: '★'.repeat(fb.stars) + '☆'.repeat(3 - fb.stars) }),
    item(S.fb.praise, f.praise ? h('p', { textContent: f.praise }) : null),
    item(S.fb.improve, f.improvements?.length ? h('ul', {}, ...f.improvements.map((x) => h('li', { textContent: x }))) : null),
    item(S.fb.words, f.practice_words?.length ? h('p', { className: 'script-text', textContent: f.practice_words.join(' · ') }) : null),
    item(S.fb.content, f.content_feedback ? h('p', { textContent: f.content_feedback }) : null),
    item(S.fb.better, f.better_expression ? h('p', { className: 'script-text', textContent: f.better_expression }) : null));
}

// 제출 축하 색종이: CSS 애니메이션으로 2초 떨어지고 사라짐 (움직임 줄이기 설정이면 CSS가 숨김)
function confetti() {
  const colors = ['#f0b429', '#e4572e', '#29a3a3', '#7b61ff', '#1e5e4a'];
  const box = h('div', { className: 'confetti', ariaHidden: 'true' },
    ...Array.from({ length: 30 }, (_, i) => h('i', { style: `left:${Math.random() * 100}%;background:${colors[i % colors.length]};animation-delay:${Math.random() * 0.4}s;--r:${Math.random() * 720 - 360}deg` })));
  setTimeout(() => box.remove(), 2800);
  return box;
}
