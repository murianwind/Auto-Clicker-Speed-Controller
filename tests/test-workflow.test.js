/**
 * main.yml(Test 워크플로) 시나리오: 권한·action 고정을 확인하고, 요약 단계를 실제 bash로 돌려 봅니다.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { test, assert, assertEqual } = require('./framework');
const { readSteps } = require('./workflow');

const ROOT = path.join(__dirname, '..');
const readWorkflow = name => fs.readFileSync(path.join(ROOT, '.github', 'workflows', name), 'utf8');
const mainText = () => readWorkflow('main.yml');

const usesLines = text => text.split('\n').filter(l => /^\s*(- )?uses:/.test(l)).map(l => l.trim());
const checkoutRef = text => (usesLines(text).find(l => l.includes('actions/checkout@')) || '').replace(/^(- )?uses:\s*/, '');

test("[ci] Test 워크플로는 저장소 읽기 권한만 쓴다", () => {
  const block = mainText().match(/^permissions:\s*\n((?: {2}.+\n)+)/m);
  assert(block, "맨 위 permissions 블록");
  const granted = block[1].split('\n').filter(Boolean).map(l => l.trim().replace(/\s*#.*$/, ''));
  assertEqual(granted.join(', '), 'contents: read');
});

test("[ci] Test 워크플로의 외부 action은 커밋 SHA로 고정한다", () => {
  const unpinned = usesLines(mainText()).filter(l => !/@[0-9a-f]{40}\b/.test(l));
  assertEqual(unpinned.join(' / '), '', "SHA로 고정하지 않은 uses");
});

test("[ci] Test 워크플로의 checkout은 release.yml과 같은 커밋을 쓴다", () => {
  const ref = checkoutRef(mainText());
  assert(ref, "checkout 단계");
  assertEqual(ref, checkoutRef(readWorkflow('release.yml')));
});

/** "Publish Test Summary" 단계를 GitHub Actions 기본 셸(bash -e)로 돌리고 요약 파일과 stderr를 돌려줍니다. testOutput이 null이면 출력 파일을 만들지 않습니다. */
function runSummary(testOutput, testExit) {
  const step = readSteps(mainText()).find(s => s.name === 'Publish Test Summary');
  assert(step && step.run, "Publish Test Summary 단계");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-summary-'));
  try {
    if (testOutput !== null) fs.writeFileSync(path.join(dir, 'test-output.txt'), testOutput);
    const summary = path.join(dir, 'summary.md');
    const result = spawnSync('bash', ['-e', '-c', step.run], {
      cwd: dir, encoding: 'utf8',
      env: { PATH: process.env.PATH, TEST_EXIT: String(testExit), GITHUB_STEP_SUMMARY: summary },
    });
    return { status: result.status, stderr: result.stderr, summary: fs.existsSync(summary) ? fs.readFileSync(summary, 'utf8') : '' };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("[ci] 실패가 없으면 요약 단계가 오류 없이 끝나고 실패 상세를 넣지 않는다", () => {
  const { status, stderr, summary } = runSummary("✅ [a] 하나\n✅ [b] 둘\n\n총 2개 | 통과 2개 | 실패 0개\n", 0);
  assertEqual(status, 0, stderr);
  assertEqual(stderr, '', "stderr");
  assert(summary.includes('전체 통과'), summary);
  assert(!summary.includes('실패 상세'), summary);
});

test("[ci] 실패가 있으면 요약에 실패한 테스트와 오류 메시지를 넣는다", () => {
  const { status, stderr, summary } = runSummary("✅ [a] 하나\n❌ [b] 둘\n     → 기대와 다름\n\n총 2개 | 통과 1개 | 실패 1개\n", 1);
  assertEqual(status, 0, stderr);
  assertEqual(stderr, '', "stderr");
  assert(summary.includes('실패 상세'), summary);
  assert(summary.includes('❌ [b] 둘'), summary);
  assert(summary.includes('→ 기대와 다름'), summary);
});

test("[ci] 테스트 출력 파일이 없어도(앞 단계 실패) 요약 단계가 끝나고 실패 상세를 넣지 않는다", () => {
  const { status, stderr, summary } = runSummary(null, 1);
  assertEqual(status, 0, stderr);
  assert(summary.includes('실패 있음'), summary);
  assert(!summary.includes('실패 상세'), summary);
});

test("[ci] SHA로 고정한 action은 Dependabot이 매주 갱신 PR을 올린다", () => {
  const text = fs.readFileSync(path.join(ROOT, '.github', 'dependabot.yml'), 'utf8');
  assert(/package-ecosystem:\s*github-actions/.test(text), "github-actions 생태계");
  assert(/interval:\s*weekly/.test(text), "매주");
});
