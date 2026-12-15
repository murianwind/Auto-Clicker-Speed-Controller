/**
 * manifest 권한 검사 도우미: 확장 프로그램이 불러오는 스크립트를 찾고,
 * 그 코드가 chrome.<권한> API를 실제로 호출하는지 판단합니다.
 */
const fs = require('fs');
const path = require('path');

/** manifest의 서비스 워커, 콘텐츠 스크립트, 팝업 HTML의 <script src>를 순서대로, 중복 없이 모읍니다. */
function extensionScriptFiles(root, manifest) {
  const files = [];
  if (manifest.background && manifest.background.service_worker) {
    files.push(manifest.background.service_worker);
  }
  (manifest.content_scripts || []).forEach(entry => files.push(...(entry.js || [])));
  const popup = manifest.action && manifest.action.default_popup;
  if (popup) {
    const html = fs.readFileSync(path.join(root, popup), 'utf8');
    for (const match of html.matchAll(/<script\b[^>]*\bsrc=(["'])([^"']+)\1/g)) files.push(match[2]);
  }
  return [...new Set(files)];
}

/**
 * 주석과 문자열 내용을 지우고 코드만 남깁니다.
 * 템플릿 문자열의 ${} 안은 코드로 남깁니다.
 * 한계: 정규식 리터럴은 구분하지 않습니다(/[//]/처럼 // 가 든 정규식은 주석으로 잘못 봅니다).
 */
function codeOnly(source) {
  let out = '';
  let i = 0;
  const templateDepths = []; // 템플릿 ${} 마다 그 안의 중괄호 깊이
  const skipString = quote => {
    for (i++; i < source.length; i++) {
      if (source[i] === '\\') { i++; continue; }
      if (source[i] === quote) { i++; return; }
      if (quote === '`' && source[i] === '$' && source[i + 1] === '{') {
        templateDepths.push(0);
        i += 2;
        return;
      }
    }
  };
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i++;
    } else if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 2;
    } else if (ch === "'" || ch === '"' || ch === '`') {
      out += ' ';
      skipString(ch);
    } else if (templateDepths.length && ch === '}' && templateDepths[templateDepths.length - 1] === 0) {
      templateDepths.pop();
      out += ' ';
      skipString('`'); // ${} 를 닫는 } 다음부터 템플릿 본문을 이어서 건너뜁니다.
    } else {
      if (templateDepths.length && ch === '{') templateDepths[templateDepths.length - 1]++;
      if (templateDepths.length && ch === '}') templateDepths[templateDepths.length - 1]--;
      out += ch;
      i++;
    }
  }
  return out;
}

/** 주석과 문자열을 뺀 코드에 chrome.<권한>.<이름>( 형태의 호출이 있는지 봅니다. */
function usesPermission(source, permission) {
  const escaped = permission.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\bchrome\\.${escaped}\\.[\\w.]+\\s*\\(`).test(codeOnly(source));
}

module.exports = { extensionScriptFiles, usesPermission };
