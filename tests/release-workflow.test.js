/**
 * release.yml 시나리오: 수동 실행 릴리스 워크플로의 각 단계를 실제 bash로 돌려 확인합니다.
 * - GitHub Actions는 run 스크립트 안의 ${{ }} 식을 셸이 읽기 전에 글자 그대로 바꿔 넣으므로,
 *   바깥 값은 env로 넘기고 스크립트에서는 "$TAG"처럼 셸 변수로만 읽어야 합니다.
 * - gh는 가짜(tests 안에서 만든 bash 스크립트)로 바꿔, 주소마다 정해 둔 JSON을 돌려주게 합니다.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { test, assert, assertEqual } = require('./framework');

const ROOT = path.join(__dirname, '..');
const WORKFLOW = path.join(ROOT, '.github', 'workflows', 'release.yml');
const SHA = 'a'.repeat(40);

const workflowText = () => fs.readFileSync(WORKFLOW, 'utf8');

/** 들여쓰기가 key 줄보다 깊은 다음 줄들(블록 본문)을 key 줄 기준으로 잘라 돌려줍니다. */
function blockAfter(lines, index) {
  const keyIndent = lines[index].search(/\S/);
  const body = [];
  for (let i = index + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() !== '' && line.search(/\S/) <= keyIndent) break;
    body.push(line);
  }
  const filled = body.filter(l => l.trim());
  if (!filled.length) return '';
  const bodyIndent = Math.min(...filled.map(l => l.search(/\S/)));
  return body.map(l => l.slice(bodyIndent)).join('\n').trimEnd();
}

/** "KEY: 값" 줄들을 객체로 바꿉니다. 값을 감싼 따옴표는 벗깁니다. */
function parseEnvBlock(text) {
  const env = {};
  text.split('\n').forEach(entry => {
    const pair = entry.match(/^([A-Za-z_][A-Za-z0-9_]*):\s*(.+)$/);
    if (pair) env[pair[1]] = pair[2].trim().replace(/^"(.*)"$/, '$1');
  });
  return env;
}

/** 맨 위(들여쓰기 0) 키의 블록 본문을 돌려줍니다. */
function topLevelBlock(key) {
  const lines = workflowText().split(/\r?\n/);
  const index = lines.findIndex(l => l.startsWith(`${key}:`));
  assert(index >= 0, `release.yml에 ${key}: 가 없습니다`);
  return blockAfter(lines, index);
}

/** release.yml의 단계마다 이름, env, run 스크립트를 뽑습니다. (YAML 전체가 아니라 워크플로 단계 형식만 다루는 작은 해석기) */
function readSteps() {
  const lines = workflowText().split(/\r?\n/);
  const steps = [];
  let inSteps = false;
  let stepIndent = null;
  lines.forEach((line, i) => {
    if (/^\s*steps:\s*$/.test(line)) { inSteps = true; stepIndent = null; return; }
    // 단계는 steps: 아래 같은 들여쓰기의 "- "로 시작합니다. (name이 없는 "- uses:" 단계도 포함)
    const item = line.match(/^(\s*)- /);
    if (inSteps && item && (stepIndent === null || item[1].length === stepIndent)) {
      stepIndent = item[1].length;
      steps.push({ name: null, env: {}, run: null });
    }
    const current = inSteps ? steps[steps.length - 1] : null;
    if (!current) return;
    const name = line.match(/^\s*(?:- )?name:\s*(.+)$/);
    if (name && current.name === null) current.name = name[1].trim();
    // run: | 와 run: > 는 아래 블록을, 한 줄 run: 은 그 값을 스크립트로 봅니다.
    const run = line.match(/^\s*(?:- )?run:\s*(.*)$/);
    if (run) current.run = /^[|>][-+]?$/.test(run[1].trim()) ? blockAfter(lines, i) : run[1].trim();
    if (/^\s*env:\s*$/.test(line)) Object.assign(current.env, parseEnvBlock(blockAfter(lines, i)));
  });
  return steps;
}

const stepLabel = step => step.name || "(이름 없는 단계)";

function stepNamed(name) {
  const step = readSteps().find(s => s.name === name);
  assert(step, `release.yml에 "${name}" 단계가 없습니다`);
  return step;
}

