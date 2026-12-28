/**
 * popup.js 시나리오: 실제 파일을 불러와 팝업이 열리는 상황을 흘려 확인합니다.
 */
const fs = require('fs');
const path = require('path');
const { test, assert, assertEqual } = require('./framework');
const { loadScripts, MockElement } = require('./harness');

const MALICIOUS_SITE = '<img src=x onerror="alert(1)">';

function openPopup(sync = {}, { fetch = () => Promise.reject(new Error("offline")) } = {}) {
  const env = loadScripts(['popup.js'], {
    url: "chrome-extension://test/popup.html",
    sync,
    globals: {
      fetch,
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

// 어떤 설치 버전보다 낮거나 높은 고정 태그 (끝자리가 0인 버전에서도 숫자 비교를 확인하도록)
const LOWER_TAG = "v0.0.1";
const HIGHER_TAG = "v999.0.0";

test("[update] 최신 릴리스가 설치 버전보다 낮으면 '최신 버전'으로 보여 주고 상세 영역을 감춘다", () => {
  const { badge, detail, current } = showRelease(LOWER_TAG);
  assertEqual(badge.textContent, `최신 버전 v${current}`);
  assertEqual(detail.style.display, "none");
});

test("[update] 최신 릴리스가 설치 버전과 같으면 '최신 버전'으로 보여 준다", () => {
  const current = openPopup().chrome.runtime.getManifest().version;
  const { badge } = showRelease(`v${current}`);
  assertEqual(badge.textContent, `최신 버전 v${current}`);
});

test("[update] 최신 릴리스가 설치 버전보다 높으면 '업데이트 있음'과 상세 영역을 보여 준다", () => {
  const { badge, detail } = showRelease(HIGHER_TAG);
  assertEqual(badge.textContent, "업데이트 있음");
  assertEqual(detail.style.display, "block");
});

// 테스트 프레임워크는 동기 실행만 하므로, then을 바로 부르는 가짜 응답으로 받아 오기부터 그리기까지 흘립니다.
const settled = value => ({
  then(onOk) {
    try {
      const next = onOk ? onOk(value) : value;
      return next && typeof next.then === 'function' ? next : settled(next);
    } catch (e) {
      return failed(e);
    }
  },
  catch() { return this; },
});
const failed = error => ({
  then() { return this; },
  catch(onError) { return settled(onError(error)); },
});

test("[update] GitHub가 더 높은 버전의 최신 릴리스를 돌려주면 팝업을 열 때 '업데이트 있음'을 보여 준다", () => {
  const release = { tag_name: HIGHER_TAG, html_url: "https://example.com/release", assets: [] };
  const env = openPopup({}, { fetch: () => settled({ ok: true, json: () => settled(release) }) });
  assertEqual(env.document.getElementById('updateBadge').textContent, "업데이트 있음");
});

test("[update] GitHub 응답이 실패면 팝업에 '확인 실패'를 보여 준다", () => {
  const env = openPopup({}, { fetch: () => settled({ ok: false, status: 403 }) });
  assertEqual(env.document.getElementById('updateBadge').textContent, "확인 실패");
});

// ── 디버그 로그 파일 저장 (#32) ───────────────────
const LOG_LINES = ["[1] 첫 줄", "[2] 둘째 줄"];

/** 팝업을 열고, 파일로 저장된 것(<a> 클릭)을 downloads에 모읍니다. */
function openPopupWithLogs(debugLogs = LOG_LINES) {
  const downloads = [];
  const revoked = [];
  const blobs = new Map();
  const env = loadScripts(['popup.js'], {
    url: "chrome-extension://test/popup.html",
    local: { debugLogs },
    globals: {
      alert: () => {},
      confirm: () => true,
      navigator: { userAgent: "Chrome/1.0 Windows" },
      Blob: class { constructor(parts, options) { this.content = parts.join(''); this.type = options.type; } },
      URL: {
        createObjectURL: blob => { const url = `blob:${blobs.size + 1}`; blobs.set(url, blob); return url; },
        revokeObjectURL: url => revoked.push(url),
      },
    },
  });
  env.document.createElement = tag => {
    const element = new MockElement(tag);
    element.click = () => downloads.push({
      name: element.download,
      content: blobs.get(element.href).content,
      type: blobs.get(element.href).type,
      url: element.href,
    });
    return element;
  };
  return { env, downloads, revoked };
}

[
  ["디버그 로그 다운로드", 'downloadLog'],
  ["버그 제보", 'bugReportBtn'],
].forEach(([label, id]) => {
  test(`[popup] ${label} 버튼은 저장된 로그 줄을 txt 파일 하나로 저장하고 URL을 해제한다`, () => {
    const { env, downloads, revoked } = openPopupWithLogs();
    env.document.getElementById(id).dispatchEvent({ type: 'click' });
    assertEqual(downloads.length, 1);
    assert(/^stream_master_log_\d+\.txt$/.test(downloads[0].name), downloads[0].name);
    assertEqual(downloads[0].content, LOG_LINES.join('\n'));
    assertEqual(downloads[0].type, 'text/plain');
    assertEqual(revoked.join(), downloads[0].url);
  });

  test(`[popup] 로그가 없으면 ${label} 버튼은 파일을 저장하지 않는다`, () => {
    const { env, downloads } = openPopupWithLogs([]);
    env.document.getElementById(id).dispatchEvent({ type: 'click' });
    assertEqual(downloads.length, 0);
  });
});

test("[popup] 로그 파일 저장 코드는 downloadLogFile 한 곳에만 있다", () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'popup.js'), 'utf8');
  assertEqual(source.split('createObjectURL').length - 1, 1);
});
