/**
 * content.js 시나리오: 실제 파일을 vm에서 불러와 확인합니다.
 * 순수 판단 함수는 env.get('함수이름')으로 꺼내 쓰고,
 * 동작은 storage 변경, 클릭, DOM 변경을 흘려서 확인합니다.
 */
const { test, assert, assertEqual, assertNull } = require('./framework');
const { loadScripts, MockElement } = require('./harness');

const NETFLIX_URL = "https://www.netflix.com/watch/123";
const PLEX_URL = "https://app.plex.tv/desktop";

function loadContent({ url = NETFLIX_URL, sync = {} } = {}) {
  return loadScripts(['content.js'], {
    url,
    sync: { allowedSites: ["netflix", "plex"], keywords: "오프닝,줄거리,크레딧", ...sync },
  });
}

// 판단 함수만 쓰는 테스트는 한 번 불러온 환경을 함께 씁니다.
// 처음 쓸 때 불러와서, content.js 불러오기가 실패해도 그 테스트들만 실패로 남습니다.
let shared = null;
const fn = name => (shared = shared || loadContent()).get(name);

// ── 배속 문구 해석 ─────────────────────────────
[
  ["보통", 1.0], ["Normal", 1.0], ["Reset", 1.0],
  ["1.5x", 1.5], ["2x", 2.0], ["0.75x", 0.75], [".5x", 0.5],
].forEach(([text, rate]) => {
  test(`[speed] '${text}' 문구는 ${rate}배속이다`, () => assertEqual(fn('parseSpeedText')(text), rate));
});
test("[speed] 배속이 아닌 문구는 null이다", () => assertNull(fn('parseSpeedText')("다음화")));
test("[speed] 빈 문구는 null이다", () => assertNull(fn('parseSpeedText')("")));

test("[speed] 사용자가 '1.5x' 메뉴를 누르면 영상 배속이 1.5가 된다", () => {
  const env = loadContent({ url: PLEX_URL });
  env.document.video = new MockElement('video', { playbackRate: 1 });
  const menu = new MockElement('button', { text: "1.5x" });
  env.document.body.append(menu);
  env.document.dispatchEvent({ type: 'click', target: menu });
  assertEqual(env.document.video.playbackRate, 1.5);
});

// ── 대상 사이트 판단 ───────────────────────────
test("[site] 등록한 사이트 문자열이 주소에 있으면 대상이다", () => {
  assert(fn('isSiteMatched')("https://www.netflix.com/watch/123", ["netflix"]));
});
test("[site] 대소문자가 달라도 대상이다", () => {
  assert(fn('isSiteMatched')("https://www.Netflix.com/watch/123", ["NETFLIX"]));
});
test("[site] 등록하지 않은 사이트는 대상이 아니다", () => {
  assert(!fn('isSiteMatched')("https://www.youtube.com", ["netflix", "plex"]));
});
test("[site] 등록한 사이트가 없으면 대상이 아니다", () => {
  assert(!fn('isSiteMatched')("https://www.netflix.com", []));
  assert(!fn('isSiteMatched')("https://www.netflix.com", undefined));
});
test("[site] 빈 문자열 사이트는 무시한다", () => {
  assert(!fn('isSiteMatched')("https://www.netflix.com", [""]));
});
test("[site] 다른 사이트 주소의 쿼리나 해시에 등록한 문자열이 있어도 대상이 아니다", () => {
  assert(!fn('isSiteMatched')("https://mail.example.com/login?next=https://www.netflix.com/", ["netflix.com"]));
  assert(!fn('isSiteMatched')("https://mail.example.com/inbox#netflix", ["netflix"]));
});
test("[site] 포트나 경로까지 등록해도 쿼리 앞부분과 맞으면 대상이다", () => {
  assert(fn('isSiteMatched')("http://192.168.0.5:32400/web/index.html?x=1", ["192.168.0.5:32400"]));
  assert(fn('isSiteMatched')("https://app.plex.tv/desktop/#!/server", ["app.plex.tv/desktop"]));
});
test("[site] 다른 사이트 주소의 쿼리에 등록한 문자열이 있어도 DOM 감시를 시작하지 않는다", () => {
  const env = loadContent({ url: "https://mail.example.com/login?next=https://www.netflix.com/" });
  assertEqual(env.activeObserverCount(), 0);
});
test("[site] 대상 사이트에서 불러오면 DOM 감시를 시작한다", () => {
  assertEqual(loadContent().activeObserverCount(), 1);
});
test("[site] 대상이 아닌 사이트에서 불러오면 DOM 감시를 시작하지 않는다", () => {
  assertEqual(loadContent({ url: "https://www.youtube.com/watch" }).activeObserverCount(), 0);
});

// ── 키워드 해석 ────────────────────────────────
test("[keywords] 쉼표로 나눈다", () => {
  const kw = fn('parseKeywords')("오프닝,줄거리,크레딧");
  assertEqual(kw.join("|"), "오프닝|줄거리|크레딧");
});
test("[keywords] 앞뒤 공백을 없앤다", () => {
  assertEqual(fn('parseKeywords')("오프닝, 줄거리 , 크레딧")[1], "줄거리");
});
test("[keywords] 빈 문자열이나 값이 없으면 빈 목록이다", () => {
  assertEqual(fn('parseKeywords')("").length, 0);
  assertEqual(fn('parseKeywords')(undefined).length, 0);
});
test("[keywords] 빈 항목은 뺀다", () => {
  assertEqual(fn('parseKeywords')("오프닝,,크레딧").length, 2);
});

