/**
 * release.yml 시나리오: 릴리스 태그 같은 바깥 값이 실행 스크립트 글자에 끼어들지 않는지 확인합니다.
 * GitHub Actions는 run 스크립트 안의 ${{ }} 식을 셸이 읽기 전에 글자 그대로 바꿔 넣으므로,
 * 바깥 값은 env로 넘기고 스크립트에서는 "$TAG"처럼 셸 변수로만 읽어야 합니다.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { test, assert, assertEqual } = require('./framework');

const WORKFLOW = path.join(__dirname, '..', '.github', 'workflows', 'release.yml');

/** 들여쓰기가 key 줄보다 깊은 다음 줄들(블록 본문)을 key 줄 기준으로 잘라 돌려줍니다. */
function blockAfter(lines, index) {
  const keyIndent = lines[index].search(/\S/);
  const body = [];
  for (let i = index + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() !== '' && line.search(/\S/) <= keyIndent) break;
    body.push(line);
  }
  const bodyIndent = Math.min(...body.filter(l => l.trim()).map(l => l.search(/\S/)));
  return body.map(l => l.slice(bodyIndent)).join('\n').trimEnd();
}

/** release.yml의 단계마다 이름, env, run 스크립트를 뽑습니다. (YAML 전체가 아니라 워크플로 단계 형식만 다루는 작은 해석기) */
function readSteps() {
  const lines = fs.readFileSync(WORKFLOW, 'utf8').split(/\r?\n/);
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
    const current = steps[steps.length - 1];
    if (!current) return;
    const name = line.match(/^\s*(?:- )?name:\s*(.+)$/);
    if (name && current.name === null) current.name = name[1].trim();
    // run: | 와 run: > 는 아래 블록을, 한 줄 run: 은 그 값을 스크립트로 봅니다.
    const run = line.match(/^\s*(?:- )?run:\s*(.*)$/);
    if (run) current.run = /^[|>][-+]?$/.test(run[1].trim()) ? blockAfter(lines, i) : run[1].trim();
    if (/^\s*env:\s*$/.test(line)) {
      blockAfter(lines, i).split('\n').forEach(entry => {
        const pair = entry.match(/^([A-Za-z_][A-Za-z0-9_]*):\s*(.+)$/);
        if (pair) current.env[pair[1]] = pair[2].trim();
      });
    }
  });
  return steps;
}

const stepLabel = step => step.name || "(이름 없는 단계)";

function stepNamed(name) {
  const step = readSteps().find(s => s.name === name);
  assert(step, `release.yml에 "${name}" 단계가 없습니다`);
  return step;
}

/** GitHub Actions가 run 스크립트를 실행하는 방식(bash -eo pipefail)으로 단계를 돌리고 GITHUB_OUTPUT을 읽습니다. */
function runStep(step, env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-step-'));
  const output = path.join(dir, 'github_output');
  fs.writeFileSync(output, '');
  const result = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run], {
    cwd: dir,
    env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, ...env },
    encoding: 'utf8',
  });
  if (result.error) throw new Error(`bash를 실행하지 못했습니다: ${result.error.message}`);
  const outputs = {};
  fs.readFileSync(output, 'utf8').split('\n').forEach(line => {
    const at = line.indexOf('=');
    if (at > 0) outputs[line.slice(0, at)] = line.slice(at + 1);
  });
  return { status: result.status, stderr: result.stderr, outputs, files: fs.readdirSync(dir) };
}

test("[release] 실행 스크립트 안에는 ${{ }} 식이 없다", () => {
  const offenders = readSteps().filter(s => s.run && s.run.includes('${{')).map(stepLabel);
  assertEqual(offenders.join(', '), '', `run 스크립트에 \${{ }} 식이 남은 단계: ${offenders.join(', ')}`);
});

test("[release] 버전 추출 단계는 릴리스 태그를 환경 변수 TAG로 받는다", () => {
  assertEqual(stepNamed("Extract version from tag").env.TAG, '${{ github.event.release.tag_name }}');
});

[
  ["v1.2.3", "1.2.3"],
  ["V2.0.0", "2.0.0"],
  ["3.1", "3.1"],
].forEach(([tag, version]) => {
  test(`[release] 태그 ${tag}이면 VERSION은 ${version}, TAG는 태그 그대로 내보낸다`, () => {
    const { status, stderr, outputs } = runStep(stepNamed("Extract version from tag"), { TAG: tag });
    assertEqual(status, 0, `단계 실패: ${stderr}`);
    assertEqual(outputs.VERSION, version);
    assertEqual(outputs.TAG, tag);
  });
});

test("[release] 태그에 공백이나 ;가 들어 있어도 글자 그대로 내보낸다", () => {
  const tag = 'v1 2;echo hi';
  const { status, stderr, outputs } = runStep(stepNamed("Extract version from tag"), { TAG: tag });
  assertEqual(status, 0, `단계 실패: ${stderr}`);
  assertEqual(outputs.TAG, tag);
});

test("[release] 태그에 셸 명령이 들어 있어도 실행하지 않고 글자로만 다룬다", () => {
  const tag = 'v1$(touch injected)`touch injected2`';
  const { status, stderr, outputs, files } = runStep(stepNamed("Extract version from tag"), { TAG: tag });
  assertEqual(status, 0, `단계 실패: ${stderr}`);
  assert(!files.includes('injected') && !files.includes('injected2'), `태그 속 명령이 실행됨: ${files.join(', ')}`);
  assertEqual(outputs.TAG, tag);
});

test("[release] manifest 버전 단계는 VERSION을 환경 변수로 받는다", () => {
  assertEqual(stepNamed("Update manifest.json version").env.VERSION, '${{ steps.version.outputs.VERSION }}');
});

test("[release] zip 단계는 TAG를 환경 변수로 받는다", () => {
  assertEqual(stepNamed("Create zip").env.TAG, '${{ steps.version.outputs.TAG }}');
});

test("[release] 단계 사이 값은 환경 파일(GITHUB_ENV)이 아니라 단계 출력으로 넘긴다", () => {
  const writers = readSteps().filter(s => s.run && s.run.includes('GITHUB_ENV')).map(stepLabel);
  assertEqual(writers.join(', '), '', `GITHUB_ENV에 쓰는 단계: ${writers.join(', ')}`);
});

test("[release] 업로드 단계는 zip 단계가 내보낸 파일 이름을 쓴다", () => {
  const upload = fs.readFileSync(WORKFLOW, 'utf8');
  assert(/files:\s*\$\{\{\s*steps\.zip\.outputs\.ZIP_NAME\s*\}\}/.test(upload), "files: ${{ steps.zip.outputs.ZIP_NAME }}");
  assert(/- name: Create zip\s*\n\s*id: zip/.test(upload), "zip 단계 id가 zip");
});
