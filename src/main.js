import t from './i18n/ko.js';
import { getSession, logout, readAuthLink } from './auth.js';
import { showStudentLogin } from './student/login.js';
import { showTeacherLogin, showSetPassword } from './teacher/login.js';
import { h, screen } from './ui.js';
import { showAdmin } from './admin/index.js';

const root = document.getElementById('app');
const teacherLogin = (message) => showTeacherLogin(root, start, studentLogin, message);
const studentLogin = () => showStudentLogin(root, start, () => teacherLogin());

async function start() {
  root.classList.remove('wide');
  const s = await getSession();
  if (!s) return studentLogin();
  if (s.role === 'admin') return showAdmin(root, s, () => { logout(); teacherLogin(); });
  // 학생 숙제 목록(S2)·선생님 화면(T2)은 M2에서. 원장은 관리 화면(A2). 지금은 로그인 확인용 화면.
  const staff = s.role === 'teacher' || s.role === 'admin';
  screen(root,
    h('h1', { textContent: staff ? t.helloStaff(s.name ?? '', s.role) : t.hello(s.name ?? '') }),
    h('p', { className: 'muted', textContent: t.comingSoon }),
    h('button', { className: 'link', textContent: t.logout, onclick: () => { logout(); staff ? teacherLogin() : start(); } }),
  );
}

// 비밀번호 재설정·초대 메일 링크로 들어온 경우 먼저 처리
const link = readAuthLink();
if (link?.error) teacherLogin(t.err[link.error]);
else if (link) showSetPassword(root, link, start);
else start();
