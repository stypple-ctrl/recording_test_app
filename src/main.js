import t from './i18n/ko.js';
import { getSession, logout, readAuthLink } from './auth.js';
import { showStudentLogin } from './student/login.js';
import { showTeacherLogin, showSetPassword } from './teacher/login.js';
import { showStaffHome } from './admin/index.js';
import { showHomeworkList } from './student/homework.js';

const root = document.getElementById('app');
const teacherLogin = (message) => showTeacherLogin(root, start, studentLogin, message);
const studentLogin = () => showStudentLogin(root, start, () => teacherLogin());

async function start() {
  root.classList.remove('wide');
  const s = await getSession();
  if (!s) return studentLogin();
  if (s.role === 'admin' || s.role === 'teacher') return showStaffHome(root, s, () => { logout(); teacherLogin(); });
  showHomeworkList(root, s, () => { logout(); start(); });
}

// 비밀번호 재설정·초대 메일 링크로 들어온 경우 먼저 처리
const link = readAuthLink();
if (link?.error) teacherLogin(t.err[link.error]);
else if (link) showSetPassword(root, link, start);
else start();
