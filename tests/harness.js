/**
 * 실제 확장 프로그램 스크립트(content.js, background.js 등)를 Node vm 컨텍스트에서
 * 그대로 실행하기 위한 테스트 환경입니다.
 *
 * 브라우저 API(chrome.*, document, window, MutationObserver, 타이머)는 최소한의 가짜로
 * 대체합니다. 스크립트 최상위의 let/const/function은 env.get('이름')으로 읽을 수 있습니다.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');

// ── 가짜 타이머: advance(ms)로 시간을 직접 흘립니다 ──────────────
class FakeClock {
  constructor() {
    this.now = 0;
    this.timers = new Map();
    this.nextId = 1;
  }

  setTimeout(fn, ms = 0) {
    return this._add(fn, ms, null);
  }

  setInterval(fn, ms = 0) {
    return this._add(fn, ms, Math.max(ms, 1));
  }

  clear(id) {
    this.timers.delete(id);
  }

  advance(ms) {
    const end = this.now + ms;
    for (;;) {
      const next = this._nextDue(end);
      if (!next) break;
      const [id, timer] = next;
      this.now = timer.at;
      if (timer.interval) timer.at += timer.interval;
      else this.timers.delete(id);
      timer.fn();
    }
    this.now = end;
  }

  _add(fn, ms, interval) {
    const id = this.nextId++;
    this.timers.set(id, { fn, at: this.now + ms, interval });
    return id;
  }

  _nextDue(end) {
    let next = null;
    for (const entry of this.timers) {
      if (entry[1].at <= end && (!next || entry[1].at < next[1].at)) next = entry;
    }
    return next;
  }
}

// ── 가짜 이벤트 대상 ─────────────────────────────────────────────
const isCapture = options => (typeof options === 'boolean' ? options : !!(options && options.capture));

class MockEventTarget {
  constructor() {
    this.listeners = {};
  }

  // 브라우저처럼 같은 함수라도 capture 여부가 다르면 다른 리스너로 다룹니다.
  addEventListener(type, fn, options) {
    const capture = isCapture(options);
    const list = (this.listeners[type] = this.listeners[type] || []);
    if (!list.some(l => l.fn === fn && l.capture === capture)) list.push({ fn, capture });
  }

  removeEventListener(type, fn, options) {
    const capture = isCapture(options);
    this.listeners[type] = (this.listeners[type] || []).filter(l => !(l.fn === fn && l.capture === capture));
  }

  listenerCount(type) {
    return (this.listeners[type] || []).length;
  }

  dispatchEvent(event) {
    (this.listeners[event.type] || []).slice().forEach(l => l.fn(event));
  }
}

// ── 가짜 DOM 요소 ────────────────────────────────────────────────
// 지원하는 셀렉터: 태그, .클래스, [이름="값"], [이름*="값"]의 조합과 쉼표 목록
const SIMPLE_SELECTOR = /^([a-z]*)(?:\.([\w-]+))?(?:\[([\w-]+)(\*?)="([^"]*)"\])?$/i;

class MockElement extends MockEventTarget {
  constructor(tag, { attrs = {}, text = "", className = "", visible = true, ...props } = {}) {
    super();
    this.tagName = tag.toUpperCase();
    this.attrs = attrs;
    this.className = className;
    this.innerText = text;
    this.textContent = text;
    this.offsetParent = visible ? {} : null;
    this.children = [];
    this.childNodes = [];
    this.parent = null;
    this.clickCount = 0;
    this.dataset = {};
    this.style = {};
    this.rawHTML = null;
    Object.assign(this, props);
  }

  get classList() {
    const classes = () => this.className.split(/\s+/).filter(Boolean);
    return {
      contains: cls => classes().includes(cls),
      add: cls => { if (!classes().includes(cls)) this.className = [...classes(), cls].join(' '); },
    };
  }

  /** <select>의 add(option) 흉내 */
  add(option) {
    (this.options = this.options || []).push(option);
  }

  /** 실제 HTML을 해석하지 않습니다. 문자열을 넣으면 rawHTML에 남기고 자식은 비웁니다. */
  set innerHTML(html) {
    this.rawHTML = html === '' ? null : html;
    this.children = [];
    this.childNodes = [];
  }

  get innerHTML() {
    return this.rawHTML || '';
  }

  replaceChildren(...children) {
    this.innerHTML = '';
    this.append(...children);
  }

  append(...children) {
    children.forEach(child => {
      child.parent = this;
      this.children.push(child);
      this.childNodes.push(child);
    });
    return this;
  }

  click() {
    this.clickCount++;
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, width: 100, height: 30 };
  }

  matches(selector) {
    return selector.split(',').some(part => this._matchesSimple(part.trim()));
  }

  closest(selector) {
    for (let el = this; el; el = el.parent) {
      if (el.matches(selector)) return el;
    }
    return null;
  }

  querySelectorAll(selector) {
    const found = [];
    const walk = el => el.children.forEach(child => {
      if (child.matches(selector)) found.push(child);
      walk(child);
    });
    walk(this);
    return found;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  _matchesSimple(selector) {
    const m = selector.match(SIMPLE_SELECTOR);
    if (!m) throw new Error(`테스트 DOM이 지원하지 않는 셀렉터: ${selector}`);
    const [, tag, cls, attr, contains, value] = m;
    if (tag && this.tagName !== tag.toUpperCase()) return false;
    if (cls && !this.className.split(/\s+/).includes(cls)) return false;
    if (attr) {
      const actual = attr === 'class' ? this.className : this.attrs[attr];
      if (actual === undefined) return false;
      return contains ? String(actual).includes(value) : String(actual) === value;
    }
    return true;
  }
}

