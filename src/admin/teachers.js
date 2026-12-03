// AD-03 선생님 계정: 초대(메일 또는 링크), 사용 중지·다시 사용
import t from '../i18n/ko.js';
import { h, fill, say } from '../ui.js';
import { adminUsers } from '../api.js';

const A = t.admin;
const why = (r) => A.err[r.reason] ?? t.err[r.reason] ?? t.err.server_error;
const back = () => location.origin + location.pathname;

export async function showTeachers(el) {
  fill(el, h('p', { className: 'muted', textContent: t.loading }));
  const r = await adminUsers({ action: 'list' });
  if (!r.ok) return fill(el, h('p', { className: 'error', textContent: why(r) }));
  const msg = h('p', { className: 'error', role: 'alert' });
  const reload = () => showTeachers(el);

  const list = h('ul', { className: 'rows' }, ...r.staff.map((p) => {
    const status = !p.active ? A.stopped : p.joined ? A.joined : A.invited;
    const toggle = p.role === 'teacher' ? h('button', { className: 'small-btn', textContent: p.active ? A.stop : A.restart,
      onclick: async () => {
        if (p.active && !confirm(A.stopConfirm(p.name))) return;
        const x = await adminUsers({ action: 'set_active', profile_id: p.profile_id, active: !p.active });
        x.ok ? reload() : (msg.textContent = why(x));
      } }) : null;
    const reinvite = p.role === 'teacher' && p.active && !p.joined
      ? h('button', { className: 'small-btn', textContent: A.reinvite, onclick: () => inviteForm(p) }) : null;
    return h('li', { className: `row${p.active ? '' : ' off'}` },
      h('div', {}, h('strong', { textContent: p.name }),
        h('span', { className: 'badge', textContent: p.role === 'admin' ? A.roleAdmin : status })),
      h('div', { className: 'actions' }, reinvite, toggle),
      h('p', { className: 'muted', textContent: p.email }));
  }));

  fill(el,
    h('button', { className: 'primary', textContent: A.inviteTeacher, onclick: () => inviteForm({}) }),
    h('p', { className: 'muted', textContent: A.inviteHelp }),
    msg, list);

  function inviteForm(p) {
    const name = h('input', { className: 'text-input', required: true, maxLength: 30, value: p.name ?? '' });
    const email = h('input', { className: 'text-input', type: 'email', required: true, value: p.email ?? '' });
    const err = h('p', { className: 'error', role: 'alert' });
    const out = h('div', { className: 'admin-body' });
    const send = async (via, btn) => {
      if (!name.reportValidity() || !email.reportValidity()) return;
      btn.disabled = true; say(err, true, t.loading);
      const x = await adminUsers({ action: 'invite', via, name: name.value, email: email.value, redirect_to: back() });
      btn.disabled = false;
      if (!x.ok) { say(err, false, why(x)); return; }
      err.textContent = '';
      if (via === 'email') return fill(out, h('p', { className: 'muted', textContent: A.mailSent(email.value) }));
      const box = h('input', { className: 'text-input', readOnly: true, value: x.link, ariaLabel: A.inviteLink });
      fill(out,
        h('p', { className: 'muted', textContent: A.linkMade }), box,
        h('button', { className: 'small-btn', textContent: A.copy, onclick: async () => {
          try { await navigator.clipboard.writeText(x.link); say(err, true, A.copied); } catch { box.select(); }
        } }));
    };
    const mailBtn = h('button', { className: 'primary', type: 'button', textContent: A.sendMail });
    const linkBtn = h('button', { className: 'small-btn', type: 'button', textContent: A.makeLink });
    mailBtn.onclick = () => send('email', mailBtn);
    linkBtn.onclick = () => send('link', linkBtn);
    fill(el,
      h('h2', { textContent: p.profile_id ? A.reinvite : A.inviteTitle }),
      h('div', { className: 'admin-form' },
        h('label', {}, h('span', { textContent: A.studentFields.name }), name),
        h('label', {}, h('span', { textContent: t.email }), email)),
      err, mailBtn, linkBtn, h('p', { className: 'muted', textContent: A.linkHelp }), out,
      h('button', { className: 'link', textContent: t.back, onclick: reload }));
    (p.name ? email : name).focus();
  }
}