// ── 넷플릭스 종료 임박 판단 ────────────────────
const video = (duration, currentTime) => ({ duration, currentTime });
test("[netflix] 남은 시간이 설정값 이하이면 종료 임박이다", () => {
  assert(fn('isNearEnd')(video(3600, 3591), 10));
});
test("[netflix] 남은 시간이 설정값보다 길면 종료 임박이 아니다", () => {
  assert(!fn('isNearEnd')(video(3600, 3589), 10));
});
test("[netflix] 설정값을 20초로 바꾸면 15초 남았을 때 종료 임박이다", () => {
  assert(fn('isNearEnd')(video(3600, 3585), 20));
});
test("[netflix] 길이가 Infinity, NaN, 0이면 종료 임박이 아니다", () => {
  assert(!fn('isNearEnd')(video(Infinity, 100), 10));
  assert(!fn('isNearEnd')(video(NaN, 0), 10));
  assert(!fn('isNearEnd')(video(0, 0), 10));
});
test("[netflix] 이미 끝까지 재생했으면 종료 임박이 아니다", () => {
  assert(!fn('isNearEnd')(video(100, 100), 10));
});

// ── 플렉스 배속 결정 ───────────────────────────
const plexConfig = { plexYesSub: 1.25, plexNoSub: 1.5 };
test("[plex] 사용자가 바꾼 배속이 가장 우선이다", () => {
  assertEqual(fn('resolvePlexRate')(true, plexConfig, 2.0, true), 2.0);
});
test("[plex] 사용자가 바꾸지 않았고 자막이 있으면 자막 있음 배속이다", () => {
  assertEqual(fn('resolvePlexRate')(true, plexConfig, null, false), 1.25);
});
test("[plex] 사용자가 바꾸지 않았고 자막이 없으면 자막 없음 배속이다", () => {
  assertEqual(fn('resolvePlexRate')(false, plexConfig, null, false), 1.5);
});
test("[plex] 바꿨다는 표시만 있고 배속 값이 없으면 자막 기준 배속이다", () => {
  assertEqual(fn('resolvePlexRate')(false, plexConfig, null, true), 1.5);
});

// ── 플렉스 배속 표시 문구 ──────────────────────
[[1, "보통"], [1.5, "1.5x"], [2, "2x"], [0.75, "0.75x"]].forEach(([rate, label]) => {
  test(`[plexUI] ${rate}배속은 '${label}'로 표시한다`, () => assertEqual(fn('speedToLabel')(rate), label));
});

// ── 설정 변경 반영 ─────────────────────────────
test("[storage] 키워드를 바꾸면 바로 반영한다", () => {
  const env = loadContent();
  env.chrome.storage.sync.set({ keywords: "오프닝, 크레딧" });
  assertEqual(env.get('config').keywords.join("|"), "오프닝|크레딧");
});
test("[storage] 플렉스 자막 없음 배속을 바꾸면 바로 반영한다", () => {
  const env = loadContent();
  env.chrome.storage.sync.set({ plexNoSub: "1.5" });
  assertEqual(env.get('config').plexNoSub, 1.5);
});
test("[storage] 플렉스 자막 있음 배속을 바꾸면 바로 반영한다", () => {
  const env = loadContent();
  env.chrome.storage.sync.set({ plexYesSub: "0.75" });
  assertEqual(env.get('config').plexYesSub, 0.75);
});
test("[storage] 넷플릭스 넘기기 시간을 숫자가 아닌 값으로 바꾸면 10초를 쓴다", () => {
  const env = loadContent();
  env.chrome.storage.sync.set({ netflixSkipSeconds: "abc" });
  assertEqual(env.get('config').netflixSkipSeconds, 10);
});
test("[storage] 관계없는 값이 바뀌면 설정을 그대로 둔다", () => {
  const env = loadContent({ sync: { plexNoSub: "1.25" } });
  env.chrome.storage.sync.set({ someOtherKey: "foo" });
  assertEqual(env.get('config').keywords.join("|"), "오프닝|줄거리|크레딧");
  assertEqual(env.get('config').plexNoSub, 1.25);
});

// ── 호출 경로 연결 ─────────────────────────────
function playVideo(env, props) {
  const video = new MockElement('video', {
    src: "blob:video-1", playbackRate: 1,
    pause() {}, play: () => Promise.resolve(),
    ...props,
  });
  env.document.video = video;
  env.mutate(); // 새 영상 감지
  return video;
}

test("[wiring] 넷플릭스에서 남은 시간이 설정값 이하로 재생되면 다음화 처리를 시작한다", () => {
  const env = loadContent();
  const video = playVideo(env, { duration: 3600, currentTime: 3595 });
  video.dispatchEvent({ type: 'timeupdate', target: video });
  assertEqual(env.get('isProcessing'), true);
});

test("[wiring] 넷플릭스 넘기기 시간을 3초로 두면 5초 남았을 때 다음화 처리를 시작하지 않는다", () => {
  const env = loadContent({ sync: { netflixSkipSeconds: 3 } });
  const video = playVideo(env, { duration: 3600, currentTime: 3595 });
  video.dispatchEvent({ type: 'timeupdate', target: video });
  assertEqual(env.get('isProcessing'), false);
});

function plexWithSubtitles() {
  const env = loadContent({ url: PLEX_URL, sync: { plexYesSub: "1.25", plexNoSub: "1.5" } });
  env.document.body.append(new MockElement('div', { attrs: { 'data-testid': "subtitlesStream" }, text: "한국어" }));
  return env;
}

test("[wiring] 플렉스에서 자막이 있으면 강제 루프가 자막 있음 배속을 적용한다", () => {
  const env = plexWithSubtitles();
  const video = playVideo(env);
  env.clock.advance(1500);
  assertEqual(video.playbackRate, 1.25);
});

test("[wiring] 플렉스에서 사용자가 배속 메뉴를 누르면 강제 루프가 그 배속을 유지한다", () => {
  const env = plexWithSubtitles();
  const video = playVideo(env);
  const menu = new MockElement('button', { text: "2x" });
  env.document.body.append(menu);
  env.document.dispatchEvent({ type: 'click', target: menu });
  env.clock.advance(3000);
  assertEqual(video.playbackRate, 2);
});

test("[switch] 전체 기능이 꺼진 상태로 불러오면 DOM 감시를 시작하지 않는다", () => {
  assertEqual(loadContent({ sync: { masterSwitch: false } }).activeObserverCount(), 0);
});

