let config = { keywords: [], masterSwitch: true, plexNoSub: null, plexYesSub: null, netflixSkipSeconds: 10 };
let lastVideoSrc = "";
let isProcessing = false;

let userTargetRate = null;      
let hasUserChangedSpeed = false; 

let enforceInterval = null;
let sessionCheckTimeout = null;
let processingTimer = null;      // 다음화 처리 잠금(isProcessing)을 푸는 타이머
let trackedVideo = null;
let domObserver = null;
let netflixSkipRetryTimer = null;
let domBatchTimer = null;
let netflixNextResumeTimer = null;   // pause 뒤 재생 재개(50ms) 타이머
let netflixNextPausedVideo = null;   // 재개 타이머가 다시 재생할 영상
let netflixNextSearchTimer = null;   // 다음화 버튼 탐색(200ms 간격) 타이머
let netflixNextFailure = null;       // 다음화 버튼을 못 찾은 콤보: { src, nearEnd } (같은 영상에서 콤보를 반복하지 않도록)

const NETFLIX_SKIP_RETRY_MS = 400;
const NETFLIX_SKIP_MAX_RETRIES = 8;
// 화면 변화를 이 시간만큼 모아 한 번만 확인합니다. (변화가 계속돼도 이 간격마다는 확인)
const DOM_BATCH_MS = 300;

const NETFLIX_NEXT_PATH = "M22 3h-2v18h2zm-17.71.62C3.29 3 2 3.72 2 4.89v14.22a1.5 1.5 0 0 0 2.29 1.27l11.54-7.1a1.5 1.5 0 0 0 0-2.56zM4 18.2V5.79L14.1 12z";
const MAX_LOG = 100;

// ── 로그 ─────────────────────────────────────────────────────
// 기능이 켜진 대상 사이트에서만 남깁니다. (이 스크립트는 모든 사이트에 들어가므로 관계없는 사이트는 기록하지 않습니다)
// 주소는 쿼리·해시에 토큰 같은 값이 담길 수 있어 origin과 경로만 남깁니다.
function addLog(type, message) {
  if (!domObserver) return;
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const ampm = now.getHours() < 12 ? '오전' : '오후';
  const h = now.getHours() % 12 || 12;
  const timestamp = `[${now.getFullYear()}. ${now.getMonth()+1}. ${now.getDate()}. ${ampm} ${h}:${pad(now.getMinutes())}:${pad(now.getSeconds())}]`;
  const line = `${timestamp} [${type}] ${message} | URL: ${window.location.origin}${window.location.pathname}`;
  chrome.storage.local.get({ debugLogs: [] }, (items) => {
    const log = items.debugLogs;
    log.push(line);
    if (log.length > MAX_LOG) log.splice(0, log.length - MAX_LOG);
    chrome.storage.local.set({ debugLogs: log });
  });
}

// ── 판단 함수 (부수효과 없음) ─────────────────────────────────
function parseKeywords(str) {
  return (str || "").split(',').map(s => s.trim()).filter(Boolean);
}

