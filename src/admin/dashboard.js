// A1 원장 대시보드: 반별·선생님별 제출률과 처리율(AD-05), 4주 추이, 이번 달 AI 사용량과 월 한도 경고(AD-06)
import t from '../i18n/ko.js';
import { h, fill } from '../ui.js';
import { rpc } from '../api.js';

const D = t.dash;

const table = (title, list, label) => h('section', { className: 'panel' },
  h('h2', { textContent: title }),
  list.length
    ? h('div', { className: 'board-wrap' }, h('table', { className: 'board' },
      h('thead', {}, h('tr', {}, ...[D.name, D.submit, D.done].map((x) => h('th', { scope: 'col', textContent: x })))),
      h('tbody', {}, ...list.map((r) => h('tr', {},
        h('th', { scope: 'row', textContent: label(r) }),
        h('td', { textContent: D.pct(r.submitted, r.expected) }),
        h('td', { textContent: D.pct(r.approved, r.submitted) }))))))
    : h('p', { className: 'muted', textContent: D.empty }));

export async function showDashboard(el) {
  fill(el, h('p', { className: 'muted', textContent: t.loading }));
  const r = await rpc('admin_stats', {});
  if (!r.ok) return fill(el, h('p', { className: 'error', textContent: r.error === 'network' ? t.err.network : t.err.server_error }));
  const { classes, teachers, weeks, ai } = r.data;
  const won = (usd) => Math.round(usd * ai.usd_krw);
  const over = ai.limit_usd > 0 && ai.usd > ai.limit_usd;
  fill(el,
    h('section', { className: 'panel' },
      h('h2', { textContent: D.ai }),
      h('p', { className: 'rate', textContent: D.aiLine(ai.count, Number(ai.usd), won(ai.usd)) }),
      h('p', { className: 'muted', textContent: ai.limit_usd > 0 ? D.limit(won(ai.limit_usd)) : D.noLimit }),
      over ? h('p', { className: 'error', role: 'alert', textContent: D.over }) : null),
    h('p', { className: 'muted', textContent: D.scope }),
    table(D.byClass, classes, (x) => x.name),
    table(D.byTeacher, teachers, (x) => x.name),
    table(D.weeks, weeks, (x) => D.week(x.ago)));
}