test("[switch] 같은 영상이 끝나 갈 때 전체 기능이 켜져 있으면 다음화 처리를 시작하고 꺼져 있으면 시작하지 않는다", () => {
  const nearEndProcessing = sync => {
    const env = loadContent({ sync });
    const video = playVideo(env, { duration: 3600, currentTime: 3595 });
    video.dispatchEvent({ type: 'timeupdate', target: video });
    return env.get('isProcessing');
  };
  assertEqual(nearEndProcessing({ masterSwitch: true }), true, "켜진 환경(대조군)");
  assertEqual(nearEndProcessing({ masterSwitch: false }), false, "꺼진 환경");
});

// ── 전체 기능 켜고 끄기 (#3) ───────────────────
const setMasterSwitch = (env, on) => env.chrome.storage.sync.set({ masterSwitch: on });

function clickSpeedMenu(env, text) {
  const menu = new MockElement('button', { text });
  env.document.body.append(menu);
  env.document.dispatchEvent({ type: 'click', target: menu });
}

/** 플렉스에서 "오프닝 건너뛰기" 버튼이 나타났을 때 눌린 횟수를 돌려줍니다. */
function skipButtonClicks(env) {
  const button = new MockElement('button', { text: "오프닝 건너뛰기" });
  env.document.body.append(button);
  env.mutate();
  return button.clickCount;
}

test("[switch] 꺼진 상태로 불러온 뒤 켜면 DOM 감시와 배속 메뉴 감지를 시작한다", () => {
  const env = loadContent({ url: PLEX_URL, sync: { masterSwitch: false } });
  env.document.video = new MockElement('video', { playbackRate: 1 });
  setMasterSwitch(env, true);
  assertEqual(env.activeObserverCount(), 1);
  clickSpeedMenu(env, "1.5x");
  assertEqual(env.document.video.playbackRate, 1.5);
});

test("[switch] 켜진 상태에서 끄면 건너뛰기 버튼을 누르지 않는다", () => {
  const clicksAfter = on => {
    const env = loadContent({ url: PLEX_URL });
    setMasterSwitch(env, on);
    return skipButtonClicks(env);
  };
  assert(clicksAfter(true) > 0, "켜진 환경(대조군)에서는 누름");
  assertEqual(clicksAfter(false), 0, "꺼진 환경");
});

test("[switch] 켜진 상태에서 끄면 배속 메뉴를 눌러도 영상 배속을 바꾸지 않는다", () => {
  const env = loadContent({ url: PLEX_URL });
  env.document.video = new MockElement('video', { playbackRate: 1 });
  setMasterSwitch(env, false);
  clickSpeedMenu(env, "1.5x");
  assertEqual(env.document.video.playbackRate, 1);
});

test("[switch] 넷플릭스 영상을 보다가 끄면 끝나 가도 다음화 처리를 시작하지 않는다", () => {
  const env = loadContent();
  const video = playVideo(env, { duration: 3600, currentTime: 3595 });
  setMasterSwitch(env, false);
  video.dispatchEvent({ type: 'timeupdate', target: video });
  assertEqual(env.get('isProcessing'), false);
});

test("[switch] 껐다가 다시 켜도 DOM 감시와 클릭 감지는 하나씩만 둔다", () => {
  const env = loadContent({ url: PLEX_URL });
  setMasterSwitch(env, false);
  setMasterSwitch(env, true);
  assertEqual(env.activeObserverCount(), 1);
  assertEqual(env.document.listenerCount('click'), 1);
});

test("[switch] 이미 켜진 상태에서 켜짐을 저장해도 DOM 감시와 클릭 감지는 하나씩만 둔다", () => {
  const env = loadContent({ url: PLEX_URL }); // masterSwitch를 저장한 적 없음 = 켜짐
  setMasterSwitch(env, true);
  assertEqual(env.activeObserverCount(), 1);
  assertEqual(env.document.listenerCount('click'), 1);
});

test("[switch] 켜자마자 설정을 다 읽기 전에 끄면 감시를 시작하지 않는다", () => {
  const env = loadContent({ url: PLEX_URL, sync: { masterSwitch: false } });
  env.chrome.storage.sync.holdGets();
  setMasterSwitch(env, true);   // 켜짐: 설정 읽기를 시작했지만 아직 콜백 전
  setMasterSwitch(env, false);  // 바로 꺼짐
  env.chrome.storage.sync.releaseGets(); // 켜짐 때 읽은 값으로 콜백이 늦게 도착
  assertEqual(env.activeObserverCount(), 0);
  assertEqual(env.document.listenerCount('click'), 0);
});

test("[switch] 설정을 다 읽기 전에 켜고 끄고 다시 켜도 감시와 클릭 감지는 하나씩만 둔다", () => {
  const env = loadContent({ url: PLEX_URL, sync: { masterSwitch: false } });
  env.chrome.storage.sync.holdGets();
  setMasterSwitch(env, true);
  setMasterSwitch(env, false);
  setMasterSwitch(env, true);
  env.chrome.storage.sync.releaseGets(); // 켜짐 두 번의 읽기 콜백이 늦게 함께 도착
  assertEqual(env.activeObserverCount(), 1);
  assertEqual(env.document.listenerCount('click'), 1);
});

test("[switch] 넷플릭스를 보다가 껐다 켜면 같은 영상에 종료 임박 감지가 하나만 붙는다", () => {
  const env = loadContent();
  const video = playVideo(env, { duration: 3600, currentTime: 100 });
  setMasterSwitch(env, false);
  setMasterSwitch(env, true);
  env.mutate();
  assertEqual(video.listenerCount('timeupdate'), 1);
});

test("[switch] 끄면 디버그 로그에 세션 초기화 이유를 남긴다", () => {
  const env = loadContent();
  setMasterSwitch(env, false);
  const logs = env.chrome.storage.local.data.debugLogs || [];
  assert(logs.some(line => line.includes('마스터 스위치 OFF')), logs.join('\n'));
});

