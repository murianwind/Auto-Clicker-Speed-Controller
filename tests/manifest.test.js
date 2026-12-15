/**
 * manifest.json 시나리오: 선언한 권한이 실제로 쓰이는지 확인합니다.
 */
const fs = require('fs');
const path = require('path');
const { test, assert } = require('./framework');

const ROOT = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const scripts = ['background.js', 'content.js', 'popup.js']
  .map(file => fs.readFileSync(path.join(ROOT, file), 'utf8'))
  .join('\n');

manifest.permissions.forEach(permission => {
  test(`[manifest] 선언한 '${permission}' 권한은 코드에서 chrome.${permission}으로 쓴다`, () => {
    assert(scripts.includes(`chrome.${permission}.`), `chrome.${permission} 호출이 없습니다`);
  });
});

test("[manifest] 쓰지 않는 'scripting' 권한은 선언하지 않는다", () => {
  assert(!manifest.permissions.includes('scripting'), JSON.stringify(manifest.permissions));
});