// 주소의 쿼리·해시는 보지 않습니다. (다른 사이트 주소의 ?next=https://www.netflix.com/ 같은 값으로 켜지지 않도록)
function isSiteMatched(url, sites) {
  const lowerUrl = url.split(/[?#]/)[0].toLowerCase();
  return (sites || []).some(site => site && lowerUrl.includes(site.toLowerCase()));
}

function parseSpeedText(text) {
  if (text === "보통" || text === "Normal" || text === "Reset") return 1.0;
  if (/^(\d+)?(\.\d+)?x$/.test(text)) return parseFloat(text.replace('x', ''));
  return null;
}

function isNearEnd(video, skipSeconds) {
  if (!(video.duration > 0) || !isFinite(video.duration)) return false;
  const remaining = video.duration - video.currentTime;
  return remaining > 0 && remaining <= skipSeconds;
}

function resolvePlexRate(hasSub, cfg, userRate, userChanged) {
  if (userChanged && userRate !== null) return userRate;
  return hasSub ? cfg.plexYesSub : cfg.plexNoSub;
}

function speedToLabel(rate) {
  return rate === 1 ? "보통" : `${rate}x`;
}

// ── 초기화 ────────────────────────────────────────────────────
function init() {
  chrome.storage.sync.get(['masterSwitch', 'allowedSites', 'keywords', 'plexNoSub', 'plexYesSub', 'netflixSkipSeconds'], (items) => {
    // 설정을 읽는 동안 꺼졌으면(config.masterSwitch가 false) 늦게 도착한 값으로 다시 켜지 않습니다.
    if (items.masterSwitch === false || !config.masterSwitch) return;
    if (isSiteMatched(window.location.href, items.allowedSites)) {
      config.keywords = parseKeywords(items.keywords);
      config.plexNoSub = items.plexNoSub ? parseFloat(items.plexNoSub) : null;
      config.plexYesSub = items.plexYesSub ? parseFloat(items.plexYesSub) : null;
      config.netflixSkipSeconds = items.netflixSkipSeconds ? parseInt(items.netflixSkipSeconds) : 10;
      startFeatures();
    }
  });
}

// ── 기능 켜기/끄기 ────────────────────────────────────────────
// 이미 켜져 있으면 다시 시작하지 않아, 껐다 켜도 감시와 리스너가 하나씩만 남습니다.
function startFeatures() {
  if (domObserver) return;
  document.addEventListener('click', handleSpeedMenuClick, true);
  startObserver();
}

// 켜져 있지 않으면 멈출 것이 없습니다. 세션 초기화 로그는 감시를 끊기 전에 남깁니다.
function stopFeatures(reason) {
  if (!domObserver) return;
  resetUserSession(reason);
  domObserver.disconnect();
  domObserver = null;
  cancelDomCheck();
  document.removeEventListener('click', handleSpeedMenuClick, true);
  if (sessionCheckTimeout) { clearTimeout(sessionCheckTimeout); sessionCheckTimeout = null; }
}

// ── Plex 배속 수동 변경 감지 ──────────────────────────────────
function handleSpeedMenuClick(e) {
  const target = e.target.closest('button, [role="menuitem"], .SelectedMenuItem-menuItemContainer-PNDPtO'); 
  if (!target) return;
  const text = (target.innerText || target.textContent || "").trim();
  const selected = parseSpeedText(text);
  if (selected !== null && !isNaN(selected)) {
    userTargetRate = selected;
    hasUserChangedSpeed = true;
    const video = document.querySelector('video');
    if (video) {
      video.playbackRate = selected;
      syncPlexUI(selected);
    }
  }
}

// ── DOM 변경 감시 ─────────────────────────────────────────────
function startObserver() {
  domObserver = new MutationObserver(scheduleDomCheck);
  domObserver.observe(document.body, { childList: true, subtree: true });
}

// 화면 변화가 오면 확인을 DOM_BATCH_MS 뒤로 한 번만 예약합니다.
// 마지막 변화부터 다시 기다리지 않으므로, 화면이 쉬지 않고 바뀌어도 확인이 밀리지 않습니다.
function scheduleDomCheck() {
  if (domBatchTimer) return;
  domBatchTimer = setTimeout(() => {
    domBatchTimer = null;
    checkDom();
  }, DOM_BATCH_MS);
}

function cancelDomCheck() {
  if (domBatchTimer) { clearTimeout(domBatchTimer); domBatchTimer = null; }
}

// 모인 화면 변화를 한 번에 확인합니다.
function checkDom() {
  if (document.body.innerText.includes("NSES-UHX")) { window.history.back(); return; }

  // 마지막 화 이후 크레딧 화면("다음 화" 버튼)이 나타나면 뒤로가기
  if (window.location.hostname.includes('netflix')) {
    const seamlessBtn = document.querySelector('[data-uia="next-episode-seamless-button"]');
    if (seamlessBtn) {
      addLog('자동이동', '마지막 화 크레딧 화면 감지 - 뒤로가기');
      window.history.back();
      return;
    }
  }

  const video = document.querySelector('video');
  if (video) {
    if (sessionCheckTimeout) { clearTimeout(sessionCheckTimeout); sessionCheckTimeout = null; }
    if (video.src !== lastVideoSrc) {
      lastVideoSrc = video.src;
      // [FIX] 영상 전환이 확인된 시점: 길게 걸려있는 잠금(최대 12초)을 2초 유예로 단축합니다.
      // - 즉시 풀지 않는 이유: 전환 직후 잔여 UI를 중복 클릭하던 Plex 문제 방지 (2초 유예 유지)
      // - 12초를 그대로 두지 않는 이유: 로그 실측 결과, 새 영상 시작 직후 뜨는
      //   오프닝/줄거리 건너뛰기 버튼의 첫 감지가 정확히 잠금 만료 시점(12~13초 후)까지
      //   지연되어 버튼을 놓치는 문제가 확인됨 (4:00:22→4:00:34, 10:51:08→10:51:21)
      if (isProcessing) lockProcessing(2000);
      window.netflixCreditFound = false;
      netflixNextFailure = null;
      stopNetflixNextSearch(); // 이전 영상의 다음화 탐색이 새 영상의 버튼을 누르지 않도록
      detachVideoListeners();
      trackedVideo = video;
      startEnforceLoop(video);
      if (window.location.hostname.includes('netflix')) {
        video.addEventListener('timeupdate', timeUpdateHandler);
      }
      // 새 영상 시작 시 전체화면 시도
      tryRequestFullscreen();

      // 일시정지 후 재생 시 전체화면 시도 (이름 있는 함수라 영상이 바뀔 때 뗄 수 있습니다)
      video.addEventListener('play', handleVideoPlay);
    }
  } else if (lastVideoSrc !== "") {
    lastVideoSrc = "";
    if (!sessionCheckTimeout) {
      sessionCheckTimeout = setTimeout(() => {
        if (!document.querySelector('video')) resetUserSession("재생창 이탈");
        sessionCheckTimeout = null;
      }, 30000);
    }
  }
  if (!isProcessing) handleGenericButtons();
}

// 지금 추적 중인 영상에 붙인 리스너를 뗍니다. (같은 요소에 src만 바뀌어도 쌓이지 않도록)
function detachVideoListeners() {
  if (!trackedVideo) return;
  trackedVideo.removeEventListener('timeupdate', timeUpdateHandler);
  trackedVideo.removeEventListener('play', handleVideoPlay);
}

// 재생 이벤트 처리: 이벤트 객체를 tryRequestFullscreen에 넘기지 않도록 감쌉니다.
function handleVideoPlay() {
  tryRequestFullscreen();
}

// ── 전체화면 전환 ─────────────────────────────────────────────
function tryRequestFullscreen() {
  if (document.fullscreenElement) return; // 이미 전체화면이면 스킵
  const el = document.documentElement;
  if (el.requestFullscreen) {
    el.requestFullscreen().catch(() => {});
  } else if (el.webkitRequestFullscreen) {
    el.webkitRequestFullscreen();
  }
}

// ── Netflix: 네이티브 pause/play 콤보로 OSD 활성화 후 다음화 클릭 ──
function triggerNativePausePlay(video, nearEnd) {
  try {
    const searchedSrc = video.src;
    stopNetflixNextSearch(); // 이전 탐색이 남아 있으면 먼저 정리 (pause 전에 해야 이 영상을 다시 재생하지 않음)

    // 1. 네이티브 video.pause() - CSP 우회 가능
    video.pause();

    // 2. 50ms 후 재생 재개 → 넷플릭스 UI가 OSD를 렌더링
    //    타이머 핸들은 모듈 변수에 두어, 끄거나 페이지를 옮기면 resetUserSession이 취소합니다.
    netflixNextPausedVideo = video;
    netflixNextResumeTimer = setTimeout(() => {
      netflixNextResumeTimer = null;
      netflixNextPausedVideo = null;
      video.play().catch(e => {});

      // 3. OSD 렌더링 대기 후 다음화 버튼 탐색 (SVG 경로 기준)
      let attempts = 0;
      netflixNextSearchTimer = setInterval(() => {
        attempts++;
        const btn = findNetflixNextButton();

        if (btn) {
          stopNetflixNextSearch();
          addLog('자동클릭', `다음화 버튼 클릭 (OSD 활성화 후 ${attempts}회 탐색)`);
          physicalClick(btn);
        } else if (attempts >= 50) {
          stopNetflixNextSearch();
          netflixNextFailure = { src: searchedSrc, nearEnd };
          addLog('오류', 'OSD 활성화 후 다음화 버튼을 찾을 수 없음');
          unlockProcessing();
        }
      }, 200);
    }, 50);

  } catch(e) {
    addLog('오류', `넷플릭스 pause/play 오류: ${e.message}`);
    unlockProcessing();
  }
}

// 다음화 탐색을 멈춥니다. 재생 재개 전에 멈추면 콤보가 멈춘 영상을 다시 재생해 일시정지로 남기지 않습니다.
function stopNetflixNextSearch() {
  if (netflixNextResumeTimer) {
    clearTimeout(netflixNextResumeTimer);
    netflixNextResumeTimer = null;
    netflixNextPausedVideo.play().catch(e => {});
    netflixNextPausedVideo = null;
  }
  if (netflixNextSearchTimer) { clearInterval(netflixNextSearchTimer); netflixNextSearchTimer = null; }
}

// ── Netflix 다음화: timeupdate 기반 (잔여 10초) ───────────────
function timeUpdateHandler(e) {
  const video = e.target;
  if (isProcessing) return;

  const creditFound = window.netflixCreditFound || false;
  const nearEnd = isNearEnd(video, config.netflixSkipSeconds);
  if (!creditFound && !nearEnd) return;
  if (hasNextSearchFailed(video, nearEnd)) return;

  lockProcessing(12000);

  addLog('자동넘기기', '종료 10초 전 감지 - 네이티브 pause/play 콤보 실행');
  triggerNativePausePlay(video, nearEnd);
}

// 크레딧 감지로 일찍 시작해 실패한 영상은 종료 임박에 한 번 더 시도하고, 종료 임박에도 실패하면 더 시도하지 않습니다.
function hasNextSearchFailed(video, nearEnd) {
  if (!netflixNextFailure || netflixNextFailure.src !== video.src) return false;
  return netflixNextFailure.nearEnd || !nearEnd;
}

// ── 키워드 버튼 자동클릭 ─────────────────────────────────────
function handleGenericButtons() {
  if (isProcessing) return;

  // MutationObserver에서도 OSD 다음화 버튼 감지 (잔여 10초 이하)
  if (window.location.hostname.includes('netflix')) {
    const video = document.querySelector('video');
    const remaining = (video && isFinite(video.duration) && video.duration > 0)
      ? video.duration - video.currentTime : Infinity;
    if (remaining <= config.netflixSkipSeconds) {
      const btn = findNetflixNextButton();
      if (btn) {
        lockProcessing(5000);
        addLog('자동클릭', '다음화 버튼 (MutationObserver 감지)');
        physicalClick(btn);
        return;
      }
    }
  }

  const buttons = document.querySelectorAll('button, [role="button"], a.button');
  for (const btn of buttons) {
    const text = (btn.innerText || btn.textContent || "").trim();
    if (config.keywords.some(k => k && text.includes(k)) && btn.offsetParent !== null) {
      const matchedKeyword = config.keywords.find(k => k && text.includes(k));
      if (window.location.hostname.includes('netflix') && text.includes('크레딧')) {
        window.netflixCreditFound = true;
      }
      if (window.location.hostname.includes('plex') && text.includes('크레딧')) {
        const nextBtn = document.querySelector('[data-testid="nextButton"]');
        if (nextBtn) {
          lockProcessing(3000);
          addLog('자동클릭', `키워드: "${matchedKeyword}" | 내용: "${text}"`);
          physicalClick(nextBtn);
          return;
        }
      } else {
        const isNetflixSkip =
          window.location.hostname.includes('netflix') &&
          (text.includes('오프닝') || text.includes('줄거리'));

        // Netflix 오프닝/줄거리: 재시도 중이면 재시도 타이머가 맡으므로 다시 누르거나 로그를 남기지 않고,
        // 목록 뒤의 다른 키워드 버튼은 계속 처리합니다.
        if (isNetflixSkip) {
          if (netflixSkipRetryTimer) continue;
          addLog('자동클릭', `키워드: "${matchedKeyword}" | 내용: "${text}"`);
          startNetflixSkip(btn, matchedKeyword);
          return;
        }

        // 나머지는 기존 동작 유지
        addLog('자동클릭', `키워드: "${matchedKeyword}" | 내용: "${text}"`);
        btn.click();
      }
    }
  }
}

// ── Netflix 오프닝/줄거리 건너뛰기 ─────────────────────────────
// [FIX] 즉시 클릭을 먼저 실행합니다. (기존 코드는 1.2초 대기 후에만 클릭)
// [FIX] 재시도 시 처음 잡아둔 btn 참조를 쓰지 않고 매번 버튼을 새로 찾습니다.
// 영상 시작 직후에는 넷플릭스(React)가 UI를 계속 다시 렌더링해서
// 버튼 엘리먼트 인스턴스가 교체되므로, 잡아둔 참조는 이미 죽은
// 엘리먼트일 수 있어 클릭해도 효과가 없습니다. (로그 실측으로 확인:
// 같은 버튼이 6초간 12회 반복 감지 = 클릭이 안 먹고 있었음)
function startNetflixSkip(btn, keyword) {
  physicalClick(btn);
  btn.click();

  let retry = 0;
  netflixSkipRetryTimer = setInterval(() => {
    const fresh = [...document.querySelectorAll('button, [role="button"]')].find(b =>
      ((b.innerText || '').trim().includes(keyword)) && b.offsetParent !== null
    );
    if (!fresh) { stopNetflixSkipRetry(); return; } // 버튼이 사라짐 = 성공
    retry++;
    addLog('자동클릭', `Netflix Skip 재시도 ${retry}`);
    physicalClick(fresh);
    fresh.click();
    if (retry >= NETFLIX_SKIP_MAX_RETRIES) stopNetflixSkipRetry();
  }, NETFLIX_SKIP_RETRY_MS);
}

function stopNetflixSkipRetry() {
  if (netflixSkipRetryTimer) { clearInterval(netflixSkipRetryTimer); netflixSkipRetryTimer = null; }
}

// ── 다음화 처리 잠금 ──────────────────────────────────────────
// 잠그는 동안 다음화·키워드 버튼을 다시 누르지 않습니다. 이미 잠겨 있으면 남은 시간을 ms로 새로 잡습니다.
function lockProcessing(ms) {
  isProcessing = true;
  if (processingTimer) clearTimeout(processingTimer);
  processingTimer = setTimeout(unlockProcessing, ms);
}

function unlockProcessing() {
  isProcessing = false;
  if (processingTimer) { clearTimeout(processingTimer); processingTimer = null; }
}

// 넷플릭스 OSD의 다음화 버튼 (SVG 경로로 찾습니다)
function findNetflixNextButton() {
  const p = document.querySelector(`path[d="${NETFLIX_NEXT_PATH}"]`);
  return p?.closest('button') || p?.closest('[role="button"]') || null;
}

// ── 물리 클릭 ─────────────────────────────────────────────────
function physicalClick(element) {
  const rect = element.getBoundingClientRect();
  const opts = { bubbles: true, cancelable: true, view: window, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
  ['mousedown', 'mouseup', 'click'].forEach(t => element.dispatchEvent(new MouseEvent(t, opts)));
}

// ── Plex 배속 강제 루프 ───────────────────────────────────────
function startEnforceLoop(video) {
  if (enforceInterval) clearInterval(enforceInterval);
  if (!window.location.hostname.includes('plex')) return;
  enforceInterval = setInterval(() => {
    const subElement = document.querySelector('[data-testid="subtitlesStream"]');
    const hasSub = subElement ? !subElement.innerText.includes('없음') : false;
    const finalRate = resolvePlexRate(hasSub, config, userTargetRate, hasUserChangedSpeed);
    if (finalRate !== null && !isNaN(finalRate)) {
      if (Math.abs(video.playbackRate - finalRate) > 0.01) video.playbackRate = finalRate;
      syncPlexUI(finalRate);
    }
  }, 1500);
}

// ── 세션 리셋 ─────────────────────────────────────────────────
function resetUserSession(reason) {
  addLog('세션초기화', reason);
  userTargetRate = null;
  hasUserChangedSpeed = false;
  lastVideoSrc = "";
  detachVideoListeners(); // 참조만 버리면 이전 영상의 timeupdate가 계속 다음화 처리를 시작할 수 있습니다.
  trackedVideo = null;
  window.netflixCreditFound = false;
  netflixNextFailure = null;
  if (enforceInterval) clearInterval(enforceInterval);
  stopNetflixSkipRetry();
  stopNetflixNextSearch();
  unlockProcessing();
}

// ── Plex UI 배속 텍스트 동기화 ───────────────────────────────
function syncPlexUI(rate) {
  const speedText = speedToLabel(rate);
  document.querySelectorAll('button[class*="DisclosureArrowButton-disclosureArrowButton"]').forEach(btn => {
    const textNode = Array.from(btn.childNodes).find(node => node.nodeType === Node.TEXT_NODE);
    if (textNode && (textNode.textContent.trim() === "보통" || /^(\d+)?(\.\d+)?x$/.test(textNode.textContent.trim()))) {
      if (textNode.textContent.trim() !== speedText) textNode.textContent = speedText;
    }
  });
}

// ── 설정 실시간 반영 ──────────────────────────────────────────
chrome.storage.onChanged.addListener((changes) => {
  if (changes.keywords) config.keywords = parseKeywords(changes.keywords.newValue);
  if (changes.plexNoSub) config.plexNoSub = parseFloat(changes.plexNoSub.newValue);
  if (changes.plexYesSub) config.plexYesSub = parseFloat(changes.plexYesSub.newValue);
  if (changes.netflixSkipSeconds) config.netflixSkipSeconds = parseInt(changes.netflixSkipSeconds.newValue) || 10;
  if (changes.masterSwitch) {
    config.masterSwitch = changes.masterSwitch.newValue !== false;
    if (!config.masterSwitch) stopFeatures("마스터 스위치 OFF");
    else init();
  } else if (changes.allowedSites && config.masterSwitch) {
    // 열린 탭에도 바로 반영합니다: 대상이 되면 켜고(이미 켜져 있으면 그대로), 빠지면 멈춥니다.
    if (isSiteMatched(window.location.href, changes.allowedSites.newValue)) init();
    else stopFeatures("대상 사이트에서 제외");
  }
});

window.addEventListener('popstate', () => resetUserSession("페이지 이동"));
init();
