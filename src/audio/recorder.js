// 녹음 부품 (선생님 예시 음성, 학생 숙제 공용). 최대 길이에 닿으면 자동으로 멈춤.
// 1초마다 조각(chunk)을 onChunk로 넘겨줌 → 학생 녹음은 이걸 기기에 저장해 끊겨도 이어 갈 수 있게 함(ST-05).
// 전화 등으로 마이크가 끊기면 녹음을 멈추고 onInterrupt를 부름.
export async function startRecording({ maxSec = 300, onTick, onChunk, onAutoStop, onInterrupt } = {}) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw Object.assign(new Error('no_recorder'), { reason: 'no_recorder' });
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    throw Object.assign(new Error('mic'), { reason: e.name === 'NotAllowedError' || e.name === 'SecurityError' ? 'mic_denied' : 'no_mic' });
  }
  // 녹음 중 화면 꺼짐 방지 (지원하는 기기만)
  let lock = null;
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* 지원 안 함 */ }

  let rec;
  try { rec = new MediaRecorder(stream); } catch {
    stream.getTracks().forEach((tr) => tr.stop());
    lock?.release?.().catch(() => {});
    throw Object.assign(new Error('no_recorder'), { reason: 'no_recorder' });
  }
  const chunks = [];
  const started = Date.now();
  rec.ondataavailable = (e) => { if (e.data.size) { chunks.push(e.data); onChunk?.(e.data, rec.mimeType); } };
  rec.start(1000);
  stream.getTracks().forEach((tr) => {
    tr.onended = () => { if (rec.state !== 'inactive') { rec.stop(); onInterrupt?.(); } };
  });

  let done;
  const finished = new Promise((ok) => { done = ok; });
  rec.onstop = () => {
    clearInterval(timer);
    stream.getTracks().forEach((tr) => tr.stop());
    lock?.release?.().catch(() => {});
    done(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }));
  };
  const timer = setInterval(() => {
    const sec = (Date.now() - started) / 1000;
    onTick?.(sec);
    if (sec >= maxSec && rec.state === 'recording') { rec.stop(); onAutoStop?.(); }
  }, 250);

  return {
    stop() { if (rec.state !== 'inactive') rec.stop(); return finished; },
    finished,
  };
}
