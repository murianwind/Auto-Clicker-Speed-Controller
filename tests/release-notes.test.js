/**
 * .github/scripts/release-notes.js 시나리오: 커밋 목록으로 릴리스 노트를 만드는 규칙을 확인합니다.
 * - 내부 변경은 넣지 않습니다.
 * - 보안 수정은 세부 없이 마지막에 한 줄로만 알립니다.
 */
const path = require('path');
const { test, assert, assertEqual } = require('./framework');

const notes = require(path.join(__dirname, '..', '.github', 'scripts', 'release-notes.js'));
const commit = (subject, files = ['content.js']) => ({ subject, files });

test("[notes] fix 커밋은 '수정·개선'에 종류 표시 없이 설명만 넣고 PR 번호는 남긴다", () => {
  assertEqual(notes.buildNotes([commit('fix: 다음화 탐색 정리 (#16)')]), '## 수정·개선\n- 다음화 탐색 정리 (#16)\n');
});

test("[notes] feat 커밋은 '새 기능'에 넣고 '수정·개선'보다 앞에 둔다", () => {
  assertEqual(
    notes.buildNotes([commit('fix: 고침 (#2)'), commit('feat(popup): 새 버튼 (#3)')]),
    '## 새 기능\n- 새 버튼 (#3)\n\n## 수정·개선\n- 고침 (#2)\n',
  );
});

['ci', 'test', 'docs', 'chore', 'build', 'refactor', 'style'].forEach(type => {
  test(`[notes] ${type} 커밋은 내부 변경이라 넣지 않는다`, () => {
    assertEqual(notes.classify(commit(`${type}: 무언가 (#5)`)), 'internal');
  });
});

test("[notes] fix 커밋이라도 .github/, tests/, 문서(*.md)만 바꿨으면 내부 변경이라 넣지 않는다", () => {
  assertEqual(notes.classify(commit('fix: 워크플로 수정 (#9)', ['.github/workflows/release.yml', 'tests/a.test.js', 'README.md'])), 'internal');
});

test("[notes] 내부 파일과 확장 프로그램 파일을 함께 바꾼 fix 커밋은 넣는다", () => {
  assertEqual(notes.classify(commit('fix: 고침', ['tests/a.test.js', 'content.js'])), 'fix');
});

test("[notes] 병합 커밋은 넣지 않는다", () => {
  assertEqual(notes.classify(commit('Merge pull request #3 from x/y')), 'internal');
});

test("[notes] 종류 표시가 없는 커밋은 제목 그대로 '수정·개선'에 넣는다", () => {
  assertEqual(notes.buildNotes([commit('Update popup.js')]), '## 수정·개선\n- Update popup.js\n');
});

[
  'fix(security): 입력 처리 강화 (#19)',
  'fix: 팝업 사이트 목록을 DOM API로 그려 HTML 삽입을 막음 (#8)',
  'fix: 보안 점검 반영',
  'fix: Prevent XSS in popup',
].forEach(subject => {
  test(`[notes] 보안 수정('${subject}')은 세부 없이 한 줄로만 알린다`, () => {
    const text = notes.buildNotes([commit('fix: 일반 수정 (#1)'), commit(subject)]);
    assertEqual(text, `## 수정·개선\n- 일반 수정 (#1)\n\n${notes.SECURITY_NOTE}\n`);
    const detail = subject.replace(/^[^:]+:\s*/, '');
    assert(!text.includes(detail), `보안 수정 세부가 노트에 들어감: ${detail}`);
  });
});

test("[notes] 보안 수정이 여러 개여도 안내 줄은 한 번만 쓴다", () => {
  const text = notes.buildNotes([commit('fix(security): a'), commit('fix: 보안 b')]);
  assertEqual(text, `${notes.SECURITY_NOTE}\n`);
});

test("[notes] 보안 안내 문구는 사용자가 정한 문장 그대로다", () => {
  assertEqual(notes.SECURITY_NOTE, '보안 관련 개선이 포함돼 있어 업데이트를 권장합니다.');
});

test("[notes] 사용자에게 보이는 변경이 없으면 그렇다고 쓴다", () => {
  assertEqual(notes.buildNotes([commit('ci: 정리'), commit('test: 보강')]), `${notes.NO_USER_CHANGES}\n`);
  assertEqual(notes.buildNotes([]), `${notes.NO_USER_CHANGES}\n`);
});

test("[notes] 'Plex:'처럼 커밋 종류가 아닌 접두어는 떼지 않고 제목 그대로 넣는다", () => {
  assertEqual(notes.buildNotes([commit('Plex: 배속 수정 (#21)')]), '## 수정·개선\n- Plex: 배속 수정 (#21)\n');
});