test("[switch] 대상이 아닌 사이트에서는 켜도 DOM 감시를 시작하지 않는다", () => {
  const env = loadContent({ url: "https://www.youtube.com", sync: { masterSwitch: false } });
  setMasterSwitch(env, true);
  assertEqual(env.activeObserverCount(), 0);
  assertEqual(env.document.listenerCount('click'), 0);
});

// ── 넷플릭스 오프닝/줄거리 건너뛰기 재시도 (#1) ─
function netflixSkipButton(env) {
  const button = new MockElement('button', { text: "오프닝 건너뛰기" });
  env.document.body.append(button);
  return button;
}

const skipClickLogs = env => (env.chrome.storage.local.data.debugLogs || [])
  .filter(line => line.includes('[자동클릭]') && line.includes('오프닝 건너뛰기'));

test("[netflix-skip] 건너뛰기 버튼이 보이는 동안 화면이 여러 번 바뀌어도 한 번만 누르고 재시도도 하나만 돈다", () => {
  const env = loadContent();
  const button = netflixSkipButton(env);
  // 화면 확인 5번(300ms 간격, 1.5초): 처음 확인(300ms)에 1번 누르고,
  // 재시도가 하나라면 700·1100·1500ms에 3번 더 누릅니다.
  for (let i = 0; i < 5; i++) env.mutate();
  assertEqual(button.clickCount, 1 + 3);
});

test("[netflix-skip] 건너뛰기 버튼이 보이는 동안 화면이 여러 번 바뀌어도 클릭 로그는 한 번만 남긴다", () => {
  const env = loadContent();
  netflixSkipButton(env);
  for (let i = 0; i < 5; i++) env.mutate();
  assertEqual(skipClickLogs(env).length, 1);
});

test("[netflix-skip] 버튼이 계속 남아 있으면 400ms 간격으로 8번까지만 다시 누른다", () => {
  const env = loadContent();
  const button = netflixSkipButton(env);
  env.mutate();
  env.clock.advance(400 * 12);
  assertEqual(button.clickCount, 1 + 8);
});

test("[netflix-skip] 버튼이 사라지면 재시도를 멈추고, 다시 나타나면 다시 누른다", () => {
  const env = loadContent();
  const button = netflixSkipButton(env);
  env.mutate();
  button.offsetParent = null; // 화면에서 사라짐
  env.clock.advance(400 * 3);
  assertEqual(button.clickCount, 1, "사라진 뒤에는 누르지 않음");
  button.offsetParent = {};
  env.mutate();
  assertEqual(button.clickCount, 2, "다시 나타나면 누름");
});

test("[netflix-skip] 재시도 8번이 끝난 뒤에도 버튼이 남아 있으면 다음 화면 변화에서 다시 누르고 로그도 다시 남긴다", () => {
  const env = loadContent();
  const button = netflixSkipButton(env);
  env.mutate();
  env.clock.advance(400 * 8); // 재시도 소진
  assertEqual(button.clickCount, 1 + 8);
  env.mutate();
  assertEqual(button.clickCount, 1 + 8 + 1, "다시 누름");
  assertEqual(skipClickLogs(env).length, 2, "클릭 로그도 다시 남김");
  env.clock.advance(400);
  assertEqual(button.clickCount, 1 + 8 + 2, "새 재시도가 돎");
});

test("[netflix-skip] 오프닝 재시도 중에 줄거리 버튼이 함께 보이면 재시도는 하나만 두고 줄거리 버튼은 누르지 않는다", () => {
  const env = loadContent();
  const opening = netflixSkipButton(env);
  env.mutate();
  const recap = new MockElement('button', { text: "줄거리 건너뛰기" });
  env.document.body.append(recap);
  env.mutate();
  env.clock.advance(400);
  assertEqual(recap.clickCount, 0, "오프닝 재시도가 도는 동안 줄거리 버튼은 누르지 않음");
  assertEqual(opening.clickCount, 2, "오프닝 재시도 하나만 돎");
});

test("[netflix-skip] 재시도 중에 전체 기능을 끄면 더 누르지 않는다", () => {
  const env = loadContent();
  const button = netflixSkipButton(env);
  env.mutate();
  setMasterSwitch(env, false);
  env.clock.advance(400 * 5);
  assertEqual(button.clickCount, 1);
});

test("[netflix-skip] 재시도 중에도 목록 뒤에 있는 다른 키워드 버튼은 누른다", () => {
  const env = loadContent({ sync: { keywords: "오프닝,줄거리,크레딧,다음화" } });
  netflixSkipButton(env);
  const next = new MockElement('button', { text: "다음화" });
  env.document.body.append(next);
  env.mutate(); // 건너뛰기를 처음 누르는 화면 변화
  const before = next.clickCount;
  env.mutate(); // 재시도 중인 화면 변화
  assertEqual(next.clickCount, before + 1);
});

test("[netflix-skip] 재시도 중 오프닝 버튼이 줄거리 버튼으로 바뀌면 기존 재시도를 멈추고 다음 화면 변화에서 새로 누른다", () => {
  const env = loadContent();
  const opening = netflixSkipButton(env);
  env.mutate();
  opening.offsetParent = null; // 오프닝 버튼이 사라지고
  const recap = new MockElement('button', { text: "줄거리 건너뛰기" });
  env.document.body.append(recap); // 줄거리 버튼이 나타남
  env.clock.advance(400);
  assertEqual(recap.clickCount, 0, "기존 재시도는 오프닝 버튼만 찾으므로 멈춤");
  env.mutate();
  assertEqual(recap.clickCount, 1, "다음 화면 변화에서 줄거리 버튼을 새로 누름");
  env.clock.advance(400);
  assertEqual(recap.clickCount, 2, "줄거리 버튼으로 재시도");
});

