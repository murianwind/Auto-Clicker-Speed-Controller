/**
 * 워크플로 YAML(.github/workflows/*.yml) 시나리오에서 함께 쓰는 작은 해석 도우미.
 * YAML 전체가 아니라 GitHub Actions 워크플로 단계 형식만 다룹니다.
 */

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

/** 워크플로 YAML 글자에서 단계마다 이름, env, run 스크립트를 뽑습니다. (YAML 전체가 아니라 워크플로 단계 형식만 다루는 작은 해석기) */
function readSteps(text) {
  const lines = text.split(/\r?\n/);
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

module.exports = { blockAfter, parseEnvBlock, readSteps };
