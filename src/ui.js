// 작은 화면 조립 도우미 (이름 등 바깥 글자는 textContent로만 넣음)
export function h(tag, props = {}, ...kids) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.filter((k) => k != null));
  return el;
}

export const screen = (root, ...kids) => root.replaceChildren(h('section', { className: 'card' }, ...kids));

// 빈칸(null)은 건너뛰고 내용 바꾸기
export const fill = (el, ...kids) => el.replaceChildren(...kids.filter((k) => k != null));

// 안내 문구: 잘됐으면 초록, 문제면 빨강
export const say = (el, ok, text) => { el.className = ok ? 'ok' : 'error'; el.textContent = text; };