// ── 화면 변화 처리 묶기 (#4) ─────────────────
/** 화면 전체 글자(body.innerText)를 읽은 횟수를 셉니다. */
function countBodyTextReads(env) {
  const counter = { count: 0 };
  Object.defineProperty(env.document.body, 'innerText', {
    configurable: true,
    get() { counter.count++; return ""; },
  });
  return counter;
}

test("[batch] 300ms 안에 화면이 여러 번 바뀌어도 화면 확인은 300ms 뒤 한 번만 한다", () => {
  const env = loadContent();
  const reads = countBodyTextReads(env);
  for (let i = 0; i < 10; i++) env.notifyMutation();
  assertEqual(reads.count, 0, "바뀐 즉시는 확인하지 않음");
  env.clock.advance(300);
  assertEqual(reads.count, 1);
});

test("[batch] 화면이 쉬지 않고 바뀌어도 300ms마다 한 번은 확인한다", () => {
  const env = loadContent();
  const reads = countBodyTextReads(env);
  for (let t = 0; t < 1000; t += 100) { env.notifyMutation(); env.clock.advance(100); }
  assertEqual(reads.count, 3, "1초 동안 300ms·600ms·900ms에 확인");
});

test("[batch] 넷플릭스 건너뛰기 버튼은 화면이 바뀐 뒤 300ms 안에 누른다", () => {
  const env = loadContent();
  const button = netflixSkipButton(env);
  env.notifyMutation();
  env.clock.advance(299);
  assertEqual(button.clickCount, 0);
  env.clock.advance(1);
  assertEqual(button.clickCount, 1);
});

test("[batch] 확인을 기다리는 중에 전체 기능을 끄면 그 확인을 하지 않는다", () => {
  const env = loadContent();
  const button = netflixSkipButton(env);
  env.notifyMutation();
  setMasterSwitch(env, false);
  env.clock.advance(300);
  assertEqual(button.clickCount, 0);
});

test("[batch] 확인을 기다리는 중에 껐다 바로 켜도 다음 변화에서 화면 확인은 한 번만 한다", () => {
  const env = loadContent();
  const reads = countBodyTextReads(env);
  env.notifyMutation();
  setMasterSwitch(env, false);
  setMasterSwitch(env, true);
  env.notifyMutation();
  env.clock.advance(300);
  assertEqual(reads.count, 1);
});

test("[batch] 오류 코드 NSES-UHX가 보이면 300ms 뒤 뒤로 가고 버튼은 누르지 않는다", () => {
  const env = loadContent();
  const button = netflixSkipButton(env);
  env.document.body.innerText = "오류 NSES-UHX";
  env.notifyMutation();
  assertEqual(env.window.history.backCount, 0, "바뀐 즉시는 확인하지 않음");
  env.clock.advance(300);
  assertEqual(env.window.history.backCount, 1);
  assertEqual(button.clickCount, 0);
});

test("[batch] 화면 변화 묶음 시간 상수가 없는 스크립트에서 mutate()를 쓰면 조용히 넘어가지 않고 오류를 낸다", () => {
  const env = loadScripts(['background.js'], {});
  let error = null;
  try { env.mutate(); } catch (e) { error = e; }
  assert(error && /DOM_BATCH_MS/.test(error.message), String(error));
});

// ── 재생 시 전체화면 시도 (#2) ─────────────────
/** 전체화면 요청 횟수를 세도록 documentElement를 바꿉니다. */
function countFullscreenRequests(env) {
  const counter = { count: 0 };
  env.document.documentElement.requestFullscreen = () => { counter.count++; return Promise.resolve(); };
  return counter;
}

test("[play] 같은 영상 요소에서 src만 여러 번 바뀌어도 재생 감지는 하나만 붙는다", () => {
  const env = loadContent();
  const video = playVideo(env);
  ["blob:video-2", "blob:video-3", "blob:video-4"].forEach(src => { video.src = src; env.mutate(); });
  assertEqual(video.listenerCount('play'), 1);
});

test("[play] 일시정지 후 다시 재생하면 전체화면을 한 번만 시도한다", () => {
  const env = loadContent();
  const video = playVideo(env);
  ["blob:video-2", "blob:video-3"].forEach(src => { video.src = src; env.mutate(); });
  const requests = countFullscreenRequests(env);
  video.dispatchEvent({ type: 'play', target: video });
  assertEqual(requests.count, 1);
});

test("[play] 다른 영상 요소로 바뀌면 이전 요소의 재생 감지를 뗀다", () => {
  const env = loadContent();
  const first = playVideo(env);
  playVideo(env, { src: "blob:video-2" });
  assertEqual(first.listenerCount('play'), 0);
});

test("[play] 전체 기능을 껐다 다시 켜면 남아 있는 같은 영상에 재생 감지가 하나 붙고 전체화면을 한 번 시도한다", () => {
  const env = loadContent();
  const video = playVideo(env);
  setMasterSwitch(env, false);
  setMasterSwitch(env, true);
  env.mutate(); // 다시 켠 뒤 같은 영상을 새 영상으로 감지
  assertEqual(video.listenerCount('play'), 1);
  const requests = countFullscreenRequests(env);
  video.dispatchEvent({ type: 'play', target: video });
  assertEqual(requests.count, 1);
});

test("[play] 넷플릭스에서 같은 영상 요소의 src가 여러 번 바뀌어도 종료 임박 감지는 하나만 붙는다", () => {
  const env = loadContent();
  const video = playVideo(env, { duration: 3600, currentTime: 100 });
  ["blob:video-2", "blob:video-3", "blob:video-4"].forEach(src => { video.src = src; env.mutate(); });
  assertEqual(video.listenerCount('timeupdate'), 1);
});

test("[play] 넷플릭스에서 다른 영상 요소로 바뀌면 이전 요소의 종료 임박 감지를 뗀다", () => {
  const env = loadContent();
  const first = playVideo(env, { duration: 3600, currentTime: 100 });
  playVideo(env, { src: "blob:video-2", duration: 3600, currentTime: 100 });
  assertEqual(first.listenerCount('timeupdate'), 0);
});

