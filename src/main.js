import t from './i18n/ko.js';
import { getSession, logout } from './auth.js';
import { showStudentLogin } from './student/login.js';

const root = document.getElementById('app');

async function start() {
  const s = await getSession();
  if (!s) return showStudentLogin(root, start);
  // 숙제 목록(S2)은 M2에서. 지금은 로그인 확인용 화면.
  const h1 = Object.assign(document.createElement('h1'), { textContent: t.hello(s.name ?? '') });
  const p = Object.assign(document.createElement('p'), { className: 'muted', textContent: t.comingSoon });
  const out = Object.assign(document.createElement('button'), {
    className: 'link', textContent: t.logout, onclick: () => { logout(); start(); },
  });
  const card = Object.assign(document.createElement('section'), { className: 'card' });
  card.append(h1, p, out);
  root.replaceChildren(card);
}

start();
