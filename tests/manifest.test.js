/**
 * manifest.json 시나리오: 선언한 권한이 실제로 쓰이는지 확인합니다.
 */
const fs = require('fs');
const path = require('path');
const { test, assert, assertEqual } = require('./framework');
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

test('[manifest] 검사할 스크립트는 manifest와 팝업 HTML에서 찾는다', () => {
  assertEqual(JSON.stringify(scriptFiles), JSON.stringify(['background.js', 'content.js', 'popup.js']));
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

test('[manifest] 실제 호출 형태는 쓰는 것으로 본다', () => {
  assert(usesPermission('chrome.storage.sync.get(keys, cb);', 'storage'), 'storage.sync.get');
  assert(usesPermission('chrome.storage.onChanged.addListener(fn);', 'storage'), 'storage.onChanged');
  assert(usesPermission('chrome.downloads.download({ url });', 'downloads'), 'downloads.download');
});
