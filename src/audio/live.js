// 따라 읽기 실시간 자막: 녹음 중 소리를 Azure 실시간 인식으로 보내 "들린 말"을 onWords(문장 목록)로 넘겨줌.
// Azure 키는 서버에만 → 서버 함수 speech-token에서 10분짜리 통행증을 받아 씀.
// 녹음과 따로 놂: 여기서 무슨 일이 나도 녹음·제출은 그대로 (onFail만 부름).
// Azure Speech SDK(MIT, src/vendor)는 따라 읽기 녹음을 시작할 때만 불러옴.
import { callFunction } from '../api.js';

let sdkLoading = null;
function loadSdk() {
  sdkLoading ??= new Promise((ok, no) => {
    if (window.SpeechSDK) return ok(window.SpeechSDK);
    const s = document.createElement('script');
    s.src = new URL('../vendor/speech-sdk-1.53.0.min.js', import.meta.url).href;
    s.onload = () => ok(window.SpeechSDK);
    s.onerror = () => { sdkLoading = null; no(new Error('sdk')); };
    document.head.append(s);
  });
  return sdkLoading;
}

// 마이크 소리(Float32, 기기 표본율) → Azure가 받는 16kHz 16비트
function to16k(data, rate) {
  const step = rate / 16000;
  const out = new Int16Array(Math.floor(data.length / step));
  for (let i = 0; i < out.length; i++) {
    const x = Math.max(-1, Math.min(1, data[Math.floor(i * step)]));
    out[i] = x * 0x7fff;
  }
  return out.buffer;
}

export function liveCaption(reference, { onWords, onFail }) {
  let push = null; let rec = null; let stopped = false;
  const waiting = []; // 준비되기 전 소리는 모아 뒀다 한꺼번에
  const fail = () => { if (!stopped) onFail?.(); };
  (async () => {
    const [sdk, tok] = await Promise.all([loadSdk(), callFunction('speech-token', {})]);
    if (!tok.ok) throw new Error(tok.reason);
    if (stopped) return;
    const cfg = sdk.SpeechConfig.fromAuthorizationToken(tok.token, tok.region);
    cfg.speechRecognitionLanguage = 'en-US';
    push = sdk.AudioInputStream.createPushStream();
    rec = new sdk.SpeechRecognizer(cfg, sdk.AudioConfig.fromStreamInput(push));
    // 본문 단어를 미리 알려 줌 → 비슷한 소리를 엉뚱한 말로 받아 적는 일이 줄어듦
    sdk.PhraseListGrammar.fromRecognizer(rec).addPhrases(reference.split(/(?<=[.!?])\s+/).filter(Boolean));
    const finals = [];
    rec.recognizing = (_, e) => onWords([...finals, e.result.text]);
    rec.recognized = (_, e) => { if (e.result.text) { finals.push(e.result.text); onWords(finals); } };
    rec.canceled = (_, e) => { if (e.reason === sdk.CancellationReason.Error) fail(); };
    await new Promise((ok, no) => rec.startContinuousRecognitionAsync(ok, no));
    waiting.splice(0).forEach((b) => push.write(b));
  })().catch(fail);

  return {
    push(data, rate) {
      if (stopped) return;
      const b = to16k(data, rate);
      if (push) push.write(b); else if (waiting.length < 200) waiting.push(b); // 약 40초까지만 모아 둠
    },
    stop() {
      if (stopped) return;
      stopped = true;
      push?.close();
      const close = () => rec?.close();
      rec?.stopContinuousRecognitionAsync(close, close);
    },
  };
}
