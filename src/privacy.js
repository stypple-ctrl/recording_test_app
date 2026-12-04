// 개인정보처리방침 화면 (로그인 없이 볼 수 있음, 주소 끝 #privacy). 문구는 src/i18n/ko.js의 privacy
import t from './i18n/ko.js';
import { h } from './ui.js';

const P = t.privacy;

// 로그인 화면 아래에 붙이는 링크
export const privacyLink = () => h('a', { className: 'link small', href: '#privacy', textContent: P.link });

export function showPrivacy(root, onBack) {
  root.classList.add('wide');
  const back = () => h('button', { className: 'link', type: 'button', textContent: t.back, onclick: onBack });
  root.replaceChildren(h('article', { className: 'card privacy' },
    back(),
    h('h1', { textContent: P.title }),
    h('p', { textContent: P.intro(P.academy) }),
    ...P.sections(P).flatMap(([title, items]) => [
      h('h2', { textContent: title }),
      h('ul', {}, ...items.map((x) => h('li', { textContent: x }))),
    ]),
    back()));
  window.scrollTo(0, 0);
}
