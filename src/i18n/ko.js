// 화면 문구는 모두 여기에. 원장님이 직접 고칠 수 있음.
export default {
  appName: 'Speaking Box',
  comingSoon: '녹음 숙제 프로그램을 준비하고 있어요.',

  // ST-01 학생 로그인
  codeTitle: '반 코드를 입력해 주세요',
  codeHelp: '선생님께 받은 6자리 코드예요.',
  codePlaceholder: '예: AB12CD',
  next: '다음',
  whoTitle: '누구세요?',
  whoHelp: '내 이름을 눌러 주세요.',
  changeClass: '반 코드 다시 입력',
  pinTitle: (name) => `${name}, 비밀번호 4자리를 눌러 주세요`,
  back: '뒤로',
  hello: (name) => `안녕하세요, ${name}!`,
  logout: '로그아웃',
  loading: '잠깐만 기다려 주세요…',

  // 오류 안내
  err: {
    bad_code: '반 코드가 맞지 않아요. 선생님께 다시 확인해 주세요.',
    not_found: '이름을 찾을 수 없어요. 반 코드를 다시 입력해 주세요.',
    wrong_pin: (left) => `비밀번호가 틀렸어요. ${left}번 더 해 볼 수 있어요.`,
    locked: (min) => `비밀번호를 여러 번 틀려서 잠겼어요. ${min}분 뒤에 다시 해 주세요.`,
    no_pin: '아직 비밀번호가 없어요. 선생님께 말씀해 주세요.',
    network: '인터넷 연결을 확인하고 다시 해 주세요.',
    server_error: '잠시 문제가 생겼어요. 조금 뒤에 다시 해 주세요.',
  },
};
