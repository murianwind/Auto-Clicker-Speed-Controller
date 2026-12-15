/**
 * 테스트 실행 진입점: `node tests/run.js`
 * tests 폴더의 *.test.js 파일을 모두 불러온 뒤 결과를 출력합니다.
 */
const fs = require('fs');
const path = require('path');
const { report } = require('./framework');

fs.readdirSync(__dirname)
  .filter(name => name.endsWith('.test.js'))
  .sort()
  .forEach(name => require(path.join(__dirname, name)));

if (report() > 0) process.exit(1);