const FAKE_GH = `#!/usr/bin/env bash
# 테스트용 가짜 gh: "메서드 주소"를 routes.tsv의 정규식과 맞춰 정해 둔 JSON을 돌려주고, --jq가 있으면 jq로 거릅니다.
# 돌려줄 JSON이 {"__fail": true}이면 API 오류처럼 실패합니다. 호출마다 calls.log에 "메서드 주소 필드…"를 남기고,
# --input 파일은 input-<순번>.json으로 복사해 둡니다.
sub="$1"; shift
if [ "$sub" = "release" ]; then
  if [ "$1" = "create" ]; then printf '%s\\n' "$@" > "$FAKE_GH_DIR/release-create-args"; fi
  if [ "$1" = "view" ]; then echo "https://github.com/OWNER/REPO/releases/tag/test"; fi
  exit 0
fi
jqexpr=""; url=""; method="GET"; fields=""; input=""
while [ $# -gt 0 ]; do
  case "$1" in
    --jq) jqexpr="$2"; shift 2 ;;
    -X|--method) method="$2"; shift 2 ;;
    -f|-F|--field|--raw-field) fields="$fields $2"; shift 2 ;;
    -H|--header) shift 2 ;;
    --input) input="$2"; shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
n=$(( $(wc -l < "$FAKE_GH_DIR/calls.log" 2>/dev/null || echo 0) + 1 ))
echo "$method $url$fields" >> "$FAKE_GH_DIR/calls.log"
if [ -n "$input" ]; then cp "$input" "$FAKE_GH_DIR/input-$n.json"; fi
while IFS=$'\\t' read -r pattern file; do
  if [[ "$method $url" =~ $pattern ]]; then
    if jq -e '.__fail? == true' "$FAKE_GH_DIR/$file" > /dev/null 2>&1; then
      echo "fake gh: HTTP 422 for $method $url" >&2; exit 1
    fi
    if [ -n "$jqexpr" ]; then jq -rc "$jqexpr" "$FAKE_GH_DIR/$file"; else cat "$FAKE_GH_DIR/$file"; fi
    exit 0
  fi
done < "$FAKE_GH_DIR/routes.tsv"
echo "fake gh: no route for $method $url" >&2
exit 1
`;

/**
 * GitHub Actions가 run 스크립트를 실행하는 방식(bash -eo pipefail)으로 단계를 돌립니다.
 * - files: 작업 폴더(cwd)에 만들 파일, routes: [주소 정규식, 돌려줄 JSON] 목록(가짜 gh)
 * - 결과로 종료 코드, 단계 출력(GITHUB_OUTPUT), 작업 폴더 파일 목록, 가짜 gh 호출 기록을 돌려줍니다.
 */
function runStep(step, { env = {}, files = {}, routes = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-step-'));
  const work = path.join(dir, 'work');
  const temp = path.join(dir, 'runner-temp');
  const bin = path.join(dir, 'bin');
  const fake = path.join(dir, 'fake-gh');
  [work, temp, bin, fake].forEach(d => fs.mkdirSync(d));
  Object.entries(files).forEach(([name, content]) => fs.writeFileSync(path.join(work, name), content));

  fs.writeFileSync(path.join(bin, 'gh'), FAKE_GH, { mode: 0o755 });
  fs.writeFileSync(path.join(fake, 'routes.tsv'), routes.map(([pattern], i) => `${pattern}\tr${i}.json`).join('\n') + '\n');
  routes.forEach(([, body], i) => fs.writeFileSync(path.join(fake, `r${i}.json`), JSON.stringify(body)));

  const output = path.join(dir, 'github_output');
  fs.writeFileSync(output, '');
  const result = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run], {
    cwd: work,
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: path.join(dir, 'summary'),
      GITHUB_REPOSITORY: 'OWNER/REPO',
      GITHUB_WORKSPACE: ROOT,
      RUNNER_TEMP: temp,
      FAKE_GH_DIR: fake,
      ...env,
    },
    encoding: 'utf8',
  });
  if (result.error) throw new Error(`bash를 실행하지 못했습니다: ${result.error.message}`);
  const outputs = {};
  fs.readFileSync(output, 'utf8').split('\n').forEach(line => {
    const at = line.indexOf('=');
    if (at > 0) outputs[line.slice(0, at)] = line.slice(at + 1);
  });
  const readIf = file => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
  return {
    status: result.status,
    stderr: result.stderr,
    stdout: result.stdout,
    outputs,
    workFiles: fs.readdirSync(work),
    calls: readIf(path.join(fake, 'calls.log')).split('\n').filter(Boolean),
    releaseArgs: readIf(path.join(fake, 'release-create-args')).split('\n').filter(Boolean),
    /** n번째(1부터) gh 호출에 --input으로 넘긴 JSON */
    input: n => JSON.parse(fs.readFileSync(path.join(fake, `input-${n}.json`), 'utf8')),
    read: file => fs.readFileSync(file, 'utf8'),
    readWork: name => fs.readFileSync(path.join(work, name), 'utf8'),
  };
}