test("[play] 전체 기능을 끄면 재생 감지를 떼어 전체화면을 시도하지 않는다", () => {
  const env = loadContent();
  const video = playVideo(env);
  setMasterSwitch(env, false);
  const requests = countFullscreenRequests(env);
  video.dispatchEvent({ type: 'play', target: video });
  assertEqual(requests.count, 0);
});

test("[wiring] 플렉스에서 배속을 바꾼 뒤 페이지를 이동하면 다음 영상은 다시 자막 기준 배속을 따른다", () => {
  const env = plexWithSubtitles();
  playVideo(env);
  const menu = new MockElement('button', { text: "2x" });
  env.document.body.append(menu);
  env.document.dispatchEvent({ type: 'click', target: menu });
  env.window.dispatchEvent({ type: 'popstate' });
  const next = playVideo(env, { src: "blob:video-2" });
  env.clock.advance(1500);
  assertEqual(next.playbackRate, 1.25);
});

// ── 넷플릭스 다음화 버튼 탐색 정리 (#15) ─────────
/** 종료 직전 영상에서 pause/play 콤보를 시작합니다. (다음화 버튼 탐색 타이머가 걸린 상태) */
function startNextEpisodeSearch(env) {
  const video = playVideo(env, {
    duration: 3600, currentTime: 3595, paused: false,
    pause() { this.paused = true; },
    play() { this.paused = false; return Promise.resolve(); },
  });
  video.dispatchEvent({ type: 'timeupdate', target: video });
  return video;
}

/** OSD의 다음화 버튼(SVG 경로를 품은 button)을 화면에 넣고, 눌린(click 이벤트) 횟수를 셉니다. */
function showNextEpisodeButton(env) {
  const button = new MockElement('button');
  button.append(new MockElement('path', { attrs: { d: env.get('NETFLIX_NEXT_PATH') } }));
  env.document.body.append(button);
  const clicks = { count: 0 };
  button.addEventListener('click', () => clicks.count++);
  return clicks;
}

test("[netflix-next] 다음화 버튼 탐색 중에 버튼이 나타나면 한 번 누른다 (대조군)", () => {
  const env = loadContent();
  startNextEpisodeSearch(env);
  env.clock.advance(50);
  const clicks = showNextEpisodeButton(env);
  env.clock.advance(1000);
  assertEqual(clicks.count, 1);
});

[
  ["재생 재개(50ms) 전에", 10],
  ["버튼 탐색 interval이 도는 중에", 450],
].forEach(([when, elapsed]) => {
  test(`[netflix-next] ${when} 전체 기능을 끄면 다음화 버튼이 나타나도 누르지 않는다`, () => {
    const env = loadContent();
    startNextEpisodeSearch(env);
    env.clock.advance(elapsed);
    setMasterSwitch(env, false);
    const clicks = showNextEpisodeButton(env);
    env.clock.advance(11000);
    assertEqual(clicks.count, 0);
  });

  test(`[netflix-next] ${when} 페이지를 이동하면 다음화 버튼이 나타나도 누르지 않는다`, () => {
    const env = loadContent();
    startNextEpisodeSearch(env);
    env.clock.advance(elapsed);
    env.window.dispatchEvent({ type: 'popstate' });
    const clicks = showNextEpisodeButton(env);
    env.clock.advance(11000);
    assertEqual(clicks.count, 0);
  });
});

test("[netflix-next] 전체 기능을 끄면 다음화 버튼 탐색 타이머가 하나도 남지 않는다", () => {
  const env = loadContent();
  startNextEpisodeSearch(env);
  env.clock.advance(450);
  setMasterSwitch(env, false);
  assertEqual(env.clock.timers.size, 0, `남은 타이머 ${env.clock.timers.size}개`);
});

test("[netflix-next] 다음화 버튼을 끝내 못 찾으면 실패 로그를 남기고 다음화 처리 잠금을 푼다", () => {
  const env = loadContent();
  startNextEpisodeSearch(env);
  env.clock.advance(50 + 200 * 50);
  assertEqual(env.get('isProcessing'), false);
  const logs = env.chrome.storage.local.data.debugLogs || [];
  assert(logs.some(line => line.includes('다음화 버튼을 찾을 수 없음')), "실패 로그");
});

test("[netflix-next] 다음화 버튼 탐색 중에 영상이 바뀌면 새 영상에서 다음화 버튼이 나타나도 누르지 않는다", () => {
  const env = loadContent();
  startNextEpisodeSearch(env);
  env.clock.advance(450);
  playVideo(env, { src: "blob:video-2", duration: 3600, currentTime: 10 }); // 화면 확인까지 실행
  const clicks = showNextEpisodeButton(env);
  env.clock.advance(11000);
  assertEqual(clicks.count, 0);
});

test("[netflix-next] 재생 재개(50ms) 전에 전체 기능을 끄면 영상을 다시 재생해 일시정지로 남기지 않는다", () => {
  const env = loadContent();
  const video = startNextEpisodeSearch(env);
  env.clock.advance(10);
  assertEqual(video.paused, true, "콤보가 영상을 멈춘 상태(전제)");
  setMasterSwitch(env, false);
  assertEqual(video.paused, false);
});

// ── 다음화 버튼 탐색 실패 뒤 반복 방지 (#31) ──────
/** 콤보를 시작한 뒤 버튼 없이 탐색 시간을 다 보냅니다. pause 횟수는 video.pauseCount로 셉니다. */
function failNextEpisodeSearch(env) {
  const video = playVideo(env, {
    src: "blob:video-1", duration: 3600, currentTime: 3595, paused: false, pauseCount: 0,
    pause() { this.paused = true; this.pauseCount++; },
    play() { this.paused = false; return Promise.resolve(); },
  });
  sendTimeUpdate(video);
  env.clock.advance(50 + 200 * 50);
  assertEqual(video.pauseCount, 1, "첫 콤보(전제)");
  return video;
}
const sendTimeUpdate = video => video.dispatchEvent({ type: 'timeupdate', target: video });