// ── chrome.storage 가짜 ──────────────────────────────────────────
// 기본은 get 콜백을 바로 부르고, holdGets() 뒤에는 읽은 값을 보관했다가 releaseGets()에서 부릅니다.
// (실제 chrome.storage처럼 읽기와 콜백 사이에 다른 변경이 끼어드는 상황을 만들 때 씁니다.)
function createStorageArea(areaName, data, listeners) {
  let heldGets = null;
  return {
    data,
    holdGets() { heldGets = []; },
    releaseGets() {
      const pending = heldGets || [];
      heldGets = null;
      pending.forEach(run => run());
    },
    get(keys, cb) {
      const result = {};
      if (Array.isArray(keys)) {
        keys.forEach(k => { if (k in data) result[k] = data[k]; });
      } else if (typeof keys === 'string') {
        if (keys in data) result[keys] = data[keys];
      } else {
        Object.entries(keys || {}).forEach(([k, fallback]) => {
          result[k] = k in data ? data[k] : fallback;
        });
      }
      if (heldGets) heldGets.push(() => cb(result));
      else cb(result);
    },
    set(items, cb) {
      const changes = {};
      Object.entries(items).forEach(([k, v]) => {
        changes[k] = { oldValue: data[k], newValue: v };
        data[k] = v;
      });
      listeners.forEach(fn => fn(changes, areaName));
      if (cb) cb();
    },
  };
}

function createChrome({ sync, local, manifest }) {
  const changeListeners = [];
  const startupListeners = [];
  return {
    storage: {
      sync: createStorageArea('sync', { ...sync }, changeListeners),
      local: createStorageArea('local', { ...local }, changeListeners),
      onChanged: { addListener: fn => changeListeners.push(fn) },
    },
    tabs: { create: () => {} },
    runtime: {
      getManifest: () => manifest,
      onStartup: {
        addListener: fn => startupListeners.push(fn),
        fire: () => startupListeners.forEach(fn => fn()),
      },
    },
  };
}

// ── 스크립트 실행 환경 ───────────────────────────────────────────
/**
 * 주어진 스크립트 파일들을 새 vm 컨텍스트에서 순서대로 실행합니다.
 * @param {string[]} files 저장소 루트 기준 파일 이름
 * @param {{url?: string, sync?: object, local?: object, globals?: object}} options
 *   globals: 스크립트에 추가로 줄 전역 값 (예: fetch, alert)
 */
function loadScripts(files, { url = "https://www.netflix.com/watch/1", sync = {}, local = {}, globals = {} } = {}) {
  const clock = new FakeClock();
  const observers = [];
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const chrome = createChrome({ sync, local, manifest });

  const body = new MockElement('body');
  const documentElement = new MockElement('html');
  documentElement.requestFullscreen = () => Promise.resolve();

  const elementsById = new Map();
  const document = new MockEventTarget();
  Object.assign(document, {
    body,
    documentElement,
    fullscreenElement: null,
    video: null,
    querySelector: sel => (sel === 'video' ? document.video : body.querySelector(sel)),
    querySelectorAll: sel => body.querySelectorAll(sel),
    createElement: tag => new MockElement(tag),
    // 팝업 HTML을 해석하지 않고, 처음 찾는 id마다 빈 요소를 만들어 돌려줍니다.
    getElementById: id => {
      if (!elementsById.has(id)) elementsById.set(id, new MockElement('div', { attrs: { id } }));
      return elementsById.get(id);
    },
  });

  const window = new MockEventTarget();
  Object.assign(window, {
    location: (({ href, hostname, origin, pathname }) => ({ href, hostname, origin, pathname }))(new URL(url)),
    history: { backCount: 0, back() { this.backCount++; } },
  });

  class MockMutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.observing = false;
      observers.push(this);
    }
    observe() { this.observing = true; }
    disconnect() { this.observing = false; }
  }

  class MockMouseEvent {
    constructor(type, init) { this.type = type; Object.assign(this, init); }
  }

  const ctx = vm.createContext({
    chrome,
    document,
    window,
    console,
    MutationObserver: MockMutationObserver,
    MouseEvent: MockMouseEvent,
    Node: { TEXT_NODE: 3 },
    setTimeout: (fn, ms) => clock.setTimeout(fn, ms),
    setInterval: (fn, ms) => clock.setInterval(fn, ms),
    clearTimeout: id => clock.clear(id),
    clearInterval: id => clock.clear(id),
    ...globals,
  });

  files.forEach(file => {
    const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
    vm.runInContext(code, ctx, { filename: file });
  });

  const notifyMutation = () => observers.filter(o => o.observing).forEach(o => o.callback([]));

  return {
    ctx,
    chrome,
    clock,
    document,
    window,
    observers,
    /** 스크립트 최상위 변수나 함수의 현재 값을 읽습니다. */
    get: name => vm.runInContext(name, ctx),
    /** 감시 중인 MutationObserver 콜백만 실행합니다 (DOM 변경 신호 한 번, 묶음 확인은 아직). */
    notifyMutation: () => notifyMutation(),
    /** DOM 변경 한 번 뒤 화면 변화 묶음 시간이 지나 확인까지 끝난 상태로 만듭니다. */
    mutate: () => {
      const batchMs = vm.runInContext("typeof DOM_BATCH_MS === 'number' ? DOM_BATCH_MS : null", ctx);
      if (batchMs === null) throw new Error("mutate()는 DOM_BATCH_MS 상수가 있는 스크립트(content.js)에서만 씁니다.");
      notifyMutation();
      clock.advance(batchMs);
    },
    activeObserverCount: () => observers.filter(o => o.observing).length,
  };
}

module.exports = { loadScripts, MockElement };
