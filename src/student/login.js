// ST-01 학생 로그인 화면: 반 코드 → "누구세요?" → PIN 4자리
import t from '../i18n/ko.js';
import { studentLogin, setSession } from '../auth.js';

const CODE_KEY = 'class_code';
const remember = (code) => { try { localStorage.setItem(CODE_KEY, code); } catch { /* 무시 */ } };
const recall = () => { try { return localStorage.getItem(CODE_KEY); } catch { return null; } };
const forget = () => { try { localStorage.removeItem(CODE_KEY); } catch { /* 무시 */ } };

// 작은 화면 조립 도우미 (이름은 textContent로만 넣음)
function h(tag, props = {}, ...kids) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.filter((k) => k != null));
  return el;
}

function errorText(r) {
  if (r.reason === 'wrong_pin') return t.err.wrong_pin(r.tries_left ?? 0);
  if (r.reason === 'locked') {
    const min = Math.max(1, Math.ceil((new Date(r.locked_until) - Date.now()) / 60e3));
    return t.err.locked(min);
  }
  return t.err[r.reason] ?? t.err.server_error;
}

export function showStudentLogin(root, onDone) {
  const saved = recall();
  saved ? askWho(saved) : askCode();

  function screen(...kids) { root.replaceChildren(h('section', { className: 'card' }, ...kids)); }

  function askCode(message) {
    const input = h('input', {
      id: 'code', className: 'code-input', placeholder: t.codePlaceholder, maxLength: 6,
      autocapitalize: 'characters', autocomplete: 'off', spellcheck: false,
    });
    input.addEventListener('input', () => { input.value = input.value.toUpperCase().replace(/[^0-9A-Z]/g, ''); });
    const btn = h('button', { className: 'primary', type: 'submit', textContent: t.next });
    const form = h('form', {}, input, btn);
    form.addEventListener('submit', (e) => { e.preventDefault(); if (input.value.length === 6) askWho(input.value); });
    screen(
      h('h1', { textContent: t.codeTitle }),
      h('p', { className: 'muted', textContent: t.codeHelp }),
      message ? h('p', { className: 'error', role: 'alert', textContent: message }) : null,
      form,
    );
    input.focus();
  }

  async function askWho(code) {
    screen(h('p', { className: 'muted', textContent: t.loading }));
    const r = await studentLogin({ action: 'roster', class_code: code });
    if (!r.ok) { forget(); return askCode(errorText(r)); }
    remember(code);
    const list = h('ul', { className: 'names' }, ...r.students.map((s) =>
      h('li', {}, Object.assign(h('button', { className: 'name', textContent: s.name }),
        { onclick: () => askPin(code, s) }))));
    const change = h('button', { className: 'link', textContent: t.changeClass,
      onclick: () => { forget(); askCode(); } });
    screen(h('h1', { textContent: t.whoTitle }), h('p', { className: 'muted', textContent: t.whoHelp }), list, change);
  }

  function askPin(code, student, message) {
    const input = h('input', {
      className: 'pin-input', type: 'password', inputMode: 'numeric', pattern: '[0-9]*',
      maxLength: 4, autocomplete: 'off', ariaLabel: t.pinTitle(student.name),
    });
    const msg = h('p', { className: 'error', role: 'alert', textContent: message ?? '' });
    let busy = false;
    input.addEventListener('input', async () => {
      input.value = input.value.replace(/\D/g, '');
      if (input.value.length < 4 || busy) return;
      busy = true; input.disabled = true; msg.textContent = t.loading;
      const r = await studentLogin({ action: 'login', class_code: code, student_id: student.student_id, pin: input.value });
      if (r.ok) { setSession(r.session, r.name); return onDone(); }
      if (r.reason === 'not_found') { forget(); return askCode(errorText(r)); }
      askPin(code, student, errorText(r));
    });
    screen(
      h('h1', { textContent: t.pinTitle(student.name) }),
      input, msg,
      h('button', { className: 'link', textContent: t.back, onclick: () => askWho(code) }),
    );
    input.focus();
  }
}
