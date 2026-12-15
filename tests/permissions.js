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
    for (const match of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) files.push(match[1]);
  }
  return [...new Set(files)];
}

/** 블록 주석과 줄 주석을 지웁니다. "https://"처럼 콜론 뒤의 //는 주석으로 보지 않습니다. */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** 주석을 뺀 코드에 chrome.<권한>.<이름>( 형태의 호출이 있는지 봅니다. */
function usesPermission(source, permission) {
  const escaped = permission.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\bchrome\\.${escaped}\\.[\\w.]+\\s*\\(`).test(stripComments(source));
}

module.exports = { extensionScriptFiles, usesPermission };
