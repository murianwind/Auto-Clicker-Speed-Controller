/**
 * 릴리스 노트 자동 작성
 *
 * 지난 릴리스 이후의 커밋 목록(JSON)을 받아 사용자에게 보이는 변경만 마크다운으로 정리합니다.
 * - 내부 변경은 넣지 않습니다: 커밋 종류가 ci·test·docs·chore·build·refactor·style이거나,
 *   바꾼 파일이 모두 .github/, tests/, 문서(*.md)인 커밋, 그리고 병합 커밋.
 * - 보안 수정은 세부를 적지 않고 마지막에 한 줄로만 알립니다.
 *   커밋 제목에 fix(security): 를 쓰거나 "보안", "취약", "주입", "삽입", "XSS" 같은 말이 있으면 보안 수정으로 봅니다.
 *   (애매하면 보안 쪽으로 묶습니다. 세부가 새는 것보다 한 줄로 줄어드는 편이 안전하기 때문입니다.)
 *
 * 사용: node .github/scripts/release-notes.js < commits.json
 *   commits.json: [{ "subject": "fix: ... (#12)", "files": ["content.js"] }, ...]
 */
const INTERNAL_TYPES = new Set(['ci', 'test', 'tests', 'docs', 'chore', 'build', 'refactor', 'style']);
// 접두어를 떼는 커밋 종류. 이 밖의 "Plex: ..." 같은 접두어는 제목의 일부로 남깁니다.
const KNOWN_TYPES = new Set(['feat', 'fix', 'perf', 'revert', ...INTERNAL_TYPES]);
const SECURITY_WORDS = /보안|취약|주입|삽입|security|vulnerab|xss|csrf|injection/i;
const SECURITY_NOTE = '보안 관련 개선이 포함돼 있어 업데이트를 권장합니다.';
const NO_USER_CHANGES = '사용자에게 보이는 변경은 없습니다.';

/** "fix(scope)!: 설명"처럼 알려진 종류로 시작하면 종류·범위·설명을, 아니면 종류 없이 제목 전체를 설명으로 돌려줍니다. */
function parseSubject(subject) {
  const text = String(subject || '').trim();
  const m = text.match(/^([a-z]+)(?:\(([^)]*)\))?!?:\s*(.+)$/i);
  if (!m || !KNOWN_TYPES.has(m[1].toLowerCase())) return { type: null, scope: null, description: text };
  return { type: m[1].toLowerCase(), scope: (m[2] || '').toLowerCase() || null, description: m[3].trim() };
}

function isInternalFile(file) {
  return file.startsWith('.github/') || file.startsWith('tests/') || /\.md$/i.test(file);
}

/** 커밋 하나를 internal(넣지 않음) / security / feature / fix 중 하나로 나눕니다. */
function classify(commit) {
  const { type, scope } = parseSubject(commit.subject);
  const files = commit.files || [];
  if (/^merge /i.test(String(commit.subject || '').trim())) return 'internal';
  if (type && INTERNAL_TYPES.has(type)) return 'internal';
  if (files.length > 0 && files.every(isInternalFile)) return 'internal';
  if (scope === 'security' || SECURITY_WORDS.test(commit.subject || '')) return 'security';
  return type === 'feat' ? 'feature' : 'fix';
}

function buildNotes(commits) {
  const features = [];
  const fixes = [];
  let hasSecurity = false;
  (commits || []).forEach(commit => {
    const kind = classify(commit);
    const line = `- ${parseSubject(commit.subject).description}`;
    if (kind === 'feature') features.push(line);
    else if (kind === 'fix') fixes.push(line);
    else if (kind === 'security') hasSecurity = true;
  });

  const parts = [];
  if (features.length) parts.push(['## 새 기능', ...features].join('\n'));
  if (fixes.length) parts.push(['## 수정·개선', ...fixes].join('\n'));
  if (hasSecurity) parts.push(SECURITY_NOTE);
  return (parts.length ? parts.join('\n\n') : NO_USER_CHANGES) + '\n';
}

module.exports = { classify, buildNotes, SECURITY_NOTE, NO_USER_CHANGES };

if (require.main === module) {
  const input = require('fs').readFileSync(0, 'utf8');
  process.stdout.write(buildNotes(JSON.parse(input)));
}
