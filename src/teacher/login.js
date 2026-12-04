// T1 선생님·원장 로그인: 이메일 + 비밀번호, 비밀번호 재설정
import t from '../i18n/ko.js';
import { teacherLogin, requestReset, setNewPassword } from '../auth.js';
import { h, screen } from '../ui.js';
import { privacyLink } from '../privacy.js';

const field = (props) => h('input', { className: 'text-input', required: true, ...props });
const errText = (reason) => t.err[reason] ?? t.err.server_error;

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