test("[netflix-next] 다음화 버튼을 못 찾은 영상은 timeupdate가 다시 와도 일시정지하지 않는다", () => {
  const env = loadContent();
  const video = failNextEpisodeSearch(env);
  for (let i = 0; i < 3; i++) {
    sendTimeUpdate(video);
    env.clock.advance(11000);
  }
  assertEqual(video.pauseCount, 1);
});

test("[netflix-next] 크레딧 버튼이 감지된 영상도 다음화 버튼을 못 찾은 뒤에는 다시 일시정지하지 않는다", () => {
  const env = loadContent();
  const video = failNextEpisodeSearch(env);
  env.window.netflixCreditFound = true;
  video.currentTime = 3000; // 종료 임박이 아니어도 크레딧 감지만으로 시작하던 경우
  sendTimeUpdate(video);
  env.clock.advance(11000);
  assertEqual(video.pauseCount, 1);
});

/** 종료 임박이 아닌 시점에 크레딧 감지로 시작한 콤보가 버튼을 못 찾은 상태를 만듭니다. */
function failCreditSearch(env) {
  const video = playVideo(env, {
    src: "blob:video-1", duration: 3600, currentTime: 3000, paused: false, pauseCount: 0,
    pause() { this.paused = true; this.pauseCount++; },
    play() { this.paused = false; return Promise.resolve(); },
  });
  env.window.netflixCreditFound = true;
  sendTimeUpdate(video);
  env.clock.advance(12000);
  assertEqual(video.pauseCount, 1, "크레딧 콤보(전제)");
  return video;
}

test("[netflix-next] 크레딧 감지 콤보가 실패한 영상은 종료 임박 전에는 다시 일시정지하지 않는다", () => {
  const env = loadContent();
  const video = failCreditSearch(env);
  sendTimeUpdate(video);
  env.clock.advance(12000);
  assertEqual(video.pauseCount, 1);
});

test("[netflix-next] 크레딧 감지 콤보가 실패해도 종료 임박에는 한 번 더 시도한다", () => {
  const env = loadContent();
  const video = failCreditSearch(env);
  video.currentTime = 3595;
  sendTimeUpdate(video);
  assertEqual(video.pauseCount, 2);
});

test("[netflix-next] 종료 임박 콤보까지 실패하면 더 일시정지하지 않는다", () => {
  const env = loadContent();
  const video = failCreditSearch(env);
  video.currentTime = 3595;
  sendTimeUpdate(video);
  env.clock.advance(12000);
  for (let i = 0; i < 3; i++) {
    sendTimeUpdate(video);
    env.clock.advance(12000);
  }
  assertEqual(video.pauseCount, 2);
});

test("[netflix-next] 탐색에 실패한 뒤 영상이 바뀌면 새 영상에서는 다시 콤보를 시작한다", () => {
  const env = loadContent();
  const video = failNextEpisodeSearch(env);
  video.src = "blob:video-2";
  env.mutate();
  sendTimeUpdate(video);
  assertEqual(video.pauseCount, 2);
});

test("[netflix-next] 탐색에 실패한 뒤 페이지를 이동하면 같은 영상 주소라도 다시 콤보를 시작한다", () => {
  const env = loadContent();
  const video = failNextEpisodeSearch(env);
  env.window.dispatchEvent({ type: 'popstate' });
  env.mutate();
  sendTimeUpdate(video);
  assertEqual(video.pauseCount, 2);
});

test("[netflix-next] 탐색에 실패한 뒤에도 다음화 버튼이 나타나면 화면 감시가 누른다", () => {
  const env = loadContent();
  failNextEpisodeSearch(env);
  const clicks = showNextEpisodeButton(env);
  env.mutate();
  assertEqual(clicks.count, 1);
});

// ── 디버그 로그와 대상 사이트 (보안 점검) ─────────
const debugLogs = env => env.chrome.storage.local.data.debugLogs || [];

test("[log] 대상이 아닌 사이트에서 페이지를 이동해도 디버그 로그를 남기지 않는다", () => {
  const env = loadContent({ url: "https://mail.example.com/inbox?token=secret#msg" });
  env.window.dispatchEvent({ type: 'popstate' });
  assertEqual(debugLogs(env).length, 0, debugLogs(env).join('\n'));
});

test("[log] 대상이 아닌 사이트에서 전체 기능을 꺼도 디버그 로그를 남기지 않는다", () => {
  const env = loadContent({ url: "https://mail.example.com/inbox?token=secret" });
  setMasterSwitch(env, false);
  assertEqual(debugLogs(env).length, 0, debugLogs(env).join('\n'));
});

test("[log] 대상 사이트의 로그에는 주소의 쿼리와 해시를 빼고 origin과 경로만 남긴다", () => {
  const env = loadContent({ url: "https://www.netflix.com/watch/123?trackId=abc&token=secret#t=10" });
  env.window.dispatchEvent({ type: 'popstate' });
  const logs = debugLogs(env);
  assert(logs.some(line => line.endsWith('URL: https://www.netflix.com/watch/123')), logs.join('\n'));
  assert(logs.every(line => !line.includes('secret') && !line.includes('#t=')), logs.join('\n'));
});

test("[log] 대상 사이트에서 전체 기능을 끈 뒤 페이지를 이동하면 로그를 더 남기지 않는다", () => {
  const env = loadContent();
  setMasterSwitch(env, false);
  const before = debugLogs(env).length;
  env.window.dispatchEvent({ type: 'popstate' });
  assertEqual(debugLogs(env).length, before, debugLogs(env).join('\n'));
});

// ── 페이지 이동 시 영상 리스너 정리 (#26) ─────────
test("[session] 넷플릭스에서 페이지를 이동하면 이전 영상의 종료 임박 감지가 다음화 처리를 시작하지 않는다", () => {
  const env = loadContent();
  const video = playVideo(env, { duration: 3600, currentTime: 100 });
  env.window.dispatchEvent({ type: 'popstate' });
  video.currentTime = 3595;
  video.dispatchEvent({ type: 'timeupdate', target: video });
  assertEqual(env.get('isProcessing'), false);
  assertEqual(video.listenerCount('timeupdate'), 0);
  assertEqual(video.listenerCount('play'), 0);
});

