// 녹음하거나 파일을 골라 16kHz WAV로 바꾸고 미리 들어 보는 칸 (TC-02 예시 음성). 학생 화면(ST-05~07)도 같은 흐름을 씀.
import t from '../i18n/ko.js';
import { h, fill, say } from '../ui.js';
import { startRecording } from './recorder.js';
import { toWav16k } from './wav.js';

const A = t.audio;
export const MAX_FILE = 20 * 1024 * 1024;
export const FILE_TYPES = /\.(m4a|mp3|wav|webm|ogg|aac)$/i;
const mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
export { mmss };

export function audioErrorText(e) {
  return A.err[e?.reason] ?? A.err.decode;
}

// 원본(녹음·파일) → WAV. 실패하면 이유가 붙은 오류를 던짐
export async function standardize(...blobs) {
  try {
    return await toWav16k(...blobs);
  } catch {
    throw Object.assign(new Error('decode'), { reason: 'decode' });
  }
}

// 파일 길이(초). 브라우저가 모르면 0 → 변환 뒤 다시 확인
export function fileSeconds(file) {
  return new Promise((done) => {
    const el = new Audio(); const url = URL.createObjectURL(file);
    const end = (sec) => { URL.revokeObjectURL(url); done(Number.isFinite(sec) ? sec : 0); };
    el.onloadedmetadata = () => end(el.duration);
    el.onerror = () => end(0);
    setTimeout(() => end(0), 5000);
    el.preload = 'metadata'; el.src = url;
  });
}

// existingUrl: 이미 있는 예시 음성 주소. 결과 객체의 value(): { wav } (새로 녹음/선택) | 'remove' | null(그대로)
export function audioField({ existingUrl, maxSec = 300 }) {
  const box = h('div', { className: 'audio-field' });
  const msg = h('p', { className: 'error', role: 'alert' });
  let value = null; let rec = null; let busy = false; let last = [existingUrl, t.audio.current];

  const fileInput = h('input', { type: 'file', accept: 'audio/*,.m4a,.mp3,.wav,.webm,.ogg,.aac', className: 'visually-hidden' });
  fileInput.onchange = async () => {
    const f = fileInput.files[0];
    fileInput.value = '';
    if (!f) return;
    if (f.size > MAX_FILE) return say(msg, false, A.err.too_big);
    if (!FILE_TYPES.test(f.name) && !f.type.startsWith('audio/')) return say(msg, false, A.err.bad_type);
    // 길이는 풀기 전에 먼저 봄 (긴 파일을 통째로 풀면 휴대폰이 멈출 수 있음)
    if ((await fileSeconds(f)) > maxSec + 1) return say(msg, false, A.tooLong(mmss(maxSec)));
    await convert(f);
  };

  async function convert(blob) {
    say(msg, true, A.converting);
    try {
      const v = await standardize(blob);
      if (v.duration > maxSec + 1) throw Object.assign(new Error('long'), { reason: 'long' });
      value = v;
      say(msg, true, '');
      show(URL.createObjectURL(value.wav), A.newAudio(mmss(value.duration)));
    } catch (e) {
      show(...last); // 실패해도 다시 녹음·파일 올리기 버튼이 보이게
      say(msg, false, e.reason === 'long' ? A.tooLong(mmss(maxSec)) : audioErrorText(e));
    }
  }

  async function record() {
    if (busy) return; // 두 번 눌러도 녹음은 하나만
    busy = true;
    const time = h('strong', { className: 'timer', textContent: '0:00' });
    const stop = h('button', { className: 'primary', type: 'button', textContent: A.stop });
    try {
      rec = await startRecording({ maxSec, onAutoStop: () => say(msg, true, A.autoStopped), onTick: (s) => {
        time.textContent = mmss(s);
        if (!box.isConnected) rec?.stop(); // 화면을 떠나면 마이크를 바로 끔
      } });
    } catch (e) { busy = false; return say(msg, false, audioErrorText(e)); }
    fill(box, h('p', { className: 'rec-dot', textContent: A.recording }), time, stop);
    const done = (b) => { busy = false; if (box.isConnected) convert(b); };
    stop.onclick = async () => { stop.disabled = true; done(await rec.stop()); };
    rec.finished.then((b) => { if (!stop.disabled) { stop.disabled = true; done(b); } });
  }

  function show(url, label) {
    last = [url, label];
    const buttons = h('div', { className: 'actions' },
      h('button', { className: 'small-btn', type: 'button', textContent: A.record, onclick: record }),
      h('button', { className: 'small-btn', type: 'button', textContent: A.upload, onclick: () => fileInput.click() }),
      url ? h('button', { className: 'link', type: 'button', textContent: A.remove,
        onclick: () => { value = existingUrl ? 'remove' : null; show(null); } }) : null);
    fill(box, url ? h('p', { className: 'muted', textContent: label }) : h('p', { className: 'muted', textContent: A.none }),
      url ? h('audio', { controls: true, src: url, preload: 'metadata' }) : null, buttons, fileInput);
  }

  show(existingUrl, A.current);
  return { el: h('div', {}, box, msg), value: () => value };
}
