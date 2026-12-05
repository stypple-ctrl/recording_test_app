import t from './i18n/ko.js';
import { getSession, logout, readAuthLink, finishGoogleLogin } from './auth.js';
import { showStudentLogin } from './student/login.js';
import { showTeacherLogin, showSetPassword } from './teacher/login.js';
import { showStaffHome } from './admin/index.js';
import { showHomeworkList } from './student/homework.js';
import { showPrivacy } from './privacy.js';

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

// 개인정보처리방침: 주소 끝이 #privacy면 (로그인 없이) 보여 줌. [뒤로]는 주소에서 #privacy를 지우고 처음 화면
const privacy = () => showPrivacy(root, () => { history.replaceState(null, '', location.pathname + location.search); start(); });
addEventListener('hashchange', () => { if (location.hash === '#privacy') privacy(); });

// 비밀번호 재설정·초대 메일 링크, 구글 로그인으로 들어온 경우 먼저 처리
const link = readAuthLink();
if (location.hash === '#privacy') privacy();
else if (link?.error) teacherLogin(t.err[link.error]);
else if (link?.google) {
  root.textContent = t.loading;
  finishGoogleLogin(link).then((r) => (r.ok ? start() : teacherLogin(t.err[r.reason] ?? t.err.server_error)));
}
else if (link) showSetPassword(root, link, start);
else start();