test("[session] 페이지를 이동하면 크레딧 버튼을 봤다는 표시를 지운다", () => {
  const env = loadContent();
  playVideo(env, { duration: 3600, currentTime: 100 });
  env.window.netflixCreditFound = true;
  env.window.dispatchEvent({ type: 'popstate' });
  assertEqual(env.window.netflixCreditFound, false);
});

test("[session] 넷플릭스에서 페이지를 이동한 뒤 같은 영상이 남아 있으면 다음 화면 변화에서 종료 임박 감지가 하나만 다시 붙는다", () => {
  const env = loadContent();
  const video = playVideo(env, { duration: 3600, currentTime: 100 });
  env.window.dispatchEvent({ type: 'popstate' });
  env.mutate();
  assertEqual(video.listenerCount('timeupdate'), 1);
  video.currentTime = 3595;
  video.dispatchEvent({ type: 'timeupdate', target: video });
  assertEqual(env.get('isProcessing'), true);
});

// ── 대상 사이트 목록 변경 반영 (#19) ─────────────
test("[site] 열린 페이지를 대상 사이트로 추가하면 바로 DOM 감시를 시작한다", () => {
  const env = loadContent({ url: "https://www.youtube.com/watch", sync: { allowedSites: ["netflix"] } });
  assertEqual(env.activeObserverCount(), 0, "전제: 대상 아님");
  env.chrome.storage.sync.set({ allowedSites: ["netflix", "youtube"] });
  assertEqual(env.activeObserverCount(), 1);
  assertEqual(env.document.listenerCount('click'), 1);
});

test("[site] 열린 페이지를 대상 사이트에서 지우면 바로 기능을 멈춘다", () => {
  const env = loadContent();
  const video = playVideo(env, { duration: 3600, currentTime: 100 });
  env.chrome.storage.sync.set({ allowedSites: ["plex"] });
  assertEqual(env.activeObserverCount(), 0);
  assertEqual(env.document.listenerCount('click'), 0);
  assertEqual(video.listenerCount('timeupdate'), 0);
});

test("[site] 영상 재생 중 대상 사이트에서 지웠다가 다시 추가하면 감시와 영상 감지가 하나씩 돌아온다", () => {
  const env = loadContent();
  const video = playVideo(env, { duration: 3600, currentTime: 100 });
  env.chrome.storage.sync.set({ allowedSites: ["plex"] });
  env.chrome.storage.sync.set({ allowedSites: ["plex", "netflix"] });
  env.mutate();
  assertEqual(env.activeObserverCount(), 1);
  assertEqual(env.document.listenerCount('click'), 1);
  assertEqual(video.listenerCount('timeupdate'), 1);
  assertEqual(video.listenerCount('play'), 1);
});

test("[site] 전체 기능이 꺼진 상태에서 대상 사이트로 추가해도 감시를 시작하지 않는다", () => {
  const env = loadContent({ url: "https://www.youtube.com/watch", sync: { allowedSites: ["netflix"], masterSwitch: false } });
  env.chrome.storage.sync.set({ allowedSites: ["youtube"] });
  assertEqual(env.activeObserverCount(), 0);
});

test("[site] 대상 사이트 목록이 바뀌어도 이 페이지가 계속 대상이면 감시는 하나만 둔다", () => {
  const env = loadContent();
  env.chrome.storage.sync.set({ allowedSites: ["netflix", "plex", "youtube"] });
  assertEqual(env.activeObserverCount(), 1);
  assertEqual(env.document.listenerCount('click'), 1);
});

// ── 다음화 처리 잠금 (#24) ──────────────────────
/** 플렉스에서 크레딧 버튼과 다음화 버튼을 화면에 넣고, 다음화 버튼이 눌린 횟수를 셉니다. */
function showPlexCredits(env) {
  const credit = new MockElement('button', { text: "크레딧 건너뛰기" });
  const next = new MockElement('button', { attrs: { 'data-testid': "nextButton" } });
  env.document.body.append(credit, next);
  const clicks = { count: 0 };
  next.addEventListener('click', () => clicks.count++);
  return clicks;
}

test("[lock] 플렉스 크레딧에서 다음화를 누르면 3초 동안은 다시 누르지 않고 3초 뒤에는 다시 누른다", () => {
  const env = loadContent({ url: PLEX_URL });
  const clicks = showPlexCredits(env);
  env.mutate();
  assertEqual(clicks.count, 1);
  env.clock.advance(2000);
  env.mutate();
  assertEqual(clicks.count, 1, "잠금 중");
  env.clock.advance(1000);
  env.mutate();
  assertEqual(clicks.count, 2);
});

test("[lock] 플렉스 다음화 잠금 중에 페이지를 이동하면 잠금이 풀리고 잠금 타이머가 남지 않는다", () => {
  const env = loadContent({ url: PLEX_URL });
  showPlexCredits(env);
  env.mutate();
  assertEqual(env.get('isProcessing'), true, "전제: 잠금");
  env.window.dispatchEvent({ type: 'popstate' });
  assertEqual(env.get('isProcessing'), false);
  assertEqual(env.clock.timers.size, 0, `남은 타이머 ${env.clock.timers.size}개`);
});

test("[lock] 넷플릭스 화면 감시로 다음화 버튼을 누르면 5초 뒤 잠금이 풀린다", () => {
  const env = loadContent();
  playVideo(env, { duration: 3600, currentTime: 3595 });
  const clicks = showNextEpisodeButton(env);
  env.mutate();
  assertEqual(clicks.count, 1);
  assertEqual(env.get('isProcessing'), true);
  env.clock.advance(5000);
  assertEqual(env.get('isProcessing'), false);
});
