// ST-05 조용하면 자동 멈춤 판단 (화면과 분리 → tests/wav.test.mjs에서 시험)
// rule: { silence_rms, auto_stop_voice_sec, auto_stop_silent_sec, auto_stop_grace_sec } (app_settings 표 값)
// - 말소리가 voice_sec 이상 쌓인 뒤부터 셈 → 기침·부스럭 한 번으로 켜지지 않음 (문장을 눈으로 읽는 동안 안 멈춤)
// - 조용함이 silent_sec 넘으면 'warn'(남은 초), silent_sec + grace_sec 넘으면 'stop'(조용했던 초). 다시 말하면 처음부터.
export function autoStopper(rule) {
  let voiced = 0; let quiet = 0;
  return (rms, dt) => {
    dt = Math.min(dt, 0.5); // 화면이 잠깐 숨겨졌다 돌아와도 한꺼번에 세지 않음
    if (rms >= rule.silence_rms) { voiced += dt; quiet = 0; return { state: 'talking' }; }
    if (voiced < rule.auto_stop_voice_sec) return { state: 'waiting' };
    quiet += dt;
    const left = rule.auto_stop_silent_sec + rule.auto_stop_grace_sec - quiet;
    if (left <= 0) return { state: 'stop', quiet };
    if (quiet >= rule.auto_stop_silent_sec) return { state: 'warn', left: Math.ceil(left) };
    return { state: 'quiet' };
  };
}
