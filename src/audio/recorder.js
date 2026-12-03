// 녹음 부품 (선생님 예시 음성, 학생 숙제 공용). 최대 길이에 닿으면 자동으로 멈춤.
// 1초마다 조각(chunk)을 onChunk로 넘겨줌 → 학생 녹음은 이걸 기기에 저장해 끊겨도 이어 갈 수 있게 함(ST-05).
// 전화 등으로 마이크가 끊기면 녹음을 멈추고 onInterrupt를 부름.
// onLevel(rms, dt): 0.25초마다 지금 소리 크기(0~1)와 지난 호출 뒤 흐른 초 → 조용하면 자동 멈춤에 씀(ST-05).
export async function startRecording({ maxSec = 300, onTick, onChunk, onAutoStop, onInterrupt, onLevel } = {}) {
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
  // 소리 크기 재기 (onLevel을 줄 때만)
  let ctx = null; let meter = null; let buf = null;
  if (onLevel) {
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      meter = ctx.createAnalyser();
      meter.fftSize = 2048;
      ctx.createMediaStreamSource(stream).connect(meter);
      buf = new Float32Array(meter.fftSize);
      ctx.resume?.().catch(() => {});
    } catch { ctx = null; meter = null; } // 못 재면 자동 멈춤만 빠지고 녹음은 그대로
  }
  const chunks = [];
  const started = Date.now();
  let last = started;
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
    ctx?.close().catch(() => {});
    done(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }));
  };
  const timer = setInterval(() => {
    const sec = (Date.now() - started) / 1000;
    onTick?.(sec);
    if (sec >= maxSec && rec.state === 'recording') { rec.stop(); onAutoStop?.(); return; } // 최대 길이 멈춤이 먼저
    const now = Date.now();
    // 소리 장치가 멈춰 있으면(아이폰 등) 0만 나오니 재지 않음. 재다 오류가 나도 녹음·최대 길이 멈춤은 그대로
    if (meter && rec.state === 'recording' && ctx.state === 'running') {
      try {
        meter.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const x of buf) sum += x * x;
        onLevel(Math.sqrt(sum / buf.length), (now - last) / 1000);
      } catch { meter = null; }
    } else if (ctx?.state === 'suspended') ctx.resume().catch(() => {});
    last = now;
  }, 250);

  return {
    stop() { if (rec.state !== 'inactive') rec.stop(); return finished; },
    finished,
  };
}
