// 선생님·원장 첫 화면. 선생님은 숙제·제출 현황 탭, 원장은 숙제 + 관리 탭(반 / 학생 / 선생님 / 동의)
import t from '../i18n/ko.js';
import { h, fill } from '../ui.js';
import { showClasses } from './classes.js';
import { showStudents } from './students.js';
import { showTeachers } from './teachers.js';
import { showConsent } from './consent.js';
import { showAssignments } from '../teacher/assignments.js';
import { showBoard } from '../teacher/board.js';
import { showDashboard } from './dashboard.js';

const TAB_KEY = 'admin_tab';
const ALL = {
  homework: [t.hw.tab, showAssignments], board: [t.bd.tab, showBoard], dash: [t.dash.tab, showDashboard],
  classes: [t.admin.tabClasses, showClasses], students: [t.admin.tabStudents, showStudents],
  teachers: [t.admin.tabTeachers, showTeachers], consent: [t.admin.tabConsent, showConsent],
};

export function showStaffHome(root, session, onLogout) {
  const TABS = session.role === 'admin' ? ALL : { homework: ALL.homework, board: ALL.board };
  root.classList.add('wide');
  const body = h('div', { className: 'admin-body' });
  const buttons = Object.entries(TABS).map(([key, [label]]) =>
    h('button', { className: 'tab', textContent: label, onclick: () => open(key) }));
  const nav = h('nav', { className: 'tabs' }, ...buttons);

  function open(key) {
    Object.keys(TABS).forEach((k, i) => buttons[i].setAttribute('aria-current', k === key ? 'page' : 'false'));
    try { localStorage.setItem(TAB_KEY, key); } catch { /* 무시 */ }
    TABS[key][1](body);
  }

  fill(root,
    h('header', { className: 'bar' },
      h('strong', { textContent: t.helloStaff(session.name ?? '', session.role) }),
      h('button', { className: 'link', textContent: t.logout, onclick: onLogout })),
    Object.keys(TABS).length > 1 ? nav : null, body,
  );
  let saved = null;
  try { saved = localStorage.getItem(TAB_KEY); } catch { /* 무시 */ }
  open(TABS[saved] ? saved : 'homework');
}
