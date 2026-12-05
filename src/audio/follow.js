// 노래방 자막: 지금까지 들린 말 → 본문에서 몇 번째 단어까지 읽었는지 (화면과 분리 → tests/wav.test.mjs에서 시험)
// 들린 단어를 하나씩 보며 본문의 "다음 몇 단어" 안에서 같은 단어를 찾으면 그 뒤로 넘어감.
// 못 알아들은 단어가 있어도 LOOK개 안에서 다음 단어가 맞으면 따라잡음. 뒤로는 안 감(깜빡임 방지).
const LOOK = 4;
export const normWord = (s) => (s ?? '').toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9']/g, '');

export function follower(reference) {
  const keys = reference.split(/\s+/).filter(Boolean).map(normWord);
  let best = 0;
  return (texts) => {
    const said = texts.join(' ').split(/\s+/).map(normWord).filter(Boolean);
    let at = 0;
    for (const w of said) {
      const k = keys.slice(at, at + LOOK).indexOf(w);
      if (k >= 0) at += k + 1;
    }
    best = Math.max(best, at);
    return best;
  };
}
