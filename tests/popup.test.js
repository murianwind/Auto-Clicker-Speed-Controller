/**
 * popup.js 시나리오: 실제 파일을 불러와 팝업이 열리는 상황을 흘려 확인합니다.
 */
const { test, assert, assertEqual } = require('./framework');
const { loadScripts } = require('./harness');

const MALICIOUS_SITE = '<img src=x onerror="alert(1)">';

function openPopup(sync = {}) {
  const env = loadScripts(['popup.js'], {
    url: "chrome-extension://test/popup.html",
    sync,
    globals: {
      fetch: () => Promise.reject(new Error("offline")),
      Option: class { constructor(text, value) { this.text = text; this.value = value; } },
      alert: () => {},
      confirm: () => true,
    },
  });
  env.document.dispatchEvent({ type: 'DOMContentLoaded' });
  return env;
}

const siteList = env => env.document.getElementById('siteList');
const shownSites = env => siteList(env).children.map(item => item.children[0].textContent);
/** 요소와 그 아래 모든 자식 요소를 차례로 돌려줍니다. */
const withDescendants = element => [element, ...element.children.flatMap(withDescendants)];

test("[popup] 저장된 사이트 문자열에 HTML이 있어도 글자 그대로 보여 준다", () => {
  const env = openPopup({ allowedSites: [MALICIOUS_SITE] });
  assertEqual(shownSites(env)[0], MALICIOUS_SITE);
});

test("[popup] 사이트 목록을 그릴 때 HTML 문자열로 요소를 만들지 않는다", () => {
  const env = openPopup({ allowedSites: [MALICIOUS_SITE, "netflix"] });
  assertEqual(siteList(env).children.length, 2);
  withDescendants(siteList(env)).forEach(element =>
    assert(element.rawHTML === null, `innerHTML 사용됨: ${element.rawHTML}`));
});

test("[popup] 저장된 사이트가 없으면 목록을 비워 둔다", () => {
  const env = openPopup({ allowedSites: [] });
  assertEqual(siteList(env).children.length, 0);
});

test("[popup] 각 사이트 옆에 삭제 버튼이 있다", () => {
  const env = openPopup({ allowedSites: ["netflix", "plex"] });
  const button = siteList(env).children[1].children[1];
  assert(button.classList.contains('del-btn'), "del-btn 클래스");
  assertEqual(button.dataset.index, "1");
  assertEqual(button.textContent, "삭제");
});

test("[popup] 삭제 버튼을 누르면 그 사이트만 목록과 저장소에서 빠진다", () => {
  const env = openPopup({ allowedSites: ["netflix", MALICIOUS_SITE, "plex"] });
  const button = siteList(env).children[1].children[1];
  siteList(env).dispatchEvent({ type: 'click', target: button });
  assertEqual(env.chrome.storage.sync.data.allowedSites.join("|"), "netflix|plex");
  assertEqual(shownSites(env).join("|"), "netflix|plex");
});

test("[popup] 사이트를 추가하면 소문자로 저장하고 목록에 글자 그대로 보여 준다", () => {
  const env = openPopup({ allowedSites: [] });
  env.document.getElementById('siteInput').value = "  <B>Plex</B> ";
  env.document.getElementById('addSite').dispatchEvent({ type: 'click' });
  assertEqual(env.chrome.storage.sync.data.allowedSites[0], "<b>plex</b>");
  assertEqual(shownSites(env)[0], "<b>plex</b>");
});

// ── 업데이트 확인 버전 비교 (#21) ─────────────────
const isNewer = (latest, current) => openPopup().get('isNewerVersion')(latest, current);

[
  ["3.5.2", "3.5.1", true],
  ["3.10.0", "3.9.9", true],
  ["4.0.0", "3.99.99", true],
  ["3.5.1", "3.5.1", false],
  ["3.5.0", "3.5.1", false],
  ["3.4.10", "3.5.0", false],
  ["3.5", "3.5.0", false],
  ["3.5.0.1", "3.5.0", true],
].forEach(([latest, current, expected]) => {
  test(`[update] 최신 릴리스 ${latest}, 설치 버전 ${current}이면 업데이트 ${expected ? '있음' : '없음'}`, () => {
    assertEqual(isNewer(latest, current), expected);
  });
});

test("[update] 버전 형식이 아니면 업데이트로 안내하지 않는다", () => {
  assertEqual(isNewer("nightly", "3.5.1"), false);
  assertEqual(isNewer("3.5.x", "3.5.1"), false);
  assertEqual(isNewer("", "3.5.1"), false);
});

/** 받은 최신 릴리스로 업데이트 영역을 그린 뒤 배지와 상세 영역을 돌려줍니다. */
function showRelease(tag) {
  const env = openPopup();
  const detail = env.document.getElementById('updateDetail');
  detail.style = { display: "none" };
  env.get('showUpdateResult')({ tag_name: tag, html_url: "https://example.com/release", assets: [] });
  const current = env.chrome.runtime.getManifest().version;
  return { badge: env.document.getElementById('updateBadge'), detail, current };
}

/** 설치 버전의 끝자리를 delta만큼 바꾼 태그를 만듭니다. */
const tagNear = delta => {
  const parts = openPopup().chrome.runtime.getManifest().version.split('.').map(Number);
  parts[parts.length - 1] += delta;
  return `v${parts.join('.')}`;
};

test("[update] 최신 릴리스가 설치 버전보다 낮으면 '최신 버전'으로 보여 주고 상세 영역을 감춘다", () => {
  const { badge, detail, current } = showRelease(tagNear(-1));
  assertEqual(badge.textContent, `최신 버전 v${current}`);
  assertEqual(detail.style.display, "none");
});

test("[update] 최신 릴리스가 설치 버전과 같으면 '최신 버전'으로 보여 준다", () => {
  const { badge, current } = showRelease(tagNear(0));
  assertEqual(badge.textContent, `최신 버전 v${current}`);
});

test("[update] 최신 릴리스가 설치 버전보다 높으면 '업데이트 있음'과 상세 영역을 보여 준다", () => {
  const { badge, detail } = showRelease(tagNear(1));
  assertEqual(badge.textContent, "업데이트 있음");
  assertEqual(detail.style.display, "block");
});
