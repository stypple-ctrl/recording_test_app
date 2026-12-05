// T1 선생님·원장 로그인: 이메일 + 비밀번호, 비밀번호 재설정
import t from '../i18n/ko.js';
import { teacherLogin, requestReset, setNewPassword, googleLogin } from '../auth.js';
import { h, screen } from '../ui.js';
import { privacyLink } from '../privacy.js';

const field = (props) => h('input', { className: 'text-input', required: true, ...props });
const errText = (reason) => t.err[reason] ?? t.err.server_error;

// 구글 공식 G 로고 (구글 로그인 버튼 안내에 맞춘 흰 버튼 + 로고)
const G_LOGO = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>');
const googleButton = () => h('button', { className: 'google', type: 'button', onclick: googleLogin },
  h('img', { src: G_LOGO, alt: '', width: 20, height: 20 }), t.googleLogin);

// 버튼을 잠그고 일을 한 뒤 결과 문구를 보여 주는 폼
function busyForm(fields, label, msg, run) {
  const btn = h('button', { className: 'primary', type: 'submit', textContent: label });
  const form = h('form', {}, ...fields, msg, btn);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true; msg.textContent = t.loading;
    await run();
    btn.disabled = false;
  });
  return form;
}

export function showTeacherLogin(root, onDone, onStudent, message) {
  const email = field({ type: 'email', autocomplete: 'username', placeholder: t.emailPlaceholder, ariaLabel: t.email });
  const pw = field({ type: 'password', autocomplete: 'current-password', placeholder: t.password, ariaLabel: t.password });
  const msg = h('p', { className: 'error', role: 'alert', textContent: message ?? '' });
  const form = busyForm([email, pw], t.login, msg, async () => {
    const r = await teacherLogin(email.value.trim(), pw.value);
    if (r.ok) return onDone();
    msg.textContent = errText(r.reason);
  });
  screen(root,
    h('h1', { textContent: t.teacherTitle }),
    googleButton(),
    h('p', { className: 'or', textContent: t.orEmail }),
    form,
    h('button', { className: 'link', textContent: t.forgotPassword, onclick: () => showReset(root, onDone, onStudent, email.value) }),
    h('button', { className: 'link small', textContent: t.studentEntry, onclick: onStudent }),
    privacyLink(),
  );
  email.focus();
}

function showReset(root, onDone, onStudent, prefill) {
  const email = field({ type: 'email', autocomplete: 'username', placeholder: t.emailPlaceholder, ariaLabel: t.email, value: prefill });
  const msg = h('p', { className: 'error', role: 'alert' });
  const form = busyForm([email], t.sendResetMail, msg, async () => {
    const r = await requestReset(email.value.trim());
    if (!r.ok) { msg.textContent = errText(r.reason); return; }
    screen(root, h('h1', { textContent: t.resetSentTitle }), h('p', { className: 'muted', textContent: t.resetSent }),
      h('button', { className: 'link', textContent: t.back, onclick: () => showTeacherLogin(root, onDone, onStudent) }));
  });
  screen(root,
    h('h1', { textContent: t.resetTitle }),
    h('p', { className: 'muted', textContent: t.resetHelp }),
    form,
    h('button', { className: 'link', textContent: t.back, onclick: () => showTeacherLogin(root, onDone, onStudent) }),
  );
  email.focus();
}

// 메일 링크(재설정·초대)로 들어왔을 때 새 비밀번호 정하기
export function showSetPassword(root, link, onDone) {
  const pw = field({ type: 'password', autocomplete: 'new-password', minLength: 8, placeholder: t.newPassword, ariaLabel: t.newPassword });
  const msg = h('p', { className: 'error', role: 'alert' });
  const form = busyForm([pw], t.savePassword, msg, async () => {
    const r = await setNewPassword(link, pw.value);
    if (r.ok) return onDone();
    msg.textContent = errText(r.reason);
  });
  screen(root, h('h1', { textContent: t.setPasswordTitle }), h('p', { className: 'muted', textContent: t.passwordRule }), form);
  pw.focus();
}