const workflowEnv = () => parseEnvBlock(topLevelBlock('env'));

// ── 워크플로 전체 ─────────────────────────────
test("[release] 실행 스크립트 안에는 ${{ }} 식이 없다", () => {
  const offenders = readSteps().filter(s => s.run && s.run.includes('${{')).map(stepLabel);
  assertEqual(offenders.join(', '), '', `run 스크립트에 \${{ }} 식이 남은 단계: ${offenders.join(', ')}`);
});

test("[release] 단계 사이 값은 환경 파일(GITHUB_ENV)이 아니라 단계 출력으로 넘긴다", () => {
  const writers = readSteps().filter(s => s.run && s.run.includes('GITHUB_ENV')).map(stepLabel);
  assertEqual(writers.join(', '), '', `GITHUB_ENV에 쓰는 단계: ${writers.join(', ')}`);
});

test("[release] 수동 실행(workflow_dispatch)으로만 시작한다", () => {
  const triggers = topLevelBlock('on').split('\n').filter(l => /^\S/.test(l)).map(l => l.replace(/:.*$/, ''));
  assertEqual(triggers.join(','), 'workflow_dispatch');
});

test("[release] main 브랜치에서 실행할 때만 릴리스 작업이 돈다", () => {
  assert(/^\s*if: github\.ref == 'refs\/heads\/main'\s*$/m.test(workflowText()), "if: github.ref == 'refs/heads/main'");
});

