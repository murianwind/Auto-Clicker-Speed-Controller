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

// 이 문자나 키워드 뒤의 /는 나눗셈이 아니라 정규식 리터럴의 시작입니다.
const REGEX_AFTER_CHARS = '(,=:[!&|?{};+-*%<>~^';
const REGEX_AFTER_KEYWORDS = /\b(?:return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await)$/;

/**
 * 주석, 문자열 내용, 정규식 리터럴을 지우고 코드만 남깁니다.
 * 템플릿 문자열의 ${} 안은 코드로 남깁니다.
 * 작은따옴표·큰따옴표 문자열은 줄바꿈에서 끝나서, 잘못 열려도 다음 줄 코드는 남습니다.
 */
function codeOnly(source) {
  let out = '';
  let i = 0;
  const templateDepths = []; // 템플릿 ${} 마다 그 안의 중괄호 깊이
  const skipString = quote => {
    for (i++; i < source.length; i++) {
      if (source[i] === '\\') { i++; continue; }
      if (source[i] === quote) { i++; return; }
      if (quote !== '`' && source[i] === '\n') return;
      if (quote === '`' && source[i] === '$' && source[i + 1] === '{') {
        templateDepths.push(0);
        i += 2;
        out += '{'; // ${ 다음의 /는 정규식으로 보도록 여는 괄호를 남깁니다.
        return;
      }
    }
  };
  const skipRegex = () => {
    let inClass = false;
    for (i++; i < source.length && source[i] !== '\n'; i++) {
      if (source[i] === '\\') { i++; continue; }
      if (source[i] === '[') inClass = true;
      else if (source[i] === ']') inClass = false;
      else if (source[i] === '/' && !inClass) { i++; break; }
    }
    while (/[a-z]/i.test(source[i] || '')) i++; // 플래그
  };
  const regexCanStart = () => {
    const code = out.trimEnd();
    if (/(?:\+\+|--)$/.test(code)) return false; // 후위 i++ / i-- 뒤의 /는 나눗셈입니다.
    return code === '' || REGEX_AFTER_CHARS.includes(code[code.length - 1]) || REGEX_AFTER_KEYWORDS.test(code);
  };
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i++;
    } else if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 2;
    } else if (ch === '/' && regexCanStart()) {
      skipRegex();
      out += ' x '; // 값 자리를 남겨 뒤의 /를 나눗셈으로 봅니다.
    } else if (ch === "'" || ch === '"' || ch === '`') {
      out += ' x ';
      skipString(ch);
    } else if (templateDepths.length && ch === '}' && templateDepths[templateDepths.length - 1] === 0) {
      templateDepths.pop();
      out += '} x ';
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
