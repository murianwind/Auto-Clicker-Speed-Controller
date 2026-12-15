/**
 * 의존성 없는 최소 테스트 프레임워크.
 * CI(main.yml)는 "✅/❌ 이름" 줄과 마지막 "총 N개 | 통과 N개 | 실패 N개" 줄을 읽습니다.
 */
const results = [];

function test(name, fn) {
  try {
    const returned = fn();
    if (returned && typeof returned.then === 'function') {
      throw new Error("비동기 테스트는 지원하지 않습니다. 가짜 시계(clock.advance)로 동기 실행하세요.");
    }
    results.push({ ok: true, name });
  } catch (e) {
    results.push({ ok: false, name, error: e.message });
  }
}

/** 테스트 파일을 불러오다 예외가 나도 요약 줄이 나오도록 실패 하나로 기록합니다. */
function recordLoadFailure(file, error) {
  results.push({ ok: false, name: `[load] ${file} 불러오기`, error: error.message });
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

module.exports = { test, assert, assertEqual, assertNull, recordLoadFailure, report };
