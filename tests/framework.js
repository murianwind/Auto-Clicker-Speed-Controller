/**
 * 의존성 없는 최소 테스트 프레임워크.
 * CI(main.yml)는 "✅/❌ 이름" 줄과 마지막 "총 N개 | 통과 N개 | 실패 N개" 줄을 읽습니다.
 */
const results = [];

function test(name, fn) {
  try {
    fn();
    results.push({ ok: true, name });
  } catch (e) {
    results.push({ ok: false, name, error: e.message });
  }
}

function assert(condition, msg) {
  if (!condition) throw new Error(msg || "Assertion failed");
}

function assertEqual(actual, expected, msg) {
  if (actual !== expected) {
    throw new Error(msg || `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function assertNull(value, msg) {
  if (value !== null) throw new Error(msg || `Expected null, got ${JSON.stringify(value)}`);
}

function report() {
  const failed = results.filter(r => !r.ok).length;
  console.log("\n=== 테스트 결과 ===\n");
  results.forEach(r => {
    console.log(`${r.ok ? "✅" : "❌"} ${r.name}${r.ok ? "" : `\n     → ${r.error}`}`);
  });
  console.log(`\n총 ${results.length}개 | 통과 ${results.length - failed}개 | 실패 ${failed}개`);
  return failed;
}

module.exports = { test, assert, assertEqual, assertNull, report };
