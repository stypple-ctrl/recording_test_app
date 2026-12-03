// S3 숙제 하기 — 바로 녹음(ST-05), 파일 올리기(ST-06), 미리 듣기와 [다시 녹음]/[제출하기](ST-07)
// 녹음은 1초마다 기기에 저장(draft.js) → 전화·새로고침으로 끊겨도 이어서 녹음. 제출에 성공하면 지움.
// 업로드 진행률·자동 점검 경고(ST-08·09)와 제출 확인 화면(ST-10)은 다음 단위에서 이 흐름에 붙음.
import t from '../i18n/ko.js';
import { h, fill, say } from '../ui.js';
import { db, rpc, uploadFile } from '../api.js';
import { startRecording } from '../audio/recorder.js';
import { standardize, audioErrorText, fileSeconds, MAX_FILE, FILE_TYPES, mmss } from '../audio/field.js';
import { saveChunk, loadDraft, clearDraft } from './draft.js';

const R = t.st.rec;
const A = t.audio;

export function recordPanel(hw, onSubmitted) {
  const box = h('section', { className: 'panel rec-panel' }, h('p', { className: 'muted', textContent: t.loading }));
  const msg = h('p', { className: 'error', role: 'alert' });
  const max = hw.max_sec;
  let key = null; let sid = null; let busy = false;

  const fileInput = h('input', { type: 'file', accept: 'audio/*,.m4a,.mp3,.wav,.webm,.ogg,.aac', className: 'visually-hidden' });
  fileInput.onchange = async () => {
    const f = fileInput.files[0];
    fileInput.value = '';
    if (!f) return;
    if (f.size > MAX_FILE) return say(msg, false, A.err.too_big);
    if (!FILE_TYPES.test(f.name) && !f.type.startsWith('audio/')) return say(msg, false, A.err.bad_type);
    if ((await fileSeconds(f)) > max + 1) return say(msg, false, A.tooLong(mmss(max)));
    await convert([f], { source: 'upload', filename: f.name });
  };
  const uploadLink = () => h('button', { className: 'link', type: 'button', textContent: R.orUpload, onclick: () => fileInput.click() });

  // 처음 화면: 저장된 녹음이 있으면 [이어서 녹음] / [여기까지 듣기] / [처음부터 다시]
  async function idle() {
    say(msg, true, '');
    const draft = await loadDraft(key);
    if (!draft) {
      return fill(box, h('h2', { textContent: R.title }), h('p', { className: 'muted', textContent: R.limit(mmss(max)) }),
        h('button', { className: 'primary rec-big', type: 'button', textContent: R.start, onclick: () => record(null) }),
        uploadLink(), fileInput);
    }
    const full = draft.seconds >= max - 0.5;
    fill(box, h('h2', { textContent: R.title }),
      h('p', { textContent: full ? R.full : R.interrupted }),
      h('p', { className: 'muted', textContent: R.saved(mmss(draft.seconds)) }),
      full ? null : h('button', { className: 'primary rec-big', type: 'button', textContent: R.resume, onclick: () => record(draft) }),
      h('div', { className: 'actions' },
        h('button', { className: 'small-btn', type: 'button', textContent: R.listenSaved, onclick: () => convert(draft.parts, { source: 'record' }) }),
        h('button', { className: 'small-btn', type: 'button', textContent: R.restart,
          onclick: async () => { if (confirm(R.restartConfirm)) { await clearDraft(key); idle(); } } })),
      uploadLink(), fileInput);
  }

  async function record(draft) {
    if (busy) return; // 두 번 눌러도 녹음은 하나만
    busy = true;
    const before = draft?.seconds ?? 0;
    const part = draft?.count ?? 0;
    const saving = [];
    let seq = 0; let sec = before; let interrupted = false; let rec = null;
    const time = h('strong', { className: 'timer', textContent: mmss(before) });
    const stop = h('button', { className: 'primary rec-big stop', type: 'button', textContent: R.stop });
    try {
      rec = await startRecording({
        maxSec: max - before,
        onTick: (s) => { sec = before + s; time.textContent = mmss(sec); if (!box.isConnected) rec?.stop(); },
        onChunk: (blob, mime) => saving.push(saveChunk(key, part, seq++, mime, blob, sec)),
        onInterrupt: () => { interrupted = true; },
      });
    } catch (e) { busy = false; return say(msg, false, audioErrorText(e)); }
    say(msg, true, '');
    fill(box, h('p', { className: 'rec-dot', textContent: A.recording }), time,
      h('p', { className: 'muted', textContent: R.recording }), stop);
    stop.onclick = () => { stop.disabled = true; rec.stop(); };
    const blob = await rec.finished;
    await Promise.all(saving);
    busy = false;
    if (!box.isConnected) return; // 화면을 떠났으면 기기에 저장된 것만 남김
    if (interrupted) return idle();
    await convert([...(draft?.parts ?? []), blob], { source: 'record' });
  }

  async function convert(blobs, meta) {
    say(msg, true, A.converting);
    let v;
    try {
      v = await standardize(...blobs);
    } catch (e) { await idle(); return say(msg, false, audioErrorText(e)); }
    if (v.duration > max + 1) { await idle(); return say(msg, false, A.tooLong(mmss(max))); }
    say(msg, true, '');
    preview(v, meta);
  }

  function preview(v, meta) {
    const url = URL.createObjectURL(v.wav);
    const send = h('button', { className: 'primary', type: 'button', textContent: R.submit });
    const again = h('button', { className: 'small-btn', type: 'button', textContent: R.again });
    const lock = (on) => { send.disabled = on; again.disabled = on; };
    again.onclick = async () => {
      URL.revokeObjectURL(url);
      if (meta.source === 'record') await clearDraft(key);
      idle();
    };
    send.onclick = async () => {
      lock(true);
      say(msg, true, R.submitting);
      // 같은 회차 번호에 다시 올리면 덮어씀(아직 제출 안 된 파일만, 서버 규칙)
      const path = `${hw.id}/${sid}/${hw.attempts_used + 1}.wav`;
      const up = await uploadFile('recordings', path, v.wav, { upsert: true });
      if (!up.ok) { lock(false); return say(msg, false, R.err.upload); }
      const r = await rpc('submit_attempt', { p_assignment_id: hw.id, p_source: meta.source,
        p_original_filename: meta.filename ?? null, p_duration_sec: Math.round(v.duration * 10) / 10 });
      if (!r.ok) {
        lock(false);
        const code = Object.keys(R.err).find((k) => r.error?.includes(k));
        return say(msg, false, code ? R.err[code] : r.error === 'network' ? R.err.upload : t.err.server_error);
      }
      await clearDraft(key);
      URL.revokeObjectURL(url);
      onSubmitted();
    };
    fill(box, h('h2', { textContent: R.preview(mmss(v.duration)) }),
      meta.filename ? h('p', { className: 'muted', textContent: R.fromFile(meta.filename) }) : null,
      h('audio', { controls: true, src: url, preload: 'metadata' }),
      h('div', { className: 'actions' }, send, again));
  }

  // 내 학생 번호(저장 경로에 씀). 학생 표 읽기 규칙상 내 줄만 보임
  db('students?select=id').then((r) => {
    sid = r.ok ? r.data[0]?.id : null;
    if (!sid) return fill(box, h('p', { className: 'error', textContent: r.error === 'network' ? t.err.network : t.err.server_error }));
    key = `${sid}:${hw.id}`;
    idle();
  });
  return h('div', { className: 'rec-wrap' }, box, msg);
}
