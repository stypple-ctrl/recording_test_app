// A2 원장 관리 화면: 반 / 학생 / 선생님 / 동의 탭
import t from '../i18n/ko.js';
import { h } from '../ui.js';
import { showClasses } from './classes.js';
import { showStudents } from './students.js';
import { showTeachers } from './teachers.js';
import { showConsent } from './consent.js';

const TAB_KEY = 'admin_tab';
const TABS = {
  classes: [t.admin.tabClasses, showClasses], students: [t.admin.tabStudents, showStudents],
  teachers: [t.admin.tabTeachers, showTeachers], consent: [t.admin.tabConsent, showConsent],
};

export function showAdmin(root, session, onLogout) {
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

  root.replaceChildren(
    h('header', { className: 'bar' },
      h('strong', { textContent: t.helloStaff(session.name ?? '', session.role) }),
      h('button', { className: 'link', textContent: t.logout, onclick: onLogout })),
    nav, body,
  );
  let saved = null;
  try { saved = localStorage.getItem(TAB_KEY); } catch { /* 무시 */ }
  open(TABS[saved] ? saved : 'classes');
}