test("[release] 기본 권한은 비우고 릴리스 작업에만 contents: write와 checks: read를 준다", () => {
  const text = workflowText();
  assert(/^permissions: \{\}\s*$/m.test(text), "맨 위 permissions: {}");
  const jobPermissions = text.match(/^ {4}permissions:\s*\n((?: {6}.+\n)+)/m);
  assert(jobPermissions, "작업 permissions 블록");
  const granted = jobPermissions[1].split('\n').filter(Boolean).map(l => l.trim().replace(/\s*#.*$/, '')).sort();
  assertEqual(granted.join(', '), 'checks: read, contents: write');
});

test("[release] 외부 action은 커밋 SHA로 고정한다", () => {
  const unpinned = workflowText().split('\n').filter(l => /^\s*(- )?uses:/.test(l) && !/@[0-9a-f]{40}\b/.test(l));
  assertEqual(unpinned.join('\n'), '', `SHA로 고정하지 않은 uses: ${unpinned.join(' / ')}`);
});

test("[release] 저장소 자격 증명을 checkout에 남기지 않는다", () => {
  assert(/persist-credentials:\s*false/.test(workflowText()), "persist-credentials: false");
});

// ── 새 버전 정하기 ────────────────────────────
const manifestWith = version => ({ 'manifest.json': JSON.stringify({ manifest_version: 3, version }) });
const releasesRoute = releases => [['/releases\\?', releases.map(r => ({ draft: false, prerelease: false, ...r }))]];
/** manifest 버전, 릴리스 목록, 올릴 단위로 "새 버전 정하기" 단계를 돌립니다. */
const versionStep = (manifestVersion, releases, bump = 'patch') => runStep(stepNamed("새 버전 정하기"), {
  env: { ...workflowEnv(), BUMP: bump }, files: manifestWith(manifestVersion), routes: releasesRoute(releases),
});

[
  ['patch', '3.5.1'],
  ['minor', '3.6.0'],
  ['major', '4.0.0'],
].forEach(([bump, expected]) => {
  test(`[release] ${bump}로 실행하면 지난 릴리스 v3.5.0(manifest 3.4.6)에서 ${expected}로 올린다`, () => {
    const { status, stderr, outputs } = versionStep('3.4.6', [{ tag_name: 'v3.5.0' }, { tag_name: 'v3.4.6' }], bump);
    assertEqual(status, 0, `단계 실패: ${stderr}`);
    assertEqual(outputs.version, expected);
    assertEqual(outputs.tag, `v${expected}`);
    assertEqual(outputs.old_version, '3.4.6', "manifest의 지금 버전");
    assertEqual(outputs.previous_tag, 'v3.5.0', "노트의 시작점이 될 지난 릴리스");
  });
});

test("[release] manifest 버전이 지난 릴리스보다 높으면 manifest 버전에서 올린다", () => {
  const { status, stderr, outputs } = versionStep('3.6.0', [{ tag_name: 'v3.5.0' }]);
  assertEqual(status, 0, `단계 실패: ${stderr}`);
  assertEqual(outputs.version, '3.6.1');
});

test("[release] 릴리스가 하나도 없으면 manifest 버전에서 올리고 지난 태그는 비워 둔다", () => {
  const { status, stderr, outputs } = versionStep('1.2.3', []);
  assertEqual(status, 0, `단계 실패: ${stderr}`);
  assertEqual(outputs.version, '1.2.4');
  assertEqual(outputs.previous_tag, '');
});

test("[release] 3.10.0은 3.9.0보다 높은 버전으로 보고 3.10.1로 올린다", () => {
  assertEqual(versionStep('3.9.0', [{ tag_name: 'v3.10.0' }]).outputs.version, '3.10.1');
});

test("[release] 자리가 둘뿐인 옛 태그(v3.4)는 끝자리를 0으로 보고 올린다", () => {
  assertEqual(versionStep('3.3.9', [{ tag_name: 'v3.4' }]).outputs.version, '3.4.1');
});

test("[release] 앞에 0이 붙은 자리(08)도 10진수로 계산한다", () => {
  assertEqual(versionStep('1.2.08', []).outputs.version, '1.2.9');
});

test("[release] 릴리스 목록 순서와 관계없이 가장 높은 버전을 지난 릴리스로 본다", () => {
  // 예전 커밋에 낮은 버전 릴리스(v3.4.7)를 나중에 만들어 목록 맨 앞에 와도, 기준은 가장 높은 v3.10.0이다.
  const { status, stderr, outputs } = versionStep('3.4.6', [
    { tag_name: 'v3.4.7' }, { tag_name: 'v3.5.0' }, { tag_name: 'v3.10.0' }, { tag_name: 'v3.9.0' },
  ]);
  assertEqual(status, 0, `단계 실패: ${stderr}`);
  assertEqual(outputs.previous_tag, 'v3.10.0');
  assertEqual(outputs.version, '3.10.1');
});

test("[release] 초안, 시험판, 버전 형식이 아닌 태그(nightly)의 릴리스는 지난 릴리스로 보지 않는다", () => {
  const { status, stderr, outputs } = versionStep('3.4.6', [
    { tag_name: 'nightly' },
    { tag_name: 'v3.7.0', draft: true },
    { tag_name: 'v3.6.0', prerelease: true },
    { tag_name: 'v3.5.0' },
  ]);
  assertEqual(status, 0, `단계 실패: ${stderr}`);
  assertEqual(outputs.previous_tag, 'v3.5.0');
  assertEqual(outputs.version, '3.5.1');
});

test("[release] 대문자 V로 시작하는 옛 태그(V3.2)도 버전으로 비교한다", () => {
  const { outputs } = versionStep('3.1.0', [{ tag_name: 'V3.2' }]);
  assertEqual(outputs.previous_tag, 'V3.2');
  assertEqual(outputs.version, '3.2.1');
});

["3.5", "3.5.1-beta", "", "v3.5.1"].forEach(version => {
  test(`[release] manifest.json 버전이 '${version}'처럼 X.Y.Z가 아니면 멈춘다`, () => {
    const { status, outputs } = versionStep(version, []);
    assert(status !== 0, "단계가 실패해야 함");
    assertEqual(outputs.tag, undefined);
  });
});

["", "build", "patch; touch injected"].forEach(bump => {
  test(`[release] 올릴 단위가 '${bump}'처럼 patch·minor·major가 아니면 멈춘다`, () => {
    const { status, outputs, workFiles } = versionStep('3.4.6', [], bump);
    assert(status !== 0, "단계가 실패해야 함");
    assertEqual(outputs.tag, undefined);
    assert(!workFiles.includes('injected'), "올릴 단위 속 명령이 실행됨");
  });
});

test("[release] manifest.json 버전에 셸 명령이 들어 있어도 실행하지 않고 멈춘다", () => {
  const { status, workFiles } = versionStep('1.0.0$(touch injected)', []);
  assert(status !== 0, "단계가 실패해야 함");
  assert(!workFiles.includes('injected'), "버전 속 명령이 실행됨");
});

test("[release] 실행할 때 올릴 단위를 patch·minor·major 중에서 고르고 기본은 patch다", () => {
  const on = topLevelBlock('on');
  const bump = on.match(/^ {4}bump:\n((?: {6}.+\n?)+)/m);
  assert(bump, "workflow_dispatch 입력 bump");
  assert(/type:\s*choice/.test(bump[1]), "type: choice");
  assert(/default:\s*patch/.test(bump[1]), "default: patch");
  const options = bump[1].split('\n').filter(l => /^ {8}- /.test(l)).map(l => l.trim().slice(2));
  assertEqual(options.join(','), 'patch,minor,major');
});

// ── 같은 태그 확인 ────────────────────────────
const tagRoute = refs => [['/git/matching-refs/tags/', refs.map(ref => ({ ref }))]];

test("[release] 같은 태그가 없으면 통과한다", () => {
  const { status, stderr } = runStep(stepNamed("같은 태그가 없는지 확인"), { env: { TAG: 'v3.5.1' }, routes: tagRoute([]) });
  assertEqual(status, 0, `단계 실패: ${stderr}`);
});

test("[release] 같은 태그가 이미 있으면 멈춘다", () => {
  const { status } = runStep(stepNamed("같은 태그가 없는지 확인"), {
    env: { TAG: 'v3.5.1' }, routes: tagRoute(['refs/tags/v3.5.1']),
  });
  assert(status !== 0, "단계가 실패해야 함");
});

test("[release] 이름이 같은 말로 시작하는 다른 태그(v3.5.10)만 있으면 통과한다", () => {
  const { status, stderr } = runStep(stepNamed("같은 태그가 없는지 확인"), {
    env: { TAG: 'v3.5.1' }, routes: tagRoute(['refs/tags/v3.5.10']),
  });
  assertEqual(status, 0, `단계 실패: ${stderr}`);
});

// ── 검사 통과 확인 ────────────────────────────
const checkRun = (name, conclusion = 'success', status = 'completed') => ({ name, status, conclusion });
const checksStep = runs => runStep(stepNamed("이 커밋의 검사가 모두 통과했는지 확인"), {
  env: { ...workflowEnv(), SHA, SELF: 'release' },
  routes: [['/check-runs', { check_runs: runs }]],
});

test("[release] 필수 검사 test가 성공했고 다른 검사도 통과했으면 통과한다", () => {
  const { status, stderr } = checksStep([checkRun('test'), checkRun('review', 'skipped'), checkRun('release', null, 'in_progress')]);
  assertEqual(status, 0, `단계 실패: ${stderr}`);
});

[
  ["필수 검사 test가 없으면", [checkRun('review')]],
  ["필수 검사 test가 실패했으면", [checkRun('test', 'failure')]],
  ["필수 검사 test가 건너뛰어졌으면", [checkRun('test', 'skipped')]],
  ["다른 검사가 실패했으면", [checkRun('test'), checkRun('lint', 'failure')]],
  ["다른 검사가 아직 진행 중이면", [checkRun('test'), checkRun('lint', null, 'in_progress')]],
].forEach(([when, runs]) => {
  test(`[release] ${when} 멈춘다`, () => {
    assert(checksStep(runs).status !== 0, "단계가 실패해야 함");
  });
});

// ── zip 만들기 ────────────────────────────────
const packageFiles = () => workflowEnv().PACKAGE_FILES.split(/\s+/).filter(Boolean);

function listZip(zipPath) {
  const result = spawnSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' });
  assertEqual(result.status, 0, `unzip 실패: ${result.stderr}`);
  return result.stdout.split('\n').filter(Boolean).sort();
}

test("[release] zip은 auto-clicker-<태그>.zip 이름으로 확장 프로그램 파일만 담는다", () => {
  const files = Object.fromEntries(packageFiles().map(f => [f, `// ${f}`]));
  files['README.md'] = '# 넣지 않을 파일';
  const { status, stderr, outputs } = runStep(stepNamed("확장 프로그램 zip 만들기"), {
    env: { ...workflowEnv(), TAG: 'v3.5.1' }, files,
  });
  assertEqual(status, 0, `단계 실패: ${stderr}`);
  assertEqual(path.basename(outputs.path), 'auto-clicker-v3.5.1.zip');
  assertEqual(listZip(outputs.path).join(','), packageFiles().sort().join(','));
});

test("[release] 넣을 파일이 하나라도 없으면 zip을 만들지 않고 멈춘다", () => {
  const files = Object.fromEntries(packageFiles().slice(1).map(f => [f, `// ${f}`]));
  const { status, outputs } = runStep(stepNamed("확장 프로그램 zip 만들기"), {
    env: { ...workflowEnv(), TAG: 'v3.5.1' }, files,
  });
  assert(status !== 0, "단계가 실패해야 함");
  assertEqual(outputs.path, undefined);
});

test("[release] zip 목록에는 manifest.json과 popup.html이 쓰는 파일이 모두 들어 있다", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const popup = fs.readFileSync(path.join(ROOT, manifest.action.default_popup), 'utf8');
  const needed = new Set([
    'manifest.json',
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...manifest.content_scripts.flatMap(c => [...(c.js || []), ...(c.css || [])]),
    ...[...popup.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map(m => m[1]),
  ]);
  const missing = [...needed].filter(f => !packageFiles().includes(f));
  assertEqual(missing.join(', '), '', `zip에 빠진 파일: ${missing.join(', ')}`);
});

// ── manifest.json 버전 수정 ───────────────────
const MANIFEST_TEXT = [
  '{',
  '  "manifest_version": 3,',
  '  "name": "Auto Clicker & Speed Controller",',
  '  "version": "3.4.6",',
  '  "permissions": ["storage", "downloads"],',
  '  "content_scripts": [{ "matches": ["<all_urls>"], "js": ["content.js"] }]',
  '}',
  '',
].join('\n');
const bumpManifestStep = (text, oldVersion = '3.4.6', version = '3.5.1') => runStep(stepNamed("manifest.json 버전 수정"), {
  env: { ...workflowEnv(), OLD_VERSION: oldVersion, VERSION: version }, files: { 'manifest.json': text },
});

test("[release] manifest.json에서 version 값만 새 버전으로 바꾸고 나머지 글자는 그대로 둔다", () => {
  const result = bumpManifestStep(MANIFEST_TEXT);
  assertEqual(result.status, 0, `단계 실패: ${result.stderr}`);
  assertEqual(result.readWork('manifest.json'), MANIFEST_TEXT.replace('"version": "3.4.6"', '"version": "3.5.1"'));
});

test("[release] 줄 끝이 CRLF인 manifest.json도 줄 끝을 그대로 두고 version만 바꾼다", () => {
  const crlf = MANIFEST_TEXT.replace(/\n/g, '\r\n');
  const result = bumpManifestStep(crlf);
  assertEqual(result.status, 0, `단계 실패: ${result.stderr}`);
  assertEqual(result.readWork('manifest.json'), crlf.replace('"version": "3.4.6"', '"version": "3.5.1"'));
});

test("[release] manifest.json의 version이 예상한 값이 아니라 바꾸지 못하면 멈춘다", () => {
  assert(bumpManifestStep(MANIFEST_TEXT, '3.4.5').status !== 0, "단계가 실패해야 함");
});

test("[release] 점(.)을 아무 글자로 보지 않는다 (3x4x6은 3.4.6이 아님)", () => {
  const text = MANIFEST_TEXT.replace('"version": "3.4.6"', '"version": "3x4x6"');
  assert(bumpManifestStep(text).status !== 0, "단계가 실패해야 함");
});

// ── 버전 커밋 ─────────────────────────────────
const NEW_COMMIT = 'c'.repeat(40);
const commitObjectRoutes = [
  [`^GET .*/git/commits/${SHA}$`, { sha: SHA, tree: { sha: 'tree-base' } }],
  ['^POST .*/git/trees$', { sha: 'tree-new' }],
  ['^POST .*/git/commits$', { sha: NEW_COMMIT }],
];
const commitStep = () => runStep(stepNamed("버전 커밋 만들기"), {
  env: { ...workflowEnv(), SHA, VERSION: '3.5.1' }, files: { 'manifest.json': MANIFEST_TEXT }, routes: commitObjectRoutes,
});

test("[release] 실행한 커밋 위에 manifest.json만 바꾼 버전 커밋을 만들되 main은 아직 옮기지 않는다", () => {
  const result = commitStep();
  assertEqual(result.status, 0, `단계 실패: ${result.stderr}`);
  assertEqual(result.outputs.sha, NEW_COMMIT);
  const tree = result.input(2);
  assertEqual(tree.base_tree, 'tree-base');
  assertEqual(JSON.stringify(tree.tree), JSON.stringify([{ path: 'manifest.json', mode: '100644', type: 'blob', content: MANIFEST_TEXT }]));
  const commit = result.input(3);
  assertEqual(commit.tree, 'tree-new');
  assertEqual(JSON.stringify(commit.parents), JSON.stringify([SHA]));
  assertEqual(commit.message, 'chore: 버전 3.5.1');
  assert(!result.calls.some(c => c.startsWith('PATCH')), "이 단계에서 main을 옮기면 안 됨");
});

// ── main 확인과 옮기기 ────────────────────────
const mainCheckStep = mainSha => runStep(stepNamed("main이 실행한 커밋 그대로인지 확인"), {
  env: { SHA }, routes: [['^GET .*/git/ref/heads/main$', { object: { sha: mainSha } }]],
});

test("[release] main이 실행한 커밋 그대로이면 통과한다", () => {
  const { status, stderr } = mainCheckStep(SHA);
  assertEqual(status, 0, `단계 실패: ${stderr}`);
});

test("[release] main이 실행한 뒤 바뀌었으면(이미 끝난 실행의 Re-run 포함) 릴리스 전에 멈춘다", () => {
  assert(mainCheckStep('d'.repeat(40)).status !== 0, "단계가 실패해야 함");
});

const moveMainStep = refResult => runStep(stepNamed("main을 버전 커밋으로 옮기기"), {
  env: { TARGET: NEW_COMMIT, TAG: 'v3.5.1' }, routes: [['^PATCH .*/git/refs/heads/main$', refResult]],
});

test("[release] 릴리스 뒤 main을 버전 커밋으로 빨리 감기로만 옮긴다", () => {
  const { status, stderr, calls } = moveMainStep({ object: { sha: NEW_COMMIT } });
  assertEqual(status, 0, `단계 실패: ${stderr}`);
  assertEqual(calls.join('\n'), `PATCH repos/OWNER/REPO/git/refs/heads/main sha=${NEW_COMMIT} force=false`);
});

test("[release] main을 옮기지 못하면 덮어쓰지 않고 멈추며, 원인을 단정하지 않고 릴리스는 만들어졌다고 알린다", () => {
  const { status, stdout, calls } = moveMainStep({ __fail: true });
  assert(status !== 0, "단계가 실패해야 함");
  assert(!calls.some(c => /force=true/.test(c)), "강제로 덮어쓰면 안 됨");
  assert(/v3\.5\.1/.test(stdout) && /manifest\.json/.test(stdout), `안내 문구: ${stdout}`);
  assert(!/main 이 바뀌어/.test(stdout), `원인을 main 변경으로 단정함: ${stdout}`);
});

// ── 지난 릴리스 이후 새 커밋 ──────────────────
const newCommitsStep = (prevTag, aheadBy) => runStep(stepNamed("지난 릴리스 이후 새 커밋이 있는지 확인"), {
  env: { SHA, PREV_TAG: prevTag }, routes: [[`^GET .*/compare/v3\\.5\\.0\\.\\.\\.${SHA}$`, { ahead_by: aheadBy }]],
});

test("[release] 실행한 커밋이 지난 릴리스 커밋이거나 그 조상이면(main 옮기기만 실패한 뒤 포함) 앞선 커밋이 없으니 멈춘다", () => {
  // compare(태그...SHA)의 ahead_by는 SHA에만 있는 커밋 수다. SHA가 태그 커밋과 같거나 그 조상이면 0이다.
  assert(newCommitsStep('v3.5.0', 0).status !== 0, "단계가 실패해야 함");
});

test("[release] 지난 릴리스보다 앞선 커밋이 있으면 통과한다", () => {
  const { status, stderr } = newCommitsStep('v3.5.0', 3);
  assertEqual(status, 0, `단계 실패: ${stderr}`);
});

test("[release] 지난 릴리스가 없으면 조회하지 않고 통과한다", () => {
  const { status, stderr, calls } = newCommitsStep('', 0);
  assertEqual(status, 0, `단계 실패: ${stderr}`);
  assertEqual(calls.length, 0);
});

// ── 단계 순서 ─────────────────────────────────
test("[release] 단계 순서: 확인을 모두 마치고 버전 커밋·릴리스를 만든 뒤 마지막에 main을 옮긴다", () => {
  // 릴리스가 실패하면 main은 그대로라 다시 실행할 수 있고, main이 이미 바뀐 Re-run은 릴리스 전에 멈춘다.
  const names = readSteps().map(s => s.name);
  const order = ["새 버전 정하기", "지난 릴리스 이후 새 커밋이 있는지 확인", "같은 태그가 없는지 확인",
    "이 커밋의 검사가 모두 통과했는지 확인", "manifest.json 버전 수정", "확장 프로그램 zip 만들기", "릴리스 노트 준비",
    "버전 커밋 만들기", "main이 실행한 커밋 그대로인지 확인", "릴리스 만들기", "main을 버전 커밋으로 옮기기"];
  const positions = order.map(n => names.indexOf(n));
  assert(!positions.includes(-1), `없는 단계: ${order.filter((n, i) => positions[i] === -1).join(', ')}`);
  assertEqual(positions.join(','), [...positions].sort((x, y) => x - y).join(','), `지금 순서: ${names.join(' → ')}`);
});

// ── 릴리스 노트 준비 ──────────────────────────
const notesStep = (env, routes = []) => runStep(stepNamed("릴리스 노트 준비"), { env: { SHA, ...env }, routes });

test("[release] 릴리스 노트를 입력하면 입력한 글자 그대로 쓴다 (셸 명령도 실행하지 않음)", () => {
  const notes = '## 수정\n- 팝업 개선 $(touch injected) `touch injected2`';
  const result = notesStep({ NOTES: notes, PREV_TAG: 'v3.5.0' });
  assertEqual(result.status, 0, `단계 실패: ${result.stderr}`);
  assertEqual(result.read(result.outputs.path), `${notes}\n`);
  assert(!result.workFiles.includes('injected') && !result.workFiles.includes('injected2'), "노트 속 명령이 실행됨");
  assertEqual(result.calls.length, 0, "노트를 입력했으면 커밋을 조회하지 않음");
});

test("[release] 노트를 비웠고 지난 릴리스가 없으면 첫 릴리스라고 쓴다", () => {
  const result = notesStep({ NOTES: '', PREV_TAG: '' });
  assertEqual(result.status, 0, `단계 실패: ${result.stderr}`);
  assertEqual(result.read(result.outputs.path), '첫 릴리스입니다.\n');
});

test("[release] 노트를 비우면 지난 릴리스 이후 커밋에서 사용자에게 보이는 변경만 골라 쓴다", () => {
  const commit = (sha, message) => ({ sha, commit: { message } });
  const result = notesStep({ NOTES: '', PREV_TAG: 'v3.5.0' }, [
    [`/compare/v3\\.5\\.0\\.\\.\\.${SHA}$`, { commits: [
      commit('c1', 'feat: 팝업에 배속 미리보기 추가 (#20)\n\n본문은 쓰지 않음'),
      commit('c2', 'fix: 넷플릭스 다음화 탐색 정리 (#16)'),
      commit('c3', 'fix: 릴리스 워크플로 정리 (#17)'),
      commit('c4', 'test: 테스트 보강 (#18)'),
      commit('c5', 'fix(security): 팝업 입력 처리 강화 (#19)'),
    ] }],
    ['/commits/c1$', { files: [{ filename: 'popup.js' }, { filename: 'popup.html' }] }],
    ['/commits/c2$', { files: [{ filename: 'content.js' }, { filename: 'tests/content.test.js' }] }],
    ['/commits/c3$', { files: [{ filename: '.github/workflows/release.yml' }] }],
    ['/commits/c4$', { files: [{ filename: 'tests/content.test.js' }] }],
    ['/commits/c5$', { files: [{ filename: 'popup.js' }] }],
  ]);
  assertEqual(result.status, 0, `단계 실패: ${result.stderr}`);
  assertEqual(result.read(result.outputs.path), [
    '## 새 기능',
    '- 팝업에 배속 미리보기 추가 (#20)',
    '',
    '## 수정·개선',
    '- 넷플릭스 다음화 탐색 정리 (#16)',
    '',
    '보안 관련 개선이 포함돼 있어 업데이트를 권장합니다.',
    '',
  ].join('\n'));
});

test("[release] 커밋 조회가 실패하면 노트를 만들지 않고 멈춘다", () => {
  const result = notesStep({ NOTES: '', PREV_TAG: 'v3.5.0' }, [
    [`/compare/`, { commits: [{ sha: 'c1', commit: { message: 'fix: 수정' } }] }],
    // /commits/c1 경로가 없어 가짜 gh가 실패합니다.
  ]);
  assert(result.status !== 0, "단계가 실패해야 함");
  assertEqual(result.outputs.path, undefined);
});

// ── 릴리스 만들기 ─────────────────────────────
const releaseStep = titleSuffix => runStep(stepNamed("릴리스 만들기"), {
  env: { TAG: 'v3.5.1', TARGET: NEW_COMMIT, TITLE_SUFFIX: titleSuffix, ZIP: '/tmp/auto-clicker-v3.5.1.zip', NOTES_FILE: '/tmp/notes.md' },
});

test("[release] 버전 커밋에 태그를 달고 zip과 노트 파일로 릴리스를 만든다", () => {
  const { status, stderr, releaseArgs } = releaseStep('');
  assertEqual(status, 0, `단계 실패: ${stderr}`);
  assertEqual(releaseArgs.join(' | '), [
    'create', 'v3.5.1', '/tmp/auto-clicker-v3.5.1.zip', '--repo', 'OWNER/REPO',
    '--target', NEW_COMMIT, '--title', 'v3.5.1', '--notes-file', '/tmp/notes.md',
  ].join(' | '));
});

test("[release] 제목에 붙일 말을 입력하면 '버전 말' 형식의 제목을 쓴다", () => {
  const { releaseArgs } = releaseStep('넷플릭스 다음화 개선');
  const title = releaseArgs[releaseArgs.indexOf('--title') + 1];
  assertEqual(title, 'v3.5.1 넷플릭스 다음화 개선');
});
