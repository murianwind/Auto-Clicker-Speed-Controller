/**
 * manifest.json 시나리오: 선언한 권한이 실제로 쓰이는지 확인합니다.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, assert } = require('./framework');
const { extensionScriptFiles, usesPermission } = require('./permissions');

const ROOT = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const scriptFiles = extensionScriptFiles(ROOT, manifest);
const scripts = scriptFiles
  .map(file => fs.readFileSync(path.join(ROOT, file), 'utf8'))
  .join('\n');

manifest.permissions.forEach(permission => {
  test(`[manifest] 선언한 '${permission}' 권한은 코드에서 chrome.${permission} API를 호출한다`, () => {
    assert(usesPermission(scripts, permission), `chrome.${permission} 호출이 없습니다`);
  });
});

test("[manifest] 쓰지 않는 'scripting' 권한은 선언하지 않는다", () => {
  assert(!manifest.permissions.includes('scripting'), JSON.stringify(manifest.permissions));
});

test('[manifest] 검사할 스크립트에 서비스 워커, 콘텐츠 스크립트, 팝업 스크립트가 들어간다', () => {
  ['background.js', 'content.js', 'popup.js'].forEach(file => {
    assert(scriptFiles.includes(file), `${file}이 빠졌습니다: ${JSON.stringify(scriptFiles)}`);
  });
});

test('[manifest] 팝업 HTML의 script src는 따옴표 종류와 속성 순서에 관계없이 찾는다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acsc-popup-'));
  try {
    fs.writeFileSync(path.join(dir, 'p.html'),
      `<script src="a.js"></script>\n<script defer src='b.js'></script>\n<script type="module" src="c.js" async></script>`);
    const files = extensionScriptFiles(dir, { action: { default_popup: 'p.html' } });
    assert(JSON.stringify(files) === JSON.stringify(['a.js', 'b.js', 'c.js']), JSON.stringify(files));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('[manifest] 코드에서 쓰지 않는 권한(cookies)을 추가하면 사용 확인이 실패한다', () => {
  assert(!usesPermission(scripts, 'cookies'), 'cookies를 쓰는 것으로 잘못 봤습니다');
});

test('[manifest] 주석에만 남은 호출은 쓰는 것으로 보지 않는다', () => {
  const source = [
    '// chrome.cookies.get({ url }, cb);',
    '/* chrome.cookies.set({ url });',
    '   chrome.cookies.remove({ url }); */',
    'const url = "https://example.com"; // 주소',
  ].join('\n');
  assert(!usesPermission(source, 'cookies'), '주석의 호출을 쓰는 것으로 봤습니다');
});

test('[manifest] 호출 없이 이름만 적힌 문자열은 쓰는 것으로 보지 않는다', () => {
  assert(!usesPermission("log('chrome.cookies.get 은 쓰지 않음');", 'cookies'), '문자열 속 이름을 호출로 봤습니다');
});

test('[manifest] 문자열 속에 괄호까지 있는 호출 형태도 쓰는 것으로 보지 않는다', () => {
  assert(!usesPermission('const s = "chrome.cookies.get(url)";', 'cookies'), '큰따옴표 문자열');
  assert(!usesPermission("const s = 'chrome.cookies.get(url)';", 'cookies'), '작은따옴표 문자열');
  assert(!usesPermission('const s = `chrome.cookies.get(url)`;', 'cookies'), '템플릿 문자열');
});

test('[manifest] 문자열 안의 //는 주석으로 보지 않아 뒤따르는 호출을 찾는다', () => {
  assert(usesPermission("const u = 'a//b'; chrome.storage.sync.get(k, cb);", 'storage'), '작은따옴표');
  assert(usesPermission('const u = `https://x/${id}`; chrome.storage.sync.get(k, cb);', 'storage'), '템플릿');
});

test('[manifest] 템플릿 문자열의 ${} 안 호출은 쓰는 것으로 본다', () => {
  assert(usesPermission('const s = `${chrome.storage.sync.get(k, cb)}`;', 'storage'), '${} 안 호출');
});

test('[manifest] 정규식 리터럴 속 따옴표와 중괄호는 문자열이나 템플릿 경계로 보지 않는다', () => {
  assert(usesPermission(`const re = /["']/; chrome.storage.sync.get(k, cb);`, 'storage'), '따옴표 든 정규식');
  assert(usesPermission('const re = /[{}]/; const s = `${re.source}${chrome.storage.local.get(k)}`;', 'storage'), '중괄호 든 정규식');
  assert(usesPermission('const re = /a\\/[/]b/g; chrome.storage.sync.get(k, cb);', 'storage'), '이스케이프와 문자 클래스 속 /');
});

test('[manifest] 나눗셈 /는 정규식으로 보지 않는다', () => {
  assert(usesPermission('const half = total / 2; chrome.storage.sync.get(k, cb); const q = n / 4;', 'storage'), '나눗셈');
  assert(usesPermission('i++ / 2; chrome.storage.sync.get(k, cb); j / 3;', 'storage'), '후위 ++ 뒤 나눗셈');
  assert(usesPermission('i-- / 2; chrome.storage.sync.get(k, cb); j / 3;', 'storage'), '후위 -- 뒤 나눗셈');
});

test('[manifest] 중첩 템플릿의 ${} 안 호출도 쓰는 것으로 본다', () => {
  assert(usesPermission("const s = `${a ? `x${chrome.storage.local.get(k)}` : ''}`;", 'storage'), '중첩 템플릿');
});

test('[manifest] 따옴표 문자열은 줄바꿈에서 끝나 다음 줄 코드를 삼키지 않는다', () => {
  assert(usesPermission('const s = "닫히지 않음\nchrome.storage.sync.get(k, cb);', 'storage'), '줄바꿈');
});

test('[manifest] 실제 호출 형태는 쓰는 것으로 본다', () => {
  assert(usesPermission('chrome.storage.sync.get(keys, cb);', 'storage'), 'storage.sync.get');
  assert(usesPermission('chrome.storage.onChanged.addListener(fn);', 'storage'), 'storage.onChanged');
  assert(usesPermission('chrome.downloads.download({ url });', 'downloads'), 'downloads.download');
});

test("[manifest] 쓰지 않는 host_permissions(<all_urls>)는 선언하지 않는다", () => {
  assert(!('host_permissions' in manifest), JSON.stringify(manifest.host_permissions));
});

test("[manifest] 콘텐츠 스크립트는 host_permissions 없이도 모든 사이트에 들어간다", () => {
  const matches = (manifest.content_scripts || []).flatMap(entry => entry.matches || []);
  assert(matches.includes('<all_urls>'), JSON.stringify(matches));
});
