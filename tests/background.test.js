/**
 * background.js 시나리오: 실제 파일을 불러와 브라우저 시작 이벤트를 흘려 확인합니다.
 */
const { test, assertEqual, assert } = require('./framework');
const { loadScripts } = require('./harness');

function startBrowser(sync) {
  const env = loadScripts(['background.js'], { sync });
  env.chrome.runtime.onStartup.fire();
  return env.chrome.storage.sync.data;
}

test("[background] autoResume이 켜져 있으면 브라우저 시작 시 전체 기능을 켠다", () => {
  const data = startBrowser({ autoResume: true, masterSwitch: false });
  assertEqual(data.masterSwitch, true);
});

test("[background] autoResume이 꺼져 있으면 브라우저 시작 시 전체 기능을 그대로 둔다", () => {
  const data = startBrowser({ autoResume: false, masterSwitch: false });
  assertEqual(data.masterSwitch, false);
});

test("[background] autoResume을 저장한 적이 없으면 브라우저 시작 시 전체 기능을 켠다", () => {
  const data = startBrowser({});
  assert(data.masterSwitch === true, "autoResume 기본값은 켜짐");
});
