// 녹음 부품 (선생님 예시 음성, 학생 숙제 공용). 최대 길이에 닿으면 자동으로 멈춤.
// 1초마다 조각(chunk)을 onChunk로 넘겨줌 → 학생 녹음은 이걸 기기에 저장해 끊겨도 이어 갈 수 있게 함(ST-05).
// 전화 등으로 마이크가 끊기면 녹음을 멈추고 onInterrupt를 부름.
// onLevel(rms, dt): 0.25초마다 지금 소리 크기(0~1)와 지난 호출 뒤 흐른 초 → 조용하면 자동 멈춤에 씀(ST-05).
// onPcm(Float32Array, 표본율): 마이크 소리 그대로 → 따라 읽기 실시간 자막(live.js)에 씀. 마이크를 두 번 열지 않으려고 여기서 나눠 줌.
export async function startRecording({ maxSec = 300, onTick, onChunk, onAutoStop, onInterrupt, onLevel, onPcm } = {}) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw Object.assign(new Error('no_recorder'), { reason: 'no_recorder' });
  // 소리 장치는 버튼을 누른 그 순간(기다리기 전)에 켜야 아이폰이 재워 두지 않음 → 마이크 허락보다 먼저 만듦
  let ctx = null;
  if (onLevel || onPcm) {
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); ctx.resume?.().catch(() => {}); } catch { ctx = null; }
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    ctx?.close().catch(() => {});
    throw Object.assign(new Error('mic'), { reason: e.name === 'NotAllowedError' || e.name === 'SecurityError' ? 'mic_denied' : 'no_mic' });
  }
  // 녹음 중 화면 꺼짐 방지 (지원하는 기기만)
  let lock = null;
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* 지원 안 함 */ }

  let rec;
  try { rec = new MediaRecorder(stream); } catch {
    stream.getTracks().forEach((tr) => tr.stop());
    lock?.release?.().catch(() => {});
    ctx?.close().catch(() => {});
    throw Object.assign(new Error('no_recorder'), { reason: 'no_recorder' });
  }
  // 소리 크기 재기(onLevel), 소리 나눠 주기(onPcm) — 줄 때만
  let meter = null; let buf = null;
  if (ctx) {
    try {
      const src = ctx.createMediaStreamSource(stream);
      if (onLevel) {
        meter = ctx.createAnalyser();
        meter.fftSize = 2048;
        src.connect(meter);
        buf = new Float32Array(meter.fftSize);
      }
      if (onPcm) {
        // ponytail: ScriptProcessor는 옛 방식이지만 아이폰 포함 어디서나 됨. 끊기면 AudioWorklet으로
        const tap = ctx.createScriptProcessor(4096, 1, 1);
        tap.onaudioprocess = (e) => { if (rec.state === 'recording') onPcm(e.inputBuffer.getChannelData(0), ctx.sampleRate); };
        src.connect(tap);
        tap.connect(ctx.destination); // 연결해야 돌아감(내보내는 소리는 0)
      }
      ctx.resume?.().catch(() => {});
    } catch { ctx.close().catch(() => {}); ctx = null; meter = null; } // 못 재면 자동 멈춤·자막만 빠지고 녹음은 그대로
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
    } else if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {}); // 아이폰은 'interrupted'도 있음
    last = now;
  }, 250);

  return {
    stop() { if (rec.state !== 'inactive') rec.stop(); return finished; },
    finished,
  };
}
