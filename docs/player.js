import*as e from"three";import{OrbitControls as t}from"three/addons/controls/OrbitControls.js";var n=Object.create,r=Object.defineProperty,i=Object.getOwnPropertyDescriptor,a=Object.getOwnPropertyNames,o=Object.getPrototypeOf,s=Object.prototype.hasOwnProperty,c=(e,t,n)=>()=>{if(n)throw n[0];try{return e&&(t=e(e=0)),t}catch(e){throw n=[e],e}},l=(e,t)=>()=>(t||(e((t={exports:{}}).exports,t,t.exports),e=null),t.exports),u=(e,t)=>{let n={};for(var i in e)r(n,i,{get:e[i],enumerable:!0});return t||r(n,Symbol.toStringTag,{value:`Module`}),n},d=(e,t,n,o)=>{if(t&&typeof t==`object`||typeof t==`function`)for(var c=a(t),l=0,u=c.length,d;l<u;l++)d=c[l],!s.call(e,d)&&d!==n&&r(e,d,{get:(e=>t[e]).bind(null,d),enumerable:!(o=i(t,d))||o.enumerable});return e},f=(e,t,i)=>(i=e==null?{}:n(o(e)),d(t||!e||!e.__esModule||!s.call(e,`default`)?r(i,`default`,{value:e,enumerable:!0}):i,e));function p(e){let t=new Map(Object.entries(e));return{get length(){return t.size},key:e=>[...t.keys()][e]??null,getItem:e=>t.has(String(e))?t.get(String(e)):null,setItem:(e,n)=>{t.set(String(e),String(n))},removeItem:e=>{t.delete(String(e))},clear:()=>{t.clear()}}}for(let e of[`localStorage`,`sessionStorage`]){let t=p(e===`localStorage`?{"vpylab-theme":`deep-dark`,"vpylab-locale":`ko`}:{});try{Object.defineProperty(globalThis,e,{value:t,configurable:!0,writable:!0})}catch{}}var m=`/* global importScripts */
/**
 * VPyLab — Pyodide Web Worker
 *
 * 보안 감사 결과 반영:
 * - Pyodide 로딩 완료 후 위험 API 삭제 (WebSocket, IndexedDB, importScripts, caches 등)
 *   fetch는 패키지 설치 중·패키지 출처에만 통과시키는 가드로 바꿉니다.
 * - Worker.terminate() 기반 강제 종료 (메인 스레드에서)
 * - 패키지 화이트리스트
 *
 * 중요: fetch/importScripts는 Pyodide 로딩에 필요하므로,
 *       Pyodide 초기화가 완료된 후에만 삭제한다.
 */

const PYODIDE_VERSION = '0.27.0';
// 1순위: 같은 출처(/pyodide/v<버전>/, 빌드 때 npm 패키지에서 복사). 학교망이 CDN을 막아도 동작하고
//        Service Worker·HTTP 캐시에 남아 재방문 때 네트워크 없이 시작합니다.
// 2순위: jsdelivr, 3순위: unpkg — 한 쪽이 일시 장애여도 다른 쪽으로 시도합니다.
const PYODIDE_LOCAL_BASE = (() => {
  try { return new URL(\`https://greatsong.github.io/vpytest/pyodide/v\${PYODIDE_VERSION}/\`, 'https://greatsong.github.io').href; } catch { return null; }
})();
const PYODIDE_CDNS = [
  \`https://cdn.jsdelivr.net/pyodide/v\${PYODIDE_VERSION}/full/\`,
  \`https://unpkg.com/pyodide@\${PYODIDE_VERSION}/\`,
];
const PYODIDE_SOURCES = [
  // 같은 출처는 404가 결정적이므로 한 번만 시도합니다.
  ...(PYODIDE_LOCAL_BASE ? [{ base: PYODIDE_LOCAL_BASE, attempts: 1 }] : []),
  ...PYODIDE_CDNS.map((base) => ({ base, attempts: 3 })),
];
let PYODIDE_CDN = PYODIDE_SOURCES[0].base;

let pyodide = null;
let vpythonApiCode = null;
// 학생 코드 변환기(student-code-transform.py). 실행 직전 Python ast로 rate() 등이 든 함수를
// async def로 바꾸고 호출에 await를 붙인다. 변환은 Worker 안의 Python이 맡는다.
let transformSourceCode = null;
// 피지컬 컴퓨팅 키트(physical-kit.py). vpython 모듈 다음에 \`피지컬키트\` 모듈로 등록한다.
let physicalKitCode = null;

// === 패키지 설치용 fetch 가드 ===
// 초기화 뒤 fetch를 완전히 지우면 Pyodide의 loadPackage/micropip도 fetch를 찾지 못해
// numpy 같은 패키지를 설치할 수 없습니다. 그래서 fetch 자리에 다음 조건을 모두 만족할 때만
// 통과시키는 가드를 둡니다. (1) Worker가 패키지를 설치하는 동안(학생 코드 실행 전)이고
// (2) 주소가 Pyodide 패키지 출처(같은 출처 /pyodide/, Pyodide CDN, PyPI)일 때.
// 학생 코드가 실행되는 동안에는 어떤 주소도 거부합니다.
const nativeFetch = typeof self.fetch === 'function' ? self.fetch.bind(self) : null;
let packageInstallDepth = 0;
function isPackageSource(url) {
  if (PYODIDE_LOCAL_BASE && url.href.startsWith(PYODIDE_LOCAL_BASE)) return true;
  return /^https:\\/\\/cdn\\.jsdelivr\\.net\\/pyodide\\//.test(url.href)
    || /^https:\\/\\/unpkg\\.com\\/pyodide@/.test(url.href)
    || /^https:\\/\\/pypi\\.org\\//.test(url.href)
    || /^https:\\/\\/files\\.pythonhosted\\.org\\//.test(url.href);
}
function guardedFetch(input, init) {
  if (packageInstallDepth === 0 || !nativeFetch) {
    return Promise.reject(new TypeError('이 환경에서는 네트워크 요청을 할 수 없습니다.'));
  }
  let url;
  try { url = new URL(typeof input === 'string' ? input : input.url, PYODIDE_LOCAL_BASE || undefined); } catch { url = null; }
  if (!url || !isPackageSource(url)) {
    return Promise.reject(new TypeError('패키지 출처가 아닌 주소에는 요청할 수 없습니다.'));
  }
  return nativeFetch(input, init);
}
async function withPackageInstall(task) {
  packageInstallDepth += 1;
  try { return await task(); } finally { packageInstallDepth -= 1; }
}
let shouldStop = false;
let micropipLoaded = false;
let isRunningCode = false;
let isDispatchingEvents = false;
let currentRunId = 0;
let queuedRun = null;

// Python의 print()가 무한 반복되어도 Worker 메모리와 메시지 큐를 제한합니다.
const OUTPUT_BUFFER_LIMIT = 16_384;
const outputStreams = {
  stdout: { text: '', dropped: 0 },
  stderr: { text: '', dropped: 0 },
};
let outputFlushTimer = null;

self._queueOutput = (kind, value) => {
  const stream = outputStreams[kind];
  if (!stream) return;
  const text = String(value);
  const available = Math.max(0, OUTPUT_BUFFER_LIMIT - stream.text.length);
  stream.text += text.slice(0, available);
  stream.dropped += Math.max(0, text.length - available);
  if (outputFlushTimer === null) {
    outputFlushTimer = setTimeout(() => { void flushOutputStreams(); }, 75);
  }
};

function resetOutputStreams() {
  clearTimeout(outputFlushTimer);
  outputFlushTimer = null;
  for (const stream of Object.values(outputStreams)) {
    stream.text = '';
    stream.dropped = 0;
  }
}

// === 이벤트 큐 (메인 스레드 → Python) ===
const _eventQueue = [];
const _widgetValues = {};   // { widgetId: latestValue }
// input() 응답: { requestId: JSON 문자열 '{"value": "..."}' 또는 '{"cancelled": true}' }
const _inputValues = {};
let _mouseState = { pos: [0, 0, 0], pick: null };
const _mouseStates = new Map();
const _cameraStates = new Map();
let _cameraStateJson = null; // 메인 스레드가 보내는 카메라 상태 (scene.camera.pos 등 읽기용)
let _pressedKeysJson = '[]';  // 현재 눌려있는 키 목록 (JSON 직렬화)

self._popEvent = () => {
  return _eventQueue.length > 0 ? _eventQueue.shift() : null;
};
self._getMousePos = (id = 'scene') => (_mouseStates.get(id) || (id === 'scene' ? _mouseState : { pos: [0,0,0] })).pos;
self._getMousePick = (id = 'scene') => (_mouseStates.get(id) || (id === 'scene' ? _mouseState : { pick: null })).pick;
self._getCameraState = (id = 'scene') => id === 'scene' ? _cameraStateJson : _cameraStates.get(id) || null;
self._getWidgetValue = (id) => _widgetValues[id] ?? null;
self._getInputValue = (id) => _inputValues[id] ?? null;
self._getPressedKeys = () => _pressedKeysJson;
self._getCurrentRunId = () => currentRunId;
let nextPresentationId = 0;
const pendingPresentations = new Map();

function waitForPresentation() {
  if (shouldStop) return Promise.resolve();
  const token = ++nextPresentationId;
  return new Promise(resolve => {
    pendingPresentations.set(token, resolve);
    self.postMessage({ type: 'presentation', runId: currentRunId, token });
  });
}

function sendRunMessage(runId, type, payload = {}) {
  self.postMessage({ type, runId, ...payload });
}

function sendProgress(percent, message) {
  self.postMessage({ type: 'progress', percent, message });
}

function clearInputQueues() {
  _eventQueue.length = 0;
  _mouseStates.clear();
  _cameraStates.clear();
  _cameraStateJson = null;
  _mouseState = { pos: [0,0,0], pick: null };
  for (const key of Object.keys(_widgetValues)) delete _widgetValues[key];
  for (const key of Object.keys(_inputValues)) delete _inputValues[key];
}

async function flushOutputStreams(runId = currentRunId) {
  clearTimeout(outputFlushTimer);
  outputFlushTimer = null;
  for (const [kind, stream] of Object.entries(outputStreams)) {
    if (stream.text) sendRunMessage(runId, kind, { text: stream.text.replace(/\\n$/, '') });
    if (stream.dropped) sendRunMessage(runId, kind, { text: '출력이 너무 많아 일부를 생략했습니다.' });
    stream.text = '';
    stream.dropped = 0;
  }
}

async function dispatchQueuedEvents() {
  if (!pyodide || shouldStop || isRunningCode || isDispatchingEvents || _eventQueue.length === 0) return;
  isDispatchingEvents = true;
  sendRunMessage(currentRunId, 'event_start');
  try {
    // 핸들러가 rate()·sleep()·input()을 쓰면 별도 태스크로 돈다. 그 태스크가 끝날 때까지
    // 실행 상태(event_start~event_done)를 유지해 하트비트·정지 버튼·입력 위젯이 동작하게 한다.
    await pyodide.runPythonAsync('await _vpylab_dispatch_events()');
    await flushOutputStreams();
    if(shouldStop){clearInputQueues();await pyodide.runPythonAsync('_event_handlers.clear()');}
    sendRunMessage(currentRunId, 'event_done', {stopped:shouldStop});
  } catch (err) {
    const msg = takePythonTraceback(err);
    await flushOutputStreams();
    if (shouldStop || msg.includes('_StopExecution') || msg.includes('실행이 중지되었습니다')) {
      clearInputQueues();
      try{await pyodide.runPythonAsync('_event_handlers.clear()');}catch{/* 정지 중 정리 실패는 다음 실행의 reset에서 회수 */}
      sendRunMessage(currentRunId, 'event_done', { stopped: true });
    } else {
      sendRunMessage(currentRunId, 'error', { error: formatPythonError(msg), raw: msg, detail: parsePythonTraceback(msg, err.type) });
    }
  } finally {
    isDispatchingEvents = false;
    if (queuedRun) {
      const next = queuedRun;
      queuedRun = null;
      await runCode(next.code, next.runId);
    } else if (!shouldStop && _eventQueue.length > 0) {
      await dispatchQueuedEvents();
    }
  }
}

/**
 * Pyodide JS 스크립트를 importScripts로 로드 — 같은 출처 → CDN 순회 + 재시도
 * 같은 출처가 없거나(개발 서버에 파일이 없는 경우) CDN 한 곳이 장애여도 다음 출처로 넘어갑니다.
 */
function importPyodideScript() {
  const errors = [];
  for (const { base, attempts } of PYODIDE_SOURCES) {
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        importScripts(\`\${base}pyodide.js\`);
        PYODIDE_CDN = base;  // 성공한 출처를 indexURL로도 사용
        return base;
      } catch (e) {
        const message = e.message || String(e);
        errors.push(\`\${base} attempt \${attempt + 1}: \${message}\`);
        // CSP가 막은 fallback은 재시도해도 성공하지 않으므로 같은 출처 반복을 멈춥니다.
        if (/Content Security Policy|violates.*directive|blocked by CSP/i.test(message)) break;
      }
    }
  }
  throw new Error(\`Pyodide 로드 실패: 학교/회사 네트워크가 CDN을 막았거나 일시 장애가 있습니다. 새로고침 후 다시 실행해 주세요. (\${errors.slice(-2).join(' | ')})\`);
}

const ORIGINAL_STDLIB = 'python_stdlib.zip';
const COMPILED_STDLIB = 'python_stdlib.compiled-v1.zip';
let loadedStdlib = ORIGINAL_STDLIB;

// Pyodide는 다른 핵심 파일과 동시에 표준 라이브러리를 fetch합니다. 이미 받은 응답을 그대로
// 전달해 순서를 유지하고, 이전 버전이 오프라인에 저장돼 있으면 그 파일로도 시작합니다.
async function loadPythonRuntime() {
  const options = { indexURL: PYODIDE_CDN };
  if (PYODIDE_CDN !== PYODIDE_LOCAL_BASE || !nativeFetch) return self.loadPyodide(options);
  const connection = self.navigator?.connection;
  const smaller = connection?.saveData || /^(slow-2g|2g|3g)$/.test(connection?.effectiveType)
    || (connection?.downlink > 0 && connection.downlink < 5);
  const preferred = smaller ? ORIGINAL_STDLIB : COMPILED_STDLIB;
  const alternative = smaller ? COMPILED_STDLIB : ORIGINAL_STDLIB;
  options.stdLibURL = PYODIDE_LOCAL_BASE + preferred;
  const originalFetch = self.fetch;
  self.fetch = async (input, init) => {
    if (String(input?.url ?? input) !== options.stdLibURL) return nativeFetch(input, init);
    try {
      const response = await nativeFetch(input, init);
      if (response.ok) {
        loadedStdlib = preferred;
        return response;
      }
    } catch { /* 같은 버전의 다른 ZIP이 캐시에 남아 있을 수 있습니다. */ }
    loadedStdlib = alternative;
    return nativeFetch(PYODIDE_LOCAL_BASE + alternative, init);
  };
  try { return await self.loadPyodide(options); }
  finally { self.fetch = originalFetch; }
}

/**
 * Pyodide 초기화
 */
async function initPyodide() {
  try {
    sendProgress(10, 'Pyodide 다운로드 중...');

    // 1. Pyodide JS 로드 — 같은 출처 → CDN 순회 + 재시도
    importPyodideScript();

    sendProgress(40, 'Python 엔진 초기화 중...');

    // 2. Pyodide WASM 로드 (fetch 필요) — JS 로드에 성공한 출처 사용
    pyodide = await loadPythonRuntime();

    sendProgress(70, 'VPython API 준비 중...');

    // 3. 학생 코드 변환기를 API 전역 \`_vpylab_transform\`에 모듈 객체로 둔다.
    //    sys.modules에 넣지 않으므로 학생 코드가 import해 바꿀 수 없고, 학생 전역(실행마다 새 딕셔너리)에는 보이지 않는다.
    if (transformSourceCode) {
      pyodide.globals.set('__vpylab_transform_source__', transformSourceCode);
      await pyodide.runPythonAsync(\`
import types as _vpylab_types
_vpylab_transform = _vpylab_types.ModuleType('_vpylab_transform')
exec(compile(__vpylab_transform_source__, '\${TRANSFORM_FILENAME}', 'exec'), _vpylab_transform.__dict__)
del _vpylab_types, __vpylab_transform_source__
\`);
    }

    // 4. VPython API를 'vpython' 모듈로 등록 (한 번만)
    if (vpythonApiCode) {
      // vpython-api.py 코드를 실행하여 전역에 로드 (트레이스백에서 학생 코드와 구분되도록 파일 이름 지정)
      // 큰 모듈을 대화형 셀로 처리하면 전체 AST를 한 번 더 만듭니다. Python 모듈로 한 번만 컴파일합니다.
      pyodide.globals.set('__vpylab_api_source__', vpythonApiCode);
      await pyodide.runPythonAsync(\`
exec(compile(__vpylab_api_source__, '\${API_FILENAME}', 'exec'))
del __vpylab_api_source__
\`);
      // 'vpython' 모듈로 등록 — from vpython import * 가 동작하도록
      await pyodide.runPythonAsync(\`
import sys
import types
vpython_module = types.ModuleType('vpython')
# 현재 전역에 정의된 VPython 클래스/함수를 모듈에 복사
_vpython_names = [
    'vector', 'vec', 'color', '\\uc0c9\\uc0c1', 'textures', '\\ud14d\\uc2a4\\ucc98',
    'sphere', 'box', 'cylinder', 'arrow', 'cone', 'ring', 'compound',
    'pyramid', 'ellipsoid', 'helix', 'label', 'text', 'curve', 'points', 'frame',
    'vertex', 'triangle', 'quad', 'extrusion',
    'graph', 'gcurve', 'gdots', 'gvbars', 'ghbars',
    'slider', 'button', 'checkbox', 'radio', 'menu', 'winput',
    'scene', 'keysdown',
    'local_light', 'distant_light', 'attach_arrow',
    'rate', 'sleep', 'input', 'scene_background',
    'mag', 'mag2', 'hat', 'dot', 'cross', 'norm',
    'play_sound', 'play_note', 'play_note_and_wait', 'play_chord', 'play_sequence',
    'play_sfx', 'start_bgm', 'stop_bgm', 'note',
    'sound', 'sfx', 'bgm', 'chord',
    '\\uc18c\\ub9ac', '\\uc74c\\ud45c', '\\ud6a8\\uacfc\\uc74c', '\\ubc30\\uacbd\\uc74c\\uc545', '\\ubc30\\uacbd\\uc74c\\uc545\\uc815\\uc9c0', '\\ud654\\uc74c',
    'NamedList',
    '\\uc74c\\uacc4', 'scale', '\\ub192\\uc740\\uc74c\\uacc4', 'high_scale', '\\ub0ae\\uc740\\uc74c\\uacc4', 'low_scale',
    '\\ubb34\\uc9c0\\uac1c', 'rainbow', '\\ub530\\ub73b\\ud55c\\uc0c9', 'warm_colors', '\\ucc28\\uac00\\uc6b4\\uc0c9', 'cool_colors',
    '\\uae30\\ubcf8\\uc0c9', 'basic_colors', '\\ud30c\\uc2a4\\ud154', 'pastel_colors',
    'play_instrument', '\\uc545\\uae30',
    'scatter3d', 'surface3d', 'line3d', 'bar3d',
    '\\uc0b0\\uc810\\ub3c4', '\\ud45c\\uba74\\uadf8\\ub798\\ud504', '\\uc120\\uadf8\\ub798\\ud504', '\\ub9c9\\ub300\\uadf8\\ub798\\ud504',
    # GlowScript 호환: 함수형 벡터 연산, 수학·난수·시간 함수, 별칭
    'simple_sphere', 'bumpmaps', 'proj', 'comp', 'diff_angle', 'rotate',
    'random', 'arange', 'clock', 'msclock', 'sign', 'combin', 'print_options',
    # GlowScript 호환: 캔버스·묶음·단면/경로 생성기·캡션 글자·부착물
    'canvas', 'group', 'shapes', 'paths', 'wtext', 'attach_trail', 'attach_light',
    # GlowScript 호환: 옛 이름·파일·버전·출력 (display=canvas, gdisplay·vp_graph=graph 등)
    'display', 'gdisplay', 'vp_graph', 'series', 'ghistogram', 'set_crosshairs_disabled', 'print_anchor',
    'update', 'version', 'glowVersion', 'get_library', 'read_local_file', 'download', 'console', 'alert',
    'factorial', 'radians', 'degrees',
]
# GlowScript처럼 from vpython import * 가 math의 공개 이름(sin, cos, pi, sqrt ...)도 제공한다
import math as _math_for_export
_vpython_names += [_n for _n in dir(_math_for_export) if not _n.startswith('_')]
for _name in _vpython_names:
    if _name in globals():
        setattr(vpython_module, _name, globals()[_name])
sys.modules['vpython'] = vpython_module
# GlowScript처럼 from visual import *, import vis, from visual.graph import * 도 같은 모듈이다
sys.modules['visual'] = sys.modules['vis'] = sys.modules['visual.graph'] = vpython_module
\`);
      // vpython API 로딩 완료
    }

    // 4-1. 피지컬 컴퓨팅 키트 — 미션 장면·친구·장치를 숨겨 두는 모듈 (from 피지컬키트 import *)
    if (physicalKitCode) {
      pyodide.globals.set('__vpylab_kit_source__', physicalKitCode);
      await pyodide.runPythonAsync(\`
import sys
import types
_kit_module = types.ModuleType('피지컬키트')
exec(compile(__vpylab_kit_source__, '\${KIT_FILENAME}', 'exec'), _kit_module.__dict__)
sys.modules['피지컬키트'] = _kit_module
del _kit_module, __vpylab_kit_source__
\`);
    }

    sendProgress(85, '보안 샌드박스 설정 중...');

    // 4. pyodide.http 모듈 차단
    await pyodide.runPythonAsync(\`
import sys
if 'pyodide' in sys.modules:
    if hasattr(sys.modules['pyodide'], 'http'):
        delattr(sys.modules['pyodide'], 'http')
\`);

    // 5. === 보안: 위험 API 삭제 (Pyodide 로딩 완료 후!) ===
    // 상속된 API도 가리도록 값을 고정합니다. delete만 하면 프로토타입의 API가 남습니다.
    // caches(Cache Storage)도 같은 출처 요청을 보내고 응답을 읽을 수 있으므로 함께 지웁니다.
    // (Worker CSP connect-src에 같은 출처 /pyodide/ 허용이 들어가면서 요청 가능한 API를 모두 막습니다.)
    Object.defineProperty(self, 'fetch', { value: guardedFetch, configurable: false, writable: false });
    for (const name of ['XMLHttpRequest', 'WebSocket', 'indexedDB', 'importScripts', 'Worker', 'SharedWorker', 'EventSource', 'caches']) {
      Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false });
    }
    if (self.navigator) {
      delete self.navigator.sendBeacon;
    }

    sendProgress(100, '준비 완료!');
    // source: 핵심 파일을 받은 출처. 메인 스레드가 Service Worker 캐시를 채울 때 사용합니다.
    self.postMessage({ type: 'ready', source: PYODIDE_CDN, stdlib: loadedStdlib, version: PYODIDE_VERSION });
  } catch (err) {
    self.postMessage({
      type: 'error',
      error: \`Pyodide 초기화 실패: \${err.message}\`,
    });
  }
}

/**
 * 학생 코드의 import 문을 읽어, 실행 전에 설치해 볼 외부 패키지를 고릅니다.
 * - 표준 라이브러리와 VPyLab 내장 모듈(vpython, js 등)은 설치하지 않습니다.
 *   이 목록에 없는 표준 모듈도 실행 직전 Python의 sys.stdlib_module_names·find_spec으로 한 번 더 거릅니다.
 * - import 이름과 설치 이름이 다른 패키지는 IMPORT_TO_PACKAGE 대응표로 바꿉니다.
 * - 대응표에 없는 이름은 import 이름 그대로 설치를 시도합니다(패키지 이름만, 주소·파일 경로는 받지 않음).
 * - 주석·문자열 안의 import, 상대 import(from . import x)는 무시합니다.
 *
 * 내려받은 HTML은 server/shared/package-imports.js에 같은 규칙(목록·Python 코드·안내 문구·설치 순서)을 갖고 있습니다.
 * 이 Worker는 classic Worker라 그 파일을 import할 수 없습니다. 한쪽을 고치면 다른 쪽도 고치고,
 * server/utils/package-imports.test.js가 두 쪽이 같은지 확인합니다.
 */
const STDLIB_MODULES = new Set([
  'sys', 'os', 'io', 'json', 'math', 'random', 'time', 'datetime',
  'collections', 'itertools', 'functools', 'operator', 'string',
  're', 'copy', 'types', 'typing', 'abc', 'enum', 'dataclasses',
  'decimal', 'fractions', 'statistics', 'cmath', 'numbers',
  'asyncio', 'concurrent', 'threading', 'queue', 'sched',
  'pathlib', 'glob', 'fnmatch', 'shutil', 'tempfile',
  'csv', 'textwrap', 'difflib', 'heapq', 'bisect', 'array', 'weakref',
  'struct', 'codecs', 'unicodedata', 'contextlib', 'inspect', 'ast', 'keyword',
  'html', 'xml', 'base64', 'binascii', 'hashlib', 'hmac', 'secrets', 'uuid',
  'zlib', 'gzip', 'zipfile', 'tarfile', 'pickle', 'calendar', 'locale',
  'pprint', 'reprlib', 'traceback', 'warnings', 'logging', 'timeit', 'argparse',
  'unittest', 'doctest', 'platform', 'urllib', 'http', 'email', 'graphlib', 'zoneinfo',
  'builtins', '__future__',
  // VPython·Pyodide 내장 모듈은 제외
  'vpython', 'visual', 'vis', 'js', 'pyodide', 'pyodide_js', 'micropip',
]);

// import 이름 → 설치(배포) 이름. 같은 이름이면 적지 않아도 됩니다.
const IMPORT_TO_PACKAGE = {
  'np': 'numpy',
  'pd': 'pandas',
  'sklearn': 'scikit-learn',
  'skimage': 'scikit-image',
  'PIL': 'Pillow',
  'yaml': 'PyYAML',
  'bs4': 'beautifulsoup4',
  'dateutil': 'python-dateutil',
  'cv2': 'opencv-python',
  'Bio': 'biopython',
};

// 철자 실수로 PyPI의 엉뚱한 패키지를 받지 않도록, 아래 이름과 한 글자만 다른 import는 설치하지 않습니다.
// (예: import maths, import randon, import numpi) — 원래의 ModuleNotFoundError와 '이 이름을 쓰려던 것' 안내로 이어집니다.
const TYPO_GUARD_NAMES = [...STDLIB_MODULES, 'numpy', 'pandas', 'matplotlib', 'scipy', 'sympy', 'sklearn', 'networkx']
  .filter(name => name.length >= 4);

// PEP 508 배포 이름 꼴만 허용합니다(주소·경로·버전 지정 문자 불가).
const PACKAGE_NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

// 이미 설치한 패키지 캐시(설치 이름 기준)
const installedPackages = new Set();

function isOneEditApart(a, b) {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (a.length < b.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) === 1;
}

/** 주석과 문자열 내용을 지우고(줄바꿈은 남김) 괄호·역슬래시로 이어진 줄을 한 줄로 합칩니다. */
function toLogicalStatements(code) {
  let text = '';
  let i = 0;
  const n = code.length;
  while (i < n) {
    const ch = code[i];
    if (ch === '#') {
      while (i < n && code[i] !== '\\n') i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = code.startsWith(ch.repeat(3), i) ? ch.repeat(3) : ch;
      i += quote.length;
      while (i < n) {
        if (code[i] === '\\\\') { i += 2; continue; }
        if (code.startsWith(quote, i)) { i += quote.length; break; }
        if (code[i] === '\\n') {
          if (quote.length === 1) break;
          text += '\\n';
        }
        i++;
      }
      text += '""';
      continue;
    }
    text += ch;
    i++;
  }
  let joined = '';
  let depth = 0;
  for (let k = 0; k < text.length; k++) {
    const ch = text[k];
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth = Math.max(0, depth - 1);
    if (ch === '\\\\' && text[k + 1] === '\\n') { joined += ' '; k++; continue; }
    joined += ch === '\\n' && depth > 0 ? ' ' : ch;
  }
  return joined.split(/[\\n;]/).map(line => line.trim()).filter(Boolean);
}

/** 학생 코드가 import하는 최상위 모듈 이름(중복 없음, 나온 순서). */
function detectImportedModules(code) {
  const modules = [];
  const add = (dotted) => {
    const top = String(dotted).split('.')[0];
    if (IDENTIFIER_RE.test(top) && !modules.includes(top)) modules.push(top);
  };
  for (const statement of toLogicalStatements(String(code ?? ''))) {
    // 'try: import x', 'else: import x'처럼 같은 줄의 블록 머리는 떼고 봅니다.
    const body = statement.replace(/^(?:try|else|finally|except\\b[^:]*|if\\b[^:]*|elif\\b[^:]*)\\s*:\\s*/, '');
    let match = body.match(/^import\\s+(.+)$/);
    if (match) {
      for (const part of match[1].split(',')) add(part.trim().split(/\\s+/)[0]);
      continue;
    }
    match = body.match(/^from\\s+([A-Za-z_][\\w.]*)\\s+import\\b/);
    if (match) add(match[1]); // 'from .x import y'(상대 import)는 이 꼴에 맞지 않아 무시됩니다.
  }
  return modules;
}

/** import 이름마다 설치해 볼 패키지 이름. 표준·내장 모듈과 철자 실수로 보이는 이름은 뺍니다. */
function detectImportCandidates(code) {
  const candidates = [];
  for (const module of detectImportedModules(code)) {
    if (STDLIB_MODULES.has(module)) continue;
    const mapped = Object.hasOwn(IMPORT_TO_PACKAGE, module) ? IMPORT_TO_PACKAGE[module] : null;
    if (!mapped && TYPO_GUARD_NAMES.some(name => isOneEditApart(module, name))) continue;
    const packageName = mapped || module;
    if (!PACKAGE_NAME_RE.test(packageName)) continue;
    candidates.push({ module, package: packageName });
  }
  return candidates;
}

// 실행 직전, 이미 import할 수 있는 모듈(표준·내장·전에 설치한 것)을 Python에서 거릅니다.
const PY_MISSING_MODULES = \`
def _vpylab_missing_modules(names_json):
    import importlib.util, json, sys
    missing = []
    for name in json.loads(names_json):
        if name in sys.stdlib_module_names or name in sys.builtin_module_names:
            continue
        try:
            if importlib.util.find_spec(name) is not None:
                continue
        except (ImportError, ValueError):
            pass
        missing.append(name)
    return json.dumps(missing)
_vpylab_missing_modules(__vpylab_import_names__)
\`;

// 한꺼번에 설치해 보고, 실패하면 하나씩 설치해 어느 패키지가 안 되는지 가립니다.
// 결과: { 설치 이름: null(성공) | 'notfound' | 'nowheel' | 'other' }
const PY_INSTALL_PACKAGES = \`
async def _vpylab_install_packages(packages_json):
    import json, micropip
    packages = json.loads(packages_json)
    def _kind(err):
        text = str(err)
        if 'pure Python' in text or 'wheel' in text.lower() and 'compatible' in text.lower():
            return 'nowheel'
        if "Can't fetch metadata" in text or 'No matching distribution' in text or 'not found' in text.lower():
            return 'notfound'
        return 'other'
    try:
        await micropip.install(packages)
        return json.dumps({pkg: None for pkg in packages})
    except Exception:
        pass
    result = {}
    for pkg in packages:
        try:
            await micropip.install(pkg)
            result[pkg] = None
        except Exception as err:
            result[pkg] = _kind(err)
    return json.dumps(result)
await _vpylab_install_packages(__vpylab_install_names__)
\`;

const INSTALL_FAILURE_MESSAGES = {
  notfound: '⚠️ {0}: 이 이름의 패키지를 찾지 못했습니다. import 이름과 설치 이름이 다를 수 있습니다.',
  nowheel: '⚠️ {0}: 브라우저 파이썬(Pyodide)에서 쓸 수 없는 패키지입니다.',
  other: '⚠️ {0}: 설치하지 못했습니다. 인터넷 연결을 확인한 뒤 다시 실행합니다.',
};

function parseJsonList(value, fallback) {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

/**
 * 필요한 패키지를 설치합니다. 설치하는 동안에만 패키지 출처로의 fetch가 열립니다.
 * 설치에 실패해도 실행은 계속되어, 학생은 원래의 ModuleNotFoundError와 설명을 봅니다.
 */
async function installImportedPackages(code, runId) {
  const pending = detectImportCandidates(code).filter(item => !installedPackages.has(item.package));
  if (pending.length === 0) return;

  pyodide.globals.set('__vpylab_import_names__', JSON.stringify(pending.map(item => item.module)));
  const missingModules = parseJsonList(await pyodide.runPythonAsync(PY_MISSING_MODULES), pending.map(item => item.module));
  const packages = [...new Set(pending.filter(item => missingModules.includes(item.module)).map(item => item.package))];
  // 이미 import할 수 있는 모듈은 다시 확인하지 않도록 설치된 것으로 기록합니다.
  for (const item of pending) {
    if (!missingModules.includes(item.module)) installedPackages.add(item.package);
  }
  if (packages.length === 0) return;

  let results = null;
  try {
    await withPackageInstall(async () => {
      sendRunMessage(runId, 'stdout', { system: true, text: \`📦 \${packages.join(', ')} 설치 중...\` });
      let remaining = packages;
      // 1) Pyodide 배포판에 든 패키지(예: import pygame → pygame-ce, import cv2 → opencv-python)는
      //    Pyodide가 가진 import 이름 대응표로 먼저 불러옵니다.
      if (typeof pyodide.loadPackagesFromImports === 'function') {
        const items = pending.filter(item => packages.includes(item.package));
        const modules = items.map(item => item.module);
        try {
          await pyodide.loadPackagesFromImports(modules.map(name => \`import \${name}\`).join('\\n'), {
            messageCallback: () => {}, errorCallback: () => {},
          });
        } catch { /* 배포판에 없거나 받지 못하면 아래 micropip이 다시 시도합니다 */ }
        pyodide.globals.set('__vpylab_import_names__', JSON.stringify(modules));
        const stillMissing = parseJsonList(await pyodide.runPythonAsync(PY_MISSING_MODULES), modules);
        remaining = [...new Set(items.filter(item => stillMissing.includes(item.module)).map(item => item.package))];
      }
      results = Object.fromEntries(packages.filter(pkg => !remaining.includes(pkg)).map(pkg => [pkg, null]));
      if (remaining.length === 0) return;
      // 2) 나머지는 micropip으로 PyPI에서(순수 파이썬 패키지만) 받습니다.
      if (!micropipLoaded) {
        sendRunMessage(runId, 'stdout', { system: true, text: '📦 패키지 관리자 준비 중...' });
        await pyodide.loadPackage('micropip');
        micropipLoaded = true;
      }
      pyodide.globals.set('__vpylab_install_names__', JSON.stringify(remaining));
      const raw = await pyodide.runPythonAsync(PY_INSTALL_PACKAGES);
      let parsed = null;
      try { parsed = JSON.parse(raw); } catch { parsed = null; }
      // 결과를 읽지 못하면(오래된 환경 등) 예외 없이 끝난 설치는 성공으로 봅니다.
      if (!parsed || typeof parsed !== 'object') parsed = Object.fromEntries(remaining.map(pkg => [pkg, null]));
      Object.assign(results, parsed);
    });
  } catch {
    // 패키지 관리자를 받지 못한 경우 등: 결과가 없는 패키지는 실패로 알리고 실행은 이어 갑니다.
    results = results || {};
    for (const pkg of packages) {
      if (!Object.hasOwn(results, pkg)) results[pkg] = 'other';
    }
  }

  const installed = packages.filter(pkg => results[pkg] === null);
  for (const pkg of installed) installedPackages.add(pkg);
  if (installed.length > 0) {
    sendRunMessage(runId, 'stdout', { system: true, text: \`✅ \${installed.join(', ')} 설치 완료!\` });
  }
  for (const pkg of packages) {
    const kind = results[pkg];
    if (!kind) continue;
    const template = INSTALL_FAILURE_MESSAGES[kind] || INSTALL_FAILURE_MESSAGES.other;
    sendRunMessage(runId, 'stdout', { system: true, text: template.replace('{0}', pkg) });
  }
}

/**
 * Python 코드 실행
 */
async function runCode(code, runId = currentRunId + 1) {
  if (!pyodide) {
    sendRunMessage(runId, 'error', { error: 'Python 엔진이 아직 준비되지 않았습니다.' });
    return;
  }

  if (isRunningCode || isDispatchingEvents) {
    // 실행 중이거나 본문 종료 뒤 이벤트 핸들러 태스크가 도는 중 — 멈춘 뒤 이어서 실행한다
    queuedRun = { code, runId };
    shouldStop = true;
    return;
  }

  try {
    currentRunId = runId;
    isRunningCode = true;
    resetOutputStreams();
    // 중단 플래그 리셋
    shouldStop = false;
    clearInputQueues();

    // Python에서 중단 신호를 확인할 수 있도록 JS 함수 노출
    self._checkStopSignal = () => shouldStop;

    // 필요한 패키지 자동 설치 (import한 패키지를 설치해 보고, 실패해도 실행은 이어 갑니다)
    await installImportedPackages(code, runId);

    // Python 문자열 버퍼에 무제한 축적하지 않고 제한된 JS 버퍼로 보냅니다.
    await pyodide.runPythonAsync(\`
import sys
class _VPLBoundedOutput:
    encoding = 'utf-8'
    def __init__(self, kind):
        self.kind = kind
    def write(self, text):
        text = str(text)
        js._queueOutput(self.kind, text)
        return len(text)
    def flush(self):
        pass
    def isatty(self):
        return False
sys.stdout = _VPLBoundedOutput('stdout')
sys.stderr = _VPLBoundedOutput('stderr')
\`);

    // 이전 실행에서 남은 태스크를 취소·회수하고 Python 측 객체/핸들러를 정리
    await pyodide.runPythonAsync('await _vpylab_reset_runtime()');

    // 학생 코드 실행 전 heartbeat — 모바일에서 초기화 지연으로 인한 타임아웃 방지
    sendRunMessage(runId, 'batch', { commands: [] });

    // 학생 코드 실행 — vpython-api.py의 _vpylab_run이 ast 변환 뒤 모듈 수준에서 실행한다.
    // 학생 코드 프레임은 <student> 파일 이름으로 트레이스백에 나타나고 줄 번호는 원본 그대로다.
    pyodide.globals.set('__vpylab_source__', code);
    await pyodide.runPythonAsync(\`await _vpylab_run(__vpylab_source__, '\${STUDENT_FILENAME}')\`, { filename: RUNNER_FILENAME });

    // 실행 후 남은 커맨드 버퍼 플러시
    await pyodide.runPythonAsync('_send_commands()');

    // 남은 출력을 묶어서 전송한 뒤 버퍼를 비웁니다.
    await flushOutputStreams(runId);

    isRunningCode = false;
    sendRunMessage(runId, 'done');
  } catch (err) {
    const msg = takePythonTraceback(err);
    // 오류 전에 만든 객체는 화면에 보이도록 남은 커맨드를 먼저 보낸다 (GlowScript와 같음)
    try { await pyodide.runPythonAsync('_send_commands()'); } catch { /* 플러시 실패는 무시 */ }
    await flushOutputStreams(runId);
    // 사용자 중지로 인한 예외는 에러가 아닌 정상 종료로 처리
    // shouldStop 플래그 또는 예외 메시지로 판별
    if (shouldStop || msg.includes('_StopExecution') || msg.includes('실행이 중지되었습니다')) {
      clearInputQueues();
      try{await pyodide.runPythonAsync('_event_handlers.clear()');}catch{/* 다음 실행의 reset에서 회수 */}
      isRunningCode = false;
      sendRunMessage(runId, 'done');
      if (queuedRun) {
        const next = queuedRun;
        queuedRun = null;
        await runCode(next.code, next.runId);
      }
      return;
    }
    // 오류로 끝난 코드의 클릭·키·위젯 콜백이 계속 돌지 않도록 핸들러를 비운다 (정상 종료는 그대로 둔다)
    try { await pyodide.runPythonAsync('_event_handlers.clear()'); } catch { /* 무시 */ }
    const errorMsg = formatPythonError(msg);
    isRunningCode = false;
    sendRunMessage(runId, 'error', { error: errorMsg, raw: msg, detail: parsePythonTraceback(msg, err.type) });
  }

  if (queuedRun) {
    const next = queuedRun;
    queuedRun = null;
    await runCode(next.code, next.runId);
  }
}

/**
 * Python 에러 메시지를 사용자 친화적으로 포맷 — 마지막 예외 한 줄만 남긴다.
 */
function formatPythonError(msg) {
  const lines = msg.split('\\n').filter(l => l.trim());
  // 마지막 Error 라인 찾기
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].includes('Error') || lines[i].includes('Exception')) {
      return lines[i].trim();
    }
  }
  return lines[lines.length - 1]?.trim() || msg;
}

// 학생 코드와 VPython API를 구분하는 트레이스백 파일 이름
const STUDENT_FILENAME = '<student>';
const API_FILENAME = '<vpython-api>';
const TRANSFORM_FILENAME = '<vpylab-transform>';
const KIT_FILENAME = '<피지컬키트>';
const RUNNER_FILENAME = '<vpylab-runner>';
const TRACEBACK_MARKER = 'Traceback (most recent call last):';

/**
 * 예외의 트레이스백 전문을 얻는다.
 * Pyodide는 sys.stderr가 바뀌어 있으면 PythonError.message를 비우고 트레이스백을 stderr로 보낸다.
 * 그 경우 stderr 버퍼 끝의 트레이스백을 떼어 내 사용하고, 콘솔에 중복 출력되지 않게 버퍼에서 지운다.
 */
function takePythonTraceback(err) {
  if (err && err.message) return err.message;
  const stream = outputStreams.stderr;
  const start = stream.text.lastIndexOf(TRACEBACK_MARKER);
  if (start >= 0) {
    const traceback = stream.text.slice(start);
    stream.text = stream.text.slice(0, start);
    return traceback;
  }
  return String(err);
}

/**
 * CPython 트레이스백을 구조화한다. 줄 번호는 전처리된 코드 기준이며
 * 메인 스레드가 원래 줄 번호로 되돌린다.
 * @param {string} msg - 트레이스백 전문
 * @param {string} [typeHint] - Pyodide가 알려 준 예외 클래스 이름
 * @returns {{ type: string, message: string, line: number|null, column: number|null, frames: {line:number, name:string}[], sourceLine: string|null }}
 */
function parsePythonTraceback(msg, typeHint) {
  const lines = msg.split('\\n');
  const frames = [];
  let column = null;
  let sourceLine = null;
  let syntaxLine = null;
  const framePattern = /^\\s*File "([^"]*)", line (\\d+)(?:, in (.+))?$/;

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(framePattern);
    if (!match) continue;
    const [, file, lineText, name] = match;
    if (file !== STUDENT_FILENAME) continue;
    const line = Number(lineText);
    if (name) {
      frames.push({ line, name });
      continue;
    }
    // 함수 이름이 없는 프레임은 SyntaxError 계열 — 다음 줄이 소스, 그다음이 ^ 표시
    syntaxLine = line;
    const source = lines[i + 1] ?? '';
    const caret = lines[i + 2] ?? '';
    if (source && !framePattern.test(source) && !/^\\w*Error/.test(source.trim())) {
      sourceLine = source.replace(/^\\s{4}/, '');
      const caretIndex = caret.indexOf('^');
      if (caretIndex >= 0) column = Math.max(0, caretIndex - (source.length - source.trimStart().length)) + 1;
    }
  }

  // 마지막 줄의 \`Type: message\`
  const nonEmpty = lines.filter(l => l.trim());
  const last = nonEmpty[nonEmpty.length - 1]?.trim() || '';
  const lastMatch = last.match(/^([A-Za-z_][\\w.]*(?:Error|Exception|Exit|Interrupt|Warning|Iteration|_StopExecution)?):\\s?(.*)$/s);
  let type = typeHint || '';
  let message = last;
  if (lastMatch) {
    if (!type) type = lastMatch[1].split('.').pop();
    message = lastMatch[2];
  }
  if (!type) type = 'Error';

  const innermost = frames.length ? frames[frames.length - 1].line : null;
  return { type, message, line: syntaxLine ?? innermost, column, frames, sourceLine };
}

// === 메시지 핸들러 ===
self.onmessage = async (event) => {
  const { type, code, vpythonApi, transformSource, physicalKit } = event.data;

  switch (type) {
    case 'presented': {
      const resolve = pendingPresentations.get(event.data.token);
      if (resolve && event.data.runId === currentRunId) {
        pendingPresentations.delete(event.data.token);
        resolve();
      }
      break;
    }
    case 'init':
      if (event.data.presentationSupport) self._waitForPresentation = waitForPresentation;
      if (vpythonApi) vpythonApiCode = vpythonApi;
      if (transformSource) transformSourceCode = transformSource;
      if (physicalKit) physicalKitCode = physicalKit;
      await initPyodide();
      break;

    case 'run':
      await runCode(code, event.data.runId);
      break;

    case 'stop':
      // 소프트 스톱 — rate()에서 플래그 확인 후 Python 예외 발생
      shouldStop = true;
      for (const resolve of pendingPresentations.values()) resolve();
      pendingPresentations.clear();
      clearInputQueues();
      if(pyodide&&!isRunningCode&&!isDispatchingEvents){try{pyodide.runPython('_event_handlers.clear()');}catch{/* 다음 실행의 reset에서 회수 */}}
      break;

    case 'park':
      // 실행 종료를 확인한 뒤 학생 상태만 비우고 Python 엔진·패키지는 보관합니다.
      shouldStop = true;
      queuedRun = null;
      clearInputQueues();
      resetOutputStreams();
      try {
        if (isRunningCode || isDispatchingEvents || !pyodide) throw new Error('실행 정리를 기다리고 있습니다.');
        await pyodide.runPythonAsync('await _vpylab_reset_runtime()');
        self.postMessage({ type: 'parked', token: event.data.token });
      } catch {
        self.postMessage({ type: 'parked', token: event.data.token, error: true });
      }
      break;

    case 'event':
      // 메인 스레드의 사용자 입력 이벤트 — 큐에 적재하면 rate()에서 디스패치
      if (shouldStop) break;
      if (event.data.payload) {
        try {
          _eventQueue.push(JSON.stringify(event.data.payload));
        } catch { /* 직렬화 실패 시 무시 */ }
      }
      await dispatchQueuedEvents();
      break;

    case 'widget_value':
      // 위젯 값 동기화
      if (shouldStop) break;
      if (event.data.id !== undefined) {
        _widgetValues[event.data.id] = event.data.value;
      }
      break;

    case 'input_value':
      // input() 응답 — value가 null이면 취소. Python의 input()이 폴링으로 읽는다.
      if (shouldStop) break;
      if (event.data.id !== undefined) {
        try {
          _inputValues[event.data.id] = JSON.stringify(
            event.data.value === null || event.data.value === undefined
              ? { cancelled: true }
              : { value: String(event.data.value) },
          );
        } catch { /* 직렬화 실패 시 무시 */ }
      }
      break;

    case 'mouse':
      {
      const id = event.data.canvas_id || 'scene';
      const value = _mouseStates.get(id) || { pos: [0,0,0], pick: null };
      if (Array.isArray(event.data.pos)) value.pos = event.data.pos;
      if ('pick' in event.data) value.pick = event.data.pick;
      _mouseStates.set(id, value);
      }
      // 마우스 좌표/픽 객체 갱신
      if (Array.isArray(event.data.pos)) _mouseState.pos = event.data.pos;
      if ('pick' in event.data) _mouseState.pick = event.data.pick;
      break;

    case 'camera':
      if (event.data.runId !== currentRunId) break;
      // 카메라 위치·중심·방향·range — scene.camera.pos 등 폴링용
      try {
        const value = JSON.stringify(event.data.state);
        const id = event.data.canvas_id || 'scene';
        _cameraStates.set(id, value);
        if (id === 'scene') _cameraStateJson = value;
      }
      catch { _cameraStateJson = null; }
      break;

    case 'keys':
      // 현재 눌려있는 키 목록 — keysdown() 폴링용
      if (Array.isArray(event.data.keys)) {
        try { _pressedKeysJson = JSON.stringify(event.data.keys); }
        catch { _pressedKeysJson = '[]'; }
      }
      break;

    default:
      // 무시
      break;
  }
};
`,h=/* @__PURE__ */ l((e=>{function t(e,t){var n=e.length;e.push(t);a:for(;0<n;){var r=n-1>>>1,a=e[r];if(0<i(a,t))e[r]=t,e[n]=a,n=r;else break a}}function n(e){return e.length===0?null:e[0]}function r(e){if(e.length===0)return null;var t=e[0],n=e.pop();if(n!==t){e[0]=n;a:for(var r=0,a=e.length,o=a>>>1;r<o;){var s=2*(r+1)-1,c=e[s],l=s+1,u=e[l];if(0>i(c,n))l<a&&0>i(u,c)?(e[r]=u,e[l]=n,r=l):(e[r]=c,e[s]=n,r=s);else if(l<a&&0>i(u,n))e[r]=u,e[l]=n,r=l;else break a}}return t}function i(e,t){var n=e.sortIndex-t.sortIndex;return n===0?e.id-t.id:n}if(e.unstable_now=void 0,typeof performance==`object`&&typeof performance.now==`function`){var a=performance;e.unstable_now=function(){return a.now()}}else{var o=Date,s=o.now();e.unstable_now=function(){return o.now()-s}}var c=[],l=[],u=1,d=null,f=3,p=!1,m=!1,h=!1,g=!1,_=typeof setTimeout==`function`?setTimeout:null,v=typeof clearTimeout==`function`?clearTimeout:null,y=typeof setImmediate<`u`?setImmediate:null;function b(e){for(var i=n(l);i!==null;){if(i.callback===null)r(l);else if(i.startTime<=e)r(l),i.sortIndex=i.expirationTime,t(c,i);else break;i=n(l)}}function x(e){if(h=!1,b(e),!m){if(n(c)!==null)m=!0,S||(S=!0,O());else{var t=n(l);t!==null&&te(x,t.startTime-e)}}}var S=!1,C=-1,w=5,T=-1;function E(){return g?!0:!(e.unstable_now()-T<w)}function D(){if(g=!1,S){var t=e.unstable_now();T=t;var i=!0;try{a:{m=!1,h&&(h=!1,v(C),C=-1),p=!0;var a=f;try{b:{for(b(t),d=n(c);d!==null&&!(d.expirationTime>t&&E());){var o=d.callback;if(typeof o==`function`){d.callback=null,f=d.priorityLevel;var s=o(d.expirationTime<=t);if(t=e.unstable_now(),typeof s==`function`){d.callback=s,b(t),i=!0;break b}d===n(c)&&r(c),b(t)}else r(c);d=n(c)}if(d!==null)i=!0;else{var u=n(l);u!==null&&te(x,u.startTime-t),i=!1}}break a}finally{d=null,f=a,p=!1}i=void 0}}finally{i?O():S=!1}}}var O;if(typeof y==`function`)O=function(){y(D)};else if(typeof MessageChannel<`u`){var k=new MessageChannel,ee=k.port2;k.port1.onmessage=D,O=function(){ee.postMessage(null)}}else O=function(){_(D,0)};function te(t,n){C=_(function(){t(e.unstable_now())},n)}e.unstable_IdlePriority=5,e.unstable_ImmediatePriority=1,e.unstable_LowPriority=4,e.unstable_NormalPriority=3,e.unstable_Profiling=null,e.unstable_UserBlockingPriority=2,e.unstable_cancelCallback=function(e){e.callback=null},e.unstable_forceFrameRate=function(e){0>e||125<e?console.error(`forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported`):w=0<e?Math.floor(1e3/e):5},e.unstable_getCurrentPriorityLevel=function(){return f},e.unstable_next=function(e){switch(f){case 1:case 2:case 3:var t=3;break;default:t=f}var n=f;f=t;try{return e()}finally{f=n}},e.unstable_requestPaint=function(){g=!0},e.unstable_runWithPriority=function(e,t){switch(e){case 1:case 2:case 3:case 4:case 5:break;default:e=3}var n=f;f=e;try{return t()}finally{f=n}},e.unstable_scheduleCallback=function(r,i,a){var o=e.unstable_now();switch(typeof a==`object`&&a?(a=a.delay,a=typeof a==`number`&&0<a?o+a:o):a=o,r){case 1:var s=-1;break;case 2:s=250;break;case 5:s=1073741823;break;case 4:s=1e4;break;default:s=5e3}return s=a+s,r={id:u++,callback:i,priorityLevel:r,startTime:a,expirationTime:s,sortIndex:-1},a>o?(r.sortIndex=a,t(l,r),n(c)===null&&r===n(l)&&(h?(v(C),C=-1):h=!0,te(x,a-o))):(r.sortIndex=s,t(c,r),m||p||(m=!0,S||(S=!0,O()))),r},e.unstable_shouldYield=E,e.unstable_wrapCallback=function(e){var t=f;return function(){var n=f;f=t;try{return e.apply(this,arguments)}finally{f=n}}}})),g=/* @__PURE__ */ l(((e,t)=>{t.exports=h()})),_=/* @__PURE__ */ l((e=>{var t=Symbol.for(`react.transitional.element`),n=Symbol.for(`react.portal`),r=Symbol.for(`react.fragment`),i=Symbol.for(`react.strict_mode`),a=Symbol.for(`react.profiler`),o=Symbol.for(`react.consumer`),s=Symbol.for(`react.context`),c=Symbol.for(`react.forward_ref`),l=Symbol.for(`react.suspense`),u=Symbol.for(`react.memo`),d=Symbol.for(`react.lazy`),f=Symbol.for(`react.activity`),p=Symbol.iterator;function m(e){return typeof e!=`object`||!e?null:(e=p&&e[p]||e[`@@iterator`],typeof e==`function`?e:null)}var h={isMounted:function(){return!1},enqueueForceUpdate:function(){},enqueueReplaceState:function(){},enqueueSetState:function(){}},g=Object.assign,_={};function v(e,t,n){this.props=e,this.context=t,this.refs=_,this.updater=n||h}v.prototype.isReactComponent={},v.prototype.setState=function(e,t){if(typeof e!=`object`&&typeof e!=`function`&&e!=null)throw Error(`takes an object of state variables to update or a function which returns an object of state variables.`);this.updater.enqueueSetState(this,e,t,`setState`)},v.prototype.forceUpdate=function(e){this.updater.enqueueForceUpdate(this,e,`forceUpdate`)};function y(){}y.prototype=v.prototype;function b(e,t,n){this.props=e,this.context=t,this.refs=_,this.updater=n||h}var x=b.prototype=new y;x.constructor=b,g(x,v.prototype),x.isPureReactComponent=!0;var S=Array.isArray;function C(){}var w={H:null,A:null,T:null,S:null},T=Object.prototype.hasOwnProperty;function E(e,n,r){var i=r.ref;return{$$typeof:t,type:e,key:n,ref:i===void 0?null:i,props:r}}function D(e,t){return E(e.type,t,e.props)}function O(e){return typeof e==`object`&&!!e&&e.$$typeof===t}function k(e){var t={"=":`=0`,":":`=2`};return`$`+e.replace(/[=:]/g,function(e){return t[e]})}var ee=/\/+/g;function te(e,t){return typeof e==`object`&&e&&e.key!=null?k(``+e.key):t.toString(36)}function ne(e){switch(e.status){case`fulfilled`:return e.value;case`rejected`:throw e.reason;default:switch(typeof e.status==`string`?e.then(C,C):(e.status=`pending`,e.then(function(t){e.status===`pending`&&(e.status=`fulfilled`,e.value=t)},function(t){e.status===`pending`&&(e.status=`rejected`,e.reason=t)})),e.status){case`fulfilled`:return e.value;case`rejected`:throw e.reason}}throw e}function re(e,r,i,a,o){var s=typeof e;(s===`undefined`||s===`boolean`)&&(e=null);var c=!1;if(e===null)c=!0;else switch(s){case`bigint`:case`string`:case`number`:c=!0;break;case`object`:switch(e.$$typeof){case t:case n:c=!0;break;case d:return c=e._init,re(c(e._payload),r,i,a,o)}}if(c)return o=o(e),c=a===``?`.`+te(e,0):a,S(o)?(i=``,c!=null&&(i=c.replace(ee,`$&/`)+`/`),re(o,r,i,``,function(e){return e})):o!=null&&(O(o)&&(o=D(o,i+(o.key==null||e&&e.key===o.key?``:(``+o.key).replace(ee,`$&/`)+`/`)+c)),r.push(o)),1;c=0;var l=a===``?`.`:a+`:`;if(S(e))for(var u=0;u<e.length;u++)a=e[u],s=l+te(a,u),c+=re(a,r,i,s,o);else if(u=m(e),typeof u==`function`)for(e=u.call(e),u=0;!(a=e.next()).done;)a=a.value,s=l+te(a,u++),c+=re(a,r,i,s,o);else if(s===`object`){if(typeof e.then==`function`)return re(ne(e),r,i,a,o);throw r=String(e),Error(`Objects are not valid as a React child (found: `+(r===`[object Object]`?`object with keys {`+Object.keys(e).join(`, `)+`}`:r)+`). If you meant to render a collection of children, use an array instead.`)}return c}function ie(e,t,n){if(e==null)return e;var r=[],i=0;return re(e,r,``,``,function(e){return t.call(n,e,i++)}),r}function ae(e){if(e._status===-1){var t=e._result;t=t(),t.then(function(t){(e._status===0||e._status===-1)&&(e._status=1,e._result=t)},function(t){(e._status===0||e._status===-1)&&(e._status=2,e._result=t)}),e._status===-1&&(e._status=0,e._result=t)}if(e._status===1)return e._result.default;throw e._result}var A=typeof reportError==`function`?reportError:function(e){if(typeof window==`object`&&typeof window.ErrorEvent==`function`){var t=new window.ErrorEvent(`error`,{bubbles:!0,cancelable:!0,message:typeof e==`object`&&e&&typeof e.message==`string`?String(e.message):String(e),error:e});if(!window.dispatchEvent(t))return}else if(typeof process==`object`&&typeof process.emit==`function`){process.emit(`uncaughtException`,e);return}console.error(e)},j={map:ie,forEach:function(e,t,n){ie(e,function(){t.apply(this,arguments)},n)},count:function(e){var t=0;return ie(e,function(){t++}),t},toArray:function(e){return ie(e,function(e){return e})||[]},only:function(e){if(!O(e))throw Error(`React.Children.only expected to receive a single React element child.`);return e}};e.Activity=f,e.Children=j,e.Component=v,e.Fragment=r,e.Profiler=a,e.PureComponent=b,e.StrictMode=i,e.Suspense=l,e.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE=w,e.__COMPILER_RUNTIME={__proto__:null,c:function(e){return w.H.useMemoCache(e)}},e.cache=function(e){return function(){return e.apply(null,arguments)}},e.cacheSignal=function(){return null},e.cloneElement=function(e,t,n){if(e==null)throw Error(`The argument must be a React element, but you passed `+e+`.`);var r=g({},e.props),i=e.key;if(t!=null)for(a in t.key!==void 0&&(i=``+t.key),t)!T.call(t,a)||a===`key`||a===`__self`||a===`__source`||a===`ref`&&t.ref===void 0||(r[a]=t[a]);var a=arguments.length-2;if(a===1)r.children=n;else if(1<a){for(var o=Array(a),s=0;s<a;s++)o[s]=arguments[s+2];r.children=o}return E(e.type,i,r)},e.createContext=function(e){return e={$$typeof:s,_currentValue:e,_currentValue2:e,_threadCount:0,Provider:null,Consumer:null},e.Provider=e,e.Consumer={$$typeof:o,_context:e},e},e.createElement=function(e,t,n){var r,i={},a=null;if(t!=null)for(r in t.key!==void 0&&(a=``+t.key),t)T.call(t,r)&&r!==`key`&&r!==`__self`&&r!==`__source`&&(i[r]=t[r]);var o=arguments.length-2;if(o===1)i.children=n;else if(1<o){for(var s=Array(o),c=0;c<o;c++)s[c]=arguments[c+2];i.children=s}if(e&&e.defaultProps)for(r in o=e.defaultProps,o)i[r]===void 0&&(i[r]=o[r]);return E(e,a,i)},e.createRef=function(){return{current:null}},e.forwardRef=function(e){return{$$typeof:c,render:e}},e.isValidElement=O,e.lazy=function(e){return{$$typeof:d,_payload:{_status:-1,_result:e},_init:ae}},e.memo=function(e,t){return{$$typeof:u,type:e,compare:t===void 0?null:t}},e.startTransition=function(e){var t=w.T,n={};w.T=n;try{var r=e(),i=w.S;i!==null&&i(n,r),typeof r==`object`&&r&&typeof r.then==`function`&&r.then(C,A)}catch(e){A(e)}finally{t!==null&&n.types!==null&&(t.types=n.types),w.T=t}},e.unstable_useCacheRefresh=function(){return w.H.useCacheRefresh()},e.use=function(e){return w.H.use(e)},e.useActionState=function(e,t,n){return w.H.useActionState(e,t,n)},e.useCallback=function(e,t){return w.H.useCallback(e,t)},e.useContext=function(e){return w.H.useContext(e)},e.useDebugValue=function(){},e.useDeferredValue=function(e,t){return w.H.useDeferredValue(e,t)},e.useEffect=function(e,t){return w.H.useEffect(e,t)},e.useEffectEvent=function(e){return w.H.useEffectEvent(e)},e.useId=function(){return w.H.useId()},e.useImperativeHandle=function(e,t,n){return w.H.useImperativeHandle(e,t,n)},e.useInsertionEffect=function(e,t){return w.H.useInsertionEffect(e,t)},e.useLayoutEffect=function(e,t){return w.H.useLayoutEffect(e,t)},e.useMemo=function(e,t){return w.H.useMemo(e,t)},e.useOptimistic=function(e,t){return w.H.useOptimistic(e,t)},e.useReducer=function(e,t,n){return w.H.useReducer(e,t,n)},e.useRef=function(e){return w.H.useRef(e)},e.useState=function(e){return w.H.useState(e)},e.useSyncExternalStore=function(e,t,n){return w.H.useSyncExternalStore(e,t,n)},e.useTransition=function(){return w.H.useTransition()},e.version=`19.2.5`})),v=/* @__PURE__ */ l(((e,t)=>{t.exports=_()})),y=/* @__PURE__ */ l((e=>{var t=v();function n(e){var t=`https://react.dev/errors/`+e;if(1<arguments.length){t+=`?args[]=`+encodeURIComponent(arguments[1]);for(var n=2;n<arguments.length;n++)t+=`&args[]=`+encodeURIComponent(arguments[n])}return`Minified React error #`+e+`; visit `+t+` for the full message or use the non-minified dev environment for full errors and additional helpful warnings.`}function r(){}var i={d:{f:r,r:function(){throw Error(n(522))},D:r,C:r,L:r,m:r,X:r,S:r,M:r},p:0,findDOMNode:null},a=Symbol.for(`react.portal`);function o(e,t,n){var r=3<arguments.length&&arguments[3]!==void 0?arguments[3]:null;return{$$typeof:a,key:r==null?null:``+r,children:e,containerInfo:t,implementation:n}}var s=t.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;function c(e,t){if(e===`font`)return``;if(typeof t==`string`)return t===`use-credentials`?t:``}e.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE=i,e.createPortal=function(e,t){var r=2<arguments.length&&arguments[2]!==void 0?arguments[2]:null;if(!t||t.nodeType!==1&&t.nodeType!==9&&t.nodeType!==11)throw Error(n(299));return o(e,t,null,r)},e.flushSync=function(e){var t=s.T,n=i.p;try{if(s.T=null,i.p=2,e)return e()}finally{s.T=t,i.p=n,i.d.f()}},e.preconnect=function(e,t){typeof e==`string`&&(t?(t=t.crossOrigin,t=typeof t==`string`?t===`use-credentials`?t:``:void 0):t=null,i.d.C(e,t))},e.prefetchDNS=function(e){typeof e==`string`&&i.d.D(e)},e.preinit=function(e,t){if(typeof e==`string`&&t&&typeof t.as==`string`){var n=t.as,r=c(n,t.crossOrigin),a=typeof t.integrity==`string`?t.integrity:void 0,o=typeof t.fetchPriority==`string`?t.fetchPriority:void 0;n===`style`?i.d.S(e,typeof t.precedence==`string`?t.precedence:void 0,{crossOrigin:r,integrity:a,fetchPriority:o}):n===`script`&&i.d.X(e,{crossOrigin:r,integrity:a,fetchPriority:o,nonce:typeof t.nonce==`string`?t.nonce:void 0})}},e.preinitModule=function(e,t){if(typeof e==`string`){if(typeof t==`object`&&t){if(t.as==null||t.as===`script`){var n=c(t.as,t.crossOrigin);i.d.M(e,{crossOrigin:n,integrity:typeof t.integrity==`string`?t.integrity:void 0,nonce:typeof t.nonce==`string`?t.nonce:void 0})}}else t??i.d.M(e)}},e.preload=function(e,t){if(typeof e==`string`&&typeof t==`object`&&t&&typeof t.as==`string`){var n=t.as,r=c(n,t.crossOrigin);i.d.L(e,n,{crossOrigin:r,integrity:typeof t.integrity==`string`?t.integrity:void 0,nonce:typeof t.nonce==`string`?t.nonce:void 0,type:typeof t.type==`string`?t.type:void 0,fetchPriority:typeof t.fetchPriority==`string`?t.fetchPriority:void 0,referrerPolicy:typeof t.referrerPolicy==`string`?t.referrerPolicy:void 0,imageSrcSet:typeof t.imageSrcSet==`string`?t.imageSrcSet:void 0,imageSizes:typeof t.imageSizes==`string`?t.imageSizes:void 0,media:typeof t.media==`string`?t.media:void 0})}},e.preloadModule=function(e,t){if(typeof e==`string`){if(t){var n=c(t.as,t.crossOrigin);i.d.m(e,{as:typeof t.as==`string`&&t.as!==`script`?t.as:void 0,crossOrigin:n,integrity:typeof t.integrity==`string`?t.integrity:void 0})}else i.d.m(e)}},e.requestFormReset=function(e){i.d.r(e)},e.unstable_batchedUpdates=function(e,t){return e(t)},e.useFormState=function(e,t,n){return s.H.useFormState(e,t,n)},e.useFormStatus=function(){return s.H.useHostTransitionStatus()},e.version=`19.2.5`})),b=/* @__PURE__ */ l(((e,t)=>{function n(){if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<`u`&&typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE==`function`)try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(n)}catch(e){console.error(e)}}n(),t.exports=y()})),x=/* @__PURE__ */ l((e=>{var t=g(),n=v(),r=b();function i(e){var t=`https://react.dev/errors/`+e;if(1<arguments.length){t+=`?args[]=`+encodeURIComponent(arguments[1]);for(var n=2;n<arguments.length;n++)t+=`&args[]=`+encodeURIComponent(arguments[n])}return`Minified React error #`+e+`; visit `+t+` for the full message or use the non-minified dev environment for full errors and additional helpful warnings.`}function a(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11)}function o(e){var t=e,n=e;if(e.alternate)for(;t.return;)t=t.return;else{e=t;do t=e,t.flags&4098&&(n=t.return),e=t.return;while(e)}return t.tag===3?n:null}function s(e){if(e.tag===13){var t=e.memoizedState;if(t===null&&(e=e.alternate,e!==null&&(t=e.memoizedState)),t!==null)return t.dehydrated}return null}function c(e){if(e.tag===31){var t=e.memoizedState;if(t===null&&(e=e.alternate,e!==null&&(t=e.memoizedState)),t!==null)return t.dehydrated}return null}function l(e){if(o(e)!==e)throw Error(i(188))}function u(e){var t=e.alternate;if(!t){if(t=o(e),t===null)throw Error(i(188));return t===e?e:null}for(var n=e,r=t;;){var a=n.return;if(a===null)break;var s=a.alternate;if(s===null){if(r=a.return,r!==null){n=r;continue}break}if(a.child===s.child){for(s=a.child;s;){if(s===n)return l(a),e;if(s===r)return l(a),t;s=s.sibling}throw Error(i(188))}if(n.return!==r.return)n=a,r=s;else{for(var c=!1,u=a.child;u;){if(u===n){c=!0,n=a,r=s;break}if(u===r){c=!0,r=a,n=s;break}u=u.sibling}if(!c){for(u=s.child;u;){if(u===n){c=!0,n=s,r=a;break}if(u===r){c=!0,r=s,n=a;break}u=u.sibling}if(!c)throw Error(i(189))}}if(n.alternate!==r)throw Error(i(190))}if(n.tag!==3)throw Error(i(188));return n.stateNode.current===n?e:t}function d(e){var t=e.tag;if(t===5||t===26||t===27||t===6)return e;for(e=e.child;e!==null;){if(t=d(e),t!==null)return t;e=e.sibling}return null}var f=Object.assign,p=Symbol.for(`react.element`),m=Symbol.for(`react.transitional.element`),h=Symbol.for(`react.portal`),_=Symbol.for(`react.fragment`),y=Symbol.for(`react.strict_mode`),x=Symbol.for(`react.profiler`),S=Symbol.for(`react.consumer`),C=Symbol.for(`react.context`),w=Symbol.for(`react.forward_ref`),T=Symbol.for(`react.suspense`),E=Symbol.for(`react.suspense_list`),D=Symbol.for(`react.memo`),O=Symbol.for(`react.lazy`),k=Symbol.for(`react.activity`),ee=Symbol.for(`react.memo_cache_sentinel`),te=Symbol.iterator;function ne(e){return typeof e!=`object`||!e?null:(e=te&&e[te]||e[`@@iterator`],typeof e==`function`?e:null)}var re=Symbol.for(`react.client.reference`);function ie(e){if(e==null)return null;if(typeof e==`function`)return e.$$typeof===re?null:e.displayName||e.name||null;if(typeof e==`string`)return e;switch(e){case _:return`Fragment`;case x:return`Profiler`;case y:return`StrictMode`;case T:return`Suspense`;case E:return`SuspenseList`;case k:return`Activity`}if(typeof e==`object`)switch(e.$$typeof){case h:return`Portal`;case C:return e.displayName||`Context`;case S:return(e._context.displayName||`Context`)+`.Consumer`;case w:var t=e.render;return e=e.displayName,e||=(e=t.displayName||t.name||``,e===``?`ForwardRef`:`ForwardRef(`+e+`)`),e;case D:return t=e.displayName||null,t===null?ie(e.type)||`Memo`:t;case O:t=e._payload,e=e._init;try{return ie(e(t))}catch{}}return null}var ae=Array.isArray,A=n.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE,j=r.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE,oe={pending:!1,data:null,method:null,action:null},se=[],ce=-1;function le(e){return{current:e}}function ue(e){0>ce||(e.current=se[ce],se[ce]=null,ce--)}function M(e,t){ce++,se[ce]=e.current,e.current=t}var de=le(null),fe=le(null),pe=le(null),me=le(null);function he(e,t){switch(M(pe,t),M(fe,e),M(de,null),t.nodeType){case 9:case 11:e=(e=t.documentElement)&&(e=e.namespaceURI)?Vd(e):0;break;default:if(e=t.tagName,t=t.namespaceURI)t=Vd(t),e=Hd(t,e);else switch(e){case`svg`:e=1;break;case`math`:e=2;break;default:e=0}}ue(de),M(de,e)}function ge(){ue(de),ue(fe),ue(pe)}function _e(e){e.memoizedState!==null&&M(me,e);var t=de.current,n=Hd(t,e.type);t!==n&&(M(fe,e),M(de,n))}function ve(e){fe.current===e&&(ue(de),ue(fe)),me.current===e&&(ue(me),Qf._currentValue=oe)}var ye,be;function xe(e){if(ye===void 0)try{throw Error()}catch(e){var t=e.stack.trim().match(/\n( *(at )?)/);ye=t&&t[1]||``,be=-1<e.stack.indexOf(`
    at`)?` (<anonymous>)`:-1<e.stack.indexOf(`@`)?`@unknown:0:0`:``}return`
`+ye+e+be}var Se=!1;function Ce(e,t){if(!e||Se)return``;Se=!0;var n=Error.prepareStackTrace;Error.prepareStackTrace=void 0;try{var r={DetermineComponentFrameRoot:function(){try{if(t){var n=function(){throw Error()};if(Object.defineProperty(n.prototype,"props",{set:function(){throw Error()}}),typeof Reflect==`object`&&Reflect.construct){try{Reflect.construct(n,[])}catch(e){var r=e}Reflect.construct(e,[],n)}else{try{n.call()}catch(e){r=e}e.call(n.prototype)}}else{try{throw Error()}catch(e){r=e}(n=e())&&typeof n.catch==`function`&&n.catch(function(){})}}catch(e){if(e&&r&&typeof e.stack==`string`)return[e.stack,r.stack]}return[null,null]}};r.DetermineComponentFrameRoot.displayName=`DetermineComponentFrameRoot`;var i=Object.getOwnPropertyDescriptor(r.DetermineComponentFrameRoot,`name`);i&&i.configurable&&Object.defineProperty(r.DetermineComponentFrameRoot,"name",{value:`DetermineComponentFrameRoot`});var a=r.DetermineComponentFrameRoot(),o=a[0],s=a[1];if(o&&s){var c=o.split(`
`),l=s.split(`
`);for(i=r=0;r<c.length&&!c[r].includes(`DetermineComponentFrameRoot`);)r++;for(;i<l.length&&!l[i].includes(`DetermineComponentFrameRoot`);)i++;if(r===c.length||i===l.length)for(r=c.length-1,i=l.length-1;1<=r&&0<=i&&c[r]!==l[i];)i--;for(;1<=r&&0<=i;r--,i--)if(c[r]!==l[i]){if(r!==1||i!==1)do if(r--,i--,0>i||c[r]!==l[i]){var u=`
`+c[r].replace(` at new `,` at `);return e.displayName&&u.includes(`<anonymous>`)&&(u=u.replace(`<anonymous>`,e.displayName)),u}while(1<=r&&0<=i);break}}}finally{Se=!1,Error.prepareStackTrace=n}return(n=e?e.displayName||e.name:``)?xe(n):``}function we(e,t){switch(e.tag){case 26:case 27:case 5:return xe(e.type);case 16:return xe(`Lazy`);case 13:return e.child!==t&&t!==null?xe(`Suspense Fallback`):xe(`Suspense`);case 19:return xe(`SuspenseList`);case 0:case 15:return Ce(e.type,!1);case 11:return Ce(e.type.render,!1);case 1:return Ce(e.type,!0);case 31:return xe(`Activity`);default:return``}}function Te(e){try{var t=``,n=null;do t+=we(e,n),n=e,e=e.return;while(e);return t}catch(e){return`
Error generating stack: `+e.message+`
`+e.stack}}var Ee=Object.prototype.hasOwnProperty,De=t.unstable_scheduleCallback,Oe=t.unstable_cancelCallback,ke=t.unstable_shouldYield,Ae=t.unstable_requestPaint,je=t.unstable_now,Me=t.unstable_getCurrentPriorityLevel,Ne=t.unstable_ImmediatePriority,Pe=t.unstable_UserBlockingPriority,Fe=t.unstable_NormalPriority,Ie=t.unstable_LowPriority,Le=t.unstable_IdlePriority,Re=t.log,ze=t.unstable_setDisableYieldValue,Be=null,Ve=null;function He(e){if(typeof Re==`function`&&ze(e),Ve&&typeof Ve.setStrictMode==`function`)try{Ve.setStrictMode(Be,e)}catch{}}var Ue=Math.clz32?Math.clz32:Ke,We=Math.log,Ge=Math.LN2;function Ke(e){return e>>>=0,e===0?32:31-(We(e)/Ge|0)|0}var qe=256,Je=262144,Ye=4194304;function Xe(e){var t=e&42;if(t!==0)return t;switch(e&-e){case 1:return 1;case 2:return 2;case 4:return 4;case 8:return 8;case 16:return 16;case 32:return 32;case 64:return 64;case 128:return 128;case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:return e&261888;case 262144:case 524288:case 1048576:case 2097152:return e&3932160;case 4194304:case 8388608:case 16777216:case 33554432:return e&62914560;case 67108864:return 67108864;case 134217728:return 134217728;case 268435456:return 268435456;case 536870912:return 536870912;case 1073741824:return 0;default:return e}}function Ze(e,t,n){var r=e.pendingLanes;if(r===0)return 0;var i=0,a=e.suspendedLanes,o=e.pingedLanes;e=e.warmLanes;var s=r&134217727;return s===0?(s=r&~a,s===0?o===0?n||(n=r&~e,n!==0&&(i=Xe(n))):i=Xe(o):i=Xe(s)):(r=s&~a,r===0?(o&=s,o===0?n||(n=s&~e,n!==0&&(i=Xe(n))):i=Xe(o)):i=Xe(r)),i===0?0:t!==0&&t!==i&&(t&a)===0&&(a=i&-i,n=t&-t,a>=n||a===32&&n&4194048)?t:i}function Qe(e,t){return(e.pendingLanes&~(e.suspendedLanes&~e.pingedLanes)&t)===0}function $e(e,t){switch(e){case 1:case 2:case 4:case 8:case 64:return t+250;case 16:case 32:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return t+5e3;case 4194304:case 8388608:case 16777216:case 33554432:return-1;case 67108864:case 134217728:case 268435456:case 536870912:case 1073741824:return-1;default:return-1}}function et(){var e=Ye;return Ye<<=1,!(Ye&62914560)&&(Ye=4194304),e}function tt(e){for(var t=[],n=0;31>n;n++)t.push(e);return t}function nt(e,t){e.pendingLanes|=t,t!==268435456&&(e.suspendedLanes=0,e.pingedLanes=0,e.warmLanes=0)}function rt(e,t,n,r,i,a){var o=e.pendingLanes;e.pendingLanes=n,e.suspendedLanes=0,e.pingedLanes=0,e.warmLanes=0,e.expiredLanes&=n,e.entangledLanes&=n,e.errorRecoveryDisabledLanes&=n,e.shellSuspendCounter=0;var s=e.entanglements,c=e.expirationTimes,l=e.hiddenUpdates;for(n=o&~n;0<n;){var u=31-Ue(n),d=1<<u;s[u]=0,c[u]=-1;var f=l[u];if(f!==null)for(l[u]=null,u=0;u<f.length;u++){var p=f[u];p!==null&&(p.lane&=-536870913)}n&=~d}r!==0&&it(e,r,0),a!==0&&i===0&&e.tag!==0&&(e.suspendedLanes|=a&~(o&~t))}function it(e,t,n){e.pendingLanes|=t,e.suspendedLanes&=~t;var r=31-Ue(t);e.entangledLanes|=t,e.entanglements[r]=e.entanglements[r]|1073741824|n&261930}function at(e,t){var n=e.entangledLanes|=t;for(e=e.entanglements;n;){var r=31-Ue(n),i=1<<r;i&t|e[r]&t&&(e[r]|=t),n&=~i}}function ot(e,t){var n=t&-t;return n=n&42?1:st(n),(n&(e.suspendedLanes|t))===0?n:0}function st(e){switch(e){case 2:e=1;break;case 8:e=4;break;case 32:e=16;break;case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:case 4194304:case 8388608:case 16777216:case 33554432:e=128;break;case 268435456:e=134217728;break;default:e=0}return e}function ct(e){return e&=-e,2<e?8<e?e&134217727?32:268435456:8:2}function lt(){var e=j.p;return e===0?(e=window.event,e===void 0?32:mp(e.type)):e}function ut(e,t){var n=j.p;try{return j.p=e,t()}finally{j.p=n}}var dt=Math.random().toString(36).slice(2),ft=`__reactFiber$`+dt,pt=`__reactProps$`+dt,mt=`__reactContainer$`+dt,ht=`__reactEvents$`+dt,gt=`__reactListeners$`+dt,_t=`__reactHandles$`+dt,vt=`__reactResources$`+dt,yt=`__reactMarker$`+dt;function bt(e){delete e[ft],delete e[pt],delete e[ht],delete e[gt],delete e[_t]}function xt(e){var t=e[ft];if(t)return t;for(var n=e.parentNode;n;){if(t=n[mt]||n[ft]){if(n=t.alternate,t.child!==null||n!==null&&n.child!==null)for(e=df(e);e!==null;){if(n=e[ft])return n;e=df(e)}return t}e=n,n=e.parentNode}return null}function St(e){if(e=e[ft]||e[mt]){var t=e.tag;if(t===5||t===6||t===13||t===31||t===26||t===27||t===3)return e}return null}function Ct(e){var t=e.tag;if(t===5||t===26||t===27||t===6)return e.stateNode;throw Error(i(33))}function wt(e){var t=e[vt];return t||=e[vt]={hoistableStyles:/* @__PURE__ */ new Map,hoistableScripts:/* @__PURE__ */ new Map},t}function N(e){e[yt]=!0}var Tt=/* @__PURE__ */ new Set,Et={};function P(e,t){Dt(e,t),Dt(e+`Capture`,t)}function Dt(e,t){for(Et[e]=t,e=0;e<t.length;e++)Tt.add(t[e])}var Ot=RegExp(`^[:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD][:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]*$`),kt={},At={};function jt(e){return Ee.call(At,e)?!0:Ee.call(kt,e)?!1:Ot.test(e)?At[e]=!0:(kt[e]=!0,!1)}function Mt(e,t,n){if(jt(t)){if(n===null)e.removeAttribute(t);else{switch(typeof n){case`undefined`:case`function`:case`symbol`:e.removeAttribute(t);return;case`boolean`:var r=t.toLowerCase().slice(0,5);if(r!==`data-`&&r!==`aria-`){e.removeAttribute(t);return}}e.setAttribute(t,``+n)}}}function Nt(e,t,n){if(n===null)e.removeAttribute(t);else{switch(typeof n){case`undefined`:case`function`:case`symbol`:case`boolean`:e.removeAttribute(t);return}e.setAttribute(t,``+n)}}function Pt(e,t,n,r){if(r===null)e.removeAttribute(n);else{switch(typeof r){case`undefined`:case`function`:case`symbol`:case`boolean`:e.removeAttribute(n);return}e.setAttributeNS(t,n,``+r)}}function Ft(e){switch(typeof e){case`bigint`:case`boolean`:case`number`:case`string`:case`undefined`:return e;case`object`:return e;default:return``}}function It(e){var t=e.type;return(e=e.nodeName)&&e.toLowerCase()===`input`&&(t===`checkbox`||t===`radio`)}function Lt(e,t,n){var r=Object.getOwnPropertyDescriptor(e.constructor.prototype,t);if(!e.hasOwnProperty(t)&&r!==void 0&&typeof r.get==`function`&&typeof r.set==`function`){var i=r.get,a=r.set;return Object.defineProperty(e,t,{configurable:!0,get:function(){return i.call(this)},set:function(e){n=``+e,a.call(this,e)}}),Object.defineProperty(e,t,{enumerable:r.enumerable}),{getValue:function(){return n},setValue:function(e){n=``+e},stopTracking:function(){e._valueTracker=null,delete e[t]}}}}function Rt(e){if(!e._valueTracker){var t=It(e)?`checked`:`value`;e._valueTracker=Lt(e,t,``+e[t])}}function zt(e){if(!e)return!1;var t=e._valueTracker;if(!t)return!0;var n=t.getValue(),r=``;return e&&(r=It(e)?e.checked?`true`:`false`:e.value),e=r,e!==n&&(t.setValue(e),!0)}function Bt(e){if(e||=typeof document<`u`?document:void 0,e===void 0)return null;try{return e.activeElement||e.body}catch{return e.body}}var Vt=/[\n"\\]/g;function Ht(e){return e.replace(Vt,function(e){return`\\`+e.charCodeAt(0).toString(16)+` `})}function Ut(e,t,n,r,i,a,o,s){e.name=``,o!=null&&typeof o!=`function`&&typeof o!=`symbol`&&typeof o!=`boolean`?e.type=o:e.removeAttribute(`type`),t==null?o!==`submit`&&o!==`reset`||e.removeAttribute(`value`):o===`number`?(t===0&&e.value===``||e.value!=t)&&(e.value=``+Ft(t)):e.value!==``+Ft(t)&&(e.value=``+Ft(t)),t==null?n==null?r!=null&&e.removeAttribute(`value`):Gt(e,o,Ft(n)):Gt(e,o,Ft(t)),i==null&&a!=null&&(e.defaultChecked=!!a),i!=null&&(e.checked=i&&typeof i!=`function`&&typeof i!=`symbol`),s!=null&&typeof s!=`function`&&typeof s!=`symbol`&&typeof s!=`boolean`?e.name=``+Ft(s):e.removeAttribute(`name`)}function Wt(e,t,n,r,i,a,o,s){if(a!=null&&typeof a!=`function`&&typeof a!=`symbol`&&typeof a!=`boolean`&&(e.type=a),t!=null||n!=null){if(!(a!==`submit`&&a!==`reset`||t!=null)){Rt(e);return}n=n==null?``:``+Ft(n),t=t==null?n:``+Ft(t),s||t===e.value||(e.value=t),e.defaultValue=t}r??=i,r=typeof r!=`function`&&typeof r!=`symbol`&&!!r,e.checked=s?e.checked:!!r,e.defaultChecked=!!r,o!=null&&typeof o!=`function`&&typeof o!=`symbol`&&typeof o!=`boolean`&&(e.name=o),Rt(e)}function Gt(e,t,n){t===`number`&&Bt(e.ownerDocument)===e||e.defaultValue===``+n||(e.defaultValue=``+n)}function Kt(e,t,n,r){if(e=e.options,t){t={};for(var i=0;i<n.length;i++)t[`$`+n[i]]=!0;for(n=0;n<e.length;n++)i=t.hasOwnProperty(`$`+e[n].value),e[n].selected!==i&&(e[n].selected=i),i&&r&&(e[n].defaultSelected=!0)}else{for(n=``+Ft(n),t=null,i=0;i<e.length;i++){if(e[i].value===n){e[i].selected=!0,r&&(e[i].defaultSelected=!0);return}t!==null||e[i].disabled||(t=e[i])}t!==null&&(t.selected=!0)}}function qt(e,t,n){t!=null&&(t=``+Ft(t),t!==e.value&&(e.value=t),n==null)?e.defaultValue!==t&&(e.defaultValue=t):e.defaultValue=n==null?``:``+Ft(n)}function Jt(e,t,n,r){if(t==null){if(r!=null){if(n!=null)throw Error(i(92));if(ae(r)){if(1<r.length)throw Error(i(93));r=r[0]}n=r}n??=``,t=n}n=Ft(t),e.defaultValue=n,r=e.textContent,r===n&&r!==``&&r!==null&&(e.value=r),Rt(e)}function Yt(e,t){if(t){var n=e.firstChild;if(n&&n===e.lastChild&&n.nodeType===3){n.nodeValue=t;return}}e.textContent=t}var Xt=new Set(`animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup boxOrdinalGroup columnCount columns flex flexGrow flexPositive flexShrink flexNegative flexOrder gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight lineClamp lineHeight opacity order orphans scale tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth MozAnimationIterationCount MozBoxFlex MozBoxFlexGroup MozLineClamp msAnimationIterationCount msFlex msZoom msFlexGrow msFlexNegative msFlexOrder msFlexPositive msFlexShrink msGridColumn msGridColumnSpan msGridRow msGridRowSpan WebkitAnimationIterationCount WebkitBoxFlex WebKitBoxFlexGroup WebkitBoxOrdinalGroup WebkitColumnCount WebkitColumns WebkitFlex WebkitFlexGrow WebkitFlexPositive WebkitFlexShrink WebkitLineClamp`.split(` `));function Zt(e,t,n){var r=t.indexOf(`--`)===0;n==null||typeof n==`boolean`||n===``?r?e.setProperty(t,``):t===`float`?e.cssFloat=``:e[t]=``:r?e.setProperty(t,n):typeof n!=`number`||n===0||Xt.has(t)?t===`float`?e.cssFloat=n:e[t]=(``+n).trim():e[t]=n+`px`}function Qt(e,t,n){if(t!=null&&typeof t!=`object`)throw Error(i(62));if(e=e.style,n!=null){for(var r in n)!n.hasOwnProperty(r)||t!=null&&t.hasOwnProperty(r)||(r.indexOf(`--`)===0?e.setProperty(r,``):r===`float`?e.cssFloat=``:e[r]=``);for(var a in t)r=t[a],t.hasOwnProperty(a)&&n[a]!==r&&Zt(e,a,r)}else for(var o in t)t.hasOwnProperty(o)&&Zt(e,o,t[o])}function $t(e){if(e.indexOf(`-`)===-1)return!1;switch(e){case`annotation-xml`:case`color-profile`:case`font-face`:case`font-face-src`:case`font-face-uri`:case`font-face-format`:case`font-face-name`:case`missing-glyph`:return!1;default:return!0}}var en=/* @__PURE__ */ new Map([[`acceptCharset`,`accept-charset`],[`htmlFor`,`for`],[`httpEquiv`,`http-equiv`],[`crossOrigin`,`crossorigin`],[`accentHeight`,`accent-height`],[`alignmentBaseline`,`alignment-baseline`],[`arabicForm`,`arabic-form`],[`baselineShift`,`baseline-shift`],[`capHeight`,`cap-height`],[`clipPath`,`clip-path`],[`clipRule`,`clip-rule`],[`colorInterpolation`,`color-interpolation`],[`colorInterpolationFilters`,`color-interpolation-filters`],[`colorProfile`,`color-profile`],[`colorRendering`,`color-rendering`],[`dominantBaseline`,`dominant-baseline`],[`enableBackground`,`enable-background`],[`fillOpacity`,`fill-opacity`],[`fillRule`,`fill-rule`],[`floodColor`,`flood-color`],[`floodOpacity`,`flood-opacity`],[`fontFamily`,`font-family`],[`fontSize`,`font-size`],[`fontSizeAdjust`,`font-size-adjust`],[`fontStretch`,`font-stretch`],[`fontStyle`,`font-style`],[`fontVariant`,`font-variant`],[`fontWeight`,`font-weight`],[`glyphName`,`glyph-name`],[`glyphOrientationHorizontal`,`glyph-orientation-horizontal`],[`glyphOrientationVertical`,`glyph-orientation-vertical`],[`horizAdvX`,`horiz-adv-x`],[`horizOriginX`,`horiz-origin-x`],[`imageRendering`,`image-rendering`],[`letterSpacing`,`letter-spacing`],[`lightingColor`,`lighting-color`],[`markerEnd`,`marker-end`],[`markerMid`,`marker-mid`],[`markerStart`,`marker-start`],[`overlinePosition`,`overline-position`],[`overlineThickness`,`overline-thickness`],[`paintOrder`,`paint-order`],[`panose-1`,`panose-1`],[`pointerEvents`,`pointer-events`],[`renderingIntent`,`rendering-intent`],[`shapeRendering`,`shape-rendering`],[`stopColor`,`stop-color`],[`stopOpacity`,`stop-opacity`],[`strikethroughPosition`,`strikethrough-position`],[`strikethroughThickness`,`strikethrough-thickness`],[`strokeDasharray`,`stroke-dasharray`],[`strokeDashoffset`,`stroke-dashoffset`],[`strokeLinecap`,`stroke-linecap`],[`strokeLinejoin`,`stroke-linejoin`],[`strokeMiterlimit`,`stroke-miterlimit`],[`strokeOpacity`,`stroke-opacity`],[`strokeWidth`,`stroke-width`],[`textAnchor`,`text-anchor`],[`textDecoration`,`text-decoration`],[`textRendering`,`text-rendering`],[`transformOrigin`,`transform-origin`],[`underlinePosition`,`underline-position`],[`underlineThickness`,`underline-thickness`],[`unicodeBidi`,`unicode-bidi`],[`unicodeRange`,`unicode-range`],[`unitsPerEm`,`units-per-em`],[`vAlphabetic`,`v-alphabetic`],[`vHanging`,`v-hanging`],[`vIdeographic`,`v-ideographic`],[`vMathematical`,`v-mathematical`],[`vectorEffect`,`vector-effect`],[`vertAdvY`,`vert-adv-y`],[`vertOriginX`,`vert-origin-x`],[`vertOriginY`,`vert-origin-y`],[`wordSpacing`,`word-spacing`],[`writingMode`,`writing-mode`],[`xmlnsXlink`,`xmlns:xlink`],[`xHeight`,`x-height`]]),tn=/^[\u0000-\u001F ]*j[\r\n\t]*a[\r\n\t]*v[\r\n\t]*a[\r\n\t]*s[\r\n\t]*c[\r\n\t]*r[\r\n\t]*i[\r\n\t]*p[\r\n\t]*t[\r\n\t]*:/i;function nn(e){return tn.test(``+e)?`javascript:throw new Error('React has blocked a javascript: URL as a security precaution.')`:e}function rn(){}var an=null;function on(e){return e=e.target||e.srcElement||window,e.correspondingUseElement&&(e=e.correspondingUseElement),e.nodeType===3?e.parentNode:e}var sn=null,cn=null;function ln(e){var t=St(e);if(t&&(e=t.stateNode)){var n=e[pt]||null;a:switch(e=t.stateNode,t.type){case`input`:if(Ut(e,n.value,n.defaultValue,n.defaultValue,n.checked,n.defaultChecked,n.type,n.name),t=n.name,n.type===`radio`&&t!=null){for(n=e;n.parentNode;)n=n.parentNode;for(n=n.querySelectorAll(`input[name="`+Ht(``+t)+`"][type="radio"]`),t=0;t<n.length;t++){var r=n[t];if(r!==e&&r.form===e.form){var a=r[pt]||null;if(!a)throw Error(i(90));Ut(r,a.value,a.defaultValue,a.defaultValue,a.checked,a.defaultChecked,a.type,a.name)}}for(t=0;t<n.length;t++)r=n[t],r.form===e.form&&zt(r)}break a;case`textarea`:qt(e,n.value,n.defaultValue);break a;case`select`:t=n.value,t!=null&&Kt(e,!!n.multiple,t,!1)}}}var un=!1;function dn(e,t,n){if(un)return e(t,n);un=!0;try{return e(t)}finally{if(un=!1,(sn!==null||cn!==null)&&(bu(),sn&&(t=sn,e=cn,cn=sn=null,ln(t),e)))for(t=0;t<e.length;t++)ln(e[t])}}function fn(e,t){var n=e.stateNode;if(n===null)return null;var r=n[pt]||null;if(r===null)return null;n=r[t];a:switch(t){case`onClick`:case`onClickCapture`:case`onDoubleClick`:case`onDoubleClickCapture`:case`onMouseDown`:case`onMouseDownCapture`:case`onMouseMove`:case`onMouseMoveCapture`:case`onMouseUp`:case`onMouseUpCapture`:case`onMouseEnter`:(r=!r.disabled)||(e=e.type,r=e!==`button`&&e!==`input`&&e!==`select`&&e!==`textarea`),e=!r;break a;default:e=!1}if(e)return null;if(n&&typeof n!=`function`)throw Error(i(231,t,typeof n));return n}var pn=typeof window<`u`&&window.document!==void 0&&window.document.createElement!==void 0,mn=!1;if(pn)try{var F={};Object.defineProperty(F,"passive",{get:function(){mn=!0}}),window.addEventListener(`test`,F,F),window.removeEventListener(`test`,F,F)}catch{mn=!1}var hn=null,gn=null,_n=null;function vn(){if(_n)return _n;var e,t=gn,n=t.length,r,i=`value`in hn?hn.value:hn.textContent,a=i.length;for(e=0;e<n&&t[e]===i[e];e++);var o=n-e;for(r=1;r<=o&&t[n-r]===i[a-r];r++);return _n=i.slice(e,1<r?1-r:void 0)}function yn(e){var t=e.keyCode;return`charCode`in e?(e=e.charCode,e===0&&t===13&&(e=13)):e=t,e===10&&(e=13),32<=e||e===13?e:0}function bn(){return!0}function xn(){return!1}function Sn(e){function t(t,n,r,i,a){for(var o in this._reactName=t,this._targetInst=r,this.type=n,this.nativeEvent=i,this.target=a,this.currentTarget=null,e)e.hasOwnProperty(o)&&(t=e[o],this[o]=t?t(i):i[o]);return this.isDefaultPrevented=(i.defaultPrevented==null?!1===i.returnValue:i.defaultPrevented)?bn:xn,this.isPropagationStopped=xn,this}return f(t.prototype,{preventDefault:function(){this.defaultPrevented=!0;var e=this.nativeEvent;e&&(e.preventDefault?e.preventDefault():typeof e.returnValue!=`unknown`&&(e.returnValue=!1),this.isDefaultPrevented=bn)},stopPropagation:function(){var e=this.nativeEvent;e&&(e.stopPropagation?e.stopPropagation():typeof e.cancelBubble!=`unknown`&&(e.cancelBubble=!0),this.isPropagationStopped=bn)},persist:function(){},isPersistent:bn}),t}var Cn={eventPhase:0,bubbles:0,cancelable:0,timeStamp:function(e){return e.timeStamp||Date.now()},defaultPrevented:0,isTrusted:0},I=Sn(Cn),L=f({},Cn,{view:0,detail:0}),wn=Sn(L),Tn,En,Dn,On=f({},L,{screenX:0,screenY:0,clientX:0,clientY:0,pageX:0,pageY:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,getModifierState:zn,button:0,buttons:0,relatedTarget:function(e){return e.relatedTarget===void 0?e.fromElement===e.srcElement?e.toElement:e.fromElement:e.relatedTarget},movementX:function(e){return`movementX`in e?e.movementX:(e!==Dn&&(Dn&&e.type===`mousemove`?(Tn=e.screenX-Dn.screenX,En=e.screenY-Dn.screenY):En=Tn=0,Dn=e),Tn)},movementY:function(e){return`movementY`in e?e.movementY:En}}),kn=Sn(On),An=Sn(f({},On,{dataTransfer:0})),jn=Sn(f({},L,{relatedTarget:0})),Mn=Sn(f({},Cn,{animationName:0,elapsedTime:0,pseudoElement:0})),Nn=Sn(f({},Cn,{clipboardData:function(e){return`clipboardData`in e?e.clipboardData:window.clipboardData}})),Pn=Sn(f({},Cn,{data:0})),Fn={Esc:`Escape`,Spacebar:` `,Left:`ArrowLeft`,Up:`ArrowUp`,Right:`ArrowRight`,Down:`ArrowDown`,Del:`Delete`,Win:`OS`,Menu:`ContextMenu`,Apps:`ContextMenu`,Scroll:`ScrollLock`,MozPrintableKey:`Unidentified`},In={8:`Backspace`,9:`Tab`,12:`Clear`,13:`Enter`,16:`Shift`,17:`Control`,18:`Alt`,19:`Pause`,20:`CapsLock`,27:`Escape`,32:` `,33:`PageUp`,34:`PageDown`,35:`End`,36:`Home`,37:`ArrowLeft`,38:`ArrowUp`,39:`ArrowRight`,40:`ArrowDown`,45:`Insert`,46:`Delete`,112:`F1`,113:`F2`,114:`F3`,115:`F4`,116:`F5`,117:`F6`,118:`F7`,119:`F8`,120:`F9`,121:`F10`,122:`F11`,123:`F12`,144:`NumLock`,145:`ScrollLock`,224:`Meta`},Ln={Alt:`altKey`,Control:`ctrlKey`,Meta:`metaKey`,Shift:`shiftKey`};function Rn(e){var t=this.nativeEvent;return t.getModifierState?t.getModifierState(e):(e=Ln[e])?!!t[e]:!1}function zn(){return Rn}var Bn=Sn(f({},L,{key:function(e){if(e.key){var t=Fn[e.key]||e.key;if(t!==`Unidentified`)return t}return e.type===`keypress`?(e=yn(e),e===13?`Enter`:String.fromCharCode(e)):e.type===`keydown`||e.type===`keyup`?In[e.keyCode]||`Unidentified`:``},code:0,location:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,repeat:0,locale:0,getModifierState:zn,charCode:function(e){return e.type===`keypress`?yn(e):0},keyCode:function(e){return e.type===`keydown`||e.type===`keyup`?e.keyCode:0},which:function(e){return e.type===`keypress`?yn(e):e.type===`keydown`||e.type===`keyup`?e.keyCode:0}})),Vn=Sn(f({},On,{pointerId:0,width:0,height:0,pressure:0,tangentialPressure:0,tiltX:0,tiltY:0,twist:0,pointerType:0,isPrimary:0})),Hn=Sn(f({},L,{touches:0,targetTouches:0,changedTouches:0,altKey:0,metaKey:0,ctrlKey:0,shiftKey:0,getModifierState:zn})),Un=Sn(f({},Cn,{propertyName:0,elapsedTime:0,pseudoElement:0})),Wn=Sn(f({},On,{deltaX:function(e){return`deltaX`in e?e.deltaX:`wheelDeltaX`in e?-e.wheelDeltaX:0},deltaY:function(e){return`deltaY`in e?e.deltaY:`wheelDeltaY`in e?-e.wheelDeltaY:`wheelDelta`in e?-e.wheelDelta:0},deltaZ:0,deltaMode:0})),Gn=Sn(f({},Cn,{newState:0,oldState:0})),Kn=[9,13,27,32],qn=pn&&`CompositionEvent`in window,Jn=null;pn&&`documentMode`in document&&(Jn=document.documentMode);var Yn=pn&&`TextEvent`in window&&!Jn,Xn=pn&&(!qn||Jn&&8<Jn&&11>=Jn),Zn=` `,Qn=!1;function $n(e,t){switch(e){case`keyup`:return Kn.indexOf(t.keyCode)!==-1;case`keydown`:return t.keyCode!==229;case`keypress`:case`mousedown`:case`focusout`:return!0;default:return!1}}function er(e){return e=e.detail,typeof e==`object`&&`data`in e?e.data:null}var tr=!1;function nr(e,t){switch(e){case`compositionend`:return er(t);case`keypress`:return t.which===32?(Qn=!0,Zn):null;case`textInput`:return e=t.data,e===Zn&&Qn?null:e;default:return null}}function rr(e,t){if(tr)return e===`compositionend`||!qn&&$n(e,t)?(e=vn(),_n=gn=hn=null,tr=!1,e):null;switch(e){case`paste`:return null;case`keypress`:if(!(t.ctrlKey||t.altKey||t.metaKey)||t.ctrlKey&&t.altKey){if(t.char&&1<t.char.length)return t.char;if(t.which)return String.fromCharCode(t.which)}return null;case`compositionend`:return Xn&&t.locale!==`ko`?null:t.data;default:return null}}var ir={color:!0,date:!0,datetime:!0,"datetime-local":!0,email:!0,month:!0,number:!0,password:!0,range:!0,search:!0,tel:!0,text:!0,time:!0,url:!0,week:!0};function ar(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t===`input`?!!ir[e.type]:t===`textarea`}function or(e,t,n,r){sn?cn?cn.push(r):cn=[r]:sn=r,t=Ed(t,`onChange`),0<t.length&&(n=new I(`onChange`,`change`,null,n,r),e.push({event:n,listeners:t}))}var sr=null,cr=null;function lr(e){yd(e,0)}function ur(e){if(zt(Ct(e)))return e}function dr(e,t){if(e===`change`)return t}var fr=!1;if(pn){var pr;if(pn){var mr=`oninput`in document;if(!mr){var hr=document.createElement(`div`);hr.setAttribute(`oninput`,`return;`),mr=typeof hr.oninput==`function`}pr=mr}else pr=!1;fr=pr&&(!document.documentMode||9<document.documentMode)}function gr(){sr&&(sr.detachEvent(`onpropertychange`,_r),cr=sr=null)}function _r(e){if(e.propertyName===`value`&&ur(cr)){var t=[];or(t,cr,e,on(e)),dn(lr,t)}}function vr(e,t,n){e===`focusin`?(gr(),sr=t,cr=n,sr.attachEvent(`onpropertychange`,_r)):e===`focusout`&&gr()}function yr(e){if(e===`selectionchange`||e===`keyup`||e===`keydown`)return ur(cr)}function br(e,t){if(e===`click`)return ur(t)}function xr(e,t){if(e===`input`||e===`change`)return ur(t)}function Sr(e,t){return e===t&&(e!==0||1/e==1/t)||e!==e&&t!==t}var Cr=typeof Object.is==`function`?Object.is:Sr;function wr(e,t){if(Cr(e,t))return!0;if(typeof e!=`object`||!e||typeof t!=`object`||!t)return!1;var n=Object.keys(e),r=Object.keys(t);if(n.length!==r.length)return!1;for(r=0;r<n.length;r++){var i=n[r];if(!Ee.call(t,i)||!Cr(e[i],t[i]))return!1}return!0}function Tr(e){for(;e&&e.firstChild;)e=e.firstChild;return e}function Er(e,t){var n=Tr(e);e=0;for(var r;n;){if(n.nodeType===3){if(r=e+n.textContent.length,e<=t&&r>=t)return{node:n,offset:t-e};e=r}a:{for(;n;){if(n.nextSibling){n=n.nextSibling;break a}n=n.parentNode}n=void 0}n=Tr(n)}}function R(e,t){return e&&t?e===t?!0:e&&e.nodeType===3?!1:t&&t.nodeType===3?R(e,t.parentNode):`contains`in e?e.contains(t):e.compareDocumentPosition?!!(e.compareDocumentPosition(t)&16):!1:!1}function z(e){e=e!=null&&e.ownerDocument!=null&&e.ownerDocument.defaultView!=null?e.ownerDocument.defaultView:window;for(var t=Bt(e.document);t instanceof e.HTMLIFrameElement;){try{var n=typeof t.contentWindow.location.href==`string`}catch{n=!1}if(n)e=t.contentWindow;else break;t=Bt(e.document)}return t}function Dr(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t&&(t===`input`&&(e.type===`text`||e.type===`search`||e.type===`tel`||e.type===`url`||e.type===`password`)||t===`textarea`||e.contentEditable===`true`)}var Or=pn&&`documentMode`in document&&11>=document.documentMode,kr=null,Ar=null,jr=null,Mr=!1;function Nr(e,t,n){var r=n.window===n?n.document:n.nodeType===9?n:n.ownerDocument;Mr||kr==null||kr!==Bt(r)||(r=kr,`selectionStart`in r&&Dr(r)?r={start:r.selectionStart,end:r.selectionEnd}:(r=(r.ownerDocument&&r.ownerDocument.defaultView||window).getSelection(),r={anchorNode:r.anchorNode,anchorOffset:r.anchorOffset,focusNode:r.focusNode,focusOffset:r.focusOffset}),jr&&wr(jr,r)||(jr=r,r=Ed(Ar,`onSelect`),0<r.length&&(t=new I(`onSelect`,`select`,null,t,n),e.push({event:t,listeners:r}),t.target=kr)))}function Pr(e,t){var n={};return n[e.toLowerCase()]=t.toLowerCase(),n[`Webkit`+e]=`webkit`+t,n[`Moz`+e]=`moz`+t,n}var Fr={animationend:Pr(`Animation`,`AnimationEnd`),animationiteration:Pr(`Animation`,`AnimationIteration`),animationstart:Pr(`Animation`,`AnimationStart`),transitionrun:Pr(`Transition`,`TransitionRun`),transitionstart:Pr(`Transition`,`TransitionStart`),transitioncancel:Pr(`Transition`,`TransitionCancel`),transitionend:Pr(`Transition`,`TransitionEnd`)},Ir={},Lr={};pn&&(Lr=document.createElement(`div`).style,`AnimationEvent`in window||(delete Fr.animationend.animation,delete Fr.animationiteration.animation,delete Fr.animationstart.animation),`TransitionEvent`in window||delete Fr.transitionend.transition);function Rr(e){if(Ir[e])return Ir[e];if(!Fr[e])return e;var t=Fr[e],n;for(n in t)if(t.hasOwnProperty(n)&&n in Lr)return Ir[e]=t[n];return e}var zr=Rr(`animationend`),Br=Rr(`animationiteration`),Vr=Rr(`animationstart`),Hr=Rr(`transitionrun`),Ur=Rr(`transitionstart`),Wr=Rr(`transitioncancel`),Gr=Rr(`transitionend`),Kr=/* @__PURE__ */ new Map,qr=`abort auxClick beforeToggle cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel`.split(` `);qr.push(`scrollEnd`);function Jr(e,t){Kr.set(e,t),P(t,[e])}var Yr=typeof reportError==`function`?reportError:function(e){if(typeof window==`object`&&typeof window.ErrorEvent==`function`){var t=new window.ErrorEvent(`error`,{bubbles:!0,cancelable:!0,message:typeof e==`object`&&e&&typeof e.message==`string`?String(e.message):String(e),error:e});if(!window.dispatchEvent(t))return}else if(typeof process==`object`&&typeof process.emit==`function`){process.emit(`uncaughtException`,e);return}console.error(e)},Xr=[],Zr=0,Qr=0;function $r(){for(var e=Zr,t=Qr=Zr=0;t<e;){var n=Xr[t];Xr[t++]=null;var r=Xr[t];Xr[t++]=null;var i=Xr[t];Xr[t++]=null;var a=Xr[t];if(Xr[t++]=null,r!==null&&i!==null){var o=r.pending;o===null?i.next=i:(i.next=o.next,o.next=i),r.pending=i}a!==0&&ri(n,i,a)}}function ei(e,t,n,r){Xr[Zr++]=e,Xr[Zr++]=t,Xr[Zr++]=n,Xr[Zr++]=r,Qr|=r,e.lanes|=r,e=e.alternate,e!==null&&(e.lanes|=r)}function ti(e,t,n,r){return ei(e,t,n,r),ii(e)}function ni(e,t){return ei(e,null,null,t),ii(e)}function ri(e,t,n){e.lanes|=n;var r=e.alternate;r!==null&&(r.lanes|=n);for(var i=!1,a=e.return;a!==null;)a.childLanes|=n,r=a.alternate,r!==null&&(r.childLanes|=n),a.tag===22&&(e=a.stateNode,e===null||e._visibility&1||(i=!0)),e=a,a=a.return;return e.tag===3?(a=e.stateNode,i&&t!==null&&(i=31-Ue(n),e=a.hiddenUpdates,r=e[i],r===null?e[i]=[t]:r.push(t),t.lane=n|536870912),a):null}function ii(e){if(50<du)throw du=0,fu=null,Error(i(185));for(var t=e.return;t!==null;)e=t,t=e.return;return e.tag===3?e.stateNode:null}var ai={};function oi(e,t,n,r){this.tag=e,this.key=n,this.sibling=this.child=this.return=this.stateNode=this.type=this.elementType=null,this.index=0,this.refCleanup=this.ref=null,this.pendingProps=t,this.dependencies=this.memoizedState=this.updateQueue=this.memoizedProps=null,this.mode=r,this.subtreeFlags=this.flags=0,this.deletions=null,this.childLanes=this.lanes=0,this.alternate=null}function si(e,t,n,r){return new oi(e,t,n,r)}function ci(e){return e=e.prototype,!(!e||!e.isReactComponent)}function li(e,t){var n=e.alternate;return n===null?(n=si(e.tag,t,e.key,e.mode),n.elementType=e.elementType,n.type=e.type,n.stateNode=e.stateNode,n.alternate=e,e.alternate=n):(n.pendingProps=t,n.type=e.type,n.flags=0,n.subtreeFlags=0,n.deletions=null),n.flags=e.flags&65011712,n.childLanes=e.childLanes,n.lanes=e.lanes,n.child=e.child,n.memoizedProps=e.memoizedProps,n.memoizedState=e.memoizedState,n.updateQueue=e.updateQueue,t=e.dependencies,n.dependencies=t===null?null:{lanes:t.lanes,firstContext:t.firstContext},n.sibling=e.sibling,n.index=e.index,n.ref=e.ref,n.refCleanup=e.refCleanup,n}function ui(e,t){e.flags&=65011714;var n=e.alternate;return n===null?(e.childLanes=0,e.lanes=t,e.child=null,e.subtreeFlags=0,e.memoizedProps=null,e.memoizedState=null,e.updateQueue=null,e.dependencies=null,e.stateNode=null):(e.childLanes=n.childLanes,e.lanes=n.lanes,e.child=n.child,e.subtreeFlags=0,e.deletions=null,e.memoizedProps=n.memoizedProps,e.memoizedState=n.memoizedState,e.updateQueue=n.updateQueue,e.type=n.type,t=n.dependencies,e.dependencies=t===null?null:{lanes:t.lanes,firstContext:t.firstContext}),e}function di(e,t,n,r,a,o){var s=0;if(r=e,typeof e==`function`)ci(e)&&(s=1);else if(typeof e==`string`)s=Uf(e,n,de.current)?26:e===`html`||e===`head`||e===`body`?27:5;else a:switch(e){case k:return e=si(31,n,t,a),e.elementType=k,e.lanes=o,e;case _:return fi(n.children,a,o,t);case y:s=8,a|=24;break;case x:return e=si(12,n,t,a|2),e.elementType=x,e.lanes=o,e;case T:return e=si(13,n,t,a),e.elementType=T,e.lanes=o,e;case E:return e=si(19,n,t,a),e.elementType=E,e.lanes=o,e;default:if(typeof e==`object`&&e)switch(e.$$typeof){case C:s=10;break a;case S:s=9;break a;case w:s=11;break a;case D:s=14;break a;case O:s=16,r=null;break a}s=29,n=Error(i(130,e===null?`null`:typeof e,``)),r=null}return t=si(s,n,t,a),t.elementType=e,t.type=r,t.lanes=o,t}function fi(e,t,n,r){return e=si(7,e,r,t),e.lanes=n,e}function pi(e,t,n){return e=si(6,e,null,t),e.lanes=n,e}function mi(e){var t=si(18,null,null,0);return t.stateNode=e,t}function hi(e,t,n){return t=si(4,e.children===null?[]:e.children,e.key,t),t.lanes=n,t.stateNode={containerInfo:e.containerInfo,pendingChildren:null,implementation:e.implementation},t}var gi=/* @__PURE__ */ new WeakMap;function _i(e,t){if(typeof e==`object`&&e){var n=gi.get(e);return n===void 0?(t={value:e,source:t,stack:Te(t)},gi.set(e,t),t):n}return{value:e,source:t,stack:Te(t)}}var vi=[],yi=0,bi=null,xi=0,Si=[],Ci=0,wi=null,Ti=1,Ei=``;function Di(e,t){vi[yi++]=xi,vi[yi++]=bi,bi=e,xi=t}function Oi(e,t,n){Si[Ci++]=Ti,Si[Ci++]=Ei,Si[Ci++]=wi,wi=e;var r=Ti;e=Ei;var i=32-Ue(r)-1;r&=~(1<<i),n+=1;var a=32-Ue(t)+i;if(30<a){var o=i-i%5;a=(r&(1<<o)-1).toString(32),r>>=o,i-=o,Ti=1<<32-Ue(t)+i|n<<i|r,Ei=a+e}else Ti=1<<a|n<<i|r,Ei=e}function ki(e){e.return!==null&&(Di(e,1),Oi(e,1,0))}function Ai(e){for(;e===bi;)bi=vi[--yi],vi[yi]=null,xi=vi[--yi],vi[yi]=null;for(;e===wi;)wi=Si[--Ci],Si[Ci]=null,Ei=Si[--Ci],Si[Ci]=null,Ti=Si[--Ci],Si[Ci]=null}function ji(e,t){Si[Ci++]=Ti,Si[Ci++]=Ei,Si[Ci++]=wi,Ti=t.id,Ei=t.overflow,wi=e}var Mi=null,B=null,V=!1,Ni=null,Pi=!1,Fi=Error(i(519));function Ii(e){throw Hi(_i(Error(i(418,1<arguments.length&&arguments[1]!==void 0&&arguments[1]?`text`:`HTML`,``)),e)),Fi}function Li(e){var t=e.stateNode,n=e.type,r=e.memoizedProps;switch(t[ft]=e,t[pt]=r,n){case`dialog`:Q(`cancel`,t),Q(`close`,t);break;case`iframe`:case`object`:case`embed`:Q(`load`,t);break;case`video`:case`audio`:for(n=0;n<_d.length;n++)Q(_d[n],t);break;case`source`:Q(`error`,t);break;case`img`:case`image`:case`link`:Q(`error`,t),Q(`load`,t);break;case`details`:Q(`toggle`,t);break;case`input`:Q(`invalid`,t),Wt(t,r.value,r.defaultValue,r.checked,r.defaultChecked,r.type,r.name,!0);break;case`select`:Q(`invalid`,t);break;case`textarea`:Q(`invalid`,t),Jt(t,r.value,r.defaultValue,r.children)}n=r.children,typeof n!=`string`&&typeof n!=`number`&&typeof n!=`bigint`||t.textContent===``+n||!0===r.suppressHydrationWarning||Md(t.textContent,n)?(r.popover!=null&&(Q(`beforetoggle`,t),Q(`toggle`,t)),r.onScroll!=null&&Q(`scroll`,t),r.onScrollEnd!=null&&Q(`scrollend`,t),r.onClick!=null&&(t.onclick=rn),t=!0):t=!1,t||Ii(e,!0)}function Ri(e){for(Mi=e.return;Mi;)switch(Mi.tag){case 5:case 31:case 13:Pi=!1;return;case 27:case 3:Pi=!0;return;default:Mi=Mi.return}}function zi(e){if(e!==Mi)return!1;if(!V)return Ri(e),V=!0,!1;var t=e.tag,n;if((n=t!==3&&t!==27)&&((n=t===5)&&(n=e.type,n=n===`form`||n===`button`||Ud(e.type,e.memoizedProps)),n=!n),n&&B&&Ii(e),Ri(e),t===13){if(e=e.memoizedState,e=e===null?null:e.dehydrated,!e)throw Error(i(317));B=uf(e)}else if(t===31){if(e=e.memoizedState,e=e===null?null:e.dehydrated,!e)throw Error(i(317));B=uf(e)}else t===27?(t=B,Zd(e.type)?(e=lf,lf=null,B=e):B=t):B=Mi?cf(e.stateNode.nextSibling):null;return!0}function Bi(){B=Mi=null,V=!1}function Vi(){var e=Ni;return e!==null&&(Zl===null?Zl=e:Zl.push.apply(Zl,e),Ni=null),e}function Hi(e){Ni===null?Ni=[e]:Ni.push(e)}var Ui=le(null),Wi=null,Gi=null;function Ki(e,t,n){M(Ui,t._currentValue),t._currentValue=n}function qi(e){e._currentValue=Ui.current,ue(Ui)}function Ji(e,t,n){for(;e!==null;){var r=e.alternate;if((e.childLanes&t)===t?r!==null&&(r.childLanes&t)!==t&&(r.childLanes|=t):(e.childLanes|=t,r!==null&&(r.childLanes|=t)),e===n)break;e=e.return}}function Yi(e,t,n,r){var a=e.child;for(a!==null&&(a.return=e);a!==null;){var o=a.dependencies;if(o!==null){var s=a.child;o=o.firstContext;a:for(;o!==null;){var c=o;o=a;for(var l=0;l<t.length;l++)if(c.context===t[l]){o.lanes|=n,c=o.alternate,c!==null&&(c.lanes|=n),Ji(o.return,n,e),r||(s=null);break a}o=c.next}}else if(a.tag===18){if(s=a.return,s===null)throw Error(i(341));s.lanes|=n,o=s.alternate,o!==null&&(o.lanes|=n),Ji(s,n,e),s=null}else s=a.child;if(s!==null)s.return=a;else for(s=a;s!==null;){if(s===e){s=null;break}if(a=s.sibling,a!==null){a.return=s.return,s=a;break}s=s.return}a=s}}function Xi(e,t,n,r){e=null;for(var a=t,o=!1;a!==null;){if(!o){if(a.flags&524288)o=!0;else if(a.flags&262144)break}if(a.tag===10){var s=a.alternate;if(s===null)throw Error(i(387));if(s=s.memoizedProps,s!==null){var c=a.type;Cr(a.pendingProps.value,s.value)||(e===null?e=[c]:e.push(c))}}else if(a===me.current){if(s=a.alternate,s===null)throw Error(i(387));s.memoizedState.memoizedState!==a.memoizedState.memoizedState&&(e===null?e=[Qf]:e.push(Qf))}a=a.return}e!==null&&Yi(t,e,n,r),t.flags|=262144}function Zi(e){for(e=e.firstContext;e!==null;){if(!Cr(e.context._currentValue,e.memoizedValue))return!0;e=e.next}return!1}function Qi(e){Wi=e,Gi=null,e=e.dependencies,e!==null&&(e.firstContext=null)}function $i(e){return ta(Wi,e)}function ea(e,t){return Wi===null&&Qi(e),ta(e,t)}function ta(e,t){var n=t._currentValue;if(t={context:t,memoizedValue:n,next:null},Gi===null){if(e===null)throw Error(i(308));Gi=t,e.dependencies={lanes:0,firstContext:t},e.flags|=524288}else Gi=Gi.next=t;return n}var na=typeof AbortController<`u`?AbortController:function(){var e=[],t=this.signal={aborted:!1,addEventListener:function(t,n){e.push(n)}};this.abort=function(){t.aborted=!0,e.forEach(function(e){return e()})}},ra=t.unstable_scheduleCallback,ia=t.unstable_NormalPriority,H={$$typeof:C,Consumer:null,Provider:null,_currentValue:null,_currentValue2:null,_threadCount:0};function aa(){return{controller:new na,data:/* @__PURE__ */ new Map,refCount:0}}function oa(e){e.refCount--,e.refCount===0&&ra(ia,function(){e.controller.abort()})}var sa=null,ca=0,la=0,ua=null;function da(e,t){if(sa===null){var n=sa=[];ca=0,la=dd(),ua={status:`pending`,value:void 0,then:function(e){n.push(e)}}}return ca++,t.then(fa,fa),t}function fa(){if(--ca===0&&sa!==null){ua!==null&&(ua.status=`fulfilled`);var e=sa;sa=null,la=0,ua=null;for(var t=0;t<e.length;t++)(0,e[t])()}}function pa(e,t){var n=[],r={status:`pending`,value:null,reason:null,then:function(e){n.push(e)}};return e.then(function(){r.status=`fulfilled`,r.value=t;for(var e=0;e<n.length;e++)(0,n[e])(t)},function(e){for(r.status=`rejected`,r.reason=e,e=0;e<n.length;e++)(0,n[e])(void 0)}),r}var ma=A.S;A.S=function(e,t){eu=je(),typeof t==`object`&&t&&typeof t.then==`function`&&da(e,t),ma!==null&&ma(e,t)};var ha=le(null);function ga(){var e=ha.current;return e===null?q.pooledCache:e}function _a(e,t){t===null?M(ha,ha.current):M(ha,t.pool)}function va(){var e=ga();return e===null?null:{parent:H._currentValue,pool:e}}var ya=Error(i(460)),ba=Error(i(474)),xa=Error(i(542)),Sa={then:function(){}};function Ca(e){return e=e.status,e===`fulfilled`||e===`rejected`}function wa(e,t,n){switch(n=e[n],n===void 0?e.push(t):n!==t&&(t.then(rn,rn),t=n),t.status){case`fulfilled`:return t.value;case`rejected`:throw e=t.reason,Oa(e),e;default:if(typeof t.status==`string`)t.then(rn,rn);else{if(e=q,e!==null&&100<e.shellSuspendCounter)throw Error(i(482));e=t,e.status=`pending`,e.then(function(e){if(t.status===`pending`){var n=t;n.status=`fulfilled`,n.value=e}},function(e){if(t.status===`pending`){var n=t;n.status=`rejected`,n.reason=e}})}switch(t.status){case`fulfilled`:return t.value;case`rejected`:throw e=t.reason,Oa(e),e}throw Ea=t,ya}}function Ta(e){try{var t=e._init;return t(e._payload)}catch(e){throw typeof e==`object`&&e&&typeof e.then==`function`?(Ea=e,ya):e}}var Ea=null;function Da(){if(Ea===null)throw Error(i(459));var e=Ea;return Ea=null,e}function Oa(e){if(e===ya||e===xa)throw Error(i(483))}var ka=null,Aa=0;function ja(e){var t=Aa;return Aa+=1,ka===null&&(ka=[]),wa(ka,e,t)}function Ma(e,t){t=t.props.ref,e.ref=t===void 0?null:t}function Na(e,t){throw t.$$typeof===p?Error(i(525)):(e=Object.prototype.toString.call(t),Error(i(31,e===`[object Object]`?`object with keys {`+Object.keys(t).join(`, `)+`}`:e)))}function Pa(e){function t(t,n){if(e){var r=t.deletions;r===null?(t.deletions=[n],t.flags|=16):r.push(n)}}function n(n,r){if(!e)return null;for(;r!==null;)t(n,r),r=r.sibling;return null}function r(e){for(var t=/* @__PURE__ */ new Map;e!==null;)e.key===null?t.set(e.index,e):t.set(e.key,e),e=e.sibling;return t}function a(e,t){return e=li(e,t),e.index=0,e.sibling=null,e}function o(t,n,r){return t.index=r,e?(r=t.alternate,r===null?(t.flags|=67108866,n):(r=r.index,r<n?(t.flags|=67108866,n):r)):(t.flags|=1048576,n)}function s(t){return e&&t.alternate===null&&(t.flags|=67108866),t}function c(e,t,n,r){return t===null||t.tag!==6?(t=pi(n,e.mode,r),t.return=e,t):(t=a(t,n),t.return=e,t)}function l(e,t,n,r){var i=n.type;return i===_?d(e,t,n.props.children,r,n.key):t!==null&&(t.elementType===i||typeof i==`object`&&i&&i.$$typeof===O&&Ta(i)===t.type)?(t=a(t,n.props),Ma(t,n),t.return=e,t):(t=di(n.type,n.key,n.props,null,e.mode,r),Ma(t,n),t.return=e,t)}function u(e,t,n,r){return t===null||t.tag!==4||t.stateNode.containerInfo!==n.containerInfo||t.stateNode.implementation!==n.implementation?(t=hi(n,e.mode,r),t.return=e,t):(t=a(t,n.children||[]),t.return=e,t)}function d(e,t,n,r,i){return t===null||t.tag!==7?(t=fi(n,e.mode,r,i),t.return=e,t):(t=a(t,n),t.return=e,t)}function f(e,t,n){if(typeof t==`string`&&t!==``||typeof t==`number`||typeof t==`bigint`)return t=pi(``+t,e.mode,n),t.return=e,t;if(typeof t==`object`&&t){switch(t.$$typeof){case m:return n=di(t.type,t.key,t.props,null,e.mode,n),Ma(n,t),n.return=e,n;case h:return t=hi(t,e.mode,n),t.return=e,t;case O:return t=Ta(t),f(e,t,n)}if(ae(t)||ne(t))return t=fi(t,e.mode,n,null),t.return=e,t;if(typeof t.then==`function`)return f(e,ja(t),n);if(t.$$typeof===C)return f(e,ea(e,t),n);Na(e,t)}return null}function p(e,t,n,r){var i=t===null?null:t.key;if(typeof n==`string`&&n!==``||typeof n==`number`||typeof n==`bigint`)return i===null?c(e,t,``+n,r):null;if(typeof n==`object`&&n){switch(n.$$typeof){case m:return n.key===i?l(e,t,n,r):null;case h:return n.key===i?u(e,t,n,r):null;case O:return n=Ta(n),p(e,t,n,r)}if(ae(n)||ne(n))return i===null?d(e,t,n,r,null):null;if(typeof n.then==`function`)return p(e,t,ja(n),r);if(n.$$typeof===C)return p(e,t,ea(e,n),r);Na(e,n)}return null}function g(e,t,n,r,i){if(typeof r==`string`&&r!==``||typeof r==`number`||typeof r==`bigint`)return e=e.get(n)||null,c(t,e,``+r,i);if(typeof r==`object`&&r){switch(r.$$typeof){case m:return e=e.get(r.key===null?n:r.key)||null,l(t,e,r,i);case h:return e=e.get(r.key===null?n:r.key)||null,u(t,e,r,i);case O:return r=Ta(r),g(e,t,n,r,i)}if(ae(r)||ne(r))return e=e.get(n)||null,d(t,e,r,i,null);if(typeof r.then==`function`)return g(e,t,n,ja(r),i);if(r.$$typeof===C)return g(e,t,n,ea(t,r),i);Na(t,r)}return null}function v(i,a,s,c){for(var l=null,u=null,d=a,m=a=0,h=null;d!==null&&m<s.length;m++){d.index>m?(h=d,d=null):h=d.sibling;var _=p(i,d,s[m],c);if(_===null){d===null&&(d=h);break}e&&d&&_.alternate===null&&t(i,d),a=o(_,a,m),u===null?l=_:u.sibling=_,u=_,d=h}if(m===s.length)return n(i,d),V&&Di(i,m),l;if(d===null){for(;m<s.length;m++)d=f(i,s[m],c),d!==null&&(a=o(d,a,m),u===null?l=d:u.sibling=d,u=d);return V&&Di(i,m),l}for(d=r(d);m<s.length;m++)h=g(d,i,m,s[m],c),h!==null&&(e&&h.alternate!==null&&d.delete(h.key===null?m:h.key),a=o(h,a,m),u===null?l=h:u.sibling=h,u=h);return e&&d.forEach(function(e){return t(i,e)}),V&&Di(i,m),l}function y(a,s,c,l){if(c==null)throw Error(i(151));for(var u=null,d=null,m=s,h=s=0,_=null,v=c.next();m!==null&&!v.done;h++,v=c.next()){m.index>h?(_=m,m=null):_=m.sibling;var y=p(a,m,v.value,l);if(y===null){m===null&&(m=_);break}e&&m&&y.alternate===null&&t(a,m),s=o(y,s,h),d===null?u=y:d.sibling=y,d=y,m=_}if(v.done)return n(a,m),V&&Di(a,h),u;if(m===null){for(;!v.done;h++,v=c.next())v=f(a,v.value,l),v!==null&&(s=o(v,s,h),d===null?u=v:d.sibling=v,d=v);return V&&Di(a,h),u}for(m=r(m);!v.done;h++,v=c.next())v=g(m,a,h,v.value,l),v!==null&&(e&&v.alternate!==null&&m.delete(v.key===null?h:v.key),s=o(v,s,h),d===null?u=v:d.sibling=v,d=v);return e&&m.forEach(function(e){return t(a,e)}),V&&Di(a,h),u}function b(e,r,o,c){if(typeof o==`object`&&o&&o.type===_&&o.key===null&&(o=o.props.children),typeof o==`object`&&o){switch(o.$$typeof){case m:a:{for(var l=o.key;r!==null;){if(r.key===l){if(l=o.type,l===_){if(r.tag===7){n(e,r.sibling),c=a(r,o.props.children),c.return=e,e=c;break a}}else if(r.elementType===l||typeof l==`object`&&l&&l.$$typeof===O&&Ta(l)===r.type){n(e,r.sibling),c=a(r,o.props),Ma(c,o),c.return=e,e=c;break a}n(e,r);break}t(e,r),r=r.sibling}o.type===_?(c=fi(o.props.children,e.mode,c,o.key),c.return=e,e=c):(c=di(o.type,o.key,o.props,null,e.mode,c),Ma(c,o),c.return=e,e=c)}return s(e);case h:a:{for(l=o.key;r!==null;){if(r.key===l){if(r.tag===4&&r.stateNode.containerInfo===o.containerInfo&&r.stateNode.implementation===o.implementation){n(e,r.sibling),c=a(r,o.children||[]),c.return=e,e=c;break a}n(e,r);break}t(e,r),r=r.sibling}c=hi(o,e.mode,c),c.return=e,e=c}return s(e);case O:return o=Ta(o),b(e,r,o,c)}if(ae(o))return v(e,r,o,c);if(ne(o)){if(l=ne(o),typeof l!=`function`)throw Error(i(150));return o=l.call(o),y(e,r,o,c)}if(typeof o.then==`function`)return b(e,r,ja(o),c);if(o.$$typeof===C)return b(e,r,ea(e,o),c);Na(e,o)}return typeof o==`string`&&o!==``||typeof o==`number`||typeof o==`bigint`?(o=``+o,r!==null&&r.tag===6?(n(e,r.sibling),c=a(r,o),c.return=e,e=c):(n(e,r),c=pi(o,e.mode,c),c.return=e,e=c),s(e)):n(e,r)}return function(e,t,n,r){try{Aa=0;var i=b(e,t,n,r);return ka=null,i}catch(t){if(t===ya||t===xa)throw t;var a=si(29,t,null,e.mode);return a.lanes=r,a.return=e,a}}}var Fa=Pa(!0),Ia=Pa(!1),La=!1;function Ra(e){e.updateQueue={baseState:e.memoizedState,firstBaseUpdate:null,lastBaseUpdate:null,shared:{pending:null,lanes:0,hiddenCallbacks:null},callbacks:null}}function za(e,t){e=e.updateQueue,t.updateQueue===e&&(t.updateQueue={baseState:e.baseState,firstBaseUpdate:e.firstBaseUpdate,lastBaseUpdate:e.lastBaseUpdate,shared:e.shared,callbacks:null})}function Ba(e){return{lane:e,tag:0,payload:null,callback:null,next:null}}function Va(e,t,n){var r=e.updateQueue;if(r===null)return null;if(r=r.shared,K&2){var i=r.pending;return i===null?t.next=t:(t.next=i.next,i.next=t),r.pending=t,t=ii(e),ri(e,null,n),t}return ei(e,r,t,n),ii(e)}function Ha(e,t,n){if(t=t.updateQueue,t!==null&&(t=t.shared,n&4194048)){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,at(e,n)}}function Ua(e,t){var n=e.updateQueue,r=e.alternate;if(r!==null&&(r=r.updateQueue,n===r)){var i=null,a=null;if(n=n.firstBaseUpdate,n!==null){do{var o={lane:n.lane,tag:n.tag,payload:n.payload,callback:null,next:null};a===null?i=a=o:a=a.next=o,n=n.next}while(n!==null);a===null?i=a=t:a=a.next=t}else i=a=t;n={baseState:r.baseState,firstBaseUpdate:i,lastBaseUpdate:a,shared:r.shared,callbacks:r.callbacks},e.updateQueue=n}else e=n.lastBaseUpdate,e===null?n.firstBaseUpdate=t:e.next=t,n.lastBaseUpdate=t}var Wa=!1;function Ga(){if(Wa){var e=ua;if(e!==null)throw e}}function Ka(e,t,n,r){Wa=!1;var i=e.updateQueue;La=!1;var a=i.firstBaseUpdate,o=i.lastBaseUpdate,s=i.shared.pending;if(s!==null){i.shared.pending=null;var c=s,l=c.next;c.next=null,o===null?a=l:o.next=l,o=c;var u=e.alternate;u!==null&&(u=u.updateQueue,s=u.lastBaseUpdate,s!==o&&(s===null?u.firstBaseUpdate=l:s.next=l,u.lastBaseUpdate=c))}if(a!==null){var d=i.baseState;o=0,u=l=c=null,s=a;do{var p=s.lane&-536870913,m=p!==s.lane;if(m?(Y&p)===p:(r&p)===p){p!==0&&p===la&&(Wa=!0),u!==null&&(u=u.next={lane:0,tag:s.tag,payload:s.payload,callback:null,next:null});a:{var h=e,g=s;p=t;var _=n;switch(g.tag){case 1:if(h=g.payload,typeof h==`function`){d=h.call(_,d,p);break a}d=h;break a;case 3:h.flags=h.flags&-65537|128;case 0:if(h=g.payload,p=typeof h==`function`?h.call(_,d,p):h,p==null)break a;d=f({},d,p);break a;case 2:La=!0}}p=s.callback,p!==null&&(e.flags|=64,m&&(e.flags|=8192),m=i.callbacks,m===null?i.callbacks=[p]:m.push(p))}else m={lane:p,tag:s.tag,payload:s.payload,callback:s.callback,next:null},u===null?(l=u=m,c=d):u=u.next=m,o|=p;if(s=s.next,s===null){if(s=i.shared.pending,s===null)break;m=s,s=m.next,m.next=null,i.lastBaseUpdate=m,i.shared.pending=null}}while(1);u===null&&(c=d),i.baseState=c,i.firstBaseUpdate=l,i.lastBaseUpdate=u,a===null&&(i.shared.lanes=0),Gl|=o,e.lanes=o,e.memoizedState=d}}function qa(e,t){if(typeof e!=`function`)throw Error(i(191,e));e.call(t)}function Ja(e,t){var n=e.callbacks;if(n!==null)for(e.callbacks=null,e=0;e<n.length;e++)qa(n[e],t)}var Ya=le(null),Xa=le(0);function Za(e,t){e=Ul,M(Xa,e),M(Ya,t),Ul=e|t.baseLanes}function Qa(){M(Xa,Ul),M(Ya,Ya.current)}function $a(){Ul=Xa.current,ue(Ya),ue(Xa)}var eo=le(null),to=null;function no(e){var t=e.alternate;M(so,so.current&1),M(eo,e),to===null&&(t===null||Ya.current!==null||t.memoizedState!==null)&&(to=e)}function ro(e){M(so,so.current),M(eo,e),to===null&&(to=e)}function io(e){e.tag===22?(M(so,so.current),M(eo,e),to===null&&(to=e)):ao(e)}function ao(){M(so,so.current),M(eo,eo.current)}function oo(e){ue(eo),to===e&&(to=null),ue(so)}var so=le(0);function co(e){for(var t=e;t!==null;){if(t.tag===13){var n=t.memoizedState;if(n!==null&&(n=n.dehydrated,n===null||af(n)||of(n)))return t}else if(t.tag===19&&(t.memoizedProps.revealOrder===`forwards`||t.memoizedProps.revealOrder===`backwards`||t.memoizedProps.revealOrder===`unstable_legacy-backwards`||t.memoizedProps.revealOrder===`together`)){if(t.flags&128)return t}else if(t.child!==null){t.child.return=t,t=t.child;continue}if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return null;t=t.return}t.sibling.return=t.return,t=t.sibling}return null}var lo=0,U=null,W=null,uo=null,fo=!1,po=!1,mo=!1,ho=0,go=0,_o=null,vo=0;function yo(){throw Error(i(321))}function bo(e,t){if(t===null)return!1;for(var n=0;n<t.length&&n<e.length;n++)if(!Cr(e[n],t[n]))return!1;return!0}function xo(e,t,n,r,i,a){return lo=a,U=t,t.memoizedState=null,t.updateQueue=null,t.lanes=0,A.H=e===null||e.memoizedState===null?Rs:zs,mo=!1,a=n(r,i),mo=!1,po&&(a=Co(t,n,r,i)),So(e),a}function So(e){A.H=Ls;var t=W!==null&&W.next!==null;if(lo=0,uo=W=U=null,fo=!1,go=0,_o=null,t)throw Error(i(300));e===null||nc||(e=e.dependencies,e!==null&&Zi(e)&&(nc=!0))}function Co(e,t,n,r){U=e;var a=0;do{if(po&&(_o=null),go=0,po=!1,25<=a)throw Error(i(301));if(a+=1,uo=W=null,e.updateQueue!=null){var o=e.updateQueue;o.lastEffect=null,o.events=null,o.stores=null,o.memoCache!=null&&(o.memoCache.index=0)}A.H=Bs,o=t(n,r)}while(po);return o}function wo(){var e=A.H,t=e.useState()[0];return t=typeof t.then==`function`?jo(t):t,e=e.useState()[0],(W===null?null:W.memoizedState)!==e&&(U.flags|=1024),t}function To(){var e=ho!==0;return ho=0,e}function Eo(e,t,n){t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~n}function Do(e){if(fo){for(e=e.memoizedState;e!==null;){var t=e.queue;t!==null&&(t.pending=null),e=e.next}fo=!1}lo=0,uo=W=U=null,po=!1,go=ho=0,_o=null}function Oo(){var e={memoizedState:null,baseState:null,baseQueue:null,queue:null,next:null};return uo===null?U.memoizedState=uo=e:uo=uo.next=e,uo}function ko(){if(W===null){var e=U.alternate;e=e===null?null:e.memoizedState}else e=W.next;var t=uo===null?U.memoizedState:uo.next;if(t!==null)uo=t,W=e;else{if(e===null)throw U.alternate===null?Error(i(467)):Error(i(310));W=e,e={memoizedState:W.memoizedState,baseState:W.baseState,baseQueue:W.baseQueue,queue:W.queue,next:null},uo===null?U.memoizedState=uo=e:uo=uo.next=e}return uo}function Ao(){return{lastEffect:null,events:null,stores:null,memoCache:null}}function jo(e){var t=go;return go+=1,_o===null&&(_o=[]),e=wa(_o,e,t),t=U,(uo===null?t.memoizedState:uo.next)===null&&(t=t.alternate,A.H=t===null||t.memoizedState===null?Rs:zs),e}function Mo(e){if(typeof e==`object`&&e){if(typeof e.then==`function`)return jo(e);if(e.$$typeof===C)return $i(e)}throw Error(i(438,String(e)))}function No(e){var t=null,n=U.updateQueue;if(n!==null&&(t=n.memoCache),t==null){var r=U.alternate;r!==null&&(r=r.updateQueue,r!==null&&(r=r.memoCache,r!=null&&(t={data:r.data.map(function(e){return e.slice()}),index:0})))}if(t??={data:[],index:0},n===null&&(n=Ao(),U.updateQueue=n),n.memoCache=t,n=t.data[t.index],n===void 0)for(n=t.data[t.index]=Array(e),r=0;r<e;r++)n[r]=ee;return t.index++,n}function Po(e,t){return typeof t==`function`?t(e):t}function Fo(e){return Io(ko(),W,e)}function Io(e,t,n){var r=e.queue;if(r===null)throw Error(i(311));r.lastRenderedReducer=n;var a=e.baseQueue,o=r.pending;if(o!==null){if(a!==null){var s=a.next;a.next=o.next,o.next=s}t.baseQueue=a=o,r.pending=null}if(o=e.baseState,a===null)e.memoizedState=o;else{t=a.next;var c=s=null,l=null,u=t,d=!1;do{var f=u.lane&-536870913;if(f===u.lane?(lo&f)===f:(Y&f)===f){var p=u.revertLane;if(p===0)l!==null&&(l=l.next={lane:0,revertLane:0,gesture:null,action:u.action,hasEagerState:u.hasEagerState,eagerState:u.eagerState,next:null}),f===la&&(d=!0);else if((lo&p)===p){u=u.next,p===la&&(d=!0);continue}else f={lane:0,revertLane:u.revertLane,gesture:null,action:u.action,hasEagerState:u.hasEagerState,eagerState:u.eagerState,next:null},l===null?(c=l=f,s=o):l=l.next=f,U.lanes|=p,Gl|=p;f=u.action,mo&&n(o,f),o=u.hasEagerState?u.eagerState:n(o,f)}else p={lane:f,revertLane:u.revertLane,gesture:u.gesture,action:u.action,hasEagerState:u.hasEagerState,eagerState:u.eagerState,next:null},l===null?(c=l=p,s=o):l=l.next=p,U.lanes|=f,Gl|=f;u=u.next}while(u!==null&&u!==t);if(l===null?s=o:l.next=c,!Cr(o,e.memoizedState)&&(nc=!0,d&&(n=ua,n!==null)))throw n;e.memoizedState=o,e.baseState=s,e.baseQueue=l,r.lastRenderedState=o}return a===null&&(r.lanes=0),[e.memoizedState,r.dispatch]}function Lo(e){var t=ko(),n=t.queue;if(n===null)throw Error(i(311));n.lastRenderedReducer=e;var r=n.dispatch,a=n.pending,o=t.memoizedState;if(a!==null){n.pending=null;var s=a=a.next;do o=e(o,s.action),s=s.next;while(s!==a);Cr(o,t.memoizedState)||(nc=!0),t.memoizedState=o,t.baseQueue===null&&(t.baseState=o),n.lastRenderedState=o}return[o,r]}function Ro(e,t,n){var r=U,a=ko(),o=V;if(o){if(n===void 0)throw Error(i(407));n=n()}else n=t();var s=!Cr((W||a).memoizedState,n);if(s&&(a.memoizedState=n,nc=!0),a=a.queue,ls(Vo.bind(null,r,a,e),[e]),a.getSnapshot!==t||s||uo!==null&&uo.memoizedState.tag&1){if(r.flags|=2048,is(9,{destroy:void 0},Bo.bind(null,r,a,n,t),null),q===null)throw Error(i(349));o||lo&127||zo(r,t,n)}return n}function zo(e,t,n){e.flags|=16384,e={getSnapshot:t,value:n},t=U.updateQueue,t===null?(t=Ao(),U.updateQueue=t,t.stores=[e]):(n=t.stores,n===null?t.stores=[e]:n.push(e))}function Bo(e,t,n,r){t.value=n,t.getSnapshot=r,Ho(t)&&Uo(e)}function Vo(e,t,n){return n(function(){Ho(t)&&Uo(e)})}function Ho(e){var t=e.getSnapshot;e=e.value;try{var n=t();return!Cr(e,n)}catch{return!0}}function Uo(e){var t=ni(e,2);t!==null&&hu(t,e,2)}function Wo(e){var t=Oo();if(typeof e==`function`){var n=e;if(e=n(),mo){He(!0);try{n()}finally{He(!1)}}}return t.memoizedState=t.baseState=e,t.queue={pending:null,lanes:0,dispatch:null,lastRenderedReducer:Po,lastRenderedState:e},t}function Go(e,t,n,r){return e.baseState=n,Io(e,W,typeof r==`function`?r:Po)}function Ko(e,t,n,r,a){if(Ps(e))throw Error(i(485));if(e=t.action,e!==null){var o={payload:a,action:e,next:null,isTransition:!0,status:`pending`,value:null,reason:null,listeners:[],then:function(e){o.listeners.push(e)}};A.T===null?o.isTransition=!1:n(!0),r(o),n=t.pending,n===null?(o.next=t.pending=o,qo(t,o)):(o.next=n.next,t.pending=n.next=o)}}function qo(e,t){var n=t.action,r=t.payload,i=e.state;if(t.isTransition){var a=A.T,o={};A.T=o;try{var s=n(i,r),c=A.S;c!==null&&c(o,s),Jo(e,t,s)}catch(n){Xo(e,t,n)}finally{a!==null&&o.types!==null&&(a.types=o.types),A.T=a}}else try{a=n(i,r),Jo(e,t,a)}catch(n){Xo(e,t,n)}}function Jo(e,t,n){typeof n==`object`&&n&&typeof n.then==`function`?n.then(function(n){Yo(e,t,n)},function(n){return Xo(e,t,n)}):Yo(e,t,n)}function Yo(e,t,n){t.status=`fulfilled`,t.value=n,Zo(t),e.state=n,t=e.pending,t!==null&&(n=t.next,n===t?e.pending=null:(n=n.next,t.next=n,qo(e,n)))}function Xo(e,t,n){var r=e.pending;if(e.pending=null,r!==null){r=r.next;do t.status=`rejected`,t.reason=n,Zo(t),t=t.next;while(t!==r)}e.action=null}function Zo(e){e=e.listeners;for(var t=0;t<e.length;t++)(0,e[t])()}function Qo(e,t){return t}function $o(e,t){if(V){var n=q.formState;if(n!==null){a:{var r=U;if(V){if(B){b:{for(var i=B,a=Pi;i.nodeType!==8;)if(!a||(i=cf(i.nextSibling),i===null)){i=null;break b}a=i.data,i=a===`F!`||a===`F`?i:null}if(i){B=cf(i.nextSibling),r=i.data===`F!`;break a}}Ii(r)}r=!1}r&&(t=n[0])}}return n=Oo(),n.memoizedState=n.baseState=t,r={pending:null,lanes:0,dispatch:null,lastRenderedReducer:Qo,lastRenderedState:t},n.queue=r,n=js.bind(null,U,r),r.dispatch=n,r=Wo(!1),a=Ns.bind(null,U,!1,r.queue),r=Oo(),i={state:t,dispatch:null,action:e,pending:null},r.queue=i,n=Ko.bind(null,U,i,a,n),i.dispatch=n,r.memoizedState=e,[t,n,!1]}function es(e){return ts(ko(),W,e)}function ts(e,t,n){if(t=Io(e,t,Qo)[0],e=Fo(Po)[0],typeof t==`object`&&t&&typeof t.then==`function`)try{var r=jo(t)}catch(e){throw e===ya?xa:e}else r=t;t=ko();var i=t.queue,a=i.dispatch;return n!==t.memoizedState&&(U.flags|=2048,is(9,{destroy:void 0},ns.bind(null,i,n),null)),[r,a,e]}function ns(e,t){e.action=t}function rs(e){var t=ko(),n=W;if(n!==null)return ts(t,n,e);ko(),t=t.memoizedState,n=ko();var r=n.queue.dispatch;return n.memoizedState=e,[t,r,!1]}function is(e,t,n,r){return e={tag:e,create:n,deps:r,inst:t,next:null},t=U.updateQueue,t===null&&(t=Ao(),U.updateQueue=t),n=t.lastEffect,n===null?t.lastEffect=e.next=e:(r=n.next,n.next=e,e.next=r,t.lastEffect=e),e}function as(){return ko().memoizedState}function os(e,t,n,r){var i=Oo();U.flags|=e,i.memoizedState=is(1|t,{destroy:void 0},n,r===void 0?null:r)}function ss(e,t,n,r){var i=ko();r=r===void 0?null:r;var a=i.memoizedState.inst;W!==null&&r!==null&&bo(r,W.memoizedState.deps)?i.memoizedState=is(t,a,n,r):(U.flags|=e,i.memoizedState=is(1|t,a,n,r))}function cs(e,t){os(8390656,8,e,t)}function ls(e,t){ss(2048,8,e,t)}function us(e){U.flags|=4;var t=U.updateQueue;if(t===null)t=Ao(),U.updateQueue=t,t.events=[e];else{var n=t.events;n===null?t.events=[e]:n.push(e)}}function ds(e){var t=ko().memoizedState;return us({ref:t,nextImpl:e}),function(){if(K&2)throw Error(i(440));return t.impl.apply(void 0,arguments)}}function fs(e,t){return ss(4,2,e,t)}function ps(e,t){return ss(4,4,e,t)}function ms(e,t){if(typeof t==`function`){e=e();var n=t(e);return function(){typeof n==`function`?n():t(null)}}if(t!=null)return e=e(),t.current=e,function(){t.current=null}}function hs(e,t,n){n=n==null?null:n.concat([e]),ss(4,4,ms.bind(null,t,e),n)}function gs(){}function _s(e,t){var n=ko();t=t===void 0?null:t;var r=n.memoizedState;return t!==null&&bo(t,r[1])?r[0]:(n.memoizedState=[e,t],e)}function vs(e,t){var n=ko();t=t===void 0?null:t;var r=n.memoizedState;if(t!==null&&bo(t,r[1]))return r[0];if(r=e(),mo){He(!0);try{e()}finally{He(!1)}}return n.memoizedState=[r,t],r}function ys(e,t,n){return n===void 0||lo&1073741824&&!(Y&261930)?e.memoizedState=t:(e.memoizedState=n,e=mu(),U.lanes|=e,Gl|=e,n)}function bs(e,t,n,r){return Cr(n,t)?n:Ya.current===null?!(lo&42)||lo&1073741824&&!(Y&261930)?(nc=!0,e.memoizedState=n):(e=mu(),U.lanes|=e,Gl|=e,t):(e=ys(e,n,r),Cr(e,t)||(nc=!0),e)}function xs(e,t,n,r,i){var a=j.p;j.p=a!==0&&8>a?a:8;var o=A.T,s={};A.T=s,Ns(e,!1,t,n);try{var c=i(),l=A.S;l!==null&&l(s,c),typeof c==`object`&&c&&typeof c.then==`function`?Ms(e,t,pa(c,r),pu(e)):Ms(e,t,r,pu(e))}catch(n){Ms(e,t,{then:function(){},status:`rejected`,reason:n},pu())}finally{j.p=a,o!==null&&s.types!==null&&(o.types=s.types),A.T=o}}function Ss(){}function Cs(e,t,n,r){if(e.tag!==5)throw Error(i(476));var a=ws(e).queue;xs(e,a,t,oe,n===null?Ss:function(){return Ts(e),n(r)})}function ws(e){var t=e.memoizedState;if(t!==null)return t;t={memoizedState:oe,baseState:oe,baseQueue:null,queue:{pending:null,lanes:0,dispatch:null,lastRenderedReducer:Po,lastRenderedState:oe},next:null};var n={};return t.next={memoizedState:n,baseState:n,baseQueue:null,queue:{pending:null,lanes:0,dispatch:null,lastRenderedReducer:Po,lastRenderedState:n},next:null},e.memoizedState=t,e=e.alternate,e!==null&&(e.memoizedState=t),t}function Ts(e){var t=ws(e);t.next===null&&(t=e.alternate.memoizedState),Ms(e,t.next.queue,{},pu())}function Es(){return $i(Qf)}function Ds(){return ko().memoizedState}function Os(){return ko().memoizedState}function ks(e){for(var t=e.return;t!==null;){switch(t.tag){case 24:case 3:var n=pu();e=Ba(n);var r=Va(t,e,n);r!==null&&(hu(r,t,n),Ha(r,t,n)),t={cache:aa()},e.payload=t;return}t=t.return}}function As(e,t,n){var r=pu();n={lane:r,revertLane:0,gesture:null,action:n,hasEagerState:!1,eagerState:null,next:null},Ps(e)?Fs(t,n):(n=ti(e,t,n,r),n!==null&&(hu(n,e,r),Is(n,t,r)))}function js(e,t,n){Ms(e,t,n,pu())}function Ms(e,t,n,r){var i={lane:r,revertLane:0,gesture:null,action:n,hasEagerState:!1,eagerState:null,next:null};if(Ps(e))Fs(t,i);else{var a=e.alternate;if(e.lanes===0&&(a===null||a.lanes===0)&&(a=t.lastRenderedReducer,a!==null))try{var o=t.lastRenderedState,s=a(o,n);if(i.hasEagerState=!0,i.eagerState=s,Cr(s,o))return ei(e,t,i,0),q===null&&$r(),!1}catch{}if(n=ti(e,t,i,r),n!==null)return hu(n,e,r),Is(n,t,r),!0}return!1}function Ns(e,t,n,r){if(r={lane:2,revertLane:dd(),gesture:null,action:r,hasEagerState:!1,eagerState:null,next:null},Ps(e)){if(t)throw Error(i(479))}else t=ti(e,n,r,2),t!==null&&hu(t,e,2)}function Ps(e){var t=e.alternate;return e===U||t!==null&&t===U}function Fs(e,t){po=fo=!0;var n=e.pending;n===null?t.next=t:(t.next=n.next,n.next=t),e.pending=t}function Is(e,t,n){if(n&4194048){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,at(e,n)}}var Ls={readContext:$i,use:Mo,useCallback:yo,useContext:yo,useEffect:yo,useImperativeHandle:yo,useLayoutEffect:yo,useInsertionEffect:yo,useMemo:yo,useReducer:yo,useRef:yo,useState:yo,useDebugValue:yo,useDeferredValue:yo,useTransition:yo,useSyncExternalStore:yo,useId:yo,useHostTransitionStatus:yo,useFormState:yo,useActionState:yo,useOptimistic:yo,useMemoCache:yo,useCacheRefresh:yo};Ls.useEffectEvent=yo;var Rs={readContext:$i,use:Mo,useCallback:function(e,t){return Oo().memoizedState=[e,t===void 0?null:t],e},useContext:$i,useEffect:cs,useImperativeHandle:function(e,t,n){n=n==null?null:n.concat([e]),os(4194308,4,ms.bind(null,t,e),n)},useLayoutEffect:function(e,t){return os(4194308,4,e,t)},useInsertionEffect:function(e,t){os(4,2,e,t)},useMemo:function(e,t){var n=Oo();t=t===void 0?null:t;var r=e();if(mo){He(!0);try{e()}finally{He(!1)}}return n.memoizedState=[r,t],r},useReducer:function(e,t,n){var r=Oo();if(n!==void 0){var i=n(t);if(mo){He(!0);try{n(t)}finally{He(!1)}}}else i=t;return r.memoizedState=r.baseState=i,e={pending:null,lanes:0,dispatch:null,lastRenderedReducer:e,lastRenderedState:i},r.queue=e,e=e.dispatch=As.bind(null,U,e),[r.memoizedState,e]},useRef:function(e){var t=Oo();return e={current:e},t.memoizedState=e},useState:function(e){e=Wo(e);var t=e.queue,n=js.bind(null,U,t);return t.dispatch=n,[e.memoizedState,n]},useDebugValue:gs,useDeferredValue:function(e,t){return ys(Oo(),e,t)},useTransition:function(){var e=Wo(!1);return e=xs.bind(null,U,e.queue,!0,!1),Oo().memoizedState=e,[!1,e]},useSyncExternalStore:function(e,t,n){var r=U,a=Oo();if(V){if(n===void 0)throw Error(i(407));n=n()}else{if(n=t(),q===null)throw Error(i(349));Y&127||zo(r,t,n)}a.memoizedState=n;var o={value:n,getSnapshot:t};return a.queue=o,cs(Vo.bind(null,r,o,e),[e]),r.flags|=2048,is(9,{destroy:void 0},Bo.bind(null,r,o,n,t),null),n},useId:function(){var e=Oo(),t=q.identifierPrefix;if(V){var n=Ei,r=Ti;n=(r&~(1<<32-Ue(r)-1)).toString(32)+n,t=`_`+t+`R_`+n,n=ho++,0<n&&(t+=`H`+n.toString(32)),t+=`_`}else n=vo++,t=`_`+t+`r_`+n.toString(32)+`_`;return e.memoizedState=t},useHostTransitionStatus:Es,useFormState:$o,useActionState:$o,useOptimistic:function(e){var t=Oo();t.memoizedState=t.baseState=e;var n={pending:null,lanes:0,dispatch:null,lastRenderedReducer:null,lastRenderedState:null};return t.queue=n,t=Ns.bind(null,U,!0,n),n.dispatch=t,[e,t]},useMemoCache:No,useCacheRefresh:function(){return Oo().memoizedState=ks.bind(null,U)},useEffectEvent:function(e){var t=Oo(),n={impl:e};return t.memoizedState=n,function(){if(K&2)throw Error(i(440));return n.impl.apply(void 0,arguments)}}},zs={readContext:$i,use:Mo,useCallback:_s,useContext:$i,useEffect:ls,useImperativeHandle:hs,useInsertionEffect:fs,useLayoutEffect:ps,useMemo:vs,useReducer:Fo,useRef:as,useState:function(){return Fo(Po)},useDebugValue:gs,useDeferredValue:function(e,t){return bs(ko(),W.memoizedState,e,t)},useTransition:function(){var e=Fo(Po)[0],t=ko().memoizedState;return[typeof e==`boolean`?e:jo(e),t]},useSyncExternalStore:Ro,useId:Ds,useHostTransitionStatus:Es,useFormState:es,useActionState:es,useOptimistic:function(e,t){return Go(ko(),W,e,t)},useMemoCache:No,useCacheRefresh:Os};zs.useEffectEvent=ds;var Bs={readContext:$i,use:Mo,useCallback:_s,useContext:$i,useEffect:ls,useImperativeHandle:hs,useInsertionEffect:fs,useLayoutEffect:ps,useMemo:vs,useReducer:Lo,useRef:as,useState:function(){return Lo(Po)},useDebugValue:gs,useDeferredValue:function(e,t){var n=ko();return W===null?ys(n,e,t):bs(n,W.memoizedState,e,t)},useTransition:function(){var e=Lo(Po)[0],t=ko().memoizedState;return[typeof e==`boolean`?e:jo(e),t]},useSyncExternalStore:Ro,useId:Ds,useHostTransitionStatus:Es,useFormState:rs,useActionState:rs,useOptimistic:function(e,t){var n=ko();return W===null?(n.baseState=e,[e,n.queue.dispatch]):Go(n,W,e,t)},useMemoCache:No,useCacheRefresh:Os};Bs.useEffectEvent=ds;function Vs(e,t,n,r){t=e.memoizedState,n=n(r,t),n=n==null?t:f({},t,n),e.memoizedState=n,e.lanes===0&&(e.updateQueue.baseState=n)}var Hs={enqueueSetState:function(e,t,n){e=e._reactInternals;var r=pu(),i=Ba(r);i.payload=t,n!=null&&(i.callback=n),t=Va(e,i,r),t!==null&&(hu(t,e,r),Ha(t,e,r))},enqueueReplaceState:function(e,t,n){e=e._reactInternals;var r=pu(),i=Ba(r);i.tag=1,i.payload=t,n!=null&&(i.callback=n),t=Va(e,i,r),t!==null&&(hu(t,e,r),Ha(t,e,r))},enqueueForceUpdate:function(e,t){e=e._reactInternals;var n=pu(),r=Ba(n);r.tag=2,t!=null&&(r.callback=t),t=Va(e,r,n),t!==null&&(hu(t,e,n),Ha(t,e,n))}};function Us(e,t,n,r,i,a,o){return e=e.stateNode,typeof e.shouldComponentUpdate==`function`?e.shouldComponentUpdate(r,a,o):t.prototype&&t.prototype.isPureReactComponent?!wr(n,r)||!wr(i,a):!0}function Ws(e,t,n,r){e=t.state,typeof t.componentWillReceiveProps==`function`&&t.componentWillReceiveProps(n,r),typeof t.UNSAFE_componentWillReceiveProps==`function`&&t.UNSAFE_componentWillReceiveProps(n,r),t.state!==e&&Hs.enqueueReplaceState(t,t.state,null)}function Gs(e,t){var n=t;if(`ref`in t)for(var r in n={},t)r!==`ref`&&(n[r]=t[r]);if(e=e.defaultProps)for(var i in n===t&&(n=f({},n)),e)n[i]===void 0&&(n[i]=e[i]);return n}function Ks(e){Yr(e)}function qs(e){console.error(e)}function Js(e){Yr(e)}function Ys(e,t){try{var n=e.onUncaughtError;n(t.value,{componentStack:t.stack})}catch(e){setTimeout(function(){throw e})}}function Xs(e,t,n){try{var r=e.onCaughtError;r(n.value,{componentStack:n.stack,errorBoundary:t.tag===1?t.stateNode:null})}catch(e){setTimeout(function(){throw e})}}function Zs(e,t,n){return n=Ba(n),n.tag=3,n.payload={element:null},n.callback=function(){Ys(e,t)},n}function Qs(e){return e=Ba(e),e.tag=3,e}function $s(e,t,n,r){var i=n.type.getDerivedStateFromError;if(typeof i==`function`){var a=r.value;e.payload=function(){return i(a)},e.callback=function(){Xs(t,n,r)}}var o=n.stateNode;o!==null&&typeof o.componentDidCatch==`function`&&(e.callback=function(){Xs(t,n,r),typeof i!=`function`&&(ru===null?ru=/* @__PURE__ */ new Set([this]):ru.add(this));var e=r.stack;this.componentDidCatch(r.value,{componentStack:e===null?``:e})})}function ec(e,t,n,r,a){if(n.flags|=32768,typeof r==`object`&&r&&typeof r.then==`function`){if(t=n.alternate,t!==null&&Xi(t,n,a,!0),n=eo.current,n!==null){switch(n.tag){case 31:case 13:return to===null?Du():n.alternate===null&&Wl===0&&(Wl=3),n.flags&=-257,n.flags|=65536,n.lanes=a,r===Sa?n.flags|=16384:(t=n.updateQueue,t===null?n.updateQueue=/* @__PURE__ */ new Set([r]):t.add(r),Gu(e,r,a)),!1;case 22:return n.flags|=65536,r===Sa?n.flags|=16384:(t=n.updateQueue,t===null?(t={transitions:null,markerInstances:null,retryQueue:/* @__PURE__ */ new Set([r])},n.updateQueue=t):(n=t.retryQueue,n===null?t.retryQueue=/* @__PURE__ */ new Set([r]):n.add(r)),Gu(e,r,a)),!1}throw Error(i(435,n.tag))}return Gu(e,r,a),Du(),!1}if(V)return t=eo.current,t===null?(r!==Fi&&(t=Error(i(423),{cause:r}),Hi(_i(t,n))),e=e.current.alternate,e.flags|=65536,a&=-a,e.lanes|=a,r=_i(r,n),a=Zs(e.stateNode,r,a),Ua(e,a),Wl!==4&&(Wl=2)):(!(t.flags&65536)&&(t.flags|=256),t.flags|=65536,t.lanes=a,r!==Fi&&(e=Error(i(422),{cause:r}),Hi(_i(e,n)))),!1;var o=Error(i(520),{cause:r});if(o=_i(o,n),Xl===null?Xl=[o]:Xl.push(o),Wl!==4&&(Wl=2),t===null)return!0;r=_i(r,n),n=t;do{switch(n.tag){case 3:return n.flags|=65536,e=a&-a,n.lanes|=e,e=Zs(n.stateNode,r,e),Ua(n,e),!1;case 1:if(t=n.type,o=n.stateNode,!(n.flags&128)&&(typeof t.getDerivedStateFromError==`function`||o!==null&&typeof o.componentDidCatch==`function`&&(ru===null||!ru.has(o))))return n.flags|=65536,a&=-a,n.lanes|=a,a=Qs(a),$s(a,e,n,r),Ua(n,a),!1}n=n.return}while(n!==null);return!1}var tc=Error(i(461)),nc=!1;function rc(e,t,n,r){t.child=e===null?Ia(t,null,n,r):Fa(t,e.child,n,r)}function ic(e,t,n,r,i){n=n.render;var a=t.ref;if(`ref`in r){var o={};for(var s in r)s!==`ref`&&(o[s]=r[s])}else o=r;return Qi(t),r=xo(e,t,n,o,a,i),s=To(),e!==null&&!nc?(Eo(e,t,i),Oc(e,t,i)):(V&&s&&ki(t),t.flags|=1,rc(e,t,r,i),t.child)}function ac(e,t,n,r,i){if(e===null){var a=n.type;return typeof a==`function`&&!ci(a)&&a.defaultProps===void 0&&n.compare===null?(t.tag=15,t.type=a,oc(e,t,a,r,i)):(e=di(n.type,null,r,t,t.mode,i),e.ref=t.ref,e.return=t,t.child=e)}if(a=e.child,!kc(e,i)){var o=a.memoizedProps;if(n=n.compare,n=n===null?wr:n,n(o,r)&&e.ref===t.ref)return Oc(e,t,i)}return t.flags|=1,e=li(a,r),e.ref=t.ref,e.return=t,t.child=e}function oc(e,t,n,r,i){if(e!==null){var a=e.memoizedProps;if(wr(a,r)&&e.ref===t.ref){if(nc=!1,t.pendingProps=r=a,kc(e,i))e.flags&131072&&(nc=!0);else return t.lanes=e.lanes,Oc(e,t,i)}}return mc(e,t,n,r,i)}function sc(e,t,n,r){var i=r.children,a=e===null?null:e.memoizedState;if(e===null&&t.stateNode===null&&(t.stateNode={_visibility:1,_pendingMarkers:null,_retryCache:null,_transitions:null}),r.mode===`hidden`){if(t.flags&128){if(a=a===null?n:a.baseLanes|n,e!==null){for(r=t.child=e.child,i=0;r!==null;)i=i|r.lanes|r.childLanes,r=r.sibling;r=i&~a}else r=0,t.child=null;return lc(e,t,a,n,r)}if(n&536870912)t.memoizedState={baseLanes:0,cachePool:null},e!==null&&_a(t,a===null?null:a.cachePool),a===null?Qa():Za(t,a),io(t);else return r=t.lanes=536870912,lc(e,t,a===null?n:a.baseLanes|n,n,r)}else a===null?(e!==null&&_a(t,null),Qa(),ao(t)):(_a(t,a.cachePool),Za(t,a),ao(t),t.memoizedState=null);return rc(e,t,i,n),t.child}function cc(e,t){return e!==null&&e.tag===22||t.stateNode!==null||(t.stateNode={_visibility:1,_pendingMarkers:null,_retryCache:null,_transitions:null}),t.sibling}function lc(e,t,n,r,i){var a=ga();return a=a===null?null:{parent:H._currentValue,pool:a},t.memoizedState={baseLanes:n,cachePool:a},e!==null&&_a(t,null),Qa(),io(t),e!==null&&Xi(e,t,r,!0),t.childLanes=i,null}function uc(e,t){return t=Cc({mode:t.mode,children:t.children},e.mode),t.ref=e.ref,e.child=t,t.return=e,t}function dc(e,t,n){return Fa(t,e.child,null,n),e=uc(t,t.pendingProps),e.flags|=2,oo(t),t.memoizedState=null,e}function fc(e,t,n){var r=t.pendingProps,a=!!(t.flags&128);if(t.flags&=-129,e===null){if(V){if(r.mode===`hidden`)return e=uc(t,r),t.lanes=536870912,cc(null,e);if(ro(t),(e=B)?(e=rf(e,Pi),e=e!==null&&e.data===`&`?e:null,e!==null&&(t.memoizedState={dehydrated:e,treeContext:wi===null?null:{id:Ti,overflow:Ei},retryLane:536870912,hydrationErrors:null},n=mi(e),n.return=t,t.child=n,Mi=t,B=null)):e=null,e===null)throw Ii(t);return t.lanes=536870912,null}return uc(t,r)}var o=e.memoizedState;if(o!==null){var s=o.dehydrated;if(ro(t),a){if(t.flags&256)t.flags&=-257,t=dc(e,t,n);else if(t.memoizedState!==null)t.child=e.child,t.flags|=128,t=null;else throw Error(i(558))}else if(nc||Xi(e,t,n,!1),a=(n&e.childLanes)!==0,nc||a){if(r=q,r!==null&&(s=ot(r,n),s!==0&&s!==o.retryLane))throw o.retryLane=s,ni(e,s),hu(r,e,s),tc;Du(),t=dc(e,t,n)}else e=o.treeContext,B=cf(s.nextSibling),Mi=t,V=!0,Ni=null,Pi=!1,e!==null&&ji(t,e),t=uc(t,r),t.flags|=4096;return t}return e=li(e.child,{mode:r.mode,children:r.children}),e.ref=t.ref,t.child=e,e.return=t,e}function pc(e,t){var n=t.ref;if(n===null)e!==null&&e.ref!==null&&(t.flags|=4194816);else{if(typeof n!=`function`&&typeof n!=`object`)throw Error(i(284));(e===null||e.ref!==n)&&(t.flags|=4194816)}}function mc(e,t,n,r,i){return Qi(t),n=xo(e,t,n,r,void 0,i),r=To(),e!==null&&!nc?(Eo(e,t,i),Oc(e,t,i)):(V&&r&&ki(t),t.flags|=1,rc(e,t,n,i),t.child)}function hc(e,t,n,r,i,a){return Qi(t),t.updateQueue=null,n=Co(t,r,n,i),So(e),r=To(),e!==null&&!nc?(Eo(e,t,a),Oc(e,t,a)):(V&&r&&ki(t),t.flags|=1,rc(e,t,n,a),t.child)}function gc(e,t,n,r,i){if(Qi(t),t.stateNode===null){var a=ai,o=n.contextType;typeof o==`object`&&o&&(a=$i(o)),a=new n(r,a),t.memoizedState=a.state!==null&&a.state!==void 0?a.state:null,a.updater=Hs,t.stateNode=a,a._reactInternals=t,a=t.stateNode,a.props=r,a.state=t.memoizedState,a.refs={},Ra(t),o=n.contextType,a.context=typeof o==`object`&&o?$i(o):ai,a.state=t.memoizedState,o=n.getDerivedStateFromProps,typeof o==`function`&&(Vs(t,n,o,r),a.state=t.memoizedState),typeof n.getDerivedStateFromProps==`function`||typeof a.getSnapshotBeforeUpdate==`function`||typeof a.UNSAFE_componentWillMount!=`function`&&typeof a.componentWillMount!=`function`||(o=a.state,typeof a.componentWillMount==`function`&&a.componentWillMount(),typeof a.UNSAFE_componentWillMount==`function`&&a.UNSAFE_componentWillMount(),o!==a.state&&Hs.enqueueReplaceState(a,a.state,null),Ka(t,r,a,i),Ga(),a.state=t.memoizedState),typeof a.componentDidMount==`function`&&(t.flags|=4194308),r=!0}else if(e===null){a=t.stateNode;var s=t.memoizedProps,c=Gs(n,s);a.props=c;var l=a.context,u=n.contextType;o=ai,typeof u==`object`&&u&&(o=$i(u));var d=n.getDerivedStateFromProps;u=typeof d==`function`||typeof a.getSnapshotBeforeUpdate==`function`,s=t.pendingProps!==s,u||typeof a.UNSAFE_componentWillReceiveProps!=`function`&&typeof a.componentWillReceiveProps!=`function`||(s||l!==o)&&Ws(t,a,r,o),La=!1;var f=t.memoizedState;a.state=f,Ka(t,r,a,i),Ga(),l=t.memoizedState,s||f!==l||La?(typeof d==`function`&&(Vs(t,n,d,r),l=t.memoizedState),(c=La||Us(t,n,c,r,f,l,o))?(u||typeof a.UNSAFE_componentWillMount!=`function`&&typeof a.componentWillMount!=`function`||(typeof a.componentWillMount==`function`&&a.componentWillMount(),typeof a.UNSAFE_componentWillMount==`function`&&a.UNSAFE_componentWillMount()),typeof a.componentDidMount==`function`&&(t.flags|=4194308)):(typeof a.componentDidMount==`function`&&(t.flags|=4194308),t.memoizedProps=r,t.memoizedState=l),a.props=r,a.state=l,a.context=o,r=c):(typeof a.componentDidMount==`function`&&(t.flags|=4194308),r=!1)}else{a=t.stateNode,za(e,t),o=t.memoizedProps,u=Gs(n,o),a.props=u,d=t.pendingProps,f=a.context,l=n.contextType,c=ai,typeof l==`object`&&l&&(c=$i(l)),s=n.getDerivedStateFromProps,(l=typeof s==`function`||typeof a.getSnapshotBeforeUpdate==`function`)||typeof a.UNSAFE_componentWillReceiveProps!=`function`&&typeof a.componentWillReceiveProps!=`function`||(o!==d||f!==c)&&Ws(t,a,r,c),La=!1,f=t.memoizedState,a.state=f,Ka(t,r,a,i),Ga();var p=t.memoizedState;o!==d||f!==p||La||e!==null&&e.dependencies!==null&&Zi(e.dependencies)?(typeof s==`function`&&(Vs(t,n,s,r),p=t.memoizedState),(u=La||Us(t,n,u,r,f,p,c)||e!==null&&e.dependencies!==null&&Zi(e.dependencies))?(l||typeof a.UNSAFE_componentWillUpdate!=`function`&&typeof a.componentWillUpdate!=`function`||(typeof a.componentWillUpdate==`function`&&a.componentWillUpdate(r,p,c),typeof a.UNSAFE_componentWillUpdate==`function`&&a.UNSAFE_componentWillUpdate(r,p,c)),typeof a.componentDidUpdate==`function`&&(t.flags|=4),typeof a.getSnapshotBeforeUpdate==`function`&&(t.flags|=1024)):(typeof a.componentDidUpdate!=`function`||o===e.memoizedProps&&f===e.memoizedState||(t.flags|=4),typeof a.getSnapshotBeforeUpdate!=`function`||o===e.memoizedProps&&f===e.memoizedState||(t.flags|=1024),t.memoizedProps=r,t.memoizedState=p),a.props=r,a.state=p,a.context=c,r=u):(typeof a.componentDidUpdate!=`function`||o===e.memoizedProps&&f===e.memoizedState||(t.flags|=4),typeof a.getSnapshotBeforeUpdate!=`function`||o===e.memoizedProps&&f===e.memoizedState||(t.flags|=1024),r=!1)}return a=r,pc(e,t),r=!!(t.flags&128),a||r?(a=t.stateNode,n=r&&typeof n.getDerivedStateFromError!=`function`?null:a.render(),t.flags|=1,e!==null&&r?(t.child=Fa(t,e.child,null,i),t.child=Fa(t,null,n,i)):rc(e,t,n,i),t.memoizedState=a.state,e=t.child):e=Oc(e,t,i),e}function _c(e,t,n,r){return Bi(),t.flags|=256,rc(e,t,n,r),t.child}var vc={dehydrated:null,treeContext:null,retryLane:0,hydrationErrors:null};function yc(e){return{baseLanes:e,cachePool:va()}}function bc(e,t,n){return e=e===null?0:e.childLanes&~n,t&&(e|=Jl),e}function xc(e,t,n){var r=t.pendingProps,a=!1,o=!!(t.flags&128),s;if((s=o)||(s=e!==null&&e.memoizedState===null?!1:!!(so.current&2)),s&&(a=!0,t.flags&=-129),s=!!(t.flags&32),t.flags&=-33,e===null){if(V){if(a?no(t):ao(t),(e=B)?(e=rf(e,Pi),e=e!==null&&e.data!==`&`?e:null,e!==null&&(t.memoizedState={dehydrated:e,treeContext:wi===null?null:{id:Ti,overflow:Ei},retryLane:536870912,hydrationErrors:null},n=mi(e),n.return=t,t.child=n,Mi=t,B=null)):e=null,e===null)throw Ii(t);return of(e)?t.lanes=32:t.lanes=536870912,null}var c=r.children;return r=r.fallback,a?(ao(t),a=t.mode,c=Cc({mode:`hidden`,children:c},a),r=fi(r,a,n,null),c.return=t,r.return=t,c.sibling=r,t.child=c,r=t.child,r.memoizedState=yc(n),r.childLanes=bc(e,s,n),t.memoizedState=vc,cc(null,r)):(no(t),Sc(t,c))}var l=e.memoizedState;if(l!==null&&(c=l.dehydrated,c!==null)){if(o)t.flags&256?(no(t),t.flags&=-257,t=wc(e,t,n)):t.memoizedState===null?(ao(t),c=r.fallback,a=t.mode,r=Cc({mode:`visible`,children:r.children},a),c=fi(c,a,n,null),c.flags|=2,r.return=t,c.return=t,r.sibling=c,t.child=r,Fa(t,e.child,null,n),r=t.child,r.memoizedState=yc(n),r.childLanes=bc(e,s,n),t.memoizedState=vc,t=cc(null,r)):(ao(t),t.child=e.child,t.flags|=128,t=null);else if(no(t),of(c)){if(s=c.nextSibling&&c.nextSibling.dataset,s)var u=s.dgst;s=u,r=Error(i(419)),r.stack=``,r.digest=s,Hi({value:r,source:null,stack:null}),t=wc(e,t,n)}else if(nc||Xi(e,t,n,!1),s=(n&e.childLanes)!==0,nc||s){if(s=q,s!==null&&(r=ot(s,n),r!==0&&r!==l.retryLane))throw l.retryLane=r,ni(e,r),hu(s,e,r),tc;af(c)||Du(),t=wc(e,t,n)}else af(c)?(t.flags|=192,t.child=e.child,t=null):(e=l.treeContext,B=cf(c.nextSibling),Mi=t,V=!0,Ni=null,Pi=!1,e!==null&&ji(t,e),t=Sc(t,r.children),t.flags|=4096);return t}return a?(ao(t),c=r.fallback,a=t.mode,l=e.child,u=l.sibling,r=li(l,{mode:`hidden`,children:r.children}),r.subtreeFlags=l.subtreeFlags&65011712,u===null?(c=fi(c,a,n,null),c.flags|=2):c=li(u,c),c.return=t,r.return=t,r.sibling=c,t.child=r,cc(null,r),r=t.child,c=e.child.memoizedState,c===null?c=yc(n):(a=c.cachePool,a===null?a=va():(l=H._currentValue,a=a.parent===l?a:{parent:l,pool:l}),c={baseLanes:c.baseLanes|n,cachePool:a}),r.memoizedState=c,r.childLanes=bc(e,s,n),t.memoizedState=vc,cc(e.child,r)):(no(t),n=e.child,e=n.sibling,n=li(n,{mode:`visible`,children:r.children}),n.return=t,n.sibling=null,e!==null&&(s=t.deletions,s===null?(t.deletions=[e],t.flags|=16):s.push(e)),t.child=n,t.memoizedState=null,n)}function Sc(e,t){return t=Cc({mode:`visible`,children:t},e.mode),t.return=e,e.child=t}function Cc(e,t){return e=si(22,e,null,t),e.lanes=0,e}function wc(e,t,n){return Fa(t,e.child,null,n),e=Sc(t,t.pendingProps.children),e.flags|=2,t.memoizedState=null,e}function Tc(e,t,n){e.lanes|=t;var r=e.alternate;r!==null&&(r.lanes|=t),Ji(e.return,t,n)}function Ec(e,t,n,r,i,a){var o=e.memoizedState;o===null?e.memoizedState={isBackwards:t,rendering:null,renderingStartTime:0,last:r,tail:n,tailMode:i,treeForkCount:a}:(o.isBackwards=t,o.rendering=null,o.renderingStartTime=0,o.last=r,o.tail=n,o.tailMode=i,o.treeForkCount=a)}function Dc(e,t,n){var r=t.pendingProps,i=r.revealOrder,a=r.tail;r=r.children;var o=so.current,s=!!(o&2);if(s?(o=o&1|2,t.flags|=128):o&=1,M(so,o),rc(e,t,r,n),r=V?xi:0,!s&&e!==null&&e.flags&128)a:for(e=t.child;e!==null;){if(e.tag===13)e.memoizedState!==null&&Tc(e,n,t);else if(e.tag===19)Tc(e,n,t);else if(e.child!==null){e.child.return=e,e=e.child;continue}if(e===t)break a;for(;e.sibling===null;){if(e.return===null||e.return===t)break a;e=e.return}e.sibling.return=e.return,e=e.sibling}switch(i){case`forwards`:for(n=t.child,i=null;n!==null;)e=n.alternate,e!==null&&co(e)===null&&(i=n),n=n.sibling;n=i,n===null?(i=t.child,t.child=null):(i=n.sibling,n.sibling=null),Ec(t,!1,i,n,a,r);break;case`backwards`:case`unstable_legacy-backwards`:for(n=null,i=t.child,t.child=null;i!==null;){if(e=i.alternate,e!==null&&co(e)===null){t.child=i;break}e=i.sibling,i.sibling=n,n=i,i=e}Ec(t,!0,n,null,a,r);break;case`together`:Ec(t,!1,null,null,void 0,r);break;default:t.memoizedState=null}return t.child}function Oc(e,t,n){if(e!==null&&(t.dependencies=e.dependencies),Gl|=t.lanes,(n&t.childLanes)===0){if(e!==null){if(Xi(e,t,n,!1),(n&t.childLanes)===0)return null}else return null}if(e!==null&&t.child!==e.child)throw Error(i(153));if(t.child!==null){for(e=t.child,n=li(e,e.pendingProps),t.child=n,n.return=t;e.sibling!==null;)e=e.sibling,n=n.sibling=li(e,e.pendingProps),n.return=t;n.sibling=null}return t.child}function kc(e,t){return(e.lanes&t)!==0||(e=e.dependencies,!!(e!==null&&Zi(e)))}function Ac(e,t,n){switch(t.tag){case 3:he(t,t.stateNode.containerInfo),Ki(t,H,e.memoizedState.cache),Bi();break;case 27:case 5:_e(t);break;case 4:he(t,t.stateNode.containerInfo);break;case 10:Ki(t,t.type,t.memoizedProps.value);break;case 31:if(t.memoizedState!==null)return t.flags|=128,ro(t),null;break;case 13:var r=t.memoizedState;if(r!==null)return r.dehydrated===null?(n&t.child.childLanes)===0?(no(t),e=Oc(e,t,n),e===null?null:e.sibling):xc(e,t,n):(no(t),t.flags|=128,null);no(t);break;case 19:var i=!!(e.flags&128);if(r=(n&t.childLanes)!==0,r||=(Xi(e,t,n,!1),(n&t.childLanes)!==0),i){if(r)return Dc(e,t,n);t.flags|=128}if(i=t.memoizedState,i!==null&&(i.rendering=null,i.tail=null,i.lastEffect=null),M(so,so.current),r)break;return null;case 22:return t.lanes=0,sc(e,t,n,t.pendingProps);case 24:Ki(t,H,e.memoizedState.cache)}return Oc(e,t,n)}function jc(e,t,n){if(e!==null){if(e.memoizedProps!==t.pendingProps)nc=!0;else{if(!kc(e,n)&&!(t.flags&128))return nc=!1,Ac(e,t,n);nc=!!(e.flags&131072)}}else nc=!1,V&&t.flags&1048576&&Oi(t,xi,t.index);switch(t.lanes=0,t.tag){case 16:a:{var r=t.pendingProps;if(e=Ta(t.elementType),t.type=e,typeof e==`function`)ci(e)?(r=Gs(e,r),t.tag=1,t=gc(null,t,e,r,n)):(t.tag=0,t=mc(null,t,e,r,n));else{if(e!=null){var a=e.$$typeof;if(a===w){t.tag=11,t=ic(null,t,e,r,n);break a}if(a===D){t.tag=14,t=ac(null,t,e,r,n);break a}}throw t=ie(e)||e,Error(i(306,t,``))}}return t;case 0:return mc(e,t,t.type,t.pendingProps,n);case 1:return r=t.type,a=Gs(r,t.pendingProps),gc(e,t,r,a,n);case 3:a:{if(he(t,t.stateNode.containerInfo),e===null)throw Error(i(387));r=t.pendingProps;var o=t.memoizedState;a=o.element,za(e,t),Ka(t,r,null,n);var s=t.memoizedState;if(r=s.cache,Ki(t,H,r),r!==o.cache&&Yi(t,[H],n,!0),Ga(),r=s.element,o.isDehydrated){if(o={element:r,isDehydrated:!1,cache:s.cache},t.updateQueue.baseState=o,t.memoizedState=o,t.flags&256){t=_c(e,t,r,n);break a}if(r!==a){a=_i(Error(i(424)),t),Hi(a),t=_c(e,t,r,n);break a}switch(e=t.stateNode.containerInfo,e.nodeType){case 9:e=e.body;break;default:e=e.nodeName===`HTML`?e.ownerDocument.body:e}for(B=cf(e.firstChild),Mi=t,V=!0,Ni=null,Pi=!0,n=Ia(t,null,r,n),t.child=n;n;)n.flags=n.flags&-3|4096,n=n.sibling}else{if(Bi(),r===a){t=Oc(e,t,n);break a}rc(e,t,r,n)}t=t.child}return t;case 26:return pc(e,t),e===null?(n=kf(t.type,null,t.pendingProps,null))?t.memoizedState=n:V||(n=t.type,e=t.pendingProps,r=Bd(pe.current).createElement(n),r[ft]=t,r[pt]=e,Pd(r,n,e),N(r),t.stateNode=r):t.memoizedState=kf(t.type,e.memoizedProps,t.pendingProps,e.memoizedState),null;case 27:return _e(t),e===null&&V&&(r=t.stateNode=ff(t.type,t.pendingProps,pe.current),Mi=t,Pi=!0,a=B,Zd(t.type)?(lf=a,B=cf(r.firstChild)):B=a),rc(e,t,t.pendingProps.children,n),pc(e,t),e===null&&(t.flags|=4194304),t.child;case 5:return e===null&&V&&((a=r=B)&&(r=tf(r,t.type,t.pendingProps,Pi),r===null?a=!1:(t.stateNode=r,Mi=t,B=cf(r.firstChild),Pi=!1,a=!0)),a||Ii(t)),_e(t),a=t.type,o=t.pendingProps,s=e===null?null:e.memoizedProps,r=o.children,Ud(a,o)?r=null:s!==null&&Ud(a,s)&&(t.flags|=32),t.memoizedState!==null&&(a=xo(e,t,wo,null,null,n),Qf._currentValue=a),pc(e,t),rc(e,t,r,n),t.child;case 6:return e===null&&V&&((e=n=B)&&(n=nf(n,t.pendingProps,Pi),n===null?e=!1:(t.stateNode=n,Mi=t,B=null,e=!0)),e||Ii(t)),null;case 13:return xc(e,t,n);case 4:return he(t,t.stateNode.containerInfo),r=t.pendingProps,e===null?t.child=Fa(t,null,r,n):rc(e,t,r,n),t.child;case 11:return ic(e,t,t.type,t.pendingProps,n);case 7:return rc(e,t,t.pendingProps,n),t.child;case 8:return rc(e,t,t.pendingProps.children,n),t.child;case 12:return rc(e,t,t.pendingProps.children,n),t.child;case 10:return r=t.pendingProps,Ki(t,t.type,r.value),rc(e,t,r.children,n),t.child;case 9:return a=t.type._context,r=t.pendingProps.children,Qi(t),a=$i(a),r=r(a),t.flags|=1,rc(e,t,r,n),t.child;case 14:return ac(e,t,t.type,t.pendingProps,n);case 15:return oc(e,t,t.type,t.pendingProps,n);case 19:return Dc(e,t,n);case 31:return fc(e,t,n);case 22:return sc(e,t,n,t.pendingProps);case 24:return Qi(t),r=$i(H),e===null?(a=ga(),a===null&&(a=q,o=aa(),a.pooledCache=o,o.refCount++,o!==null&&(a.pooledCacheLanes|=n),a=o),t.memoizedState={parent:r,cache:a},Ra(t),Ki(t,H,a)):((e.lanes&n)!==0&&(za(e,t),Ka(t,null,null,n),Ga()),a=e.memoizedState,o=t.memoizedState,a.parent===r?(r=o.cache,Ki(t,H,r),r!==a.cache&&Yi(t,[H],n,!0)):(a={parent:r,cache:r},t.memoizedState=a,t.lanes===0&&(t.memoizedState=t.updateQueue.baseState=a),Ki(t,H,r))),rc(e,t,t.pendingProps.children,n),t.child;case 29:throw t.pendingProps}throw Error(i(156,t.tag))}function Mc(e){e.flags|=4}function Nc(e,t,n,r,i){if((t=!!(e.mode&32))&&(t=!1),t){if(e.flags|=16777216,(i&335544128)===i){if(e.stateNode.complete)e.flags|=8192;else if(wu())e.flags|=8192;else throw Ea=Sa,ba}}else e.flags&=-16777217}function Pc(e,t){if(t.type!==`stylesheet`||t.state.loading&4)e.flags&=-16777217;else if(e.flags|=16777216,!Wf(t)){if(wu())e.flags|=8192;else throw Ea=Sa,ba}}function Fc(e,t){t!==null&&(e.flags|=4),e.flags&16384&&(t=e.tag===22?536870912:et(),e.lanes|=t,Yl|=t)}function Ic(e,t){if(!V)switch(e.tailMode){case`hidden`:t=e.tail;for(var n=null;t!==null;)t.alternate!==null&&(n=t),t=t.sibling;n===null?e.tail=null:n.sibling=null;break;case`collapsed`:n=e.tail;for(var r=null;n!==null;)n.alternate!==null&&(r=n),n=n.sibling;r===null?t||e.tail===null?e.tail=null:e.tail.sibling=null:r.sibling=null}}function G(e){var t=e.alternate!==null&&e.alternate.child===e.child,n=0,r=0;if(t)for(var i=e.child;i!==null;)n|=i.lanes|i.childLanes,r|=i.subtreeFlags&65011712,r|=i.flags&65011712,i.return=e,i=i.sibling;else for(i=e.child;i!==null;)n|=i.lanes|i.childLanes,r|=i.subtreeFlags,r|=i.flags,i.return=e,i=i.sibling;return e.subtreeFlags|=r,e.childLanes=n,t}function Lc(e,t,n){var r=t.pendingProps;switch(Ai(t),t.tag){case 16:case 15:case 0:case 11:case 7:case 8:case 12:case 9:case 14:return G(t),null;case 1:return G(t),null;case 3:return n=t.stateNode,r=null,e!==null&&(r=e.memoizedState.cache),t.memoizedState.cache!==r&&(t.flags|=2048),qi(H),ge(),n.pendingContext&&(n.context=n.pendingContext,n.pendingContext=null),(e===null||e.child===null)&&(zi(t)?Mc(t):e===null||e.memoizedState.isDehydrated&&!(t.flags&256)||(t.flags|=1024,Vi())),G(t),null;case 26:var a=t.type,o=t.memoizedState;return e===null?(Mc(t),o===null?(G(t),Nc(t,a,null,r,n)):(G(t),Pc(t,o))):o?o===e.memoizedState?(G(t),t.flags&=-16777217):(Mc(t),G(t),Pc(t,o)):(e=e.memoizedProps,e!==r&&Mc(t),G(t),Nc(t,a,e,r,n)),null;case 27:if(ve(t),n=pe.current,a=t.type,e!==null&&t.stateNode!=null)e.memoizedProps!==r&&Mc(t);else{if(!r){if(t.stateNode===null)throw Error(i(166));return G(t),null}e=de.current,zi(t)?Li(t,e):(e=ff(a,r,n),t.stateNode=e,Mc(t))}return G(t),null;case 5:if(ve(t),a=t.type,e!==null&&t.stateNode!=null)e.memoizedProps!==r&&Mc(t);else{if(!r){if(t.stateNode===null)throw Error(i(166));return G(t),null}if(o=de.current,zi(t))Li(t,o);else{var s=Bd(pe.current);switch(o){case 1:o=s.createElementNS(`http://www.w3.org/2000/svg`,a);break;case 2:o=s.createElementNS(`http://www.w3.org/1998/Math/MathML`,a);break;default:switch(a){case`svg`:o=s.createElementNS(`http://www.w3.org/2000/svg`,a);break;case`math`:o=s.createElementNS(`http://www.w3.org/1998/Math/MathML`,a);break;case`script`:o=s.createElement(`div`),o.innerHTML=`<script><\/script>`,o=o.removeChild(o.firstChild);break;case`select`:o=typeof r.is==`string`?s.createElement(`select`,{is:r.is}):s.createElement(`select`),r.multiple?o.multiple=!0:r.size&&(o.size=r.size);break;default:o=typeof r.is==`string`?s.createElement(a,{is:r.is}):s.createElement(a)}}o[ft]=t,o[pt]=r;a:for(s=t.child;s!==null;){if(s.tag===5||s.tag===6)o.appendChild(s.stateNode);else if(s.tag!==4&&s.tag!==27&&s.child!==null){s.child.return=s,s=s.child;continue}if(s===t)break a;for(;s.sibling===null;){if(s.return===null||s.return===t)break a;s=s.return}s.sibling.return=s.return,s=s.sibling}t.stateNode=o;a:switch(Pd(o,a,r),a){case`button`:case`input`:case`select`:case`textarea`:r=!!r.autoFocus;break a;case`img`:r=!0;break a;default:r=!1}r&&Mc(t)}}return G(t),Nc(t,t.type,e===null?null:e.memoizedProps,t.pendingProps,n),null;case 6:if(e&&t.stateNode!=null)e.memoizedProps!==r&&Mc(t);else{if(typeof r!=`string`&&t.stateNode===null)throw Error(i(166));if(e=pe.current,zi(t)){if(e=t.stateNode,n=t.memoizedProps,r=null,a=Mi,a!==null)switch(a.tag){case 27:case 5:r=a.memoizedProps}e[ft]=t,e=!!(e.nodeValue===n||r!==null&&!0===r.suppressHydrationWarning||Md(e.nodeValue,n)),e||Ii(t,!0)}else e=Bd(e).createTextNode(r),e[ft]=t,t.stateNode=e}return G(t),null;case 31:if(n=t.memoizedState,e===null||e.memoizedState!==null){if(r=zi(t),n!==null){if(e===null){if(!r)throw Error(i(318));if(e=t.memoizedState,e=e===null?null:e.dehydrated,!e)throw Error(i(557));e[ft]=t}else Bi(),!(t.flags&128)&&(t.memoizedState=null),t.flags|=4;G(t),e=!1}else n=Vi(),e!==null&&e.memoizedState!==null&&(e.memoizedState.hydrationErrors=n),e=!0;if(!e)return t.flags&256?(oo(t),t):(oo(t),null);if(t.flags&128)throw Error(i(558))}return G(t),null;case 13:if(r=t.memoizedState,e===null||e.memoizedState!==null&&e.memoizedState.dehydrated!==null){if(a=zi(t),r!==null&&r.dehydrated!==null){if(e===null){if(!a)throw Error(i(318));if(a=t.memoizedState,a=a===null?null:a.dehydrated,!a)throw Error(i(317));a[ft]=t}else Bi(),!(t.flags&128)&&(t.memoizedState=null),t.flags|=4;G(t),a=!1}else a=Vi(),e!==null&&e.memoizedState!==null&&(e.memoizedState.hydrationErrors=a),a=!0;if(!a)return t.flags&256?(oo(t),t):(oo(t),null)}return oo(t),t.flags&128?(t.lanes=n,t):(n=r!==null,e=e!==null&&e.memoizedState!==null,n&&(r=t.child,a=null,r.alternate!==null&&r.alternate.memoizedState!==null&&r.alternate.memoizedState.cachePool!==null&&(a=r.alternate.memoizedState.cachePool.pool),o=null,r.memoizedState!==null&&r.memoizedState.cachePool!==null&&(o=r.memoizedState.cachePool.pool),o!==a&&(r.flags|=2048)),n!==e&&n&&(t.child.flags|=8192),Fc(t,t.updateQueue),G(t),null);case 4:return ge(),e===null&&Sd(t.stateNode.containerInfo),G(t),null;case 10:return qi(t.type),G(t),null;case 19:if(ue(so),r=t.memoizedState,r===null)return G(t),null;if(a=!!(t.flags&128),o=r.rendering,o===null){if(a)Ic(r,!1);else{if(Wl!==0||e!==null&&e.flags&128)for(e=t.child;e!==null;){if(o=co(e),o!==null){for(t.flags|=128,Ic(r,!1),e=o.updateQueue,t.updateQueue=e,Fc(t,e),t.subtreeFlags=0,e=n,n=t.child;n!==null;)ui(n,e),n=n.sibling;return M(so,so.current&1|2),V&&Di(t,r.treeForkCount),t.child}e=e.sibling}r.tail!==null&&je()>tu&&(t.flags|=128,a=!0,Ic(r,!1),t.lanes=4194304)}}else{if(!a){if(e=co(o),e!==null){if(t.flags|=128,a=!0,e=e.updateQueue,t.updateQueue=e,Fc(t,e),Ic(r,!0),r.tail===null&&r.tailMode===`hidden`&&!o.alternate&&!V)return G(t),null}else 2*je()-r.renderingStartTime>tu&&n!==536870912&&(t.flags|=128,a=!0,Ic(r,!1),t.lanes=4194304)}r.isBackwards?(o.sibling=t.child,t.child=o):(e=r.last,e===null?t.child=o:e.sibling=o,r.last=o)}return r.tail===null?(G(t),null):(e=r.tail,r.rendering=e,r.tail=e.sibling,r.renderingStartTime=je(),e.sibling=null,n=so.current,M(so,a?n&1|2:n&1),V&&Di(t,r.treeForkCount),e);case 22:case 23:return oo(t),$a(),r=t.memoizedState!==null,e===null?r&&(t.flags|=8192):e.memoizedState!==null!==r&&(t.flags|=8192),r?n&536870912&&!(t.flags&128)&&(G(t),t.subtreeFlags&6&&(t.flags|=8192)):G(t),n=t.updateQueue,n!==null&&Fc(t,n.retryQueue),n=null,e!==null&&e.memoizedState!==null&&e.memoizedState.cachePool!==null&&(n=e.memoizedState.cachePool.pool),r=null,t.memoizedState!==null&&t.memoizedState.cachePool!==null&&(r=t.memoizedState.cachePool.pool),r!==n&&(t.flags|=2048),e!==null&&ue(ha),null;case 24:return n=null,e!==null&&(n=e.memoizedState.cache),t.memoizedState.cache!==n&&(t.flags|=2048),qi(H),G(t),null;case 25:return null;case 30:return null}throw Error(i(156,t.tag))}function Rc(e,t){switch(Ai(t),t.tag){case 1:return e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 3:return qi(H),ge(),e=t.flags,e&65536&&!(e&128)?(t.flags=e&-65537|128,t):null;case 26:case 27:case 5:return ve(t),null;case 31:if(t.memoizedState!==null){if(oo(t),t.alternate===null)throw Error(i(340));Bi()}return e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 13:if(oo(t),e=t.memoizedState,e!==null&&e.dehydrated!==null){if(t.alternate===null)throw Error(i(340));Bi()}return e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 19:return ue(so),null;case 4:return ge(),null;case 10:return qi(t.type),null;case 22:case 23:return oo(t),$a(),e!==null&&ue(ha),e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 24:return qi(H),null;case 25:return null;default:return null}}function zc(e,t){switch(Ai(t),t.tag){case 3:qi(H),ge();break;case 26:case 27:case 5:ve(t);break;case 4:ge();break;case 31:t.memoizedState!==null&&oo(t);break;case 13:oo(t);break;case 19:ue(so);break;case 10:qi(t.type);break;case 22:case 23:oo(t),$a(),e!==null&&ue(ha);break;case 24:qi(H)}}function Bc(e,t){try{var n=t.updateQueue,r=n===null?null:n.lastEffect;if(r!==null){var i=r.next;n=i;do{if((n.tag&e)===e){r=void 0;var a=n.create,o=n.inst;r=a(),o.destroy=r}n=n.next}while(n!==i)}}catch(e){Z(t,t.return,e)}}function Vc(e,t,n){try{var r=t.updateQueue,i=r===null?null:r.lastEffect;if(i!==null){var a=i.next;r=a;do{if((r.tag&e)===e){var o=r.inst,s=o.destroy;if(s!==void 0){o.destroy=void 0,i=t;var c=n,l=s;try{l()}catch(e){Z(i,c,e)}}}r=r.next}while(r!==a)}}catch(e){Z(t,t.return,e)}}function Hc(e){var t=e.updateQueue;if(t!==null){var n=e.stateNode;try{Ja(t,n)}catch(t){Z(e,e.return,t)}}}function Uc(e,t,n){n.props=Gs(e.type,e.memoizedProps),n.state=e.memoizedState;try{n.componentWillUnmount()}catch(n){Z(e,t,n)}}function Wc(e,t){try{var n=e.ref;if(n!==null){switch(e.tag){case 26:case 27:case 5:var r=e.stateNode;break;case 30:r=e.stateNode;break;default:r=e.stateNode}typeof n==`function`?e.refCleanup=n(r):n.current=r}}catch(n){Z(e,t,n)}}function Gc(e,t){var n=e.ref,r=e.refCleanup;if(n!==null){if(typeof r==`function`)try{r()}catch(n){Z(e,t,n)}finally{e.refCleanup=null,e=e.alternate,e!=null&&(e.refCleanup=null)}else if(typeof n==`function`)try{n(null)}catch(n){Z(e,t,n)}else n.current=null}}function Kc(e){var t=e.type,n=e.memoizedProps,r=e.stateNode;try{a:switch(t){case`button`:case`input`:case`select`:case`textarea`:n.autoFocus&&r.focus();break a;case`img`:n.src?r.src=n.src:n.srcSet&&(r.srcset=n.srcSet)}}catch(t){Z(e,e.return,t)}}function qc(e,t,n){try{var r=e.stateNode;Fd(r,e.type,n,t),r[pt]=t}catch(t){Z(e,e.return,t)}}function Jc(e){return e.tag===5||e.tag===3||e.tag===26||e.tag===27&&Zd(e.type)||e.tag===4}function Yc(e){a:for(;;){for(;e.sibling===null;){if(e.return===null||Jc(e.return))return null;e=e.return}for(e.sibling.return=e.return,e=e.sibling;e.tag!==5&&e.tag!==6&&e.tag!==18;){if(e.tag===27&&Zd(e.type)||e.flags&2||e.child===null||e.tag===4)continue a;e.child.return=e,e=e.child}if(!(e.flags&2))return e.stateNode}}function Xc(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?(n.nodeType===9?n.body:n.nodeName===`HTML`?n.ownerDocument.body:n).insertBefore(e,t):(t=n.nodeType===9?n.body:n.nodeName===`HTML`?n.ownerDocument.body:n,t.appendChild(e),n=n._reactRootContainer,n!=null||t.onclick!==null||(t.onclick=rn));else if(r!==4&&(r===27&&Zd(e.type)&&(n=e.stateNode,t=null),e=e.child,e!==null))for(Xc(e,t,n),e=e.sibling;e!==null;)Xc(e,t,n),e=e.sibling}function Zc(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.insertBefore(e,t):n.appendChild(e);else if(r!==4&&(r===27&&Zd(e.type)&&(n=e.stateNode),e=e.child,e!==null))for(Zc(e,t,n),e=e.sibling;e!==null;)Zc(e,t,n),e=e.sibling}function Qc(e){var t=e.stateNode,n=e.memoizedProps;try{for(var r=e.type,i=t.attributes;i.length;)t.removeAttributeNode(i[0]);Pd(t,r,n),t[ft]=e,t[pt]=n}catch(t){Z(e,e.return,t)}}var $c=!1,el=!1,tl=!1,nl=typeof WeakSet==`function`?WeakSet:Set,rl=null;function il(e,t){if(e=e.containerInfo,Rd=sp,e=z(e),Dr(e)){if(`selectionStart`in e)var n={start:e.selectionStart,end:e.selectionEnd};else a:{n=(n=e.ownerDocument)&&n.defaultView||window;var r=n.getSelection&&n.getSelection();if(r&&r.rangeCount!==0){n=r.anchorNode;var a=r.anchorOffset,o=r.focusNode;r=r.focusOffset;try{n.nodeType,o.nodeType}catch{n=null;break a}var s=0,c=-1,l=-1,u=0,d=0,f=e,p=null;b:for(;;){for(var m;f!==n||a!==0&&f.nodeType!==3||(c=s+a),f!==o||r!==0&&f.nodeType!==3||(l=s+r),f.nodeType===3&&(s+=f.nodeValue.length),(m=f.firstChild)!==null;)p=f,f=m;for(;;){if(f===e)break b;if(p===n&&++u===a&&(c=s),p===o&&++d===r&&(l=s),(m=f.nextSibling)!==null)break;f=p,p=f.parentNode}f=m}n=c===-1||l===-1?null:{start:c,end:l}}else n=null}n||={start:0,end:0}}else n=null;for(zd={focusedElem:e,selectionRange:n},sp=!1,rl=t;rl!==null;)if(t=rl,e=t.child,t.subtreeFlags&1028&&e!==null)e.return=t,rl=e;else for(;rl!==null;){switch(t=rl,o=t.alternate,e=t.flags,t.tag){case 0:if(e&4&&(e=t.updateQueue,e=e===null?null:e.events,e!==null))for(n=0;n<e.length;n++)a=e[n],a.ref.impl=a.nextImpl;break;case 11:case 15:break;case 1:if(e&1024&&o!==null){e=void 0,n=t,a=o.memoizedProps,o=o.memoizedState,r=n.stateNode;try{var h=Gs(n.type,a);e=r.getSnapshotBeforeUpdate(h,o),r.__reactInternalSnapshotBeforeUpdate=e}catch(e){Z(n,n.return,e)}}break;case 3:if(e&1024){if(e=t.stateNode.containerInfo,n=e.nodeType,n===9)ef(e);else if(n===1)switch(e.nodeName){case`HEAD`:case`HTML`:case`BODY`:ef(e);break;default:e.textContent=``}}break;case 5:case 26:case 27:case 6:case 4:case 17:break;default:if(e&1024)throw Error(i(163))}if(e=t.sibling,e!==null){e.return=t.return,rl=e;break}rl=t.return}}function al(e,t,n){var r=n.flags;switch(n.tag){case 0:case 11:case 15:bl(e,n),r&4&&Bc(5,n);break;case 1:if(bl(e,n),r&4){if(e=n.stateNode,t===null)try{e.componentDidMount()}catch(e){Z(n,n.return,e)}else{var i=Gs(n.type,t.memoizedProps);t=t.memoizedState;try{e.componentDidUpdate(i,t,e.__reactInternalSnapshotBeforeUpdate)}catch(e){Z(n,n.return,e)}}}r&64&&Hc(n),r&512&&Wc(n,n.return);break;case 3:if(bl(e,n),r&64&&(e=n.updateQueue,e!==null)){if(t=null,n.child!==null)switch(n.child.tag){case 27:case 5:t=n.child.stateNode;break;case 1:t=n.child.stateNode}try{Ja(e,t)}catch(e){Z(n,n.return,e)}}break;case 27:t===null&&r&4&&Qc(n);case 26:case 5:bl(e,n),t===null&&r&4&&Kc(n),r&512&&Wc(n,n.return);break;case 12:bl(e,n);break;case 31:bl(e,n),r&4&&dl(e,n);break;case 13:bl(e,n),r&4&&fl(e,n),r&64&&(e=n.memoizedState,e!==null&&(e=e.dehydrated,e!==null&&(n=Ju.bind(null,n),sf(e,n))));break;case 22:if(r=n.memoizedState!==null||$c,!r){t=t!==null&&t.memoizedState!==null||el,i=$c;var a=el;$c=r,(el=t)&&!a?Sl(e,n,!!(n.subtreeFlags&8772)):bl(e,n),$c=i,el=a}break;case 30:break;default:bl(e,n)}}function ol(e){var t=e.alternate;t!==null&&(e.alternate=null,ol(t)),e.child=null,e.deletions=null,e.sibling=null,e.tag===5&&(t=e.stateNode,t!==null&&bt(t)),e.stateNode=null,e.return=null,e.dependencies=null,e.memoizedProps=null,e.memoizedState=null,e.pendingProps=null,e.stateNode=null,e.updateQueue=null}var sl=null,cl=!1;function ll(e,t,n){for(n=n.child;n!==null;)ul(e,t,n),n=n.sibling}function ul(e,t,n){if(Ve&&typeof Ve.onCommitFiberUnmount==`function`)try{Ve.onCommitFiberUnmount(Be,n)}catch{}switch(n.tag){case 26:el||Gc(n,t),ll(e,t,n),n.memoizedState?n.memoizedState.count--:n.stateNode&&(n=n.stateNode,n.parentNode.removeChild(n));break;case 27:el||Gc(n,t);var r=sl,i=cl;Zd(n.type)&&(sl=n.stateNode,cl=!1),ll(e,t,n),pf(n.stateNode),sl=r,cl=i;break;case 5:el||Gc(n,t);case 6:if(r=sl,i=cl,sl=null,ll(e,t,n),sl=r,cl=i,sl!==null){if(cl)try{(sl.nodeType===9?sl.body:sl.nodeName===`HTML`?sl.ownerDocument.body:sl).removeChild(n.stateNode)}catch(e){Z(n,t,e)}else try{sl.removeChild(n.stateNode)}catch(e){Z(n,t,e)}}break;case 18:sl!==null&&(cl?(e=sl,Qd(e.nodeType===9?e.body:e.nodeName===`HTML`?e.ownerDocument.body:e,n.stateNode),Np(e)):Qd(sl,n.stateNode));break;case 4:r=sl,i=cl,sl=n.stateNode.containerInfo,cl=!0,ll(e,t,n),sl=r,cl=i;break;case 0:case 11:case 14:case 15:Vc(2,n,t),el||Vc(4,n,t),ll(e,t,n);break;case 1:el||(Gc(n,t),r=n.stateNode,typeof r.componentWillUnmount==`function`&&Uc(n,t,r)),ll(e,t,n);break;case 21:ll(e,t,n);break;case 22:el=(r=el)||n.memoizedState!==null,ll(e,t,n),el=r;break;default:ll(e,t,n)}}function dl(e,t){if(t.memoizedState===null&&(e=t.alternate,e!==null&&(e=e.memoizedState,e!==null))){e=e.dehydrated;try{Np(e)}catch(e){Z(t,t.return,e)}}}function fl(e,t){if(t.memoizedState===null&&(e=t.alternate,e!==null&&(e=e.memoizedState,e!==null&&(e=e.dehydrated,e!==null))))try{Np(e)}catch(e){Z(t,t.return,e)}}function pl(e){switch(e.tag){case 31:case 13:case 19:var t=e.stateNode;return t===null&&(t=e.stateNode=new nl),t;case 22:return e=e.stateNode,t=e._retryCache,t===null&&(t=e._retryCache=new nl),t;default:throw Error(i(435,e.tag))}}function ml(e,t){var n=pl(e);t.forEach(function(t){if(!n.has(t)){n.add(t);var r=Yu.bind(null,e,t);t.then(r,r)}})}function hl(e,t){var n=t.deletions;if(n!==null)for(var r=0;r<n.length;r++){var a=n[r],o=e,s=t,c=s;a:for(;c!==null;){switch(c.tag){case 27:if(Zd(c.type)){sl=c.stateNode,cl=!1;break a}break;case 5:sl=c.stateNode,cl=!1;break a;case 3:case 4:sl=c.stateNode.containerInfo,cl=!0;break a}c=c.return}if(sl===null)throw Error(i(160));ul(o,s,a),sl=null,cl=!1,o=a.alternate,o!==null&&(o.return=null),a.return=null}if(t.subtreeFlags&13886)for(t=t.child;t!==null;)_l(t,e),t=t.sibling}var gl=null;function _l(e,t){var n=e.alternate,r=e.flags;switch(e.tag){case 0:case 11:case 14:case 15:hl(t,e),vl(e),r&4&&(Vc(3,e,e.return),Bc(3,e),Vc(5,e,e.return));break;case 1:hl(t,e),vl(e),r&512&&(el||n===null||Gc(n,n.return)),r&64&&$c&&(e=e.updateQueue,e!==null&&(r=e.callbacks,r!==null&&(n=e.shared.hiddenCallbacks,e.shared.hiddenCallbacks=n===null?r:n.concat(r))));break;case 26:var a=gl;if(hl(t,e),vl(e),r&512&&(el||n===null||Gc(n,n.return)),r&4){var o=n===null?null:n.memoizedState;if(r=e.memoizedState,n===null){if(r===null){if(e.stateNode===null){a:{r=e.type,n=e.memoizedProps,a=a.ownerDocument||a;b:switch(r){case`title`:o=a.getElementsByTagName(`title`)[0],(!o||o[yt]||o[ft]||o.namespaceURI===`http://www.w3.org/2000/svg`||o.hasAttribute(`itemprop`))&&(o=a.createElement(r),a.head.insertBefore(o,a.querySelector(`head > title`))),Pd(o,r,n),o[ft]=e,N(o),r=o;break a;case`link`:var s=Vf(`link`,`href`,a).get(r+(n.href||``));if(s){for(var c=0;c<s.length;c++)if(o=s[c],o.getAttribute(`href`)===(n.href==null||n.href===``?null:n.href)&&o.getAttribute(`rel`)===(n.rel==null?null:n.rel)&&o.getAttribute(`title`)===(n.title==null?null:n.title)&&o.getAttribute(`crossorigin`)===(n.crossOrigin==null?null:n.crossOrigin)){s.splice(c,1);break b}}o=a.createElement(r),Pd(o,r,n),a.head.appendChild(o);break;case`meta`:if(s=Vf(`meta`,`content`,a).get(r+(n.content||``))){for(c=0;c<s.length;c++)if(o=s[c],o.getAttribute(`content`)===(n.content==null?null:``+n.content)&&o.getAttribute(`name`)===(n.name==null?null:n.name)&&o.getAttribute(`property`)===(n.property==null?null:n.property)&&o.getAttribute(`http-equiv`)===(n.httpEquiv==null?null:n.httpEquiv)&&o.getAttribute(`charset`)===(n.charSet==null?null:n.charSet)){s.splice(c,1);break b}}o=a.createElement(r),Pd(o,r,n),a.head.appendChild(o);break;default:throw Error(i(468,r))}o[ft]=e,N(o),r=o}e.stateNode=r}else Hf(a,e.type,e.stateNode)}else e.stateNode=If(a,r,e.memoizedProps)}else o===r?r===null&&e.stateNode!==null&&qc(e,e.memoizedProps,n.memoizedProps):(o===null?n.stateNode!==null&&(n=n.stateNode,n.parentNode.removeChild(n)):o.count--,r===null?Hf(a,e.type,e.stateNode):If(a,r,e.memoizedProps))}break;case 27:hl(t,e),vl(e),r&512&&(el||n===null||Gc(n,n.return)),n!==null&&r&4&&qc(e,e.memoizedProps,n.memoizedProps);break;case 5:if(hl(t,e),vl(e),r&512&&(el||n===null||Gc(n,n.return)),e.flags&32){a=e.stateNode;try{Yt(a,``)}catch(t){Z(e,e.return,t)}}r&4&&e.stateNode!=null&&(a=e.memoizedProps,qc(e,a,n===null?a:n.memoizedProps)),r&1024&&(tl=!0);break;case 6:if(hl(t,e),vl(e),r&4){if(e.stateNode===null)throw Error(i(162));r=e.memoizedProps,n=e.stateNode;try{n.nodeValue=r}catch(t){Z(e,e.return,t)}}break;case 3:if(Bf=null,a=gl,gl=gf(t.containerInfo),hl(t,e),gl=a,vl(e),r&4&&n!==null&&n.memoizedState.isDehydrated)try{Np(t.containerInfo)}catch(t){Z(e,e.return,t)}tl&&(tl=!1,yl(e));break;case 4:r=gl,gl=gf(e.stateNode.containerInfo),hl(t,e),vl(e),gl=r;break;case 12:hl(t,e),vl(e);break;case 31:hl(t,e),vl(e),r&4&&(r=e.updateQueue,r!==null&&(e.updateQueue=null,ml(e,r)));break;case 13:hl(t,e),vl(e),e.child.flags&8192&&e.memoizedState!==null!=(n!==null&&n.memoizedState!==null)&&($l=je()),r&4&&(r=e.updateQueue,r!==null&&(e.updateQueue=null,ml(e,r)));break;case 22:a=e.memoizedState!==null;var l=n!==null&&n.memoizedState!==null,u=$c,d=el;if($c=u||a,el=d||l,hl(t,e),el=d,$c=u,vl(e),r&8192)a:for(t=e.stateNode,t._visibility=a?t._visibility&-2:t._visibility|1,a&&(n===null||l||$c||el||xl(e)),n=null,t=e;;){if(t.tag===5||t.tag===26){if(n===null){l=n=t;try{if(o=l.stateNode,a)s=o.style,typeof s.setProperty==`function`?s.setProperty(`display`,`none`,`important`):s.display=`none`;else{c=l.stateNode;var f=l.memoizedProps.style,p=f!=null&&f.hasOwnProperty(`display`)?f.display:null;c.style.display=p==null||typeof p==`boolean`?``:(``+p).trim()}}catch(e){Z(l,l.return,e)}}}else if(t.tag===6){if(n===null){l=t;try{l.stateNode.nodeValue=a?``:l.memoizedProps}catch(e){Z(l,l.return,e)}}}else if(t.tag===18){if(n===null){l=t;try{var m=l.stateNode;a?$d(m,!0):$d(l.stateNode,!1)}catch(e){Z(l,l.return,e)}}}else if((t.tag!==22&&t.tag!==23||t.memoizedState===null||t===e)&&t.child!==null){t.child.return=t,t=t.child;continue}if(t===e)break a;for(;t.sibling===null;){if(t.return===null||t.return===e)break a;n===t&&(n=null),t=t.return}n===t&&(n=null),t.sibling.return=t.return,t=t.sibling}r&4&&(r=e.updateQueue,r!==null&&(n=r.retryQueue,n!==null&&(r.retryQueue=null,ml(e,n))));break;case 19:hl(t,e),vl(e),r&4&&(r=e.updateQueue,r!==null&&(e.updateQueue=null,ml(e,r)));break;case 30:break;case 21:break;default:hl(t,e),vl(e)}}function vl(e){var t=e.flags;if(t&2){try{for(var n,r=e.return;r!==null;){if(Jc(r)){n=r;break}r=r.return}if(n==null)throw Error(i(160));switch(n.tag){case 27:var a=n.stateNode;Zc(e,Yc(e),a);break;case 5:var o=n.stateNode;n.flags&32&&(Yt(o,``),n.flags&=-33),Zc(e,Yc(e),o);break;case 3:case 4:var s=n.stateNode.containerInfo;Xc(e,Yc(e),s);break;default:throw Error(i(161))}}catch(t){Z(e,e.return,t)}e.flags&=-3}t&4096&&(e.flags&=-4097)}function yl(e){if(e.subtreeFlags&1024)for(e=e.child;e!==null;){var t=e;yl(t),t.tag===5&&t.flags&1024&&t.stateNode.reset(),e=e.sibling}}function bl(e,t){if(t.subtreeFlags&8772)for(t=t.child;t!==null;)al(e,t.alternate,t),t=t.sibling}function xl(e){for(e=e.child;e!==null;){var t=e;switch(t.tag){case 0:case 11:case 14:case 15:Vc(4,t,t.return),xl(t);break;case 1:Gc(t,t.return);var n=t.stateNode;typeof n.componentWillUnmount==`function`&&Uc(t,t.return,n),xl(t);break;case 27:pf(t.stateNode);case 26:case 5:Gc(t,t.return),xl(t);break;case 22:t.memoizedState===null&&xl(t);break;case 30:xl(t);break;default:xl(t)}e=e.sibling}}function Sl(e,t,n){for(n&&=!!(t.subtreeFlags&8772),t=t.child;t!==null;){var r=t.alternate,i=e,a=t,o=a.flags;switch(a.tag){case 0:case 11:case 15:Sl(i,a,n),Bc(4,a);break;case 1:if(Sl(i,a,n),r=a,i=r.stateNode,typeof i.componentDidMount==`function`)try{i.componentDidMount()}catch(e){Z(r,r.return,e)}if(r=a,i=r.updateQueue,i!==null){var s=r.stateNode;try{var c=i.shared.hiddenCallbacks;if(c!==null)for(i.shared.hiddenCallbacks=null,i=0;i<c.length;i++)qa(c[i],s)}catch(e){Z(r,r.return,e)}}n&&o&64&&Hc(a),Wc(a,a.return);break;case 27:Qc(a);case 26:case 5:Sl(i,a,n),n&&r===null&&o&4&&Kc(a),Wc(a,a.return);break;case 12:Sl(i,a,n);break;case 31:Sl(i,a,n),n&&o&4&&dl(i,a);break;case 13:Sl(i,a,n),n&&o&4&&fl(i,a);break;case 22:a.memoizedState===null&&Sl(i,a,n),Wc(a,a.return);break;case 30:break;default:Sl(i,a,n)}t=t.sibling}}function Cl(e,t){var n=null;e!==null&&e.memoizedState!==null&&e.memoizedState.cachePool!==null&&(n=e.memoizedState.cachePool.pool),e=null,t.memoizedState!==null&&t.memoizedState.cachePool!==null&&(e=t.memoizedState.cachePool.pool),e!==n&&(e!=null&&e.refCount++,n!=null&&oa(n))}function wl(e,t){e=null,t.alternate!==null&&(e=t.alternate.memoizedState.cache),t=t.memoizedState.cache,t!==e&&(t.refCount++,e!=null&&oa(e))}function Tl(e,t,n,r){if(t.subtreeFlags&10256)for(t=t.child;t!==null;)El(e,t,n,r),t=t.sibling}function El(e,t,n,r){var i=t.flags;switch(t.tag){case 0:case 11:case 15:Tl(e,t,n,r),i&2048&&Bc(9,t);break;case 1:Tl(e,t,n,r);break;case 3:Tl(e,t,n,r),i&2048&&(e=null,t.alternate!==null&&(e=t.alternate.memoizedState.cache),t=t.memoizedState.cache,t!==e&&(t.refCount++,e!=null&&oa(e)));break;case 12:if(i&2048){Tl(e,t,n,r),e=t.stateNode;try{var a=t.memoizedProps,o=a.id,s=a.onPostCommit;typeof s==`function`&&s(o,t.alternate===null?`mount`:`update`,e.passiveEffectDuration,-0)}catch(e){Z(t,t.return,e)}}else Tl(e,t,n,r);break;case 31:Tl(e,t,n,r);break;case 13:Tl(e,t,n,r);break;case 23:break;case 22:a=t.stateNode,o=t.alternate,t.memoizedState===null?a._visibility&2?Tl(e,t,n,r):(a._visibility|=2,Dl(e,t,n,r,!!(t.subtreeFlags&10256)||!1)):a._visibility&2?Tl(e,t,n,r):Ol(e,t),i&2048&&Cl(o,t);break;case 24:Tl(e,t,n,r),i&2048&&wl(t.alternate,t);break;default:Tl(e,t,n,r)}}function Dl(e,t,n,r,i){for(i&&=!!(t.subtreeFlags&10256)||!1,t=t.child;t!==null;){var a=e,o=t,s=n,c=r,l=o.flags;switch(o.tag){case 0:case 11:case 15:Dl(a,o,s,c,i),Bc(8,o);break;case 23:break;case 22:var u=o.stateNode;o.memoizedState===null?(u._visibility|=2,Dl(a,o,s,c,i)):u._visibility&2?Dl(a,o,s,c,i):Ol(a,o),i&&l&2048&&Cl(o.alternate,o);break;case 24:Dl(a,o,s,c,i),i&&l&2048&&wl(o.alternate,o);break;default:Dl(a,o,s,c,i)}t=t.sibling}}function Ol(e,t){if(t.subtreeFlags&10256)for(t=t.child;t!==null;){var n=e,r=t,i=r.flags;switch(r.tag){case 22:Ol(n,r),i&2048&&Cl(r.alternate,r);break;case 24:Ol(n,r),i&2048&&wl(r.alternate,r);break;default:Ol(n,r)}t=t.sibling}}var kl=8192;function Al(e,t,n){if(e.subtreeFlags&kl)for(e=e.child;e!==null;)jl(e,t,n),e=e.sibling}function jl(e,t,n){switch(e.tag){case 26:Al(e,t,n),e.flags&kl&&e.memoizedState!==null&&Gf(n,gl,e.memoizedState,e.memoizedProps);break;case 5:Al(e,t,n);break;case 3:case 4:var r=gl;gl=gf(e.stateNode.containerInfo),Al(e,t,n),gl=r;break;case 22:e.memoizedState===null&&(r=e.alternate,r!==null&&r.memoizedState!==null?(r=kl,kl=16777216,Al(e,t,n),kl=r):Al(e,t,n));break;default:Al(e,t,n)}}function Ml(e){var t=e.alternate;if(t!==null&&(e=t.child,e!==null)){t.child=null;do t=e.sibling,e.sibling=null,e=t;while(e!==null)}}function Nl(e){var t=e.deletions;if(e.flags&16){if(t!==null)for(var n=0;n<t.length;n++){var r=t[n];rl=r,Il(r,e)}Ml(e)}if(e.subtreeFlags&10256)for(e=e.child;e!==null;)Pl(e),e=e.sibling}function Pl(e){switch(e.tag){case 0:case 11:case 15:Nl(e),e.flags&2048&&Vc(9,e,e.return);break;case 3:Nl(e);break;case 12:Nl(e);break;case 22:var t=e.stateNode;e.memoizedState!==null&&t._visibility&2&&(e.return===null||e.return.tag!==13)?(t._visibility&=-3,Fl(e)):Nl(e);break;default:Nl(e)}}function Fl(e){var t=e.deletions;if(e.flags&16){if(t!==null)for(var n=0;n<t.length;n++){var r=t[n];rl=r,Il(r,e)}Ml(e)}for(e=e.child;e!==null;){switch(t=e,t.tag){case 0:case 11:case 15:Vc(8,t,t.return),Fl(t);break;case 22:n=t.stateNode,n._visibility&2&&(n._visibility&=-3,Fl(t));break;default:Fl(t)}e=e.sibling}}function Il(e,t){for(;rl!==null;){var n=rl;switch(n.tag){case 0:case 11:case 15:Vc(8,n,t);break;case 23:case 22:if(n.memoizedState!==null&&n.memoizedState.cachePool!==null){var r=n.memoizedState.cachePool.pool;r!=null&&r.refCount++}break;case 24:oa(n.memoizedState.cache)}if(r=n.child,r!==null)r.return=n,rl=r;else a:for(n=e;rl!==null;){r=rl;var i=r.sibling,a=r.return;if(ol(r),r===n){rl=null;break a}if(i!==null){i.return=a,rl=i;break a}rl=a}}}var Ll={getCacheForType:function(e){var t=$i(H),n=t.data.get(e);return n===void 0&&(n=e(),t.data.set(e,n)),n},cacheSignal:function(){return $i(H).controller.signal}},Rl=typeof WeakMap==`function`?WeakMap:Map,K=0,q=null,J=null,Y=0,X=0,zl=null,Bl=!1,Vl=!1,Hl=!1,Ul=0,Wl=0,Gl=0,Kl=0,ql=0,Jl=0,Yl=0,Xl=null,Zl=null,Ql=!1,$l=0,eu=0,tu=1/0,nu=null,ru=null,iu=0,au=null,ou=null,su=0,cu=0,lu=null,uu=null,du=0,fu=null;function pu(){return K&2&&Y!==0?Y&-Y:A.T===null?lt():dd()}function mu(){if(Jl===0){if(!(Y&536870912)||V){var e=Je;Je<<=1,!(Je&3932160)&&(Je=262144),Jl=e}else Jl=536870912}return e=eo.current,e!==null&&(e.flags|=32),Jl}function hu(e,t,n){(e===q&&(X===2||X===9)||e.cancelPendingCommit!==null)&&(Su(e,0),yu(e,Y,Jl,!1)),nt(e,n),K&2&&e===q||(e===q&&(!(K&2)&&(Kl|=n),Wl===4&&yu(e,Y,Jl,!1)),rd(e))}function gu(e,t,n){if(K&6)throw Error(i(327));var r=!n&&!(t&127)&&(t&e.expiredLanes)===0||Qe(e,t),a=r?Au(e,t):Ou(e,t,!0),o=r;do{if(a===0){Vl&&!r&&yu(e,t,0,!1);break}if(n=e.current.alternate,o&&!vu(n))a=Ou(e,t,!1),o=!1;else{if(a===2){if(o=t,e.errorRecoveryDisabledLanes&o)var s=0;else s=e.pendingLanes&-536870913,s=s===0?s&536870912?536870912:0:s;if(s!==0){t=s;a:{var c=e;a=Xl;var l=c.current.memoizedState.isDehydrated;if(l&&(Su(c,s).flags|=256),s=Ou(c,s,!1),s!==2){if(Hl&&!l){c.errorRecoveryDisabledLanes|=o,Kl|=o,a=4;break a}o=Zl,Zl=a,o!==null&&(Zl===null?Zl=o:Zl.push.apply(Zl,o))}a=s}if(o=!1,a!==2)continue}}if(a===1){Su(e,0),yu(e,t,0,!0);break}a:{switch(r=e,o=a,o){case 0:case 1:throw Error(i(345));case 4:if((t&4194048)!==t)break;case 6:yu(r,t,Jl,!Bl);break a;case 2:Zl=null;break;case 3:case 5:break;default:throw Error(i(329))}if((t&62914560)===t&&(a=$l+300-je(),10<a)){if(yu(r,t,Jl,!Bl),Ze(r,0,!0)!==0)break a;su=t,r.timeoutHandle=Kd(_u.bind(null,r,n,Zl,nu,Ql,t,Jl,Kl,Yl,Bl,o,`Throttled`,-0,0),a);break a}_u(r,n,Zl,nu,Ql,t,Jl,Kl,Yl,Bl,o,null,-0,0)}break}}while(1);rd(e)}function _u(e,t,n,r,i,a,o,s,c,l,u,d,f,p){if(e.timeoutHandle=-1,d=t.subtreeFlags,d&8192||(d&16785408)==16785408){d={stylesheets:null,count:0,imgCount:0,imgBytes:0,suspenseyImages:[],waitingForImages:!0,waitingForViewTransition:!1,unsuspend:rn},jl(t,a,d);var m=(a&62914560)===a?$l-je():(a&4194048)===a?eu-je():0;if(m=qf(d,m),m!==null){su=a,e.cancelPendingCommit=m(Lu.bind(null,e,t,a,n,r,i,o,s,c,u,d,null,f,p)),yu(e,a,o,!l);return}}Lu(e,t,a,n,r,i,o,s,c)}function vu(e){for(var t=e;;){var n=t.tag;if((n===0||n===11||n===15)&&t.flags&16384&&(n=t.updateQueue,n!==null&&(n=n.stores,n!==null)))for(var r=0;r<n.length;r++){var i=n[r],a=i.getSnapshot;i=i.value;try{if(!Cr(a(),i))return!1}catch{return!1}}if(n=t.child,t.subtreeFlags&16384&&n!==null)n.return=t,t=n;else{if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return!0;t=t.return}t.sibling.return=t.return,t=t.sibling}}return!0}function yu(e,t,n,r){t&=~ql,t&=~Kl,e.suspendedLanes|=t,e.pingedLanes&=~t,r&&(e.warmLanes|=t),r=e.expirationTimes;for(var i=t;0<i;){var a=31-Ue(i),o=1<<a;r[a]=-1,i&=~o}n!==0&&it(e,n,t)}function bu(){return K&6?!0:(id(0,!1),!1)}function xu(){if(J!==null){if(X===0)var e=J.return;else e=J,Gi=Wi=null,Do(e),ka=null,Aa=0,e=J;for(;e!==null;)zc(e.alternate,e),e=e.return;J=null}}function Su(e,t){var n=e.timeoutHandle;n!==-1&&(e.timeoutHandle=-1,qd(n)),n=e.cancelPendingCommit,n!==null&&(e.cancelPendingCommit=null,n()),su=0,xu(),q=e,J=n=li(e.current,null),Y=t,X=0,zl=null,Bl=!1,Vl=Qe(e,t),Hl=!1,Yl=Jl=ql=Kl=Gl=Wl=0,Zl=Xl=null,Ql=!1,t&8&&(t|=t&32);var r=e.entangledLanes;if(r!==0)for(e=e.entanglements,r&=t;0<r;){var i=31-Ue(r),a=1<<i;t|=e[i],r&=~a}return Ul=t,$r(),n}function Cu(e,t){U=null,A.H=Ls,t===ya||t===xa?(t=Da(),X=3):t===ba?(t=Da(),X=4):X=t===tc?8:typeof t==`object`&&t&&typeof t.then==`function`?6:1,zl=t,J===null&&(Wl=1,Ys(e,_i(t,e.current)))}function wu(){var e=eo.current;return e===null?!0:(Y&4194048)===Y?to===null:(Y&62914560)===Y||Y&536870912?e===to:!1}function Tu(){var e=A.H;return A.H=Ls,e===null?Ls:e}function Eu(){var e=A.A;return A.A=Ll,e}function Du(){Wl=4,Bl||(Y&4194048)!==Y&&eo.current!==null||(Vl=!0),!(Gl&134217727)&&!(Kl&134217727)||q===null||yu(q,Y,Jl,!1)}function Ou(e,t,n){var r=K;K|=2;var i=Tu(),a=Eu();(q!==e||Y!==t)&&(nu=null,Su(e,t)),t=!1;var o=Wl;a:do try{if(X!==0&&J!==null){var s=J,c=zl;switch(X){case 8:xu(),o=6;break a;case 3:case 2:case 9:case 6:eo.current===null&&(t=!0);var l=X;if(X=0,zl=null,Pu(e,s,c,l),n&&Vl){o=0;break a}break;default:l=X,X=0,zl=null,Pu(e,s,c,l)}}ku(),o=Wl;break}catch(t){Cu(e,t)}while(1);return t&&e.shellSuspendCounter++,Gi=Wi=null,K=r,A.H=i,A.A=a,J===null&&(q=null,Y=0,$r()),o}function ku(){for(;J!==null;)Mu(J)}function Au(e,t){var n=K;K|=2;var r=Tu(),a=Eu();q!==e||Y!==t?(nu=null,tu=je()+500,Su(e,t)):Vl=Qe(e,t);a:do try{if(X!==0&&J!==null){t=J;var o=zl;b:switch(X){case 1:X=0,zl=null,Pu(e,t,o,1);break;case 2:case 9:if(Ca(o)){X=0,zl=null,Nu(t);break}t=function(){X!==2&&X!==9||q!==e||(X=7),rd(e)},o.then(t,t);break a;case 3:X=7;break a;case 4:X=5;break a;case 7:Ca(o)?(X=0,zl=null,Nu(t)):(X=0,zl=null,Pu(e,t,o,7));break;case 5:var s=null;switch(J.tag){case 26:s=J.memoizedState;case 5:case 27:var c=J;if(s?Wf(s):c.stateNode.complete){X=0,zl=null;var l=c.sibling;if(l!==null)J=l;else{var u=c.return;u===null?J=null:(J=u,Fu(u))}break b}}X=0,zl=null,Pu(e,t,o,5);break;case 6:X=0,zl=null,Pu(e,t,o,6);break;case 8:xu(),Wl=6;break a;default:throw Error(i(462))}}ju();break}catch(t){Cu(e,t)}while(1);return Gi=Wi=null,A.H=r,A.A=a,K=n,J===null?(q=null,Y=0,$r(),Wl):0}function ju(){for(;J!==null&&!ke();)Mu(J)}function Mu(e){var t=jc(e.alternate,e,Ul);e.memoizedProps=e.pendingProps,t===null?Fu(e):J=t}function Nu(e){var t=e,n=t.alternate;switch(t.tag){case 15:case 0:t=hc(n,t,t.pendingProps,t.type,void 0,Y);break;case 11:t=hc(n,t,t.pendingProps,t.type.render,t.ref,Y);break;case 5:Do(t);default:zc(n,t),t=J=ui(t,Ul),t=jc(n,t,Ul)}e.memoizedProps=e.pendingProps,t===null?Fu(e):J=t}function Pu(e,t,n,r){Gi=Wi=null,Do(t),ka=null,Aa=0;var i=t.return;try{if(ec(e,i,t,n,Y)){Wl=1,Ys(e,_i(n,e.current)),J=null;return}}catch(t){if(i!==null)throw J=i,t;Wl=1,Ys(e,_i(n,e.current)),J=null;return}t.flags&32768?(V||r===1?e=!0:Vl||Y&536870912?e=!1:(Bl=e=!0,(r===2||r===9||r===3||r===6)&&(r=eo.current,r!==null&&r.tag===13&&(r.flags|=16384))),Iu(t,e)):Fu(t)}function Fu(e){var t=e;do{if(t.flags&32768){Iu(t,Bl);return}e=t.return;var n=Lc(t.alternate,t,Ul);if(n!==null){J=n;return}if(t=t.sibling,t!==null){J=t;return}J=t=e}while(t!==null);Wl===0&&(Wl=5)}function Iu(e,t){do{var n=Rc(e.alternate,e);if(n!==null){n.flags&=32767,J=n;return}if(n=e.return,n!==null&&(n.flags|=32768,n.subtreeFlags=0,n.deletions=null),!t&&(e=e.sibling,e!==null)){J=e;return}J=e=n}while(e!==null);Wl=6,J=null}function Lu(e,t,n,r,a,o,s,c,l){e.cancelPendingCommit=null;do Hu();while(iu!==0);if(K&6)throw Error(i(327));if(t!==null){if(t===e.current)throw Error(i(177));if(o=t.lanes|t.childLanes,o|=Qr,rt(e,n,o,s,c,l),e===q&&(J=q=null,Y=0),ou=t,au=e,su=n,cu=o,lu=a,uu=r,t.subtreeFlags&10256||t.flags&10256?(e.callbackNode=null,e.callbackPriority=0,Xu(Fe,function(){return Uu(),null})):(e.callbackNode=null,e.callbackPriority=0),r=!!(t.flags&13878),t.subtreeFlags&13878||r){r=A.T,A.T=null,a=j.p,j.p=2,s=K,K|=4;try{il(e,t,n)}finally{K=s,j.p=a,A.T=r}}iu=1,Ru(),zu(),Bu()}}function Ru(){if(iu===1){iu=0;var e=au,t=ou,n=!!(t.flags&13878);if(t.subtreeFlags&13878||n){n=A.T,A.T=null;var r=j.p;j.p=2;var i=K;K|=4;try{_l(t,e);var a=zd,o=z(e.containerInfo),s=a.focusedElem,c=a.selectionRange;if(o!==s&&s&&s.ownerDocument&&R(s.ownerDocument.documentElement,s)){if(c!==null&&Dr(s)){var l=c.start,u=c.end;if(u===void 0&&(u=l),`selectionStart`in s)s.selectionStart=l,s.selectionEnd=Math.min(u,s.value.length);else{var d=s.ownerDocument||document,f=d&&d.defaultView||window;if(f.getSelection){var p=f.getSelection(),m=s.textContent.length,h=Math.min(c.start,m),g=c.end===void 0?h:Math.min(c.end,m);!p.extend&&h>g&&(o=g,g=h,h=o);var _=Er(s,h),v=Er(s,g);if(_&&v&&(p.rangeCount!==1||p.anchorNode!==_.node||p.anchorOffset!==_.offset||p.focusNode!==v.node||p.focusOffset!==v.offset)){var y=d.createRange();y.setStart(_.node,_.offset),p.removeAllRanges(),h>g?(p.addRange(y),p.extend(v.node,v.offset)):(y.setEnd(v.node,v.offset),p.addRange(y))}}}}for(d=[],p=s;p=p.parentNode;)p.nodeType===1&&d.push({element:p,left:p.scrollLeft,top:p.scrollTop});for(typeof s.focus==`function`&&s.focus(),s=0;s<d.length;s++){var b=d[s];b.element.scrollLeft=b.left,b.element.scrollTop=b.top}}sp=!!Rd,zd=Rd=null}finally{K=i,j.p=r,A.T=n}}e.current=t,iu=2}}function zu(){if(iu===2){iu=0;var e=au,t=ou,n=!!(t.flags&8772);if(t.subtreeFlags&8772||n){n=A.T,A.T=null;var r=j.p;j.p=2;var i=K;K|=4;try{al(e,t.alternate,t)}finally{K=i,j.p=r,A.T=n}}iu=3}}function Bu(){if(iu===4||iu===3){iu=0,Ae();var e=au,t=ou,n=su,r=uu;t.subtreeFlags&10256||t.flags&10256?iu=5:(iu=0,ou=au=null,Vu(e,e.pendingLanes));var i=e.pendingLanes;if(i===0&&(ru=null),ct(n),t=t.stateNode,Ve&&typeof Ve.onCommitFiberRoot==`function`)try{Ve.onCommitFiberRoot(Be,t,void 0,(t.current.flags&128)==128)}catch{}if(r!==null){t=A.T,i=j.p,j.p=2,A.T=null;try{for(var a=e.onRecoverableError,o=0;o<r.length;o++){var s=r[o];a(s.value,{componentStack:s.stack})}}finally{A.T=t,j.p=i}}su&3&&Hu(),rd(e),i=e.pendingLanes,n&261930&&i&42?e===fu?du++:(du=0,fu=e):du=0,id(0,!1)}}function Vu(e,t){(e.pooledCacheLanes&=t)===0&&(t=e.pooledCache,t!=null&&(e.pooledCache=null,oa(t)))}function Hu(){return Ru(),zu(),Bu(),Uu()}function Uu(){if(iu!==5)return!1;var e=au,t=cu;cu=0;var n=ct(su),r=A.T,a=j.p;try{j.p=32>n?32:n,A.T=null,n=lu,lu=null;var o=au,s=su;if(iu=0,ou=au=null,su=0,K&6)throw Error(i(331));var c=K;if(K|=4,Pl(o.current),El(o,o.current,s,n),K=c,id(0,!1),Ve&&typeof Ve.onPostCommitFiberRoot==`function`)try{Ve.onPostCommitFiberRoot(Be,o)}catch{}return!0}finally{j.p=a,A.T=r,Vu(e,t)}}function Wu(e,t,n){t=_i(n,t),t=Zs(e.stateNode,t,2),e=Va(e,t,2),e!==null&&(nt(e,2),rd(e))}function Z(e,t,n){if(e.tag===3)Wu(e,e,n);else for(;t!==null;){if(t.tag===3){Wu(t,e,n);break}if(t.tag===1){var r=t.stateNode;if(typeof t.type.getDerivedStateFromError==`function`||typeof r.componentDidCatch==`function`&&(ru===null||!ru.has(r))){e=_i(n,e),n=Qs(2),r=Va(t,n,2),r!==null&&($s(n,r,t,e),nt(r,2),rd(r));break}}t=t.return}}function Gu(e,t,n){var r=e.pingCache;if(r===null){r=e.pingCache=new Rl;var i=/* @__PURE__ */ new Set;r.set(t,i)}else i=r.get(t),i===void 0&&(i=/* @__PURE__ */ new Set,r.set(t,i));i.has(n)||(Hl=!0,i.add(n),e=Ku.bind(null,e,t,n),t.then(e,e))}function Ku(e,t,n){var r=e.pingCache;r!==null&&r.delete(t),e.pingedLanes|=e.suspendedLanes&n,e.warmLanes&=~n,q===e&&(Y&n)===n&&(Wl===4||Wl===3&&(Y&62914560)===Y&&300>je()-$l?!(K&2)&&Su(e,0):ql|=n,Yl===Y&&(Yl=0)),rd(e)}function qu(e,t){t===0&&(t=et()),e=ni(e,t),e!==null&&(nt(e,t),rd(e))}function Ju(e){var t=e.memoizedState,n=0;t!==null&&(n=t.retryLane),qu(e,n)}function Yu(e,t){var n=0;switch(e.tag){case 31:case 13:var r=e.stateNode,a=e.memoizedState;a!==null&&(n=a.retryLane);break;case 19:r=e.stateNode;break;case 22:r=e.stateNode._retryCache;break;default:throw Error(i(314))}r!==null&&r.delete(t),qu(e,n)}function Xu(e,t){return De(e,t)}var Zu=null,Qu=null,$u=!1,ed=!1,td=!1,nd=0;function rd(e){e!==Qu&&e.next===null&&(Qu===null?Zu=Qu=e:Qu=Qu.next=e),ed=!0,$u||($u=!0,ud())}function id(e,t){if(!td&&ed){td=!0;do for(var n=!1,r=Zu;r!==null;){if(!t){if(e!==0){var i=r.pendingLanes;if(i===0)var a=0;else{var o=r.suspendedLanes,s=r.pingedLanes;a=(1<<31-Ue(42|e)+1)-1,a&=i&~(o&~s),a=a&201326741?a&201326741|1:a?a|2:0}a!==0&&(n=!0,ld(r,a))}else a=Y,a=Ze(r,r===q?a:0,r.cancelPendingCommit!==null||r.timeoutHandle!==-1),!(a&3)||Qe(r,a)||(n=!0,ld(r,a))}r=r.next}while(n);td=!1}}function ad(){od()}function od(){ed=$u=!1;var e=0;nd!==0&&Gd()&&(e=nd);for(var t=je(),n=null,r=Zu;r!==null;){var i=r.next,a=sd(r,t);a===0?(r.next=null,n===null?Zu=i:n.next=i,i===null&&(Qu=n)):(n=r,(e!==0||a&3)&&(ed=!0)),r=i}iu!==0&&iu!==5||id(e,!1),nd!==0&&(nd=0)}function sd(e,t){for(var n=e.suspendedLanes,r=e.pingedLanes,i=e.expirationTimes,a=e.pendingLanes&-62914561;0<a;){var o=31-Ue(a),s=1<<o,c=i[o];c===-1?((s&n)===0||(s&r)!==0)&&(i[o]=$e(s,t)):c<=t&&(e.expiredLanes|=s),a&=~s}if(t=q,n=Y,n=Ze(e,e===t?n:0,e.cancelPendingCommit!==null||e.timeoutHandle!==-1),r=e.callbackNode,n===0||e===t&&(X===2||X===9)||e.cancelPendingCommit!==null)return r!==null&&r!==null&&Oe(r),e.callbackNode=null,e.callbackPriority=0;if(!(n&3)||Qe(e,n)){if(t=n&-n,t===e.callbackPriority)return t;switch(r!==null&&Oe(r),ct(n)){case 2:case 8:n=Pe;break;case 32:n=Fe;break;case 268435456:n=Le;break;default:n=Fe}return r=cd.bind(null,e),n=De(n,r),e.callbackPriority=t,e.callbackNode=n,t}return r!==null&&r!==null&&Oe(r),e.callbackPriority=2,e.callbackNode=null,2}function cd(e,t){if(iu!==0&&iu!==5)return e.callbackNode=null,e.callbackPriority=0,null;var n=e.callbackNode;if(Hu()&&e.callbackNode!==n)return null;var r=Y;return r=Ze(e,e===q?r:0,e.cancelPendingCommit!==null||e.timeoutHandle!==-1),r===0?null:(gu(e,r,t),sd(e,je()),e.callbackNode!=null&&e.callbackNode===n?cd.bind(null,e):null)}function ld(e,t){if(Hu())return null;gu(e,t,!0)}function ud(){Yd(function(){K&6?De(Ne,ad):od()})}function dd(){if(nd===0){var e=la;e===0&&(e=qe,qe<<=1,!(qe&261888)&&(qe=256)),nd=e}return nd}function fd(e){return e==null||typeof e==`symbol`||typeof e==`boolean`?null:typeof e==`function`?e:nn(``+e)}function pd(e,t){var n=t.ownerDocument.createElement(`input`);return n.name=t.name,n.value=t.value,e.id&&n.setAttribute(`form`,e.id),t.parentNode.insertBefore(n,t),e=new FormData(e),n.parentNode.removeChild(n),e}function md(e,t,n,r,i){if(t===`submit`&&n&&n.stateNode===i){var a=fd((i[pt]||null).action),o=r.submitter;o&&(t=(t=o[pt]||null)?fd(t.formAction):o.getAttribute(`formAction`),t!==null&&(a=t,o=null));var s=new I(`action`,`action`,null,r,i);e.push({event:s,listeners:[{instance:null,listener:function(){if(r.defaultPrevented){if(nd!==0){var e=o?pd(i,o):new FormData(i);Cs(n,{pending:!0,data:e,method:i.method,action:a},null,e)}}else typeof a==`function`&&(s.preventDefault(),e=o?pd(i,o):new FormData(i),Cs(n,{pending:!0,data:e,method:i.method,action:a},a,e))},currentTarget:i}]})}}for(var hd=0;hd<qr.length;hd++){var gd=qr[hd];Jr(gd.toLowerCase(),`on`+(gd[0].toUpperCase()+gd.slice(1)))}Jr(zr,`onAnimationEnd`),Jr(Br,`onAnimationIteration`),Jr(Vr,`onAnimationStart`),Jr(`dblclick`,`onDoubleClick`),Jr(`focusin`,`onFocus`),Jr(`focusout`,`onBlur`),Jr(Hr,`onTransitionRun`),Jr(Ur,`onTransitionStart`),Jr(Wr,`onTransitionCancel`),Jr(Gr,`onTransitionEnd`),Dt(`onMouseEnter`,[`mouseout`,`mouseover`]),Dt(`onMouseLeave`,[`mouseout`,`mouseover`]),Dt(`onPointerEnter`,[`pointerout`,`pointerover`]),Dt(`onPointerLeave`,[`pointerout`,`pointerover`]),P(`onChange`,`change click focusin focusout input keydown keyup selectionchange`.split(` `)),P(`onSelect`,`focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange`.split(` `)),P(`onBeforeInput`,[`compositionend`,`keypress`,`textInput`,`paste`]),P(`onCompositionEnd`,`compositionend focusout keydown keypress keyup mousedown`.split(` `)),P(`onCompositionStart`,`compositionstart focusout keydown keypress keyup mousedown`.split(` `)),P(`onCompositionUpdate`,`compositionupdate focusout keydown keypress keyup mousedown`.split(` `));var _d=`abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting`.split(` `),vd=new Set(`beforetoggle cancel close invalid load scroll scrollend toggle`.split(` `).concat(_d));function yd(e,t){t=!!(t&4);for(var n=0;n<e.length;n++){var r=e[n],i=r.event;r=r.listeners;a:{var a=void 0;if(t)for(var o=r.length-1;0<=o;o--){var s=r[o],c=s.instance,l=s.currentTarget;if(s=s.listener,c!==a&&i.isPropagationStopped())break a;a=s,i.currentTarget=l;try{a(i)}catch(e){Yr(e)}i.currentTarget=null,a=c}else for(o=0;o<r.length;o++){if(s=r[o],c=s.instance,l=s.currentTarget,s=s.listener,c!==a&&i.isPropagationStopped())break a;a=s,i.currentTarget=l;try{a(i)}catch(e){Yr(e)}i.currentTarget=null,a=c}}}}function Q(e,t){var n=t[ht];n===void 0&&(n=t[ht]=/* @__PURE__ */ new Set);var r=e+`__bubble`;n.has(r)||(Cd(t,e,2,!1),n.add(r))}function bd(e,t,n){var r=0;t&&(r|=4),Cd(n,e,r,t)}var xd=`_reactListening`+Math.random().toString(36).slice(2);function Sd(e){if(!e[xd]){e[xd]=!0,Tt.forEach(function(t){t!==`selectionchange`&&(vd.has(t)||bd(t,!1,e),bd(t,!0,e))});var t=e.nodeType===9?e:e.ownerDocument;t===null||t[xd]||(t[xd]=!0,bd(`selectionchange`,!1,t))}}function Cd(e,t,n,r){switch(mp(t)){case 2:var i=cp;break;case 8:i=lp;break;default:i=up}n=i.bind(null,t,n,e),i=void 0,!mn||t!==`touchstart`&&t!==`touchmove`&&t!==`wheel`||(i=!0),r?i===void 0?e.addEventListener(t,n,!0):e.addEventListener(t,n,{capture:!0,passive:i}):i===void 0?e.addEventListener(t,n,!1):e.addEventListener(t,n,{passive:i})}function wd(e,t,n,r,i){var a=r;if(!(t&1)&&!(t&2)&&r!==null)a:for(;;){if(r===null)return;var s=r.tag;if(s===3||s===4){var c=r.stateNode.containerInfo;if(c===i)break;if(s===4)for(s=r.return;s!==null;){var l=s.tag;if((l===3||l===4)&&s.stateNode.containerInfo===i)return;s=s.return}for(;c!==null;){if(s=xt(c),s===null)return;if(l=s.tag,l===5||l===6||l===26||l===27){r=a=s;continue a}c=c.parentNode}}r=r.return}dn(function(){var r=a,i=on(n),s=[];a:{var c=Kr.get(e);if(c!==void 0){var l=I,u=e;switch(e){case`keypress`:if(yn(n)===0)break a;case`keydown`:case`keyup`:l=Bn;break;case`focusin`:u=`focus`,l=jn;break;case`focusout`:u=`blur`,l=jn;break;case`beforeblur`:case`afterblur`:l=jn;break;case`click`:if(n.button===2)break a;case`auxclick`:case`dblclick`:case`mousedown`:case`mousemove`:case`mouseup`:case`mouseout`:case`mouseover`:case`contextmenu`:l=kn;break;case`drag`:case`dragend`:case`dragenter`:case`dragexit`:case`dragleave`:case`dragover`:case`dragstart`:case`drop`:l=An;break;case`touchcancel`:case`touchend`:case`touchmove`:case`touchstart`:l=Hn;break;case zr:case Br:case Vr:l=Mn;break;case Gr:l=Un;break;case`scroll`:case`scrollend`:l=wn;break;case`wheel`:l=Wn;break;case`copy`:case`cut`:case`paste`:l=Nn;break;case`gotpointercapture`:case`lostpointercapture`:case`pointercancel`:case`pointerdown`:case`pointermove`:case`pointerout`:case`pointerover`:case`pointerup`:l=Vn;break;case`toggle`:case`beforetoggle`:l=Gn}var d=!!(t&4),f=!d&&(e===`scroll`||e===`scrollend`),p=d?c===null?null:c+`Capture`:c;d=[];for(var m=r,h;m!==null;){var g=m;if(h=g.stateNode,g=g.tag,g!==5&&g!==26&&g!==27||h===null||p===null||(g=fn(m,p),g!=null&&d.push(Td(m,g,h))),f)break;m=m.return}0<d.length&&(c=new l(c,u,null,n,i),s.push({event:c,listeners:d}))}}if(!(t&7)){a:{if(c=e===`mouseover`||e===`pointerover`,l=e===`mouseout`||e===`pointerout`,c&&n!==an&&(u=n.relatedTarget||n.fromElement)&&(xt(u)||u[mt]))break a;if((l||c)&&(c=i.window===i?i:(c=i.ownerDocument)?c.defaultView||c.parentWindow:window,l?(u=n.relatedTarget||n.toElement,l=r,u=u?xt(u):null,u!==null&&(f=o(u),d=u.tag,u!==f||d!==5&&d!==27&&d!==6)&&(u=null)):(l=null,u=r),l!==u)){if(d=kn,g=`onMouseLeave`,p=`onMouseEnter`,m=`mouse`,(e===`pointerout`||e===`pointerover`)&&(d=Vn,g=`onPointerLeave`,p=`onPointerEnter`,m=`pointer`),f=l==null?c:Ct(l),h=u==null?c:Ct(u),c=new d(g,m+`leave`,l,n,i),c.target=f,c.relatedTarget=h,g=null,xt(i)===r&&(d=new d(p,m+`enter`,u,n,i),d.target=h,d.relatedTarget=f,g=d),f=g,l&&u)b:{for(d=Dd,p=l,m=u,h=0,g=p;g;g=d(g))h++;g=0;for(var _=m;_;_=d(_))g++;for(;0<h-g;)p=d(p),h--;for(;0<g-h;)m=d(m),g--;for(;h--;){if(p===m||m!==null&&p===m.alternate){d=p;break b}p=d(p),m=d(m)}d=null}else d=null;l!==null&&Od(s,c,l,d,!1),u!==null&&f!==null&&Od(s,f,u,d,!0)}}a:{if(c=r?Ct(r):window,l=c.nodeName&&c.nodeName.toLowerCase(),l===`select`||l===`input`&&c.type===`file`)var v=dr;else if(ar(c)){if(fr)v=xr;else{v=yr;var y=vr}}else l=c.nodeName,!l||l.toLowerCase()!==`input`||c.type!==`checkbox`&&c.type!==`radio`?r&&$t(r.elementType)&&(v=dr):v=br;if(v&&=v(e,r)){or(s,v,n,i);break a}y&&y(e,c,r),e===`focusout`&&r&&c.type===`number`&&r.memoizedProps.value!=null&&Gt(c,`number`,c.value)}switch(y=r?Ct(r):window,e){case`focusin`:(ar(y)||y.contentEditable===`true`)&&(kr=y,Ar=r,jr=null);break;case`focusout`:jr=Ar=kr=null;break;case`mousedown`:Mr=!0;break;case`contextmenu`:case`mouseup`:case`dragend`:Mr=!1,Nr(s,n,i);break;case`selectionchange`:if(Or)break;case`keydown`:case`keyup`:Nr(s,n,i)}var b;if(qn)b:{switch(e){case`compositionstart`:var x=`onCompositionStart`;break b;case`compositionend`:x=`onCompositionEnd`;break b;case`compositionupdate`:x=`onCompositionUpdate`;break b}x=void 0}else tr?$n(e,n)&&(x=`onCompositionEnd`):e===`keydown`&&n.keyCode===229&&(x=`onCompositionStart`);x&&(Xn&&n.locale!==`ko`&&(tr||x!==`onCompositionStart`?x===`onCompositionEnd`&&tr&&(b=vn()):(hn=i,gn=`value`in hn?hn.value:hn.textContent,tr=!0)),y=Ed(r,x),0<y.length&&(x=new Pn(x,e,null,n,i),s.push({event:x,listeners:y}),b?x.data=b:(b=er(n),b!==null&&(x.data=b)))),(b=Yn?nr(e,n):rr(e,n))&&(x=Ed(r,`onBeforeInput`),0<x.length&&(y=new Pn(`onBeforeInput`,`beforeinput`,null,n,i),s.push({event:y,listeners:x}),y.data=b)),md(s,e,r,n,i)}yd(s,t)})}function Td(e,t,n){return{instance:e,listener:t,currentTarget:n}}function Ed(e,t){for(var n=t+`Capture`,r=[];e!==null;){var i=e,a=i.stateNode;if(i=i.tag,i!==5&&i!==26&&i!==27||a===null||(i=fn(e,n),i!=null&&r.unshift(Td(e,i,a)),i=fn(e,t),i!=null&&r.push(Td(e,i,a))),e.tag===3)return r;e=e.return}return[]}function Dd(e){if(e===null)return null;do e=e.return;while(e&&e.tag!==5&&e.tag!==27);return e||null}function Od(e,t,n,r,i){for(var a=t._reactName,o=[];n!==null&&n!==r;){var s=n,c=s.alternate,l=s.stateNode;if(s=s.tag,c!==null&&c===r)break;s!==5&&s!==26&&s!==27||l===null||(c=l,i?(l=fn(n,a),l!=null&&o.unshift(Td(n,l,c))):i||(l=fn(n,a),l!=null&&o.push(Td(n,l,c)))),n=n.return}o.length!==0&&e.push({event:t,listeners:o})}var kd=/\r\n?/g,Ad=/\u0000|\uFFFD/g;function jd(e){return(typeof e==`string`?e:``+e).replace(kd,`
`).replace(Ad,``)}function Md(e,t){return t=jd(t),jd(e)===t}function $(e,t,n,r,a,o){switch(n){case`children`:typeof r==`string`?t===`body`||t===`textarea`&&r===``||Yt(e,r):(typeof r==`number`||typeof r==`bigint`)&&t!==`body`&&Yt(e,``+r);break;case`className`:Nt(e,`class`,r);break;case`tabIndex`:Nt(e,`tabindex`,r);break;case`dir`:case`role`:case`viewBox`:case`width`:case`height`:Nt(e,n,r);break;case`style`:Qt(e,r,o);break;case`data`:if(t!==`object`){Nt(e,`data`,r);break}case`src`:case`href`:if(r===``&&(t!==`a`||n!==`href`)||r==null||typeof r==`function`||typeof r==`symbol`||typeof r==`boolean`){e.removeAttribute(n);break}r=nn(``+r),e.setAttribute(n,r);break;case`action`:case`formAction`:if(typeof r==`function`){e.setAttribute(n,`javascript:throw new Error('A React form was unexpectedly submitted. If you called form.submit() manually, consider using form.requestSubmit() instead. If you\\'re trying to use event.stopPropagation() in a submit event handler, consider also calling event.preventDefault().')`);break}if(typeof o==`function`&&(n===`formAction`?(t!==`input`&&$(e,t,`name`,a.name,a,null),$(e,t,`formEncType`,a.formEncType,a,null),$(e,t,`formMethod`,a.formMethod,a,null),$(e,t,`formTarget`,a.formTarget,a,null)):($(e,t,`encType`,a.encType,a,null),$(e,t,`method`,a.method,a,null),$(e,t,`target`,a.target,a,null))),r==null||typeof r==`symbol`||typeof r==`boolean`){e.removeAttribute(n);break}r=nn(``+r),e.setAttribute(n,r);break;case`onClick`:r!=null&&(e.onclick=rn);break;case`onScroll`:r!=null&&Q(`scroll`,e);break;case`onScrollEnd`:r!=null&&Q(`scrollend`,e);break;case`dangerouslySetInnerHTML`:if(r!=null){if(typeof r!=`object`||!(`__html`in r))throw Error(i(61));if(n=r.__html,n!=null){if(a.children!=null)throw Error(i(60));e.innerHTML=n}}break;case`multiple`:e.multiple=r&&typeof r!=`function`&&typeof r!=`symbol`;break;case`muted`:e.muted=r&&typeof r!=`function`&&typeof r!=`symbol`;break;case`suppressContentEditableWarning`:case`suppressHydrationWarning`:case`defaultValue`:case`defaultChecked`:case`innerHTML`:case`ref`:break;case`autoFocus`:break;case`xlinkHref`:if(r==null||typeof r==`function`||typeof r==`boolean`||typeof r==`symbol`){e.removeAttribute(`xlink:href`);break}n=nn(``+r),e.setAttributeNS(`http://www.w3.org/1999/xlink`,`xlink:href`,n);break;case`contentEditable`:case`spellCheck`:case`draggable`:case`value`:case`autoReverse`:case`externalResourcesRequired`:case`focusable`:case`preserveAlpha`:r!=null&&typeof r!=`function`&&typeof r!=`symbol`?e.setAttribute(n,``+r):e.removeAttribute(n);break;case`inert`:case`allowFullScreen`:case`async`:case`autoPlay`:case`controls`:case`default`:case`defer`:case`disabled`:case`disablePictureInPicture`:case`disableRemotePlayback`:case`formNoValidate`:case`hidden`:case`loop`:case`noModule`:case`noValidate`:case`open`:case`playsInline`:case`readOnly`:case`required`:case`reversed`:case`scoped`:case`seamless`:case`itemScope`:r&&typeof r!=`function`&&typeof r!=`symbol`?e.setAttribute(n,``):e.removeAttribute(n);break;case`capture`:case`download`:!0===r?e.setAttribute(n,``):!1!==r&&r!=null&&typeof r!=`function`&&typeof r!=`symbol`?e.setAttribute(n,r):e.removeAttribute(n);break;case`cols`:case`rows`:case`size`:case`span`:r!=null&&typeof r!=`function`&&typeof r!=`symbol`&&!isNaN(r)&&1<=r?e.setAttribute(n,r):e.removeAttribute(n);break;case`rowSpan`:case`start`:r==null||typeof r==`function`||typeof r==`symbol`||isNaN(r)?e.removeAttribute(n):e.setAttribute(n,r);break;case`popover`:Q(`beforetoggle`,e),Q(`toggle`,e),Mt(e,`popover`,r);break;case`xlinkActuate`:Pt(e,`http://www.w3.org/1999/xlink`,`xlink:actuate`,r);break;case`xlinkArcrole`:Pt(e,`http://www.w3.org/1999/xlink`,`xlink:arcrole`,r);break;case`xlinkRole`:Pt(e,`http://www.w3.org/1999/xlink`,`xlink:role`,r);break;case`xlinkShow`:Pt(e,`http://www.w3.org/1999/xlink`,`xlink:show`,r);break;case`xlinkTitle`:Pt(e,`http://www.w3.org/1999/xlink`,`xlink:title`,r);break;case`xlinkType`:Pt(e,`http://www.w3.org/1999/xlink`,`xlink:type`,r);break;case`xmlBase`:Pt(e,`http://www.w3.org/XML/1998/namespace`,`xml:base`,r);break;case`xmlLang`:Pt(e,`http://www.w3.org/XML/1998/namespace`,`xml:lang`,r);break;case`xmlSpace`:Pt(e,`http://www.w3.org/XML/1998/namespace`,`xml:space`,r);break;case`is`:Mt(e,`is`,r);break;case`innerText`:case`textContent`:break;default:(!(2<n.length)||n[0]!==`o`&&n[0]!==`O`||n[1]!==`n`&&n[1]!==`N`)&&(n=en.get(n)||n,Mt(e,n,r))}}function Nd(e,t,n,r,a,o){switch(n){case`style`:Qt(e,r,o);break;case`dangerouslySetInnerHTML`:if(r!=null){if(typeof r!=`object`||!(`__html`in r))throw Error(i(61));if(n=r.__html,n!=null){if(a.children!=null)throw Error(i(60));e.innerHTML=n}}break;case`children`:typeof r==`string`?Yt(e,r):(typeof r==`number`||typeof r==`bigint`)&&Yt(e,``+r);break;case`onScroll`:r!=null&&Q(`scroll`,e);break;case`onScrollEnd`:r!=null&&Q(`scrollend`,e);break;case`onClick`:r!=null&&(e.onclick=rn);break;case`suppressContentEditableWarning`:case`suppressHydrationWarning`:case`innerHTML`:case`ref`:break;case`innerText`:case`textContent`:break;default:if(!Et.hasOwnProperty(n))a:{if(n[0]===`o`&&n[1]===`n`&&(a=n.endsWith(`Capture`),t=n.slice(2,a?n.length-7:void 0),o=e[pt]||null,o=o==null?null:o[n],typeof o==`function`&&e.removeEventListener(t,o,a),typeof r==`function`)){typeof o!=`function`&&o!==null&&(n in e?e[n]=null:e.hasAttribute(n)&&e.removeAttribute(n)),e.addEventListener(t,r,a);break a}n in e?e[n]=r:!0===r?e.setAttribute(n,``):Mt(e,n,r)}}}function Pd(e,t,n){switch(t){case`div`:case`span`:case`svg`:case`path`:case`a`:case`g`:case`p`:case`li`:break;case`img`:Q(`error`,e),Q(`load`,e);var r=!1,a=!1,o;for(o in n)if(n.hasOwnProperty(o)){var s=n[o];if(s!=null)switch(o){case`src`:r=!0;break;case`srcSet`:a=!0;break;case`children`:case`dangerouslySetInnerHTML`:throw Error(i(137,t));default:$(e,t,o,s,n,null)}}a&&$(e,t,`srcSet`,n.srcSet,n,null),r&&$(e,t,`src`,n.src,n,null);return;case`input`:Q(`invalid`,e);var c=o=s=a=null,l=null,u=null;for(r in n)if(n.hasOwnProperty(r)){var d=n[r];if(d!=null)switch(r){case`name`:a=d;break;case`type`:s=d;break;case`checked`:l=d;break;case`defaultChecked`:u=d;break;case`value`:o=d;break;case`defaultValue`:c=d;break;case`children`:case`dangerouslySetInnerHTML`:if(d!=null)throw Error(i(137,t));break;default:$(e,t,r,d,n,null)}}Wt(e,o,c,l,u,s,a,!1);return;case`select`:for(a in Q(`invalid`,e),r=s=o=null,n)if(n.hasOwnProperty(a)&&(c=n[a],c!=null))switch(a){case`value`:o=c;break;case`defaultValue`:s=c;break;case`multiple`:r=c;default:$(e,t,a,c,n,null)}t=o,n=s,e.multiple=!!r,t==null?n!=null&&Kt(e,!!r,n,!0):Kt(e,!!r,t,!1);return;case`textarea`:for(s in Q(`invalid`,e),o=a=r=null,n)if(n.hasOwnProperty(s)&&(c=n[s],c!=null))switch(s){case`value`:r=c;break;case`defaultValue`:a=c;break;case`children`:o=c;break;case`dangerouslySetInnerHTML`:if(c!=null)throw Error(i(91));break;default:$(e,t,s,c,n,null)}Jt(e,r,a,o);return;case`option`:for(l in n)if(n.hasOwnProperty(l)&&(r=n[l],r!=null))switch(l){case`selected`:e.selected=r&&typeof r!=`function`&&typeof r!=`symbol`;break;default:$(e,t,l,r,n,null)}return;case`dialog`:Q(`beforetoggle`,e),Q(`toggle`,e),Q(`cancel`,e),Q(`close`,e);break;case`iframe`:case`object`:Q(`load`,e);break;case`video`:case`audio`:for(r=0;r<_d.length;r++)Q(_d[r],e);break;case`image`:Q(`error`,e),Q(`load`,e);break;case`details`:Q(`toggle`,e);break;case`embed`:case`source`:case`link`:Q(`error`,e),Q(`load`,e);case`area`:case`base`:case`br`:case`col`:case`hr`:case`keygen`:case`meta`:case`param`:case`track`:case`wbr`:case`menuitem`:for(u in n)if(n.hasOwnProperty(u)&&(r=n[u],r!=null))switch(u){case`children`:case`dangerouslySetInnerHTML`:throw Error(i(137,t));default:$(e,t,u,r,n,null)}return;default:if($t(t)){for(d in n)n.hasOwnProperty(d)&&(r=n[d],r!==void 0&&Nd(e,t,d,r,n,void 0));return}}for(c in n)n.hasOwnProperty(c)&&(r=n[c],r!=null&&$(e,t,c,r,n,null))}function Fd(e,t,n,r){switch(t){case`div`:case`span`:case`svg`:case`path`:case`a`:case`g`:case`p`:case`li`:break;case`input`:var a=null,o=null,s=null,c=null,l=null,u=null,d=null;for(m in n){var f=n[m];if(n.hasOwnProperty(m)&&f!=null)switch(m){case`checked`:break;case`value`:break;case`defaultValue`:l=f;default:r.hasOwnProperty(m)||$(e,t,m,null,r,f)}}for(var p in r){var m=r[p];if(f=n[p],r.hasOwnProperty(p)&&(m!=null||f!=null))switch(p){case`type`:o=m;break;case`name`:a=m;break;case`checked`:u=m;break;case`defaultChecked`:d=m;break;case`value`:s=m;break;case`defaultValue`:c=m;break;case`children`:case`dangerouslySetInnerHTML`:if(m!=null)throw Error(i(137,t));break;default:m!==f&&$(e,t,p,m,r,f)}}Ut(e,s,c,l,u,d,o,a);return;case`select`:for(o in m=s=c=p=null,n)if(l=n[o],n.hasOwnProperty(o)&&l!=null)switch(o){case`value`:break;case`multiple`:m=l;default:r.hasOwnProperty(o)||$(e,t,o,null,r,l)}for(a in r)if(o=r[a],l=n[a],r.hasOwnProperty(a)&&(o!=null||l!=null))switch(a){case`value`:p=o;break;case`defaultValue`:c=o;break;case`multiple`:s=o;default:o!==l&&$(e,t,a,o,r,l)}t=c,n=s,r=m,p==null?!!r!=!!n&&(t==null?Kt(e,!!n,n?[]:``,!1):Kt(e,!!n,t,!0)):Kt(e,!!n,p,!1);return;case`textarea`:for(c in m=p=null,n)if(a=n[c],n.hasOwnProperty(c)&&a!=null&&!r.hasOwnProperty(c))switch(c){case`value`:break;case`children`:break;default:$(e,t,c,null,r,a)}for(s in r)if(a=r[s],o=n[s],r.hasOwnProperty(s)&&(a!=null||o!=null))switch(s){case`value`:p=a;break;case`defaultValue`:m=a;break;case`children`:break;case`dangerouslySetInnerHTML`:if(a!=null)throw Error(i(91));break;default:a!==o&&$(e,t,s,a,r,o)}qt(e,p,m);return;case`option`:for(var h in n)if(p=n[h],n.hasOwnProperty(h)&&p!=null&&!r.hasOwnProperty(h))switch(h){case`selected`:e.selected=!1;break;default:$(e,t,h,null,r,p)}for(l in r)if(p=r[l],m=n[l],r.hasOwnProperty(l)&&p!==m&&(p!=null||m!=null))switch(l){case`selected`:e.selected=p&&typeof p!=`function`&&typeof p!=`symbol`;break;default:$(e,t,l,p,r,m)}return;case`img`:case`link`:case`area`:case`base`:case`br`:case`col`:case`embed`:case`hr`:case`keygen`:case`meta`:case`param`:case`source`:case`track`:case`wbr`:case`menuitem`:for(var g in n)p=n[g],n.hasOwnProperty(g)&&p!=null&&!r.hasOwnProperty(g)&&$(e,t,g,null,r,p);for(u in r)if(p=r[u],m=n[u],r.hasOwnProperty(u)&&p!==m&&(p!=null||m!=null))switch(u){case`children`:case`dangerouslySetInnerHTML`:if(p!=null)throw Error(i(137,t));break;default:$(e,t,u,p,r,m)}return;default:if($t(t)){for(var _ in n)p=n[_],n.hasOwnProperty(_)&&p!==void 0&&!r.hasOwnProperty(_)&&Nd(e,t,_,void 0,r,p);for(d in r)p=r[d],m=n[d],!r.hasOwnProperty(d)||p===m||p===void 0&&m===void 0||Nd(e,t,d,p,r,m);return}}for(var v in n)p=n[v],n.hasOwnProperty(v)&&p!=null&&!r.hasOwnProperty(v)&&$(e,t,v,null,r,p);for(f in r)p=r[f],m=n[f],!r.hasOwnProperty(f)||p===m||p==null&&m==null||$(e,t,f,p,r,m)}function Id(e){switch(e){case`css`:case`script`:case`font`:case`img`:case`image`:case`input`:case`link`:return!0;default:return!1}}function Ld(){if(typeof performance.getEntriesByType==`function`){for(var e=0,t=0,n=performance.getEntriesByType(`resource`),r=0;r<n.length;r++){var i=n[r],a=i.transferSize,o=i.initiatorType,s=i.duration;if(a&&s&&Id(o)){for(o=0,s=i.responseEnd,r+=1;r<n.length;r++){var c=n[r],l=c.startTime;if(l>s)break;var u=c.transferSize,d=c.initiatorType;u&&Id(d)&&(c=c.responseEnd,o+=u*(c<s?1:(s-l)/(c-l)))}if(--r,t+=8*(a+o)/(i.duration/1e3),e++,10<e)break}}if(0<e)return t/e/1e6}return navigator.connection&&(e=navigator.connection.downlink,typeof e==`number`)?e:5}var Rd=null,zd=null;function Bd(e){return e.nodeType===9?e:e.ownerDocument}function Vd(e){switch(e){case`http://www.w3.org/2000/svg`:return 1;case`http://www.w3.org/1998/Math/MathML`:return 2;default:return 0}}function Hd(e,t){if(e===0)switch(t){case`svg`:return 1;case`math`:return 2;default:return 0}return e===1&&t===`foreignObject`?0:e}function Ud(e,t){return e===`textarea`||e===`noscript`||typeof t.children==`string`||typeof t.children==`number`||typeof t.children==`bigint`||typeof t.dangerouslySetInnerHTML==`object`&&t.dangerouslySetInnerHTML!==null&&t.dangerouslySetInnerHTML.__html!=null}var Wd=null;function Gd(){var e=window.event;return e&&e.type===`popstate`?e!==Wd&&(Wd=e,!0):(Wd=null,!1)}var Kd=typeof setTimeout==`function`?setTimeout:void 0,qd=typeof clearTimeout==`function`?clearTimeout:void 0,Jd=typeof Promise==`function`?Promise:void 0,Yd=typeof queueMicrotask==`function`?queueMicrotask:Jd===void 0?Kd:function(e){return Jd.resolve(null).then(e).catch(Xd)};function Xd(e){setTimeout(function(){throw e})}function Zd(e){return e===`head`}function Qd(e,t){var n=t,r=0;do{var i=n.nextSibling;if(e.removeChild(n),i&&i.nodeType===8){if(n=i.data,n===`/$`||n===`/&`){if(r===0){e.removeChild(i),Np(t);return}r--}else if(n===`$`||n===`$?`||n===`$~`||n===`$!`||n===`&`)r++;else if(n===`html`)pf(e.ownerDocument.documentElement);else if(n===`head`){n=e.ownerDocument.head,pf(n);for(var a=n.firstChild;a;){var o=a.nextSibling,s=a.nodeName;a[yt]||s===`SCRIPT`||s===`STYLE`||s===`LINK`&&a.rel.toLowerCase()===`stylesheet`||n.removeChild(a),a=o}}else n===`body`&&pf(e.ownerDocument.body)}n=i}while(n);Np(t)}function $d(e,t){var n=e;e=0;do{var r=n.nextSibling;if(n.nodeType===1?t?(n._stashedDisplay=n.style.display,n.style.display=`none`):(n.style.display=n._stashedDisplay||``,n.getAttribute(`style`)===``&&n.removeAttribute(`style`)):n.nodeType===3&&(t?(n._stashedText=n.nodeValue,n.nodeValue=``):n.nodeValue=n._stashedText||``),r&&r.nodeType===8){if(n=r.data,n===`/$`){if(e===0)break;e--}else n!==`$`&&n!==`$?`&&n!==`$~`&&n!==`$!`||e++}n=r}while(n)}function ef(e){var t=e.firstChild;for(t&&t.nodeType===10&&(t=t.nextSibling);t;){var n=t;switch(t=t.nextSibling,n.nodeName){case`HTML`:case`HEAD`:case`BODY`:ef(n),bt(n);continue;case`SCRIPT`:case`STYLE`:continue;case`LINK`:if(n.rel.toLowerCase()===`stylesheet`)continue}e.removeChild(n)}}function tf(e,t,n,r){for(;e.nodeType===1;){var i=n;if(e.nodeName.toLowerCase()!==t.toLowerCase()){if(!r&&(e.nodeName!==`INPUT`||e.type!==`hidden`))break}else if(!r){if(t===`input`&&e.type===`hidden`){var a=i.name==null?null:``+i.name;if(i.type===`hidden`&&e.getAttribute(`name`)===a)return e}else return e}else if(!e[yt])switch(t){case`meta`:if(!e.hasAttribute(`itemprop`))break;return e;case`link`:if(a=e.getAttribute(`rel`),a===`stylesheet`&&e.hasAttribute(`data-precedence`)||a!==i.rel||e.getAttribute(`href`)!==(i.href==null||i.href===``?null:i.href)||e.getAttribute(`crossorigin`)!==(i.crossOrigin==null?null:i.crossOrigin)||e.getAttribute(`title`)!==(i.title==null?null:i.title))break;return e;case`style`:if(e.hasAttribute(`data-precedence`))break;return e;case`script`:if(a=e.getAttribute(`src`),(a!==(i.src==null?null:i.src)||e.getAttribute(`type`)!==(i.type==null?null:i.type)||e.getAttribute(`crossorigin`)!==(i.crossOrigin==null?null:i.crossOrigin))&&a&&e.hasAttribute(`async`)&&!e.hasAttribute(`itemprop`))break;return e;default:return e}if(e=cf(e.nextSibling),e===null)break}return null}function nf(e,t,n){if(t===``)return null;for(;e.nodeType!==3;)if((e.nodeType!==1||e.nodeName!==`INPUT`||e.type!==`hidden`)&&!n||(e=cf(e.nextSibling),e===null))return null;return e}function rf(e,t){for(;e.nodeType!==8;)if((e.nodeType!==1||e.nodeName!==`INPUT`||e.type!==`hidden`)&&!t||(e=cf(e.nextSibling),e===null))return null;return e}function af(e){return e.data===`$?`||e.data===`$~`}function of(e){return e.data===`$!`||e.data===`$?`&&e.ownerDocument.readyState!==`loading`}function sf(e,t){var n=e.ownerDocument;if(e.data===`$~`)e._reactRetry=t;else if(e.data!==`$?`||n.readyState!==`loading`)t();else{var r=function(){t(),n.removeEventListener(`DOMContentLoaded`,r)};n.addEventListener(`DOMContentLoaded`,r),e._reactRetry=r}}function cf(e){for(;e!=null;e=e.nextSibling){var t=e.nodeType;if(t===1||t===3)break;if(t===8){if(t=e.data,t===`$`||t===`$!`||t===`$?`||t===`$~`||t===`&`||t===`F!`||t===`F`)break;if(t===`/$`||t===`/&`)return null}}return e}var lf=null;function uf(e){e=e.nextSibling;for(var t=0;e;){if(e.nodeType===8){var n=e.data;if(n===`/$`||n===`/&`){if(t===0)return cf(e.nextSibling);t--}else n!==`$`&&n!==`$!`&&n!==`$?`&&n!==`$~`&&n!==`&`||t++}e=e.nextSibling}return null}function df(e){e=e.previousSibling;for(var t=0;e;){if(e.nodeType===8){var n=e.data;if(n===`$`||n===`$!`||n===`$?`||n===`$~`||n===`&`){if(t===0)return e;t--}else n!==`/$`&&n!==`/&`||t++}e=e.previousSibling}return null}function ff(e,t,n){switch(t=Bd(n),e){case`html`:if(e=t.documentElement,!e)throw Error(i(452));return e;case`head`:if(e=t.head,!e)throw Error(i(453));return e;case`body`:if(e=t.body,!e)throw Error(i(454));return e;default:throw Error(i(451))}}function pf(e){for(var t=e.attributes;t.length;)e.removeAttributeNode(t[0]);bt(e)}var mf=/* @__PURE__ */ new Map,hf=/* @__PURE__ */ new Set;function gf(e){return typeof e.getRootNode==`function`?e.getRootNode():e.nodeType===9?e:e.ownerDocument}var _f=j.d;j.d={f:vf,r:yf,D:Sf,C:Cf,L:wf,m:Tf,X:Df,S:Ef,M:Of};function vf(){var e=_f.f(),t=bu();return e||t}function yf(e){var t=St(e);t!==null&&t.tag===5&&t.type===`form`?Ts(t):_f.r(e)}var bf=typeof document>`u`?null:document;function xf(e,t,n){var r=bf;if(r&&typeof t==`string`&&t){var i=Ht(t);i=`link[rel="`+e+`"][href="`+i+`"]`,typeof n==`string`&&(i+=`[crossorigin="`+n+`"]`),hf.has(i)||(hf.add(i),e={rel:e,crossOrigin:n,href:t},r.querySelector(i)===null&&(t=r.createElement(`link`),Pd(t,`link`,e),N(t),r.head.appendChild(t)))}}function Sf(e){_f.D(e),xf(`dns-prefetch`,e,null)}function Cf(e,t){_f.C(e,t),xf(`preconnect`,e,t)}function wf(e,t,n){_f.L(e,t,n);var r=bf;if(r&&e&&t){var i=`link[rel="preload"][as="`+Ht(t)+`"]`;t===`image`&&n&&n.imageSrcSet?(i+=`[imagesrcset="`+Ht(n.imageSrcSet)+`"]`,typeof n.imageSizes==`string`&&(i+=`[imagesizes="`+Ht(n.imageSizes)+`"]`)):i+=`[href="`+Ht(e)+`"]`;var a=i;switch(t){case`style`:a=Af(e);break;case`script`:a=Pf(e)}mf.has(a)||(e=f({rel:`preload`,href:t===`image`&&n&&n.imageSrcSet?void 0:e,as:t},n),mf.set(a,e),r.querySelector(i)!==null||t===`style`&&r.querySelector(jf(a))||t===`script`&&r.querySelector(Ff(a))||(t=r.createElement(`link`),Pd(t,`link`,e),N(t),r.head.appendChild(t)))}}function Tf(e,t){_f.m(e,t);var n=bf;if(n&&e){var r=t&&typeof t.as==`string`?t.as:`script`,i=`link[rel="modulepreload"][as="`+Ht(r)+`"][href="`+Ht(e)+`"]`,a=i;switch(r){case`audioworklet`:case`paintworklet`:case`serviceworker`:case`sharedworker`:case`worker`:case`script`:a=Pf(e)}if(!mf.has(a)&&(e=f({rel:`modulepreload`,href:e},t),mf.set(a,e),n.querySelector(i)===null)){switch(r){case`audioworklet`:case`paintworklet`:case`serviceworker`:case`sharedworker`:case`worker`:case`script`:if(n.querySelector(Ff(a)))return}r=n.createElement(`link`),Pd(r,`link`,e),N(r),n.head.appendChild(r)}}}function Ef(e,t,n){_f.S(e,t,n);var r=bf;if(r&&e){var i=wt(r).hoistableStyles,a=Af(e);t||=`default`;var o=i.get(a);if(!o){var s={loading:0,preload:null};if(o=r.querySelector(jf(a)))s.loading=5;else{e=f({rel:`stylesheet`,href:e,"data-precedence":t},n),(n=mf.get(a))&&Rf(e,n);var c=o=r.createElement(`link`);N(c),Pd(c,`link`,e),c._p=new Promise(function(e,t){c.onload=e,c.onerror=t}),c.addEventListener(`load`,function(){s.loading|=1}),c.addEventListener(`error`,function(){s.loading|=2}),s.loading|=4,Lf(o,t,r)}o={type:`stylesheet`,instance:o,count:1,state:s},i.set(a,o)}}}function Df(e,t){_f.X(e,t);var n=bf;if(n&&e){var r=wt(n).hoistableScripts,i=Pf(e),a=r.get(i);a||(a=n.querySelector(Ff(i)),a||(e=f({src:e,async:!0},t),(t=mf.get(i))&&zf(e,t),a=n.createElement(`script`),N(a),Pd(a,`link`,e),n.head.appendChild(a)),a={type:`script`,instance:a,count:1,state:null},r.set(i,a))}}function Of(e,t){_f.M(e,t);var n=bf;if(n&&e){var r=wt(n).hoistableScripts,i=Pf(e),a=r.get(i);a||(a=n.querySelector(Ff(i)),a||(e=f({src:e,async:!0,type:`module`},t),(t=mf.get(i))&&zf(e,t),a=n.createElement(`script`),N(a),Pd(a,`link`,e),n.head.appendChild(a)),a={type:`script`,instance:a,count:1,state:null},r.set(i,a))}}function kf(e,t,n,r){var a=(a=pe.current)?gf(a):null;if(!a)throw Error(i(446));switch(e){case`meta`:case`title`:return null;case`style`:return typeof n.precedence==`string`&&typeof n.href==`string`?(t=Af(n.href),n=wt(a).hoistableStyles,r=n.get(t),r||(r={type:`style`,instance:null,count:0,state:null},n.set(t,r)),r):{type:`void`,instance:null,count:0,state:null};case`link`:if(n.rel===`stylesheet`&&typeof n.href==`string`&&typeof n.precedence==`string`){e=Af(n.href);var o=wt(a).hoistableStyles,s=o.get(e);if(s||(a=a.ownerDocument||a,s={type:`stylesheet`,instance:null,count:0,state:{loading:0,preload:null}},o.set(e,s),(o=a.querySelector(jf(e)))&&!o._p&&(s.instance=o,s.state.loading=5),mf.has(e)||(n={rel:`preload`,as:`style`,href:n.href,crossOrigin:n.crossOrigin,integrity:n.integrity,media:n.media,hrefLang:n.hrefLang,referrerPolicy:n.referrerPolicy},mf.set(e,n),o||Nf(a,e,n,s.state))),t&&r===null)throw Error(i(528,``));return s}if(t&&r!==null)throw Error(i(529,``));return null;case`script`:return t=n.async,n=n.src,typeof n==`string`&&t&&typeof t!=`function`&&typeof t!=`symbol`?(t=Pf(n),n=wt(a).hoistableScripts,r=n.get(t),r||(r={type:`script`,instance:null,count:0,state:null},n.set(t,r)),r):{type:`void`,instance:null,count:0,state:null};default:throw Error(i(444,e))}}function Af(e){return`href="`+Ht(e)+`"`}function jf(e){return`link[rel="stylesheet"][`+e+`]`}function Mf(e){return f({},e,{"data-precedence":e.precedence,precedence:null})}function Nf(e,t,n,r){e.querySelector(`link[rel="preload"][as="style"][`+t+`]`)?r.loading=1:(t=e.createElement(`link`),r.preload=t,t.addEventListener(`load`,function(){return r.loading|=1}),t.addEventListener(`error`,function(){return r.loading|=2}),Pd(t,`link`,n),N(t),e.head.appendChild(t))}function Pf(e){return`[src="`+Ht(e)+`"]`}function Ff(e){return`script[async]`+e}function If(e,t,n){if(t.count++,t.instance===null)switch(t.type){case`style`:var r=e.querySelector(`style[data-href~="`+Ht(n.href)+`"]`);if(r)return t.instance=r,N(r),r;var a=f({},n,{"data-href":n.href,"data-precedence":n.precedence,href:null,precedence:null});return r=(e.ownerDocument||e).createElement(`style`),N(r),Pd(r,`style`,a),Lf(r,n.precedence,e),t.instance=r;case`stylesheet`:a=Af(n.href);var o=e.querySelector(jf(a));if(o)return t.state.loading|=4,t.instance=o,N(o),o;r=Mf(n),(a=mf.get(a))&&Rf(r,a),o=(e.ownerDocument||e).createElement(`link`),N(o);var s=o;return s._p=new Promise(function(e,t){s.onload=e,s.onerror=t}),Pd(o,`link`,r),t.state.loading|=4,Lf(o,n.precedence,e),t.instance=o;case`script`:return o=Pf(n.src),(a=e.querySelector(Ff(o)))?(t.instance=a,N(a),a):(r=n,(a=mf.get(o))&&(r=f({},n),zf(r,a)),e=e.ownerDocument||e,a=e.createElement(`script`),N(a),Pd(a,`link`,r),e.head.appendChild(a),t.instance=a);case`void`:return null;default:throw Error(i(443,t.type))}else t.type===`stylesheet`&&!(t.state.loading&4)&&(r=t.instance,t.state.loading|=4,Lf(r,n.precedence,e));return t.instance}function Lf(e,t,n){for(var r=n.querySelectorAll(`link[rel="stylesheet"][data-precedence],style[data-precedence]`),i=r.length?r[r.length-1]:null,a=i,o=0;o<r.length;o++){var s=r[o];if(s.dataset.precedence===t)a=s;else if(a!==i)break}a?a.parentNode.insertBefore(e,a.nextSibling):(t=n.nodeType===9?n.head:n,t.insertBefore(e,t.firstChild))}function Rf(e,t){e.crossOrigin??=t.crossOrigin,e.referrerPolicy??=t.referrerPolicy,e.title??=t.title}function zf(e,t){e.crossOrigin??=t.crossOrigin,e.referrerPolicy??=t.referrerPolicy,e.integrity??=t.integrity}var Bf=null;function Vf(e,t,n){if(Bf===null){var r=/* @__PURE__ */ new Map,i=Bf=/* @__PURE__ */ new Map;i.set(n,r)}else i=Bf,r=i.get(n),r||(r=/* @__PURE__ */ new Map,i.set(n,r));if(r.has(e))return r;for(r.set(e,null),n=n.getElementsByTagName(e),i=0;i<n.length;i++){var a=n[i];if(!(a[yt]||a[ft]||e===`link`&&a.getAttribute(`rel`)===`stylesheet`)&&a.namespaceURI!==`http://www.w3.org/2000/svg`){var o=a.getAttribute(t)||``;o=e+o;var s=r.get(o);s?s.push(a):r.set(o,[a])}}return r}function Hf(e,t,n){e=e.ownerDocument||e,e.head.insertBefore(n,t===`title`?e.querySelector(`head > title`):null)}function Uf(e,t,n){if(n===1||t.itemProp!=null)return!1;switch(e){case`meta`:case`title`:return!0;case`style`:if(typeof t.precedence!=`string`||typeof t.href!=`string`||t.href===``)break;return!0;case`link`:if(typeof t.rel!=`string`||typeof t.href!=`string`||t.href===``||t.onLoad||t.onError)break;switch(t.rel){case`stylesheet`:return e=t.disabled,typeof t.precedence==`string`&&e==null;default:return!0}case`script`:if(t.async&&typeof t.async!=`function`&&typeof t.async!=`symbol`&&!t.onLoad&&!t.onError&&t.src&&typeof t.src==`string`)return!0}return!1}function Wf(e){return!(e.type===`stylesheet`&&!(e.state.loading&3))}function Gf(e,t,n,r){if(n.type===`stylesheet`&&(typeof r.media!=`string`||!1!==matchMedia(r.media).matches)&&!(n.state.loading&4)){if(n.instance===null){var i=Af(r.href),a=t.querySelector(jf(i));if(a){t=a._p,typeof t==`object`&&t&&typeof t.then==`function`&&(e.count++,e=Jf.bind(e),t.then(e,e)),n.state.loading|=4,n.instance=a,N(a);return}a=t.ownerDocument||t,r=Mf(r),(i=mf.get(i))&&Rf(r,i),a=a.createElement(`link`),N(a);var o=a;o._p=new Promise(function(e,t){o.onload=e,o.onerror=t}),Pd(a,`link`,r),n.instance=a}e.stylesheets===null&&(e.stylesheets=/* @__PURE__ */ new Map),e.stylesheets.set(n,t),(t=n.state.preload)&&!(n.state.loading&3)&&(e.count++,n=Jf.bind(e),t.addEventListener(`load`,n),t.addEventListener(`error`,n))}}var Kf=0;function qf(e,t){return e.stylesheets&&e.count===0&&Xf(e,e.stylesheets),0<e.count||0<e.imgCount?function(n){var r=setTimeout(function(){if(e.stylesheets&&Xf(e,e.stylesheets),e.unsuspend){var t=e.unsuspend;e.unsuspend=null,t()}},6e4+t);0<e.imgBytes&&Kf===0&&(Kf=62500*Ld());var i=setTimeout(function(){if(e.waitingForImages=!1,e.count===0&&(e.stylesheets&&Xf(e,e.stylesheets),e.unsuspend)){var t=e.unsuspend;e.unsuspend=null,t()}},(e.imgBytes>Kf?50:800)+t);return e.unsuspend=n,function(){e.unsuspend=null,clearTimeout(r),clearTimeout(i)}}:null}function Jf(){if(this.count--,this.count===0&&(this.imgCount===0||!this.waitingForImages)){if(this.stylesheets)Xf(this,this.stylesheets);else if(this.unsuspend){var e=this.unsuspend;this.unsuspend=null,e()}}}var Yf=null;function Xf(e,t){e.stylesheets=null,e.unsuspend!==null&&(e.count++,Yf=/* @__PURE__ */ new Map,t.forEach(Zf,e),Yf=null,Jf.call(e))}function Zf(e,t){if(!(t.state.loading&4)){var n=Yf.get(e);if(n)var r=n.get(null);else{n=/* @__PURE__ */ new Map,Yf.set(e,n);for(var i=e.querySelectorAll(`link[data-precedence],style[data-precedence]`),a=0;a<i.length;a++){var o=i[a];(o.nodeName===`LINK`||o.getAttribute(`media`)!==`not all`)&&(n.set(o.dataset.precedence,o),r=o)}r&&n.set(null,r)}i=t.instance,o=i.getAttribute(`data-precedence`),a=n.get(o)||r,a===r&&n.set(null,i),n.set(o,i),this.count++,r=Jf.bind(this),i.addEventListener(`load`,r),i.addEventListener(`error`,r),a?a.parentNode.insertBefore(i,a.nextSibling):(e=e.nodeType===9?e.head:e,e.insertBefore(i,e.firstChild)),t.state.loading|=4}}var Qf={$$typeof:C,Provider:null,Consumer:null,_currentValue:oe,_currentValue2:oe,_threadCount:0};function $f(e,t,n,r,i,a,o,s,c){this.tag=1,this.containerInfo=e,this.pingCache=this.current=this.pendingChildren=null,this.timeoutHandle=-1,this.callbackNode=this.next=this.pendingContext=this.context=this.cancelPendingCommit=null,this.callbackPriority=0,this.expirationTimes=tt(-1),this.entangledLanes=this.shellSuspendCounter=this.errorRecoveryDisabledLanes=this.expiredLanes=this.warmLanes=this.pingedLanes=this.suspendedLanes=this.pendingLanes=0,this.entanglements=tt(0),this.hiddenUpdates=tt(null),this.identifierPrefix=r,this.onUncaughtError=i,this.onCaughtError=a,this.onRecoverableError=o,this.pooledCache=null,this.pooledCacheLanes=0,this.formState=c,this.incompleteTransitions=/* @__PURE__ */ new Map}function ep(e,t,n,r,i,a,o,s,c,l,u,d){return e=new $f(e,t,n,o,c,l,u,d,s),t=1,!0===a&&(t|=24),a=si(3,null,null,t),e.current=a,a.stateNode=e,t=aa(),t.refCount++,e.pooledCache=t,t.refCount++,a.memoizedState={element:r,isDehydrated:n,cache:t},Ra(a),e}function tp(e){return e?(e=ai,e):ai}function np(e,t,n,r,i,a){i=tp(i),r.context===null?r.context=i:r.pendingContext=i,r=Ba(t),r.payload={element:n},a=a===void 0?null:a,a!==null&&(r.callback=a),n=Va(e,r,t),n!==null&&(hu(n,e,t),Ha(n,e,t))}function rp(e,t){if(e=e.memoizedState,e!==null&&e.dehydrated!==null){var n=e.retryLane;e.retryLane=n!==0&&n<t?n:t}}function ip(e,t){rp(e,t),(e=e.alternate)&&rp(e,t)}function ap(e){if(e.tag===13||e.tag===31){var t=ni(e,67108864);t!==null&&hu(t,e,67108864),ip(e,67108864)}}function op(e){if(e.tag===13||e.tag===31){var t=pu();t=st(t);var n=ni(e,t);n!==null&&hu(n,e,t),ip(e,t)}}var sp=!0;function cp(e,t,n,r){var i=A.T;A.T=null;var a=j.p;try{j.p=2,up(e,t,n,r)}finally{j.p=a,A.T=i}}function lp(e,t,n,r){var i=A.T;A.T=null;var a=j.p;try{j.p=8,up(e,t,n,r)}finally{j.p=a,A.T=i}}function up(e,t,n,r){if(sp){var i=dp(r);if(i===null)wd(e,t,r,fp,n),Cp(e,r);else if(Tp(i,e,t,n,r))r.stopPropagation();else if(Cp(e,r),t&4&&-1<Sp.indexOf(e)){for(;i!==null;){var a=St(i);if(a!==null)switch(a.tag){case 3:if(a=a.stateNode,a.current.memoizedState.isDehydrated){var o=Xe(a.pendingLanes);if(o!==0){var s=a;for(s.pendingLanes|=2,s.entangledLanes|=2;o;){var c=1<<31-Ue(o);s.entanglements[1]|=c,o&=~c}rd(a),!(K&6)&&(tu=je()+500,id(0,!1))}}break;case 31:case 13:s=ni(a,2),s!==null&&hu(s,a,2),bu(),ip(a,2)}if(a=dp(r),a===null&&wd(e,t,r,fp,n),a===i)break;i=a}i!==null&&r.stopPropagation()}else wd(e,t,r,null,n)}}function dp(e){return e=on(e),pp(e)}var fp=null;function pp(e){if(fp=null,e=xt(e),e!==null){var t=o(e);if(t===null)e=null;else{var n=t.tag;if(n===13){if(e=s(t),e!==null)return e;e=null}else if(n===31){if(e=c(t),e!==null)return e;e=null}else if(n===3){if(t.stateNode.current.memoizedState.isDehydrated)return t.tag===3?t.stateNode.containerInfo:null;e=null}else t!==e&&(e=null)}}return fp=e,null}function mp(e){switch(e){case`beforetoggle`:case`cancel`:case`click`:case`close`:case`contextmenu`:case`copy`:case`cut`:case`auxclick`:case`dblclick`:case`dragend`:case`dragstart`:case`drop`:case`focusin`:case`focusout`:case`input`:case`invalid`:case`keydown`:case`keypress`:case`keyup`:case`mousedown`:case`mouseup`:case`paste`:case`pause`:case`play`:case`pointercancel`:case`pointerdown`:case`pointerup`:case`ratechange`:case`reset`:case`resize`:case`seeked`:case`submit`:case`toggle`:case`touchcancel`:case`touchend`:case`touchstart`:case`volumechange`:case`change`:case`selectionchange`:case`textInput`:case`compositionstart`:case`compositionend`:case`compositionupdate`:case`beforeblur`:case`afterblur`:case`beforeinput`:case`blur`:case`fullscreenchange`:case`focus`:case`hashchange`:case`popstate`:case`select`:case`selectstart`:return 2;case`drag`:case`dragenter`:case`dragexit`:case`dragleave`:case`dragover`:case`mousemove`:case`mouseout`:case`mouseover`:case`pointermove`:case`pointerout`:case`pointerover`:case`scroll`:case`touchmove`:case`wheel`:case`mouseenter`:case`mouseleave`:case`pointerenter`:case`pointerleave`:return 8;case`message`:switch(Me()){case Ne:return 2;case Pe:return 8;case Fe:case Ie:return 32;case Le:return 268435456;default:return 32}default:return 32}}var hp=!1,gp=null,_p=null,vp=null,yp=/* @__PURE__ */ new Map,bp=/* @__PURE__ */ new Map,xp=[],Sp=`mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset`.split(` `);function Cp(e,t){switch(e){case`focusin`:case`focusout`:gp=null;break;case`dragenter`:case`dragleave`:_p=null;break;case`mouseover`:case`mouseout`:vp=null;break;case`pointerover`:case`pointerout`:yp.delete(t.pointerId);break;case`gotpointercapture`:case`lostpointercapture`:bp.delete(t.pointerId)}}function wp(e,t,n,r,i,a){return e===null||e.nativeEvent!==a?(e={blockedOn:t,domEventName:n,eventSystemFlags:r,nativeEvent:a,targetContainers:[i]},t!==null&&(t=St(t),t!==null&&ap(t)),e):(e.eventSystemFlags|=r,t=e.targetContainers,i!==null&&t.indexOf(i)===-1&&t.push(i),e)}function Tp(e,t,n,r,i){switch(t){case`focusin`:return gp=wp(gp,e,t,n,r,i),!0;case`dragenter`:return _p=wp(_p,e,t,n,r,i),!0;case`mouseover`:return vp=wp(vp,e,t,n,r,i),!0;case`pointerover`:var a=i.pointerId;return yp.set(a,wp(yp.get(a)||null,e,t,n,r,i)),!0;case`gotpointercapture`:return a=i.pointerId,bp.set(a,wp(bp.get(a)||null,e,t,n,r,i)),!0}return!1}function Ep(e){var t=xt(e.target);if(t!==null){var n=o(t);if(n!==null){if(t=n.tag,t===13){if(t=s(n),t!==null){e.blockedOn=t,ut(e.priority,function(){op(n)});return}}else if(t===31){if(t=c(n),t!==null){e.blockedOn=t,ut(e.priority,function(){op(n)});return}}else if(t===3&&n.stateNode.current.memoizedState.isDehydrated){e.blockedOn=n.tag===3?n.stateNode.containerInfo:null;return}}}e.blockedOn=null}function Dp(e){if(e.blockedOn!==null)return!1;for(var t=e.targetContainers;0<t.length;){var n=dp(e.nativeEvent);if(n===null){n=e.nativeEvent;var r=new n.constructor(n.type,n);an=r,n.target.dispatchEvent(r),an=null}else return t=St(n),t!==null&&ap(t),e.blockedOn=n,!1;t.shift()}return!0}function Op(e,t,n){Dp(e)&&n.delete(t)}function kp(){hp=!1,gp!==null&&Dp(gp)&&(gp=null),_p!==null&&Dp(_p)&&(_p=null),vp!==null&&Dp(vp)&&(vp=null),yp.forEach(Op),bp.forEach(Op)}function Ap(e,n){e.blockedOn===n&&(e.blockedOn=null,hp||(hp=!0,t.unstable_scheduleCallback(t.unstable_NormalPriority,kp)))}var jp=null;function Mp(e){jp!==e&&(jp=e,t.unstable_scheduleCallback(t.unstable_NormalPriority,function(){jp===e&&(jp=null);for(var t=0;t<e.length;t+=3){var n=e[t],r=e[t+1],i=e[t+2];if(typeof r!=`function`){if(pp(r||n)===null)continue;break}var a=St(n);a!==null&&(e.splice(t,3),t-=3,Cs(a,{pending:!0,data:i,method:n.method,action:r},r,i))}}))}function Np(e){function t(t){return Ap(t,e)}gp!==null&&Ap(gp,e),_p!==null&&Ap(_p,e),vp!==null&&Ap(vp,e),yp.forEach(t),bp.forEach(t);for(var n=0;n<xp.length;n++){var r=xp[n];r.blockedOn===e&&(r.blockedOn=null)}for(;0<xp.length&&(n=xp[0],n.blockedOn===null);)Ep(n),n.blockedOn===null&&xp.shift();if(n=(e.ownerDocument||e).$$reactFormReplay,n!=null)for(r=0;r<n.length;r+=3){var i=n[r],a=n[r+1],o=i[pt]||null;if(typeof a==`function`)o||Mp(n);else if(o){var s=null;if(a&&a.hasAttribute(`formAction`)){if(i=a,o=a[pt]||null)s=o.formAction;else if(pp(i)!==null)continue}else s=o.action;typeof s==`function`?n[r+1]=s:(n.splice(r,3),r-=3),Mp(n)}}}function Pp(){function e(e){e.canIntercept&&e.info===`react-transition`&&e.intercept({handler:function(){return new Promise(function(e){return i=e})},focusReset:`manual`,scroll:`manual`})}function t(){i!==null&&(i(),i=null),r||setTimeout(n,20)}function n(){if(!r&&!navigation.transition){var e=navigation.currentEntry;e&&e.url!=null&&navigation.navigate(e.url,{state:e.getState(),info:`react-transition`,history:`replace`})}}if(typeof navigation==`object`){var r=!1,i=null;return navigation.addEventListener(`navigate`,e),navigation.addEventListener(`navigatesuccess`,t),navigation.addEventListener(`navigateerror`,t),setTimeout(n,100),function(){r=!0,navigation.removeEventListener(`navigate`,e),navigation.removeEventListener(`navigatesuccess`,t),navigation.removeEventListener(`navigateerror`,t),i!==null&&(i(),i=null)}}}function Fp(e){this._internalRoot=e}Ip.prototype.render=Fp.prototype.render=function(e){var t=this._internalRoot;if(t===null)throw Error(i(409));var n=t.current;np(n,pu(),e,t,null,null)},Ip.prototype.unmount=Fp.prototype.unmount=function(){var e=this._internalRoot;if(e!==null){this._internalRoot=null;var t=e.containerInfo;np(e.current,2,null,e,null,null),bu(),t[mt]=null}};function Ip(e){this._internalRoot=e}Ip.prototype.unstable_scheduleHydration=function(e){if(e){var t=lt();e={blockedOn:null,target:e,priority:t};for(var n=0;n<xp.length&&t!==0&&t<xp[n].priority;n++);xp.splice(n,0,e),n===0&&Ep(e)}};var Lp=n.version;if(Lp!==`19.2.5`)throw Error(i(527,Lp,`19.2.5`));j.findDOMNode=function(e){var t=e._reactInternals;if(t===void 0)throw typeof e.render==`function`?Error(i(188)):(e=Object.keys(e).join(`,`),Error(i(268,e)));return e=u(t),e=e===null?null:d(e),e=e===null?null:e.stateNode,e};var Rp={bundleType:0,version:`19.2.5`,rendererPackageName:`react-dom`,currentDispatcherRef:A,reconcilerVersion:`19.2.5`};if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<`u`){var zp=__REACT_DEVTOOLS_GLOBAL_HOOK__;if(!zp.isDisabled&&zp.supportsFiber)try{Be=zp.inject(Rp),Ve=zp}catch{}}e.createRoot=function(e,t){if(!a(e))throw Error(i(299));var n=!1,r=``,o=Ks,s=qs,c=Js;return t!=null&&(!0===t.unstable_strictMode&&(n=!0),t.identifierPrefix!==void 0&&(r=t.identifierPrefix),t.onUncaughtError!==void 0&&(o=t.onUncaughtError),t.onCaughtError!==void 0&&(s=t.onCaughtError),t.onRecoverableError!==void 0&&(c=t.onRecoverableError)),t=ep(e,1,!1,null,null,n,r,null,o,s,c,Pp),e[mt]=t.current,Sd(e),new Fp(t)}})),S=/* @__PURE__ */ l(((e,t)=>{function n(){if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<`u`&&typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE==`function`)try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(n)}catch(e){console.error(e)}}n(),t.exports=x()})),C=/* @__PURE__ */ f(v(),1),w=S();function T({search:e=``,storage:t}={}){let n=new URLSearchParams(e).get(`lang`),r;try{r=t?.getItem(`vpylab-locale`)}catch{}let i=[`ko`,`en`].includes(n)?n:[`ko`,`en`].includes(r)?r:`ko`;if(n===i)try{t?.setItem(`vpylab-locale`,i)}catch{}return i}var E=e=>{let t,n=/* @__PURE__ */ new Set,r=(e,r)=>{let i=typeof e==`function`?e(t):e;if(!Object.is(i,t)){let e=t;t=r??(typeof i!=`object`||!i)?i:Object.assign({},t,i),n.forEach(n=>n(t,e))}},i=()=>t,a={setState:r,getState:i,getInitialState:()=>o,subscribe:e=>(n.add(e),()=>n.delete(e))},o=t=e(r,i,a);return a},D=(e=>e?E(e):E),O=e=>e;function k(e,t=O){let n=C.useSyncExternalStore(e.subscribe,C.useCallback(()=>t(e.getState()),[e,t]),C.useCallback(()=>t(e.getInitialState()),[e,t]));return C.useDebugValue(n),n}var ee=e=>{let t=D(e),n=e=>k(t,e);return Object.assign(n,t),n},te=(e=>e?ee(e):ee),ne=`vpylab-progress`,re=`vpylab-progress-owner`;function ie(){try{return JSON.parse(localStorage.getItem(ne)||`{}`)||{}}catch{return{}}}function ae(){try{return localStorage.getItem(re)||``}catch{return``}}function A(e,t){try{localStorage.setItem(ne,JSON.stringify(e)),t&&localStorage.setItem(re,t)}catch{}}function j(e){let t={};for(let n of e||[]){if(!n||typeof n.mission_id!=`string`)continue;let e=Number.isFinite(n.score)?n.score:0,r=t[n.mission_id];r&&r.score>=e||(t[n.mission_id]={score:e,passed:!0,completedAt:n.created_at||(/* @__PURE__ */ new Date()).toISOString()})}return t}function oe(e,t){let n={...e||{}};for(let[e,r]of Object.entries(t||{})){let t=n[e];t?.passed&&t.score>=r.score||(n[e]=r)}return n}var se=[`slide-blue`,`weaver-pastel`,`apricot-notes`,`creative-light`,`deep-dark`,`ocean-breeze`,`sunset-glow`,`forest-night`,`lavender-dream`,`midnight-purple`,`rose-garden`,`cyber-neon`],ce={"slide-blue":{label:`슬라이드 블루`,dark:!1},"weaver-pastel":{label:`위버 파스텔`,dark:!1},"apricot-notes":{label:`살구빛 노트`,dark:!1},"creative-light":{label:`크리에이티브`,icon:`☀️`,dark:!1},"deep-dark":{label:`딥 다크`,icon:`🌙`,dark:!0},"ocean-breeze":{label:`바다 바람`,icon:`🌊`,dark:!1},"sunset-glow":{label:`노을빛`,icon:`🌅`,dark:!1},"forest-night":{label:`깊은 숲`,icon:`🌲`,dark:!0},"lavender-dream":{label:`라벤더`,icon:`💜`,dark:!1},"midnight-purple":{label:`자정 퍼플`,icon:`🔮`,dark:!0},"rose-garden":{label:`장미 정원`,icon:`🌹`,dark:!1},"cyber-neon":{label:`사이버 네온`,icon:`⚡`,dark:!0}},le=null;async function ue(e){let{supabase:t}={supabase:null},{data:{user:n}}=await t.auth.getUser();if(!n)return;let{data:r,error:i}=await t.from(`vpylab_submissions`).select(`mission_id, score, created_at`).eq(`user_id`,n.id).eq(`passed`,!0);if(i||!Array.isArray(r))return;let a=ae(),o=a&&a!==n.id?{}:M.getState().missionProgress,s=j(r);for(let[e,r]of Object.entries(o))r?.passed&&!s[e]&&await t.from(`vpylab_submissions`).insert({user_id:n.id,mission_id:e,code:`(synced from localStorage)`,score:r.score,passed:!0});let c=oe(a&&a!==n.id?{}:M.getState().missionProgress,s);A(c,n.id),e({missionProgress:c})}var M=te(e=>({theme:localStorage.getItem(`vpylab-theme`)||`slide-blue`,setTheme:t=>{document.documentElement.setAttribute(`data-theme`,t),localStorage.setItem(`vpylab-theme`,t),e({theme:t})},locale:T({search:window.location.search,storage:localStorage}),setLocale:t=>{localStorage.setItem(`vpylab-locale`,t),e({locale:t})},missionProgress:ie(),completeMission:(t,n)=>e(e=>{let r=e.missionProgress[t];if(r&&r.score>=n)return e;let i={...e.missionProgress,[t]:{score:n,passed:!0,completedAt:(/* @__PURE__ */ new Date()).toISOString()}};return A(i),{missionProgress:i}}),getMissionScore:e=>M.getState().missionProgress[e]?.score??null,getCompletedCount:e=>{let t=M.getState();return Object.entries(t.missionProgress).filter(([t,n])=>t.startsWith(e)&&n.passed).length},syncProgressToServer:()=>(le||=ue(e).finally(()=>{le=null}),le),clearProgressOnSignOut:()=>{if(ae()){try{localStorage.removeItem(ne),localStorage.removeItem(re)}catch{}e({missionProgress:{}})}},THEMES:se,THEME_META:ce})),de=localStorage.getItem(`vpylab-theme`)||`slide-blue`;document.documentElement.setAttribute(`data-theme`,de);function fe(e,t={AUTO_FIT:`auto-fit`,MANUAL:`manual`}){let n={fitPadding:1.8,fitMinDistance:1e-9,continuousFit:!1,framingLerpFactor:.25,centerLerpFactor:.12,zoomLerpFactor:.03,defaultDistance:10/Math.tan(Math.PI/6),defaultFov:60,preserveDirectionOnCenter:!0,ignoreTypes:[`GridHelper`,`AxesHelper`,`AmbientLight`,`DirectionalLight`,`PointLight`]};return class{constructor(r,i,a,o={}){this.camera=r,this.controls=i,this.scene=a,this.options={...n,...o},this.mode=t.AUTO_FIT,this._autoEnabled=!0,this._centerPinned=null,this._targetCenter=new e.Vector3(0,0,0),this._targetDistance=this.options.defaultDistance,this._currentCenter=new e.Vector3(0,0,0),this._currentDistance=this.options.defaultDistance,this._lastBounds=null,this._hasFit=!1,this._userInteracted=!1,this._frameCount=0,this._homeBox=new e.Box3,this._homeSeen=/* @__PURE__ */ new WeakSet,this._codeAutoscale=!1,this._explicitRange=null,this._followTarget=null,this._onUserInteraction=()=>{this._autoEnabled=!1,this._explicitRange=null,this._centerPinned=null,this.mode!==t.MANUAL&&(this.mode=t.MANUAL,this._userInteracted=!0)};let s=i.domElement;s&&(this._pointerStart=null,this._onPointerDown=e=>{this._pointerStart=[e.clientX,e.clientY]},this._onPointerMove=e=>{this._pointerStart&&(this.controls.enableRotate!==!1||this.controls.enablePan!==!1)&&Math.hypot(e.clientX-this._pointerStart[0],e.clientY-this._pointerStart[1])>3&&this._onUserInteraction()},this._onPointerEnd=()=>{this._pointerStart=null},s.addEventListener(`pointerdown`,this._onPointerDown),s.addEventListener(`pointermove`,this._onPointerMove),s.addEventListener(`pointerup`,this._onPointerEnd),s.addEventListener(`pointercancel`,this._onPointerEnd),this._onWheel=()=>{this.controls.enableZoom!==!1&&this._onUserInteraction()},s.addEventListener(`wheel`,this._onWheel))}_getVPythonObjects(){let e=[],t=this.options.ignoreTypes;return this.scene.traverse(n=>{if(n!==this.scene){for(let e=n;e&&e!==this.scene;e=e.parent)if(e.visible===!1)return;n.isLight||t.some(e=>n.constructor.name===e)||n.type!==`GridHelper`&&n.type!==`AxesHelper`&&(n.isGroup&&n.parent===this.scene||(n.isMesh||n.isLine||n.isPoints)&&!n.parent?.isGroup)&&e.push(n)}}),e}_expandBoxByObject(e,t){let n=!1;if(t.isGroup)return t.traverse(r=>{if(!r.isMesh&&!r.isLine&&!r.isPoints||!r.geometry)return;for(let e=r;e&&e!==t.parent;e=e.parent)if(e.visible===!1)return;let i=r.geometry.getAttribute(`position`);if(r.geometry.boundingBox&&r.geometry.userData.vpBoundsVersion===i?.version||(r.geometry.computeBoundingBox(),r.geometry.userData.vpBoundsVersion=i?.version),!r.geometry.boundingBox)return;let a=r.geometry.boundingBox.clone();a.applyMatrix4(r.matrixWorld),e.union(a),n=!0}),n;if((t.isMesh||t.isLine||t.isPoints)&&t.geometry){let n=t.geometry.getAttribute(`position`);if(t.geometry.boundingBox&&t.geometry.userData.vpBoundsVersion===n?.version||(t.geometry.computeBoundingBox(),t.geometry.userData.vpBoundsVersion=n?.version),!t.geometry.boundingBox)return!1;let r=t.geometry.boundingBox.clone();return r.applyMatrix4(t.matrixWorld),e.union(r),!0}return!1}_computeCameraState(){let t=this._getVPythonObjects();if(t.length===0)return null;let n=new e.Box3,r=!1;for(let e of t)r=this._expandBoxByObject(n,e)||r;if(!r||n.isEmpty())return null;let i=new e.Vector3,a=new e.Vector3;return n.getCenter(i),n.getSize(a),{center:i,size:a,radius:a.length()/2}}_distanceForBounds(e){let t=this.camera.fov*(Math.PI/180),n=this.camera.aspect,r=2*Math.atan(Math.tan(t/2)*Math.min(1,n)),i=e*this.options.fitPadding/Math.tan(r/2);return i=Math.max(i,this.options.fitMinDistance),i}isContinuousFit(){return!!(this.options.continuousFit||this._codeAutoscale)}_resetHome(){this._homeBox.makeEmpty(),this._homeSeen=/* @__PURE__ */ new WeakSet}_absorbNewObjects(t=!1){let n=!1,r=new e.Box3;for(let e of this._getVPythonObjects())this._homeSeen.has(e)||e.userData?.vpTrail&&!t||(r.makeEmpty(),this._expandBoxByObject(r,e)&&!r.isEmpty()&&[r.min.x,r.min.y,r.min.z,r.max.x,r.max.y,r.max.z].every(Number.isFinite)&&(this._homeSeen.add(e),(this._homeBox.isEmpty()||!this._homeBox.containsBox(r))&&(this._homeBox.union(r),n=!0)));return n}_homeState(){if(this._homeBox.isEmpty())return null;let t=new e.Vector3,n=new e.Vector3;return this._homeBox.getCenter(t),this._homeBox.getSize(n),{center:t,size:n,radius:n.length()/2}}_fitState(e){return!e||!this._centerPinned?e:{...e,radius:e.radius+e.center.distanceTo(this._centerPinned),center:this._centerPinned.clone()}}_autoFit(){if(!this._autoEnabled||this.mode===t.MANUAL)return;this.scene.updateMatrixWorld(!0);let n=this.isContinuousFit();n||this._absorbNewObjects();let r=this._fitState(n?this._computeCameraState():this._homeState());r?(this._targetCenter.copy(r.center),this._targetDistance=this._distanceForBounds(r.radius),this._lastBounds=r,this._hasFit=!0):(this._targetCenter.copy(this._centerPinned||new e.Vector3),this._targetDistance=this.options.defaultDistance)}update(){if(this._frameCount++,this.updateClipPlanes(),this._followTarget){if(!this._followTarget.parent)this._followTarget=null,this.mode=this._autoEnabled?t.AUTO_FIT:t.MANUAL;else{let t=new e.Vector3;if(this._followTarget.getWorldPosition(t),this._currentDistance=this._currentCameraDistance(),this._autoEnabled&&(this.scene.updateMatrixWorld(!0),this.isContinuousFit()||this._absorbNewObjects())){let e=this._computeCameraState();e&&(this._currentDistance=this._distanceForBounds(e.radius+e.center.distanceTo(t)))}this._targetDistance=this._currentDistance;let n=new e.Vector3().subVectors(this.camera.position,this.controls.target);n.lengthSq()<1e-24?n.set(0,0,1):n.normalize(),this._targetCenter.copy(t),this._currentCenter.copy(t),this.controls.target.copy(t),this.camera.position.copy(t).addScaledVector(n,this._currentDistance),this._cameraLimits(this._currentDistance);return}}if(this.mode===t.MANUAL)return;this.scene.updateMatrixWorld(!0);let n=this.isContinuousFit(),r=null;n?r=this._computeCameraState():this._absorbNewObjects()&&(r=this._homeState()),r=this._fitState(r),r&&(this._targetCenter.copy(r.center),this._targetDistance=this._distanceForBounds(r.radius),this._hasFit=!0,this._lastBounds=r);let i=n?this.options.centerLerpFactor:this.options.framingLerpFactor,a=n?this.options.zoomLerpFactor:this.options.framingLerpFactor;if(this._currentCenter.lerp(this._targetCenter,i),this._currentDistance+=(this._targetDistance-this._currentDistance)*a,!n){let e=1e-6*Math.max(this._targetDistance,1e-9);this._currentCenter.distanceTo(this._targetCenter)<=e&&this._currentCenter.copy(this._targetCenter),Math.abs(this._targetDistance-this._currentDistance)<=e&&(this._currentDistance=this._targetDistance)}let o=new e.Vector3;o.subVectors(this.camera.position,this.controls.target),o.lengthSq()<1e-24?o.set(0,0,1):o.normalize(),this.controls.target.copy(this._currentCenter),this._cameraLimits(this._currentDistance),this.camera.position.copy(this._currentCenter).addScaledVector(o,this._currentDistance)}resetToAutoFit({keepCenter:e=!1}={}){this._autoEnabled=!0,e||(this._centerPinned=null),this._syncCurrentView(),this.mode=t.AUTO_FIT,this._userInteracted=!1,this._followTarget=null,this._explicitRange=null,this._resetHome(),this.scene.updateMatrixWorld(!0),this._absorbNewObjects(!0),this._autoFit()}fitOnce(){if(this._codeAutoscale=!1,this.scene.updateMatrixWorld(!0),this._followTarget?.parent){let t=this._computeCameraState(),n=this._followTarget.getWorldPosition(new e.Vector3);t&&this._applyDistance(this._distanceForBounds(t.radius+t.center.distanceTo(n))),this._resetHome(),this._absorbNewObjects(!0)}else this.resetToAutoFit()}setContinuousFit(e){this.options.continuousFit=!!e,this.options.continuousFit?this._followTarget?this._autoEnabled=!0:this.resetToAutoFit():(this._codeAutoscale=!1,this.mode===t.AUTO_FIT&&!this._followTarget&&this._syncCurrentView(),this.scene.updateMatrixWorld(!0),this._resetHome(),this._absorbNewObjects(!0))}onCodeStart(){this._autoEnabled=!0,this._centerPinned=null,this.controls.enableZoom=this.controls.enableRotate=this.controls.enablePan=!0,this.mode=t.AUTO_FIT,this._userInteracted=!1,this._frameCount=0,this._followTarget=null,this._explicitRange=null,this._resetHome(),this._codeAutoscale=!1,this.controls.reset?.(),this.controls.target.set(0,0,0),this._currentCenter.set(0,0,0),this._targetCenter.set(0,0,0),this._currentDistance=this.options.defaultDistance/Math.min(1,this.camera.aspect||1),this._targetDistance=this._currentDistance,this.camera.position.set(0,0,this._currentDistance),this.camera.up.set(0,1,0),this.camera.fov=this.options.defaultFov,this.camera.updateProjectionMatrix(),this.camera.lookAt(this.controls.target),this.controls.update?.(),this._lastBounds=null,this._hasFit=!1}getMode(){return this.mode}setExplicitRange(e){!Number.isFinite(e)||e<=0||(this._autoEnabled=!1,this.mode=t.MANUAL,this._userInteracted=!0,this._explicitRange=e,this._applyDistance(this._distanceForRange(e)))}_distanceForRange(e){let t=this.camera.fov*(Math.PI/180),n=this.camera.aspect||1;return(n>=1?e:e/n)/Math.tan(t/2)}_syncCurrentView(){this._currentCenter.copy(this.controls.target),this._targetCenter.copy(this.controls.target),this._currentDistance=this._currentCameraDistance(),this._targetDistance=this._currentDistance}updateClipPlanes(){let e=this._currentCameraDistance();if(!(e>0)||!Number.isFinite(e))return;this.scene.updateMatrixWorld(!0);let t=this._computeCameraState(),n=t?this.camera.position.distanceTo(t.center)+t.radius:0,r=Math.max(1e-12,e/1e3),i=Math.max(r*100,e*100,n*1.1);(r!==this.camera.near||i!==this.camera.far)&&(this.camera.near=r,this.camera.far=i,this.camera.updateProjectionMatrix())}_cameraLimits(e){e>0&&Number.isFinite(e)&&(this.controls.minDistance=Math.min(this.controls.minDistance??1,e/10),this.controls.maxDistance=Math.max(this.controls.maxDistance??100,e*2),this.updateClipPlanes())}resize(e,n){if(!(e>0&&n>0))return;let r=this.getRange();this.camera.aspect=e/n,this.camera.updateProjectionMatrix(),this.mode===t.MANUAL||this._followTarget?this._applyDistance(this._distanceForRange(r)):this._autoFit()}_applyDistance(e){this._cameraLimits(e),this._targetDistance=e,this._currentDistance=e;let t=this._viewDirection();this.camera.position.copy(this.controls.target).addScaledVector(t,e),this._currentCenter.copy(this.controls.target),this._targetCenter.copy(this.controls.target),this.updateClipPlanes()}_viewDirection(){let t=new e.Vector3().subVectors(this.camera.position,this.controls.target);return t.lengthSq()<1e-24?t.set(0,0,1):t.normalize(),t}_currentCameraDistance(){let e=this.camera.position.distanceTo(this.controls.target);return e>1e-12?e:this._currentDistance}setForward(n,r,i){let a=new e.Vector3(n,r,i);if(a.lengthSq()<1e-24)return;a.normalize();let o=this._currentCameraDistance();this.camera.position.copy(this.controls.target).addScaledVector(a,-o),this.mode===t.MANUAL&&(this._currentDistance=o,this._targetDistance=o),this.camera.lookAt(this.controls.target)}setUp(t,n,r){let i=new e.Vector3(t,n,r);i.lengthSq()<1e-24||(this.camera.up.copy(i.normalize()),this.controls._quat?.setFromUnitVectors(this.camera.up,new e.Vector3(0,1,0)),this.controls._quatInverse?.copy(this.controls._quat).invert(),this.camera.lookAt(this.controls.target))}setFov(e){if(!Number.isFinite(e)||e<=0||e>=Math.PI)return;let n=this.getRange();this.camera.fov=180/Math.PI*e,this.camera.updateProjectionMatrix(),this.mode===t.MANUAL?this._applyDistance(this._distanceForRange(n)):this.mode===t.AUTO_FIT&&this._autoFit()}setCameraPos(n,r,i){this._autoEnabled=!1,this._centerPinned=null,this.mode=t.MANUAL,this._userInteracted=!0,this._followTarget=null;let a=new e.Vector3(n,r,i),o=a.clone().sub(this.camera.position);this.controls.target.add(o),this.camera.position.copy(a),this._currentCenter.copy(this.controls.target),this._targetCenter.copy(this.controls.target)}setCameraAxis(n,r,i){this._autoEnabled=!1,this._centerPinned=null;let a=new e.Vector3(n,r,i);a.lengthSq()<1e-24||(this.mode=t.MANUAL,this._userInteracted=!0,this._followTarget=null,this.controls.target.copy(this.camera.position).add(a),this._currentCenter.copy(this.controls.target),this._targetCenter.copy(this.controls.target),this._currentDistance=a.length(),this._targetDistance=this._currentDistance,this._cameraLimits(this._currentDistance),this._explicitRange=this.getRange(),this.camera.lookAt(this.controls.target))}followObject(n){if(this._followTarget=n||null,n){if(this._autoEnabled){this.scene.updateMatrixWorld(!0);let t=this._computeCameraState(),r=n.getWorldPosition(new e.Vector3);t&&this._applyDistance(this._distanceForBounds(t.radius+t.center.distanceTo(r)))}this.mode=t.MANUAL,this._currentDistance=this._currentCameraDistance(),this._targetDistance=this._currentDistance;let r=n.getWorldPosition(new e.Vector3),i=this._viewDirection();this.controls.target.copy(r),this._currentCenter.copy(r),this._targetCenter.copy(r),this.camera.position.copy(r).addScaledVector(i,this._currentDistance)}else this.mode=this._autoEnabled?t.AUTO_FIT:t.MANUAL,this._userInteracted=!0}getRange(){return this._rangeForDistance(this._currentCameraDistance())}_rangeForDistance(e){let t=this.camera.fov*(Math.PI/180),n=this.camera.aspect||1,r=e*Math.tan(t/2);return n>=1?r:r*n}getState(){let t=new e.Vector3().subVectors(this.controls.target,this.camera.position);t.lengthSq()<1e-24?t.set(0,0,-1):t.normalize();let n=this.camera.position,r=this.controls.target,i=this.camera.up;return{pos:[n.x,n.y,n.z],center:[r.x,r.y,r.z],forward:[t.x,t.y,t.z],up:[i.x,i.y,i.z],range:this.getRange(),fov:this.camera.fov*(Math.PI/180),aspect:this.camera.aspect||1,autoscale:this._autoEnabled}}setExplicitCenter(n,r,i){if(this._centerPinned=new e.Vector3(n,r,i),this.mode=this._autoEnabled?t.AUTO_FIT:t.MANUAL,this._userInteracted=!0,this._followTarget=null,this.options.preserveDirectionOnCenter){let t=new e.Vector3(n,r,i).sub(this.controls.target);this.camera.position.add(t)}this._targetCenter.set(n,r,i),this._currentCenter.set(n,r,i),this.controls.target.copy(this._currentCenter)}setPreserveDirectionOnCenter(e){this.options.preserveDirectionOnCenter=!!e}setAutoscale(e){this._codeAutoscale=!!e,this._followTarget?this._autoEnabled=!!e:e?this.resetToAutoFit({keepCenter:!0}):(this._autoEnabled=!1,this.mode=t.MANUAL,this._userInteracted=!0)}dispose(){let e=this.controls?.domElement;e&&(e.removeEventListener(`pointerdown`,this._onPointerDown),e.removeEventListener(`pointermove`,this._onPointerMove),e.removeEventListener(`pointerup`,this._onPointerEnd),e.removeEventListener(`pointercancel`,this._onPointerEnd),e.removeEventListener(`wheel`,this._onWheel))}}}var pe=fe(e);function me(){function e(e,t){for(let n=0;n<t;n++){let r=n/t,i=.5+.5*Math.sin(r*63+.8*Math.sin(r*19));e.fillStyle=`rgb(${170+60*i}, ${117+88*i}, ${87+86*i})`,e.fillRect(0,n,t,1)}e.fillStyle=`#b66a47`,e.beginPath(),e.ellipse(t*.61,t*.61,t*.075,t*.026,.04,0,2*Math.PI),e.fill()}function t(e,t){let n=e.createLinearGradient(0,0,t,0);n.addColorStop(0,`#8b5a2b`),n.addColorStop(.5,`#a0522d`),n.addColorStop(1,`#6f4518`),e.fillStyle=n,e.fillRect(0,0,t,t);for(let n=0;n<80;n++){let n=Math.random()*t;e.strokeStyle=`rgba(60, 30, 10, ${.05+Math.random()*.2})`,e.lineWidth=.5+Math.random()*2,e.beginPath(),e.moveTo(0,n),e.bezierCurveTo(t*.3,n+(Math.random()-.5)*25,t*.7,n+(Math.random()-.5)*25,t,n+(Math.random()-.5)*5),e.stroke()}}function n(e,t){let n=e.createLinearGradient(0,0,t,t);n.addColorStop(0,`#c8c8c8`),n.addColorStop(.5,`#909090`),n.addColorStop(1,`#a8a8a8`),e.fillStyle=n,e.fillRect(0,0,t,t);for(let n=0;n<600;n++){let n=Math.random()*t;e.strokeStyle=`rgba(255,255,255,${Math.random()*.12})`,e.lineWidth=.5,e.beginPath(),e.moveTo(Math.random()*t,n),e.lineTo(Math.random()*t,n),e.stroke()}}function r(e,t){e.fillStyle=`#5a5a50`,e.fillRect(0,0,t,t);for(let n=0;n<40;n++){let n=Math.random()*t,r=Math.random()*t,i=12+Math.random()*30,a=e.createRadialGradient(n-i*.3,r-i*.3,i*.1,n,r,i),o=25+Math.random()*30;a.addColorStop(0,`hsl(${o}, 18%, ${45+Math.random()*20}%)`),a.addColorStop(1,`#3a3a30`),e.fillStyle=a,e.beginPath(),e.arc(n,r,i,0,Math.PI*2),e.fill()}}function i(e,t){e.fillStyle=`#888884`,e.fillRect(0,0,t,t);for(let n=0;n<7e3;n++){let n=Math.random()*t,r=Math.random()*t,i=Math.random();e.fillStyle=i<.3?`rgba(40,40,40,${.5+Math.random()*.5})`:i<.6?`rgba(170,170,170,${.5+Math.random()*.4})`:i<.85?`rgba(220,220,220,${.3+Math.random()*.3})`:`rgba(180, 90, 60, ${.4+Math.random()*.4})`,e.fillRect(n,r,2,2)}}function a(e,t){e.fillStyle=`#5e564a`,e.fillRect(0,0,t,t);for(let n=0;n<280;n++){let n=Math.random()*t,r=Math.random()*t,i=3+Math.random()*9;e.fillStyle=`hsl(${20+Math.random()*40}, ${10+Math.random()*20}%, ${30+Math.random()*35}%)`,e.beginPath(),e.arc(n,r,i,0,Math.PI*2),e.fill()}}function o(e,t){e.fillStyle=`#a09078`,e.fillRect(0,0,t,t);let n=e.getImageData(0,0,t,t);for(let e=0;e<n.data.length;e+=4){let t=(Math.random()-.5)*60;n.data[e]=Math.max(0,Math.min(255,n.data[e]+t)),n.data[e+1]=Math.max(0,Math.min(255,n.data[e+1]+t)),n.data[e+2]=Math.max(0,Math.min(255,n.data[e+2]+t))}e.putImageData(n,0,0)}function s(e,t){for(let n=0;n<t;n+=32)for(let r=0;r<t;r+=32)e.fillStyle=`hsl(${(r+n)/t*360%360}, 55%, 50%)`,e.fillRect(r,n,32,32);e.fillStyle=`rgba(0,0,0,0.08)`;for(let n=0;n<30;n++){let n=Math.random()*t;e.fillRect(0,n,t,1)}let n=e.createRadialGradient(t/2,t/2,t*.3,t/2,t/2,t*.7);n.addColorStop(0,`rgba(0,0,0,0)`),n.addColorStop(1,`rgba(0,0,0,0.25)`),e.fillStyle=n,e.fillRect(0,0,t,t)}function c(e,t){e.fillStyle=`#e0d8c0`,e.fillRect(0,0,t,t);for(let n=0;n<4500;n++){let n=Math.random()*t,r=Math.random()*t,i=Math.random();e.fillStyle=i>.5?`rgba(255,255,255,${i*.35})`:`rgba(100,80,60,${(1-i)*.3})`,e.fillRect(n,r,1.5,1.5)}}function l(e,t){e.fillStyle=`#fce4ec`,e.fillRect(0,0,t,t);for(let n=0;n<4;n++)for(let r=0;r<4;r++)u(e,(r+.5)*t/4,(n+.5)*t/4,18+Math.random()*8)}function u(e,t,n,r){e.save(),e.translate(t,n),e.rotate(Math.random()*Math.PI),e.fillStyle=`hsl(${330+Math.random()*30}, 75%, 60%)`;for(let t=0;t<6;t++)e.rotate(Math.PI/3),e.beginPath(),e.ellipse(0,-r*.5,r*.32,r*.55,0,0,Math.PI*2),e.fill();e.fillStyle=`#fff59d`,e.beginPath(),e.arc(0,0,r*.22,0,Math.PI*2),e.fill(),e.restore()}function d(e,t){e.fillStyle=`#1565c0`,e.fillRect(0,0,t,t),e.fillStyle=`#388e3c`;for(let n=0;n<6;n++){let n=Math.random()*t,r=Math.random()*t;e.beginPath();for(let t=0;t<24;t++){let i=t/24*Math.PI*2,a=25+Math.random()*45,o=n+Math.cos(i)*a,s=r+Math.sin(i)*a;t===0?e.moveTo(o,s):e.lineTo(o,s)}e.closePath(),e.fill()}e.fillStyle=`rgba(255,255,255,0.35)`;for(let n=0;n<12;n++){let n=Math.random()*t,r=Math.random()*t;e.beginPath(),e.arc(n,r,8+Math.random()*16,0,Math.PI*2),e.fill()}}function f(e,t){e.fillStyle=`#3a1810`,e.fillRect(0,0,t,t);for(let n=0;n<t;n+=24){let r=Math.floor(n/24)%2*32;for(let i=-64;i<t;i+=64)e.fillStyle=`hsl(${10+Math.random()*8}, ${55+Math.random()*15}%, ${30+Math.random()*15}%)`,e.fillRect(i+r+1,n+1,62,22)}}function p(e,t){for(let n=0;n<t;n+=32)for(let r=0;r<t;r+=32)e.fillStyle=(r+n)/32%2==0?`#1f1f1f`:`#f0f0f0`,e.fillRect(r,n,32,32)}function m(e,t){e.fillStyle=`#fafafa`,e.fillRect(0,0,t,t),e.strokeStyle=`#666`,e.lineWidth=1;for(let n=0;n<=t;n+=32)e.beginPath(),e.moveTo(n,0),e.lineTo(n,t),e.moveTo(0,n),e.lineTo(t,n),e.stroke()}function h(e,t){e.fillStyle=`#01020a`,e.fillRect(0,0,t,t);for(let n=0;n<800;n++)e.fillStyle=`rgba(255,255,255,${.1+Math.random()*.7})`,e.fillRect(Math.random()*t,Math.random()*t,1,1);let n=t/2,r=t/2;for(let i=0;i<7e3;i++){let i=Math.random(),a=Math.floor(Math.random()*3)/3*Math.PI*2,o=i*Math.PI*4+a,s=i*t*.42,c=(Math.random()-.5)*30,l=n+Math.cos(o)*s+c,u=r+Math.sin(o)*s+c;e.fillStyle=`hsla(${200+Math.random()*60}, 80%, ${55+Math.random()*35}%, ${.3+Math.random()*.4})`,e.fillRect(l,u,2,2)}let i=e.createRadialGradient(n,r,4,n,r,70);i.addColorStop(0,`rgba(255,240,200,0.95)`),i.addColorStop(.5,`rgba(255,170,110,0.4)`),i.addColorStop(1,`rgba(0,0,0,0)`),e.fillStyle=i,e.fillRect(0,0,t,t)}function g(e,t){e.fillStyle=`#070024`,e.fillRect(0,0,t,t);for(let[n,r,i]of[[233,30,99],[156,39,176],[63,81,181],[0,188,212]])for(let a=0;a<10;a++){let a=Math.random()*t,o=Math.random()*t,s=35+Math.random()*90,c=e.createRadialGradient(a,o,0,a,o,s);c.addColorStop(0,`rgba(${n},${r},${i},0.55)`),c.addColorStop(.5,`rgba(${n},${r},${i},0.2)`),c.addColorStop(1,`rgba(${n},${r},${i},0)`),e.fillStyle=c,e.beginPath(),e.arc(a,o,s,0,Math.PI*2),e.fill()}for(let n=0;n<250;n++)e.fillStyle=`rgba(255,255,255,${.4+Math.random()*.6})`,e.fillRect(Math.random()*t,Math.random()*t,1,1)}function _(e,t){let n=e.createLinearGradient(0,0,0,t);n.addColorStop(0,`#4fc3f7`),n.addColorStop(1,`#01579b`),e.fillStyle=n,e.fillRect(0,0,t,t);for(let n=0;n<70;n++){let r=Math.random()*t;e.strokeStyle=`rgba(255,255,255,${.08+Math.random()*.22})`,e.lineWidth=.8+Math.random()*1.8,e.beginPath();for(let i=0;i<=t;i+=4){let t=r+Math.sin(i*.04+n)*3;i===0?e.moveTo(i,t):e.lineTo(i,t)}e.stroke()}for(let n=0;n<50;n++)e.fillStyle=`rgba(255,255,255,${Math.random()*.6})`,e.fillRect(Math.random()*t,Math.random()*t,2,2)}function v(e,t){e.fillStyle=`#180400`,e.fillRect(0,0,t,t);for(let n=0;n<16;n++){let n=Math.random()*t,r=Math.random()*t,i=30+Math.random()*70,a=e.createRadialGradient(n,r,0,n,r,i);a.addColorStop(0,`#ffeb3b`),a.addColorStop(.3,`#ff5722`),a.addColorStop(.7,`#bf360c`),a.addColorStop(1,`rgba(40,10,0,0)`),e.fillStyle=a,e.beginPath(),e.arc(n,r,i,0,Math.PI*2),e.fill()}for(let n=0;n<35;n++){e.strokeStyle=`rgba(15,5,0,${.5+Math.random()*.4})`,e.lineWidth=1+Math.random()*3,e.beginPath();let n=Math.random()*t,r=Math.random()*t;e.moveTo(n,r);for(let t=0;t<5;t++)n+=(Math.random()-.5)*40,r+=(Math.random()-.5)*40,e.lineTo(n,r);e.stroke()}}function y(e,t){let n=e.createLinearGradient(0,0,t,t);n.addColorStop(0,`#e1f5fe`),n.addColorStop(.5,`#81d4fa`),n.addColorStop(1,`#b3e5fc`),e.fillStyle=n,e.fillRect(0,0,t,t);for(let n=0;n<40;n++){e.strokeStyle=`rgba(255,255,255,${.3+Math.random()*.45})`,e.lineWidth=.8+Math.random()*1.4,e.beginPath();let n=Math.random()*t,r=Math.random()*t,i=4+Math.floor(Math.random()*3);for(let t=0;t<i;t++){let a=t/i*Math.PI*2+Math.random(),o=12+Math.random()*35;e.moveTo(n,r),e.lineTo(n+Math.cos(a)*o,r+Math.sin(a)*o)}e.stroke()}for(let n=0;n<120;n++)e.fillStyle=`rgba(255,255,255,${Math.random()*.55})`,e.fillRect(Math.random()*t,Math.random()*t,2,2)}function b(e,t){e.fillStyle=`#0a3a1a`,e.fillRect(0,0,t,t),e.strokeStyle=`#4caf50`,e.lineWidth=1.5;for(let n=0;n<100;n++){let n=Math.floor(t/32*Math.random())*32,r=Math.floor(t/32*Math.random())*32,i=Math.random()<.5,a=(1+Math.floor(Math.random()*4))*32;e.beginPath(),e.moveTo(n,r),i?e.lineTo(n+a,r):e.lineTo(n,r+a),e.stroke()}e.fillStyle=`#ffc107`;for(let n=0;n<30;n++){let n=Math.floor(t/32*Math.random())*32,r=Math.floor(t/32*Math.random())*32;e.beginPath(),e.arc(n,r,3,0,Math.PI*2),e.fill()}e.fillStyle=`#212121`;for(let n=0;n<4;n++){let n=Math.floor(Math.random()*(t/32-2))*32,r=Math.floor(Math.random()*(t/32-1))*32;e.fillRect(n,r,64,32)}}function x(e,t){let n=e.createLinearGradient(0,t,0,0);n.addColorStop(0,`#bf360c`),n.addColorStop(.4,`#ff5722`),n.addColorStop(.75,`#ffc107`),n.addColorStop(1,`rgba(255,235,59,0.2)`),e.fillStyle=n,e.fillRect(0,0,t,t);for(let n=0;n<35;n++){let n=Math.random()*t,r=t,i=Math.random()*t*.6,a=12+Math.random()*32,o=e.createLinearGradient(n,r,n,i);o.addColorStop(0,`#ff5722`),o.addColorStop(.6,`#ffeb3b`),o.addColorStop(1,`rgba(255,255,255,0)`),e.fillStyle=o,e.beginPath(),e.moveTo(n-a/2,r),e.quadraticCurveTo(n,i,n+a/2,r),e.fill()}for(let n=0;n<70;n++)e.fillStyle=`rgba(255,${Math.random()*200+55}, 0, ${Math.random()*.8})`,e.fillRect(Math.random()*t,Math.random()*t,2,2)}return{sun(e,t){e.fillStyle=`#f7c46f`,e.fillRect(0,0,t,t)},moon:i,jupiter:e,saturn:e,wood:t,metal:n,stones:r,granite:i,gravel:a,rough:o,rug:s,stucco:c,flower:l,earth:d,earth_dark:d,brick:f,checker:p,grid:m,galaxy:h,nebula:g,water:_,lava:v,ice:y,circuit:b,fire:x}}var he=/* @__PURE__ */ new Map,ge=/* @__PURE__ */ new Map;function _e(){return Promise.all([...ge.values()])}var ve=new e.TextureLoader;ve.setCrossOrigin(`anonymous`);var ye={jupiter:globalThis.__VPYLAB_ASSETS__?.planets?.jupiter||``,saturn:globalThis.__VPYLAB_ASSETS__?.planets?.saturn||``,sun:globalThis.__VPYLAB_ASSETS__?.planets?.sun||``,earth:globalThis.__VPYLAB_ASSETS__?.planets?.earth||``,earth_dark:globalThis.__VPYLAB_ASSETS__?.planets?.earth_dark||``,moon:globalThis.__VPYLAB_ASSETS__?.planets?.moon||``},be=me();function xe(e,t){return Ce(e)}Object.keys(be);function Se(e){return typeof e==`string`?e.startsWith(`/`)&&!e.startsWith(`//`)&&!e.includes(`\\`)||e.startsWith(`https://`)||e.startsWith(`http://`)||e.startsWith(`data:image/`):!1}function Ce(t){if(!t||typeof t!=`string`)return null;if(he.has(t))return he.get(t);let n=null;if(t.startsWith(`preset:`)){let r=t.slice(7);n=we(r),ye[r]&&ge.set(t,new Promise(t=>{new e.ImageLoader().load(ye[r],e=>{n.dispose(),n.image=e,n.needsUpdate=!0,t()},void 0,t)}))}else if(Se(t)){let r,i=new Promise(e=>{r=e});ge.set(t,i.then(e=>{e||he.delete(t),ge.delete(t)})),n=ve.load(globalThis.__VPYLAB_ASSETS__?.images?.[t]||t,()=>r(!0),void 0,e=>{console.warn(`[texture] 로드 실패: ${t}`,e?.message||e),globalThis.__VPYLAB_TEXTURE_FAILED__?.(t),r(!1)}),n.colorSpace=e.SRGBColorSpace,n.wrapS=e.RepeatWrapping,n.wrapT=e.RepeatWrapping}else be[t]&&(n=we(t));return n&&he.set(t,n),n}function we(t){let n=document.createElement(`canvas`);n.width=256,n.height=256;let r=n.getContext(`2d`);(be[t]||be.checker)(r,256);let i=new e.CanvasTexture(n);return i.colorSpace=e.SRGBColorSpace,i.wrapS=e.RepeatWrapping,i.wrapT=e.RepeatWrapping,i}function Te(){let e=-1/0,t=[];return(n,r,i=!1)=>{let a=[...r.position.toArray(),...r.quaternion.toArray(),...r.projectionMatrix.elements],o=a.some((e,n)=>Math.abs(e-(t[n]??1/0))>1e-10);return!i&&!o&&n-e<500?!1:(t=a,e=n,!0)}}function Ee(e){if(typeof e!=`string`)return null;let t=e.replace(/^https:\/\/greatsong\.github\.io\/dugun-assets\//,``).replace(/^https:\/\/(?:raw\.githubusercontent\.com\/greatsong\/dugun-assets\/|github\.com\/greatsong\/dugun-assets\/(?:blob|raw)\/)(?:refs\/heads\/)?main\//,``);return/^audio\/(?:[\w-]+\/)*[\w.-]+\.(?:mp3|m4a)$/i.test(t)?`https://raw.githubusercontent.com/greatsong/dugun-assets/main/`+t:null}function De(e,t,n){let r=/* @__PURE__ */ new Set,i=null;function a(e){if(!e||!r.delete(e))return;i===e&&(i=null);let{media:n,source:a}=e;n.onended=n.onerror=null,n.pause(),n.removeAttribute(`src`),n.load(),a.disconnect(),t()}function o(o,s,c=!1){if(s&&a(i),!s&&r.size-Number(!!i)>=4)return;let l=e();if(!l)return;let u=new Audio;u.crossOrigin=`anonymous`,u.loop=c;let d=l.context.createMediaElementSource(u);d.connect(l);let f={url:o,media:u,source:d};r.add(f),s&&(i=f);let p=()=>{r.has(f)&&(a(f),n(o))};u.onended=()=>a(f),u.onerror=p,u.src=o,u.play().catch(p),t()}return{play:o,get count(){return r.size},get musicUrl(){return i?.url??null},stopMusic(){a(i)},stopAll(){for(let e of r)a(e)}}}var Oe={piano:{attack:.01,tail:.16,partials:[[1,.72],[2,.2],[3,.08]]},musicbox:{attack:.006,tail:.28,partials:[[1,.78],[2,.16],[3.01,.06]]},felt:{attack:.012,tail:.19,partials:[[1,.82],[2.001,.14],[3.006,.04]]},marimba:{attack:.004,tail:.14,partials:[[1,.77],[4,.18],[9.93,.05]]},glass:{attack:.007,tail:.86,partials:[[1,.64],[2.71,.21],[4.08,.11],[5.43,.04]]}};function ke(e,t,n,r,i,a,o){let s=e[i<.5?0:1];if(n<130||n>1050)return null;let c=t.createBufferSource();c.buffer=s,c.playbackRate.value=n/261.625565;let l=Math.min(r+.18,s.duration/c.playbackRate.value),u=a+l,d=t.createGain();return d.gain.setValueAtTime(0,a),d.gain.linearRampToValueAtTime(i,a+Math.min(.006,l/4)),d.gain.setValueAtTime(i,Math.max(a+l/4,u-.18)),d.gain.linearRampToValueAtTime(0,u),c.connect(d),d.connect(o),c.start(a),c.stop(u),{source:c,gain:d,end:u}}var Ae=[globalThis.__VPYLAB_ASSETS__?.felt?.[0]||``,globalThis.__VPYLAB_ASSETS__?.felt?.[1]||``],je=/* @__PURE__ */ new WeakMap;function Me(e){if(!Ae[0]||!Ae[1]||!e?.decodeAudioData||!e.createBufferSource||typeof fetch!=`function`)return null;let t=je.get(e);return t?.failedAt&&Date.now()-t.failedAt>15e3&&(t=null),t||(t=[],je.set(e,t),Ae.forEach((n,r)=>{Promise.resolve().then(()=>fetch(n)).then(e=>{if(!e.ok)throw Error(`음원 로딩 실패`);return e.arrayBuffer()}).then(t=>e.decodeAudioData(t)).then(e=>{t[r]=e}).catch(()=>{t.failedAt=Date.now()})})),t}function Ne(e,t,n,r,i,a){let o=Me(e);return!o||!o[0]||!o[1]?null:ke(o,e,t,n,r,i,a)}function Pe(e,t){let n=e.createGain(),r=e.createConvolver(),i=e.createGain(),a=e.createBuffer(2,Math.ceil(e.sampleRate*.8),e.sampleRate),o=104729;for(let e=0;e<a.numberOfChannels;e++){let t=a.getChannelData(e);for(let e=0;e<t.length;e++)o=Math.imul(o,1664525)+1013904223>>>0,t[e]=(o/2147483648-1)*Math.exp(-7*e/t.length)}return r.buffer=a,i.gain.value=.18,n.connect(t),n.connect(r),r.connect(i),i.connect(t),{input:n,close(){let t=e.currentTime||0;for(let e of[n,i])try{e.gain.cancelScheduledValues?.(t),e.gain.setValueAtTime(e.gain.value,t),e.gain.linearRampToValueAtTime(0,t+.02)}catch{}setTimeout(()=>{for(let e of[n,r,i])try{e.disconnect()}catch{}},60)}}}var Fe=null,Ie=null,Le=null,Re=null,ze=!1,Be=null,Ve=8,He=1/0,Ue=.45,We=.018,Ge=null,Ke=.6,qe=!1,Je=0,Ye=null,Xe=/* @__PURE__ */ new Map,Ze=/* @__PURE__ */ new Set,Qe=/* @__PURE__ */ new Set,$e=/* @__PURE__ */ new Set,et={volume:Ke,muted:qe,playing:!1,voiceCount:0,pendingCount:0},tt=De(()=>Ke>0&&vt()?Ge:null,nt,e=>{let t=`음원을 재생할 수 없습니다. / Could not play audio: `+e;console.warn(t),globalThis.dispatchEvent?.(new CustomEvent(`vpylab-audio-error`,{detail:t}))});function nt(){let e=[...Xe.values()].filter(e=>!e.retiring).length+tt.count,t=e>0||Ze.size>0||Qe.size>0||Ye!==null,n=Ze.size+Qe.size+0;if(et.volume!==Ke||et.muted!==qe||et.playing!==t||et.voiceCount!==e||et.pendingCount!==n){et={volume:Ke,muted:qe,playing:t,voiceCount:e,pendingCount:n};for(let e of $e)e(et)}}function rt(){return et}function it(e){return $e.add(e),()=>$e.delete(e)}function at(e,t){typeof e.cancelAndHoldAtTime==`function`?e.cancelAndHoldAtTime(t):(e.cancelScheduledValues?.(t),e.setValueAtTime(Math.max(0,e.value),t))}function ot(e){Fe?.close(),Fe=null,Ge=e.createGain(),Ge.gain.value=Ke*Ue;let t=Ge;if(typeof e.createDynamicsCompressor==`function`){let n=e.createDynamicsCompressor();n.threshold.value=-18,n.knee.value=12,n.ratio.value=12,n.attack.value=.003,n.release.value=.18,t.connect(n),t=n}if(typeof e.createWaveShaper==`function`){let n=e.createWaveShaper(),r=/* @__PURE__ */ new Float32Array(2049);for(let e=0;e<r.length;e++){let t=e/(r.length-1)*2-1;r[e]=.85*Math.tanh(t/.85)}n.curve=r,n.oversample=`2x`,t.connect(n),t=n}t.connect(e.destination)}function st(e){e.connect(Ge)}function ct(e,t,n=10,r=[],i=`lesson`,a=null){let o={source:e,gain:t,nodes:r,group:i,note:a,start:a?.start??Ie?.currentTime??0,retiring:!1,timer:null},s=()=>{if(Xe.has(e)){clearTimeout(o.timer),Xe.delete(e);try{e.stop?.()}catch{}for(let n of[e,t,...r])try{n?.disconnect?.()}catch{}nt()}};o.cleanup=s,Xe.set(e,o),e.addEventListener?.(`ended`,s,{once:!0});let c=()=>{!o.retiring&&a&&Ie?.state!==`closed`&&Ie.currentTime<a.end?o.timer=setTimeout(c,1e3):s()};o.timer=setTimeout(c,Math.max(.03,n)*1e3+250),nt()}function lt(e){if(e.retiring)return;e.retiring=!0;let t=Ie?.currentTime||0;try{at(e.gain.gain,t),e.gain.gain.linearRampToValueAtTime(0,t+We),e.source.stop(e.start>t?t:t+We+.002)}catch{}clearTimeout(e.timer),e.timer=setTimeout(e.cleanup,25)}function ut(e,t){if(Ze.size>=256)return null;let n=Je,r=setTimeout(()=>{Ze.delete(r),n===Je&&e(),nt()},Math.max(0,Math.min(6e4,Number(t)||0)));return Ze.add(r),nt(),r}function dt(){Le=null,Fe?.close(),Fe=null,Je+=1,Ye?.(),an(),tt.stopAll();for(let e of Qe)e();Qe.clear();for(let e of Ze)clearTimeout(e);Ze.clear();for(let e of Xe.values())lt(e);nt()}var ft=null;function pt(e){ft=e}var mt=null;function ht(e){mt=e}var gt=[`C`,`C#`,`D`,`D#`,`E`,`F`,`F#`,`G`,`G#`,`A`,`A#`,`B`];function _t(e){let t=Number(e);if(!Number.isFinite(t)||t<=0)return null;let n=Math.round(69+12*Math.log2(t/440)),r=Math.floor(n/12)-1;return`${gt[(n%12+12)%12]}${r}`}function vt(){let e=globalThis.AudioContext||globalThis.webkitAudioContext;return e?(Ie&&Ie.state!==`closed`||(Ie=new e,ot(Ie),Me(Ie)),Ie.state===`suspended`&&Ie.resume().catch(()=>{}),Ie):null}function yt(){let e=globalThis.navigator;if(!e)return!1;let t=e.userAgent||``,n=e.platform||``,r=e.maxTouchPoints||0;return/iPad|iPhone|iPod/.test(t)||n===`MacIntel`&&r>1}var bt=`data:audio/wav;base64,UklGRqQMAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YYAMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==`;async function xt(){return!yt()||ze?!0:(Be||=(async()=>{try{let e=document.createElement(`audio`);e.src=bt,e.preload=`auto`,e.playsInline=!0,e.setAttribute(`playsinline`,``),e.setAttribute(`webkit-playsinline`,``),await e.play(),ze=!0}catch{}return ze})().finally(()=>{Be=null}),Be)}function St(e){try{let t=e.createBuffer(1,1,22050),n=e.createBufferSource();n.buffer=t;let r=e.createGain();r.gain.value=0,n.connect(r),st(r),n.start(0),n.stop(e.currentTime+.01),ct(n,r,.01)}catch{}}async function Ct(){let e=vt();if(!e)return!1;let t=Je,n=xt();if(e.state===`running`){let e=await n;return!yt()||e}return Re||=(async()=>{try{await e.resume()}catch{}if(t!==Je)return!1;St(e);let r=await n;return e.state,yt()?e.state===`running`&&r:e.state===`running`})().finally(()=>{Re=null}),Re}function wt(e=`lesson`){let t=0,n=0;for(let e of Xe.values())e.retiring?n++:t++;let r=32-Xe.size;if(t<24)return Math.max(0,Math.min(24-t,r));if(e===`bgm`||n>=Ve||r<1)return 0;let i=Ie?.currentTime||0;for(let e of Xe.values())if(!(e.retiring||e.start>i-.05))return lt(e),1;return 0}function N(e,t=`lesson`){if(Ke===0||wt(t)<1)return;let n=vt();n&&e(n)}function Tt(e,t,n,r,i=.008,a=t.currentTime){let o=Math.min(i,r/4);e.gain.value=0,e.gain.setValueAtTime(0,a),e.gain.linearRampToValueAtTime(n,a+o),e.gain.exponentialRampToValueAtTime(1e-4,a+Math.max(o,r-.012)),e.gain.linearRampToValueAtTime(0,a+r)}function Et(e,t,n,r,i,a,o,s){let{partials:c,tail:l,attack:u}=Oe[r],d=Math.min(wt(a),He);if(!(d<1)){if(r===`felt`){let r=Ne(e,t,n,i,o,s);if(r){ct(r.source,r.gain,r.end-e.currentTime,[],a,{name:_t(t),start:o,end:r.end});return}}for(let[r,f]of c){if(d<1||t*r>18e3)break;--d;let c=e.createOscillator(),p=e.createGain(),m=n+l/r;c.type=`sine`,c.frequency.value=t*r,Tt(p,e,i*f,m,u,o),c.connect(p),p.connect(s),c.start(o),c.stop(o+m),ct(c,p,o-e.currentTime+m,[],a,{name:_t(t),start:o,end:o+n})}}}function P(e=440,t=.3,n=`sine`,r=.3,i=`lesson`,a=null){let o=Number(e),s=Number(t),c=Number(r);if(!Number.isFinite(o)||o<20||o>18e3||!Number.isFinite(s)||s<=0||!Number.isFinite(c)||c<=0)return;let l=Math.max(.025,Math.min(10,s)),u=Math.min(1,c);N(e=>{let t=Number.isFinite(a)?Math.max(e.currentTime,a):e.currentTime,r=typeof n==`string`&&n.endsWith(`-room`),s=r?n.slice(0,-5):n;if(Object.hasOwn(Oe,s)){r&&e.createConvolver&&(Fe??=Pe(e,Ge)),Et(e,o,l,s,u,i,t,r&&Fe?Fe.input:Ge);return}let c=e.createOscillator(),d=e.createGain();c.type=[`sine`,`triangle`,`square`,`sawtooth`].includes(n)?n:`sine`,c.frequency.value=o,Tt(d,e,u,l,.008,t),c.connect(d),st(d),c.start(t),c.stop(t+l),ct(c,d,t-e.currentTime+l,[],i,{name:_t(o),start:t,end:t+l})},i)}function Dt(e,t=.5){P(e,t,`sine`,.4)}var Ot={C:0,"C#":1,Db:1,D:2,"D#":3,Eb:3,E:4,Fb:4,F:5,"F#":6,Gb:6,G:7,"G#":8,Ab:8,A:9,"A#":10,Bb:10,B:11,Cb:11};function kt(e){if(!e||e.length<2)return null;let t,n;e.length>=3&&(e[1]===`#`||e[1]===`b`)?(t=e.slice(0,2),n=parseInt(e.slice(2),10)):(t=e[0],n=parseInt(e.slice(1),10));let r=Ot[t];return r===void 0||isNaN(n)?null:440*2**(((n-4)*12+(r-9))/12)}function At(e,t=.5,n=`sine`,r=.4,i=null){let a=kt(e);a!==null&&(ft&&ft(e,t,n),P(a,t,n,r,`lesson`,i))}function jt(e,t=1,n=`sine`,r=.25,i=null){if(!e||e.length===0)return;let a=e.slice(0,24);if(ft){let e=a.map(_t).filter(Boolean);e.length>0&&ft(e.join(`+`),t,n)}let o=0;for(let e of Xe.values())e.retiring||o++;let s=He;He=Math.max(1,Math.floor((24-o)/a.length));try{for(let e of a)P(e,t,n,r/Math.sqrt(a.length),`lesson`,i)}finally{He=s}}function Mt(e,t=!1,n=`lesson`){if(Ke===0||Qe.size>=16||!e.length)return()=>{};let r=vt();if(!r)return()=>{};let i=Je,a=r.currentTime,o=e.reduce((e,t)=>e+t.duration,0),s=0,c=0,l=0,u=null,d=!1,f=()=>{d=!0,clearTimeout(u),Ze.delete(u),Qe.delete(f),nt()};Qe.add(f);let p=()=>{if(d||i!==Je||r.state===`closed`){f();return}let m=r.currentTime;for(t&&m>a+(s+1)*o&&(s=Math.floor((m-a)/o),c=0,l=0);a+s*o+l<m+.12;){let r=a+s*o+l,i=e[c];if(r>=m-.04&&P(i.freq,i.duration*(n===`bgm`?.9:1),i.type||`sine`,i.volume??.4,n,r),l+=i.duration,c+=1,c===e.length){if(!t){f();return}s+=1,c=0,l=0}}u=ut(p,25),u===null&&f()};return p(),f}function Nt(e){if(!Array.isArray(e)||!e.length)return;let t=0,n=[];for(let r of e.slice(0,128)){if(t>60)break;if(!r||typeof r!=`object`)continue;let e=Number.isFinite(Number(r.duration))&&Number(r.duration)>0?Math.max(.025,Math.min(10,Number(r.duration))):.3;n.push({...r,duration:e}),t+=e}Mt(n)}function Pt(){if(!Ie||Ie.state!==`running`||Ke===0)return[];let e=Ie.getOutputTimestamp?.(),t=e?.performanceTime>0?e.contextTime+(performance.now()-e.performanceTime)/1e3:Ie.currentTime,n=Math.max(0,Math.min(Ie.currentTime,t));return[...new Set([...Xe.values()].filter(e=>!e.retiring&&e.group!==`ui`&&e.note&&e.note.start<=n&&n<e.note.end).map(e=>e.note.name).filter(Boolean))]}function Ft(){P(523,.15,`sine`,.2),ut(()=>P(659,.15,`sine`,.2),100),ut(()=>P(784,.3,`sine`,.2),200)}function It(){P(200,.3,`square`,.15)}function Lt(){P(880,.1,`sine`,.15),ut(()=>P(1100,.15,`sine`,.15),80)}function Rt(){P(660,.08,`sine`,.1,`ui`)}function zt(){[523,659,784,1047].forEach((e,t)=>{ut(()=>P(e,.2,`sine`,.2),t*120)})}function Bt(){N(e=>{let t=e.createOscillator(),n=e.createGain();t.type=`square`,t.frequency.setValueAtTime(300,e.currentTime),t.frequency.exponentialRampToValueAtTime(600,e.currentTime+.15),Tt(n,e,.2,.2),t.connect(n),st(n),t.start(e.currentTime),t.stop(e.currentTime+.2),ct(t,n,.2)})}function Vt(){P(988,.06,`square`,.2),ut(()=>P(1319,.12,`square`,.2),60)}function Ht(){[523,659,784,988,1175,1319].forEach((e,t)=>{ut(()=>P(e,.08,`square`,.15),t*50)})}function Ut(){[494,466,440,370,311,247].forEach((e,t)=>{ut(()=>P(e,.15,`square`,.15),t*100)})}function Wt(){N(e=>{let t=e.createOscillator(),n=e.createGain();t.type=`sawtooth`,t.frequency.setValueAtTime(900,e.currentTime),t.frequency.exponentialRampToValueAtTime(150,e.currentTime+.15),Tt(n,e,.15,.15),t.connect(n),st(n),t.start(e.currentTime),t.stop(e.currentTime+.15),ct(t,n,.15)})}function Gt(){N(e=>{let t=e.createOscillator(),n=e.createGain();t.type=`square`,t.frequency.setValueAtTime(500,e.currentTime),t.frequency.exponentialRampToValueAtTime(100,e.currentTime+.2),t.frequency.exponentialRampToValueAtTime(400,e.currentTime+.4),Tt(n,e,.15,.4),t.connect(n),st(n),t.start(e.currentTime),t.stop(e.currentTime+.4),ct(t,n,.4)})}function Kt(){[659,784,988,784,988,1319].forEach((e,t)=>{ut(()=>P(e,.1,`square`,.18),t*80)})}function qt(){P(660,.05,`square`,.12)}function Jt(){P(440,.15,`square`,.2),ut(()=>P(440,.15,`square`,.2),250),ut(()=>P(440,.15,`square`,.2),500)}function Yt(){N(e=>{let t=e.sampleRate*.4,n=e.createBuffer(1,t,e.sampleRate),r=n.getChannelData(0);for(let e=0;e<t;e++)r[e]=Math.random()*2-1;let i=e.createBufferSource();i.buffer=n;let a=e.createGain();Tt(a,e,.3,.4);let o=e.createBiquadFilter();o.type=`lowpass`,o.frequency.setValueAtTime(1e3,e.currentTime),o.frequency.exponentialRampToValueAtTime(100,e.currentTime+.4),i.connect(o),o.connect(a),st(a),i.start(e.currentTime),i.stop(e.currentTime+.4),ct(i,a,.4,[o])})}function Xt(){N(e=>{let t=e.createOscillator(),n=e.createGain();t.type=`sawtooth`,t.frequency.setValueAtTime(1500,e.currentTime),t.frequency.exponentialRampToValueAtTime(200,e.currentTime+.2),Tt(n,e,.15,.2),t.connect(n),st(n),t.start(e.currentTime),t.stop(e.currentTime+.2),ct(t,n,.2)})}var Zt={jump:Bt,coin:Vt,powerup:Ht,power_up:Ht,death:Ut,fireball:Wt,pipe:Gt,"1up":Kt,oneup:Kt,select:qt,warning:Jt,explosion:Yt,laser:Xt,success:Ft,error:It,hint:Lt,run:Rt,levelup:zt,level_up:zt};function Qt(e){return typeof e==`string`&&(Object.hasOwn(Zt,e.toLowerCase())||!!Ee(e))}function $t(e){let t=Ee(e);if(t){tt.play(t,!1),mt?.(`sfx`,e);return}if(!Qt(e))return;let n=Zt[e.toLowerCase()];n&&(mt&&mt(`sfx`,e.toLowerCase()),n())}var en=null,tn={adventure:{notes:/* @__PURE__ */ `C4.E4.G4.C5.B4.G4.E4.G4.A4.C5.E5.A4.G4.E4.C4.E4.F4.A4.C5.F4.E4.C4.A3.C4.G4.B4.D5.G4.F4.D4.B3.D4`.split(`.`),durations:[.15,.15,.15,.3,.15,.15,.15,.3,.15,.15,.15,.3,.15,.15,.15,.3,.15,.15,.15,.3,.15,.15,.15,.3,.15,.15,.15,.3,.15,.15,.15,.3],type:`square`,volume:.12},explore:{notes:/* @__PURE__ */ `E4.G4.A4.B4.E4.G4.A4.G4.D4.F#4.A4.D5.D4.F#4.A4.F#4.C4.E4.G4.C5.C4.E4.G4.E4.B3.D#4.F#4.B4.B3.D#4.F#4.D#4`.split(`.`),durations:[.2,.2,.2,.4,.2,.2,.2,.4,.2,.2,.2,.4,.2,.2,.2,.4,.2,.2,.2,.4,.2,.2,.2,.4,.2,.2,.2,.4,.2,.2,.2,.4],type:`triangle`,volume:.1},battle:{notes:/* @__PURE__ */ `A4.A4.C5.A4.D5.C5.A4.A4.G4.G4.Bb4.G4.C5.Bb4.G4.G4.F4.F4.A4.F4.C5.A4.F4.F4.E4.E4.G4.E4.B4.G4.E4.E4`.split(`.`),durations:[.1,.1,.1,.1,.15,.1,.1,.15,.1,.1,.1,.1,.15,.1,.1,.15,.1,.1,.1,.1,.15,.1,.1,.15,.1,.1,.1,.1,.15,.1,.1,.15],type:`square`,volume:.12},peaceful:{notes:[`C4`,`E4`,`G4`,`C5`,`G4`,`E4`,`F4`,`A4`,`C5`,`F5`,`C5`,`A4`,`G4`,`B4`,`D5`,`G5`,`D5`,`B4`,`C4`,`E4`,`G4`,`C5`,`G4`,`E4`],durations:[.3,.3,.3,.3,.3,.3,.3,.3,.3,.3,.3,.3,.3,.3,.3,.3,.3,.3,.3,.3,.3,.3,.3,.3],type:`sine`,volume:.1},victory:{notes:/* @__PURE__ */ `C5.C5.C5.C5.Ab4.Bb4.C5.Bb4.C5.E5.E5.E5.E5.C5.D5.E5.D5.E5.G5.G5.F5.E5.D5.C5.D5.E5.C5`.split(`.`),durations:[.12,.12,.12,.35,.12,.12,.12,.12,.45,.12,.12,.12,.35,.12,.12,.12,.12,.45,.12,.12,.12,.12,.12,.12,.12,.12,.6],type:`square`,volume:.15}};function nn(e){return typeof e==`string`&&(Object.hasOwn(tn,e.toLowerCase())||!!Ee(e))}function rn(e,t=!0){an();let n=Ee(e);if(n){tt.play(n,!0,t),mt?.(`bgm`,e);return}if(!nn(e))return;let r=tn[e.toLowerCase()];if(!r)return;mt&&mt(`bgm`,e.toLowerCase());let{notes:i,durations:a,type:o,volume:s}=r,c=Mt(i.map((e,t)=>({freq:kt(e),duration:a[t]||.2,type:o,volume:s})),t,`bgm`);en={name:e,stop:()=>{c();for(let e of Xe.values())e.group===`bgm`&&lt(e);nt()}}}function an(){tt.stopMusic(),en&&=(en.stop(),null)}function on(e){if(!Number.isFinite(e)||Ke===0)return null;let t=vt();if(!t||t.state!==`running`)return null;let n=t.currentTime,r=e+Le;return(Le===null||r<n-.016||r>n+.05)&&(Le=n+.016-e),Math.max(n,e+Le)}function sn(e){switch(e.method){case`beep`:P(e.frequency||440,e.duration||.3,e.type||`sine`,e.volume??.3,`lesson`,on(e.beatTime));break;case`play`:Dt(e.frequency||440,e.duration||.5);break;case`note`:At(e.name,e.duration||.5,e.type||`sine`,e.volume??.4,on(e.beatTime));break;case`chord`:jt(e.frequencies||[],e.duration||1,e.type||`sine`,e.volume??.25,on(e.beatTime));break;case`sequence`:Nt(e.notes||[]);break;case`sfx`:$t(e.name);break;case`bgm_start`:rn(e.name,e.loop!==!1);break;case`bgm_stop`:an()}}function cn(){return(0,C.useSyncExternalStore)(it,rt,rt)}var ln={ko:{app:{title:`VPyLab`,subtitle:`자연 현상을 3D로 관찰하고, 코드로 해독하고, 소리로 느끼고, 친구와 토론하고, 세상과 공유하는 플랫폼`,version:`v0.1`},nav:{tutorials:`튜토리얼`,home:`홈`,courses:`코스`,examples:`예제`,sandbox:`프로젝트`,missions:`트레이닝`,about:`프로젝트 소개`,dashboard:`대시보드`,gallery:`갤러리`,docs:`문서`,guide:`팀 안내`,settings:`설정`},gallery:{title:`갤러리`,subtitle:`학생들의 멋진 3D 작품을 구경하고, Remix 해보세요!`,publish:`갤러리에 올리기`,publishing:`발행 중...`,published:`발행 완료!`,remix:`Remix (내 코드로 열기)`,remixOf:`영감`,inspiredBy:`{{author}}의 "{{title}}"에서 영감 받음`,viewCode:`코드 보기`,hideCode:`코드 숨기기`,viewOnGithub:`GitHub Pages에서 보기`,copyUrl:`URL 복사`,inputTitle:`작품 제목`,inputDesc:`작품에 대한 설명 (선택)`,category:`카테고리`,publishToGithub:`GitHub Pages로 발행 (고유 URL 생성)`,githubLoginRequired:`GitHub Pages 발행을 위해 GitHub 로그인이 필요합니다.`,noWorks:`아직 작품이 없습니다.`,firstWork:`첫 번째 작품을 올려보세요!`,loadMore:`더보기`,search:`작품 검색...`,sortLatest:`최신순`,sortPopular:`인기순`,sortViews:`조회순`,all:`전체`,free:`자유`,featured:`인기 작품`,remixes:`이 작품에서 영감을 받은 Remix`,preview:`3D 미리보기`,runInVPyLab:`VPyLab에서 실행`,remixProject:`Remix 프로젝트`,edit:`수정하기`,fork:`GitHub Fork`,forking:`Fork 준비 중`,openIssue:`Issue 남기기`,closeCode:`코드 닫기`,closePreview:`미리보기 닫기`,copyCode:`코드 복사`,codeCopied:`복사됨`,loadingWork:`작품을 불러오는 중입니다.`,enginePreparing:`Python 엔진을 준비하고 있습니다.`},home:{serverConnected:`서버 연결됨`,serverOffline:`서버 오프라인`,serverChecking:`확인 중...`,missionCount:`{{count}}개 미션`,preparing:`준비 중`,startMission:`미션 시작`,backToMissions:`트레이닝 코스`,allCategories:`전체 카테고리`,level:`Lv.{{level}}`,selectCategory:`카테고리를 선택하세요`,footer:`AGPL v3 이상 라이선스 · 전 세계 학교를 위한 오픈소스 교육 플랫폼`,author:`당곡고등학교 수리정보교육부 · 석리송`},categories:{CT:`컴퓨팅 사고력`,CR:`창의적 표현`,MA:`수학적 탐구`,SC:`과학 시뮬레이션`,AR:`예술과 코드`,SN:`사운드 코딩`},editor:{run:`실행`,stop:`정지`,reset:`초기화`,share:`공유`,export:`내보내기`,examples:`예제`,placeholder:`# 여기에 Python 코드를 작성하세요
from vpython import *

sphere()`},console:{title:`콘솔 출력`,clear:`지우기`,noOutput:`출력이 없습니다. 코드를 실행해보세요.`,errorLine:`{{line}}번 줄`},grading:{title:`채점 결과`,passed:`통과`,failed:`실패`,score:`점수`,feedback:`피드백`,gradeA:`정적 검사`,gradeB:`궤적 비교`,gradeAB:`복합 채점`},mission:{description:`문제 설명`,hints:`힌트`,hint1:`방향 힌트`,hint2:`구체적 힌트`,hint3:`거의 답 힌트`,solution:`풀이 해설`,submit:`채점하기`,next:`다음 미션`,difficulty:`난이도`,tryAgain:`다시 도전`,showHint:`힌트 보기`,congratulations:`축하합니다!`,notYet:`아직 통과하지 못했어요`},theme:{creativeLight:`Creative Light`,deepDark:`Deep Dark`},settings:{title:`설정`,language:`언어`,theme:`테마`,fontSize:`글자 크기`,teacher:`교사 설정`},share:{copyLink:`링크 복사`,copied:`복사됨!`,externalCode:`이 코드는 외부에서 공유된 것입니다. 실행 전 내용을 확인하세요.`,tooLarge:`코드가 너무 깁니다 (50KB 초과)`,failed:`공유 링크를 만들지 못했습니다`},errors:{syntaxError:`문법 오류`,nameError:`정의되지 않은 변수`,typeError:`잘못된 타입`,indexError:`인덱스 범위 초과`,timeout:`실행 시간 초과 (10초)`,memoryLimit:`메모리 제한 초과`,unknown:`알 수 없는 오류`},auth:{login:`로그인`,logout:`로그아웃`,loginDescription:`내 작품을 저장하고 다음에 이어서 만들 수 있어요.`,googleLogin:`Google로 로그인`,githubLogin:`GitHub로 로그인`,notice:`코드 실행은 로그인 없이 가능합니다.`,user:`사용자`,myCode:`내 코드`,student:`학생`,teacher:`교사`},code:{save:`저장`,saveAs:`다른 이름으로 저장`,savedCodes:`내 코드 목록`,loginRequired:`코드를 저장하려면 로그인이 필요합니다`,noSavedCodes:`저장된 코드가 없습니다`,saveTitle:`코드 제목`,saveTitlePlaceholder:`코드 이름을 입력하세요`,saved:`저장됨!`,myCodes:`내 코드`},dashboard:{title:`교사 대시보드`,loginRequired:`교사 대시보드를 사용하려면 로그인이 필요합니다`,studentView:`내 학급`,classes:`학급 관리`,studentProgress:`학생 현황`,createClass:`새 학급 만들기`,classNamePlaceholder:`학급 이름 (예: 1학년 3반)`,create:`만들기`,noClasses:`아직 학급이 없습니다`,studentsUnit:`명`,inviteCode:`초대 코드`,joinClass:`학급 참여`,inviteCodePlaceholder:`선생님이 알려준 초대 코드`,join:`참여`,joinSuccess:`학급에 참여했습니다!`,alreadyJoined:`이미 학급에 참여하고 있습니다`,student:`학생`,completedMissions:`완료 미션`,totalScore:`총점`,noStudents:`아직 학생이 없습니다. 초대 코드를 공유하세요.`,userManagement:`사용자 관리`,searchUsers:`이름으로 검색`,role:`역할`,changeRole:`역할 변경`,makeTeacher:`교사로 변경`,makeStudent:`학생으로 변경`,noUsers:`사용자가 없습니다`,team:{tab:`팀 프로젝트`,loginRequired:`로그인이 필요합니다.`,loadError:`팀 프로젝트를 불러오지 못했습니다.`,noClasses:`먼저 '학급' 탭에서 학급을 만들어 주세요.`,noProjects:`이 학급 학생들이 참여 중인 팀 프로젝트가 아직 없습니다.`,studentCount:`학생 수`,projectCount:`팀 프로젝트`,members:`팀원`,revisions:`저장 이력`,lastActivity:`최근 활동`,owner:`리더`,external:`외부 참여자`}},about:{title:`VPyLab`,vision:`브라우저에서 Python으로 3D 장면과 소리를 만드는 학습 공간입니다. 코드를 바꾸고 실행 결과를 관찰하며 프로그래밍과 수학·과학의 원리를 탐구합니다.`,learningTitle:`만들며 배우는 것`,learningItems:[`좌표, 변수, 반복문을 눈에 보이는 움직임과 연결해 이해합니다.`,`값과 조건을 바꾸고 예상과 결과를 비교하며 원인을 찾습니다.`,`예제를 변형하고 자신의 아이디어를 코드로 표현합니다.`,`작업 기록과 친구의 코드를 살펴보며 해결 방법을 설명하고 개선합니다.`],featTitle:`사용할 수 있는 기능`,feat:{python:`Python과 3D 실행`,pythonDesc:`별도 설치 없이 코드를 작성하고, 3D 장면의 움직임을 확인합니다.`,courses:`코스와 예제`,coursesDesc:`단계별 코스를 따라 배우거나 예제를 열어 수정하며 실험합니다.`,grading:`미션과 피드백`,gradingDesc:`미션을 풀고 채점 결과를 확인하며 코드를 고칩니다.`,sound:`소리 만들기`,soundDesc:`효과음과 멜로디를 코드로 만들고 움직임과 연결합니다.`,team:`팀 프로젝트와 저장 이력`,teamDesc:`초대 코드로 함께 작업하고, 저장 이력을 확인하거나 이전 코드를 복원합니다.`,gallery:`갤러리와 리믹스`,galleryDesc:`작품을 공유하고, 다른 작품의 코드를 바탕으로 새롭게 만들어 봅니다.`}},docs:{title:`API 문서`,search:`검색... (예: sphere, 색상, sound)`,noResults:`검색 결과가 없습니다`,selectTopic:`왼쪽에서 항목을 선택하세요`,params:`매개변수`,example:`예제`,copyCode:`코드 복사`,copied:`복사됨!`,default:`기본값`,name:`이름`,type:`타입`,description:`설명`},common:{loading:`로딩 중...`,delete:`삭제`,copy:`복사`,cancel:`취소`,confirm:`확인`},loading:{pyodide:`Python 엔진 로딩 중...`,progress:`{{percent}}% 완료`,ready:`준비 완료!`,tip:`첫 방문 시 약 30초가 걸릴 수 있어요. 두 번째 방문부터는 빠르게 로드됩니다.`},codeShare:{sendToStudents:`학생에게 전송`,sendDesc:`에디터의 코드가 학급 학생들에게 전송됩니다`,clearAll:`비우기`,clearConfirm:`모든 학생의 코드 수신함을 비우시겠습니까?`,sendAction:`전송하기`,sending:`전송 중...`,cancel:`취소`,codeTitle:`제목`,autoFilled:`자동 입력됨`,codeContent:`전송할 코드`,editable:`편집 가능`,selectClass:`학급 선택`,selectClassPlaceholder:`학급을 선택하세요`,selectClassFirst:`학급을 먼저 선택하세요`,emptyCode:`코드가 비어있습니다`,studentsWillReceive:`학생들에게 전송됩니다`,noClasses:`학급이 없습니다`,noClassesDesc:`대시보드에서 학급을 먼저 만들어주세요`,goToDashboard:`대시보드로 이동`,mailbox:`수신함`,count:`건`,noSharedCodes:`받은 코드가 없습니다`,copy:`복사`,replace:`교체`,append:`추가`,copied:`복사됨!`,replaced:`선생님 코드로 교체되었습니다`,appended:`선생님 코드가 추가되었습니다`,teacherCode:`선생님 코드`,newCodeReceived:`선생님이 새 코드를 보냈습니다`,clickToOpen:`클릭하여 수신함 열기`,open:`열기`},pwa:{install:`앱으로 설치`,installTitle:`홈 화면이나 바탕화면에 VPyLab을 설치합니다`,iosHint:`iPhone·iPad에서는 Safari의 공유 버튼을 누르고 '홈 화면에 추가'를 선택하면 앱처럼 사용할 수 있습니다.`,dismiss:`닫기`,androidInAppHint:`앱 안 브라우저에서는 설치할 수 없습니다. 크롬에서 열면 설치할 수 있습니다.`},embed:{openInVPyLab:`VPyLab에서 열기`,enableSound:`소리 켜기`,copyEmbed:`임베드 코드 복사`,embedCopied:`임베드 코드를 복사했습니다`,notFound:`작품을 찾을 수 없습니다`,loading:`작품을 불러오는 중입니다`,preparing:`Python 엔진을 준비하는 중입니다`,mute:`음소거`,unmute:`소리 켜기`},qr:{show:`QR 보기`,title:`QR 코드로 열기`,hint:`프로젝터에 띄우면 학생이 휴대폰 카메라로 바로 열 수 있습니다.`,download:`PNG 내려받기`,copyLink:`링크 복사`,copied:`복사됨`,close:`닫기`,failed:`QR 생성 실패`},shareLink:{title:`공유 링크`,created:`링크를 만들어 클립보드에 복사했습니다.`,open:`열기`},viewport:{fullscreen:`전체 화면`,exitFullscreen:`전체 화면 나가기`,fitOnce:`화면에 맞추기`,autoFit:`자동 맞춤`,axes:`XYZ`,fitOnceTip:`지금 있는 물체가 모두 보이도록 카메라를 한 번 맞춥니다. 3D 화면을 두 번 눌러도 같은 동작입니다.`,autoFitTip:`켜면 실행하는 동안 물체가 모두 보이도록 카메라가 계속 조절됩니다. 끄면 카메라가 한 곳에 고정되며 처음에는 꺼져 있습니다.`,webglUnavailable:`이 컴퓨터에서는 3D 화면을 열 수 없습니다.`,webglUnavailableHelp:`코드 편집과 콘솔 출력은 계속 사용할 수 있습니다. 브라우저 설정에서 하드웨어 가속을 켜거나 최신 크롬 또는 엣지에서 열면 3D 화면이 표시됩니다.`},sharedCode:{loading:`코드 로딩 중...`,notFound:`코드를 찾을 수 없습니다`,backHome:`홈으로 돌아가기`}},en:{app:{title:`VPyLab`,subtitle:`Observe nature in 3D, decode with code, feel through sound, discuss with friends, share with the world`,version:`v0.1`},nav:{tutorials:`Tutorials`,home:`Home`,courses:`Courses`,examples:`Examples`,sandbox:`Create`,missions:`Training`,about:`About`,dashboard:`Dashboard`,gallery:`Gallery`,docs:`Docs`,guide:`Guide`,settings:`Settings`},gallery:{title:`Gallery`,subtitle:`Explore student 3D projects and remix them!`,publish:`Publish to Gallery`,publishing:`Publishing...`,published:`Published!`,remix:`Remix (Open in Sandbox)`,remixOf:`Inspired by`,inspiredBy:`Inspired by {{author}}'s "{{title}}"`,viewCode:`View Code`,hideCode:`Hide Code`,viewOnGithub:`View on GitHub Pages`,copyUrl:`Copy URL`,inputTitle:`Project title`,inputDesc:`Description (optional)`,category:`Category`,publishToGithub:`Publish to GitHub Pages (get a unique URL)`,githubLoginRequired:`GitHub login required for GitHub Pages.`,noWorks:`No projects yet.`,firstWork:`Be the first to publish!`,loadMore:`Load More`,search:`Search projects...`,sortLatest:`Latest`,sortPopular:`Popular`,sortViews:`Most Viewed`,all:`All`,free:`Free`,featured:`Featured`,remixes:`Remixes inspired by this project`,preview:`3D Preview`,runInVPyLab:`Run in VPyLab`,remixProject:`Remix project`,edit:`Edit`,fork:`GitHub Fork`,forking:`Preparing fork`,openIssue:`Open an issue`,closeCode:`Hide code`,closePreview:`Close preview`,copyCode:`Copy code`,codeCopied:`Copied`,loadingWork:`Loading work.`,enginePreparing:`Preparing the Python engine.`},home:{serverConnected:`Server connected`,serverOffline:`Server offline`,serverChecking:`Checking...`,missionCount:`{{count}} missions`,preparing:`Coming soon`,startMission:`Start Mission`,backToMissions:`← Missions`,allCategories:`All Categories`,level:`Lv.{{level}}`,selectCategory:`Select a category`,footer:`AGPL v3 or later · Open-source education platform for schools worldwide`,author:`Danggok High School · Seok Ri-song`},categories:{CT:`Computational Thinking`,CR:`Creative Expression`,MA:`Mathematical Exploration`,SC:`Science Simulation`,AR:`Art & Code`,SN:`Sound Coding`},editor:{run:`Run`,stop:`Stop`,reset:`Reset`,share:`Share`,export:`Export`,examples:`Examples`,placeholder:`# Write your Python code here
from vpython import *

sphere()`},console:{title:`Console Output`,clear:`Clear`,noOutput:`No output yet. Try running your code.`,errorLine:`line {{line}}`},grading:{title:`Grading Result`,passed:`Passed`,failed:`Failed`,score:`Score`,feedback:`Feedback`,gradeA:`Static Check`,gradeB:`Trajectory Match`,gradeAB:`Combined`},mission:{description:`Description`,hints:`Hints`,hint1:`Direction hint`,hint2:`Specific hint`,hint3:`Near-answer hint`,solution:`Solution`,submit:`Grade`,next:`Next Mission`,difficulty:`Difficulty`,tryAgain:`Try Again`,showHint:`Show Hint`,congratulations:`Congratulations!`,notYet:`Not passed yet`},theme:{creativeLight:`Creative Light`,deepDark:`Deep Dark`},settings:{title:`Settings`,language:`Language`,theme:`Theme`,fontSize:`Font Size`,teacher:`Teacher Settings`},share:{copyLink:`Copy Link`,copied:`Copied!`,externalCode:`This code was shared externally. Please review before running.`,tooLarge:`Code is too large (exceeds 50KB)`,failed:`Could not create a share link`},errors:{syntaxError:`Syntax Error`,nameError:`Undefined variable`,typeError:`Type Error`,indexError:`Index out of range`,timeout:`Execution timeout (10s)`,memoryLimit:`Memory limit exceeded`,unknown:`Unknown error`},auth:{login:`Login`,logout:`Logout`,loginDescription:`Save your projects and come back to keep creating.`,googleLogin:`Sign in with Google`,githubLogin:`Sign in with GitHub`,notice:`You can run code without signing in.`,user:`User`,myCode:`My Code`,student:`Student`,teacher:`Teacher`},code:{save:`Save`,saveAs:`Save As`,savedCodes:`My Saved Code`,loginRequired:`Login required to save code`,noSavedCodes:`No saved code yet`,saveTitle:`Code Title`,saveTitlePlaceholder:`Enter a name for your code`,saved:`Saved!`,myCodes:`My Code`},dashboard:{title:`Teacher Dashboard`,loginRequired:`Login required for teacher dashboard`,studentView:`My Class`,classes:`Class Management`,studentProgress:`Student Progress`,createClass:`Create New Class`,classNamePlaceholder:`Class name (e.g., Grade 10 Section A)`,create:`Create`,noClasses:`No classes yet`,studentsUnit:` students`,inviteCode:`Invite Code`,joinClass:`Join a Class`,inviteCodePlaceholder:`Enter invite code from your teacher`,join:`Join`,joinSuccess:`Successfully joined the class!`,alreadyJoined:`You are already in a class`,student:`Student`,completedMissions:`Completed`,totalScore:`Total Score`,noStudents:`No students yet. Share the invite code.`,userManagement:`User Management`,searchUsers:`Search by name`,role:`Role`,changeRole:`Change Role`,makeTeacher:`Make Teacher`,makeStudent:`Make Student`,noUsers:`No users found`,team:{tab:`Team Projects`,loginRequired:`Login required.`,loadError:`Failed to load team projects.`,noClasses:`Create a class in the 'Classes' tab first.`,noProjects:`No team projects yet for students in this class.`,studentCount:`Students`,projectCount:`Team projects`,members:`Members`,revisions:`Revisions`,lastActivity:`Last activity`,owner:`Leader`,external:`External`}},about:{title:`VPyLab`,vision:`Create 3D scenes and sound with Python in your browser. Change code and observe the results to explore programming, mathematics, and science.`,learningTitle:`What you can learn`,learningItems:[`Connect coordinates, variables, and loops to visible motion.`,`Change values and conditions, then compare predictions with results to find causes.`,`Adapt examples and express your own ideas through code.`,`Review work notes and teammates’ code to explain and improve solutions.`],featTitle:`Available features`,feat:{python:`Python and 3D`,pythonDesc:`Write code and observe motion in 3D scenes without installing software.`,courses:`Courses and examples`,coursesDesc:`Follow guided courses or open and modify examples to experiment.`,grading:`Missions and feedback`,gradingDesc:`Solve missions, review grading results, and revise your code.`,sound:`Sound coding`,soundDesc:`Create sound effects and melodies in code and connect them to motion.`,team:`Team projects and history`,teamDesc:`Join with an invite code, review saved versions, and restore earlier code.`,gallery:`Gallery and remix`,galleryDesc:`Share your work and use others’ code as a starting point for new creations.`}},docs:{title:`API Docs`,search:`Search... (e.g. sphere, color, sound)`,noResults:`No results found`,selectTopic:`Select a topic from the sidebar`,params:`Parameters`,example:`Example`,copyCode:`Copy Code`,copied:`Copied!`,default:`Default`,name:`Name`,type:`Type`,description:`Description`},common:{loading:`Loading...`,delete:`Delete`,copy:`Copy`,cancel:`Cancel`,confirm:`OK`},loading:{pyodide:`Loading Python engine...`,progress:`{{percent}}% complete`,ready:`Ready!`,tip:`First visit may take ~30 seconds. Subsequent visits will load much faster.`},codeShare:{sendToStudents:`Send to Students`,sendDesc:`Your code will be sent to all students in the class`,clearAll:`Clear`,clearConfirm:`Clear the code mailbox for all students?`,sendAction:`Send`,sending:`Sending...`,cancel:`Cancel`,codeTitle:`Title`,autoFilled:`auto-filled`,codeContent:`Code to send`,editable:`editable`,selectClass:`Select class`,selectClassPlaceholder:`Choose a class`,selectClassFirst:`Please select a class first`,emptyCode:`Code is empty`,studentsWillReceive:`students will receive this`,noClasses:`No classes found`,noClassesDesc:`Create a class in the dashboard first`,goToDashboard:`Go to Dashboard`,mailbox:`Inbox`,count:``,noSharedCodes:`No shared code yet`,copy:`Copy`,replace:`Replace`,append:`Append`,copied:`Copied!`,replaced:`Code replaced with teacher's code`,appended:`Teacher's code appended`,teacherCode:`Teacher Code`,newCodeReceived:`Teacher sent new code`,clickToOpen:`Click to open inbox`,open:`Open`},pwa:{install:`Install app`,installTitle:`Install VPyLab on your home screen or desktop`,iosHint:`On iPhone or iPad, tap Safari's Share button and choose 'Add to Home Screen' to use VPyLab like an app.`,dismiss:`Dismiss`,androidInAppHint:`In-app browsers can't install apps. Open this page in Chrome to install.`},embed:{openInVPyLab:`Open in VPyLab`,enableSound:`Enable sound`,copyEmbed:`Copy embed code`,embedCopied:`Embed code copied`,notFound:`Work not found`,loading:`Loading work`,preparing:`Preparing the Python engine`,mute:`Mute`,unmute:`Unmute`},qr:{show:`Show QR`,title:`Open with a QR code`,hint:`Put it on the projector so students can open it with their phone camera.`,download:`Download PNG`,copyLink:`Copy link`,copied:`Copied`,close:`Close`,failed:`Could not generate QR`},shareLink:{title:`Share link`,created:`Link created and copied to the clipboard.`,open:`Open`},viewport:{fullscreen:`Fullscreen`,exitFullscreen:`Exit fullscreen`,fitOnce:`Fit to view`,autoFit:`Auto-fit`,axes:`XYZ`,fitOnceTip:`Frame every object once. Double-clicking the 3D view does the same.`,autoFitTip:`When on, the camera keeps adjusting so every object stays in view while the code runs. When off, the camera stays in one place. It starts off.`,webglUnavailable:`The 3D view cannot open on this computer.`,webglUnavailableHelp:`You can still edit code and read console output. Turn on hardware acceleration in your browser settings, or open VPyLab in a current version of Chrome or Edge, to see the 3D view.`},sharedCode:{loading:`Loading code...`,notFound:`Code not found`,backHome:`Back to home`}}},un=(0,C.createContext)(null);function dn(e,t){return t.split(`.`).reduce((e,t)=>e?.[t],e)}function fn(e,t,n={}){let r=dn(ln[e],t)||dn(ln.en,t)||t;return typeof r==`string`?r.replace(/\{\{(\w+)\}\}/g,(e,t)=>n[t]??`{{${t}}}`):t}function pn(e=`ko`){let t=(0,C.useContext)(un),n=(0,C.useMemo)(()=>({locale:e,t:(t,n)=>fn(e,t,n),messages:ln[e]||ln.en}),[e]);return t||n}var mn=/* @__PURE__ */ l((e=>{var t=Symbol.for(`react.transitional.element`);function n(e,n,r){var i=null;if(r!==void 0&&(i=``+r),n.key!==void 0&&(i=``+n.key),`key`in n)for(var a in r={},n)a!==`key`&&(r[a]=n[a]);else r=n;return n=r.ref,{$$typeof:t,type:e,key:i,ref:n===void 0?null:n,props:r}}e.jsx=n,e.jsxs=n})),F=(/* @__PURE__ */ l(((e,t)=>{t.exports=mn()})))();function hn(){let{playing:e}=cn(),{locale:t}=pn(),[n,r]=(0,C.useState)(``);return(0,C.useEffect)(()=>{if(!e)return;let t=setInterval(()=>r(Pt().join(` · `)),33);return()=>clearInterval(t)},[e]),!e||!n?null:/* @__PURE__ */ (0,F.jsxs)(`div`,{className:`pointer-events-none absolute bottom-12 right-3 max-w-[70%] rounded px-3 py-1.5 text-xs`,style:{color:`var(--color-text-primary)`,backgroundColor:`var(--color-bg-panel)`,border:`1px solid var(--color-accent)`},"data-vpylab-playing-notes":``,"aria-label":t===`en`?`Playing notes`:`연주 중인 음`,children:[/* @__PURE__ */ (0,F.jsx)(`span`,{"aria-hidden":`true`,children:`♪ `}),n]})}var gn=`"""
VPyLab — Python 측 VPython API
Pyodide Web Worker 내에서 실행됨.
Three.js 메인 스레드로 JSON 커맨드를 전송하는 방식.

커맨드 배칭: rate() 호출 시 누적된 커맨드를 한번에 전송
"""

import js
import json
import math
import re
import asyncio
import colorsys
import random as _random_module
import time as _time_module
from weakref import WeakKeyDictionary as _WeakKeyDictionary
from typing import Optional
from math import *   # GlowScript처럼 from vpython import * 가 sin, cos, pi, sqrt 등 math 이름을 함께 제공한다

# vector 출력 자릿수 — print_options(digits=...)로 바꾼다
_print_digits = 4

# === 커맨드 버퍼 (배칭) ===
_command_buffer = []
_object_counter = 0
_object_canvases = {}


def _send_commands():
    """버퍼의 모든 커맨드를 메인 스레드로 한번에 전송"""
    global _command_buffer
    # 한 프레임에 같은 정점을 여러 번 바꿔도 면마다 최종 상태를 한 번만 보낸다.
    for face in list(_dirty_mesh_faces.values()):
        _add_command({'action': 'mesh_vertices', 'id': face._id,
                      'vertices': [v.to_dict() for v in face._vertices]})
    _dirty_mesh_faces.clear()
    if _command_buffer:
        # JSON 문자열로 직렬화하여 전송 (Proxy 객체 문제 회피)
        js.postMessage(json.dumps({
            "type": "batch",
            "runId": _current_run_id(),
            "commands": _command_buffer
        }))
        _command_buffer = []


def _add_command(cmd):
    """커맨드를 버퍼에 추가"""
    if 'canvas_id' not in cmd:
        canvas_obj = _object_canvases.get(cmd.get('id')) or globals().get('_selected_canvas')
        if canvas_obj is not None and canvas_obj._id != 'scene':
            cmd['canvas_id'] = canvas_obj._id
    _command_buffer.append(cmd)


def _current_run_id():
    """현재 실행 번호. 이전 실행의 늦은 메시지를 브라우저에서 걸러내기 위해 함께 보낸다."""
    try:
        return int(js._getCurrentRunId())
    except:
        return 0


_compat_warned = set()
_glowscript_defaults = False   # 이번 실행이 GlowScript 표식 줄로 시작하는 코드인지


def _compat_warning(text):
    """GlowScript처럼 실행하지만 파이썬에서는 다르게 써야 하는 곳을 콘솔에 알린다. 같은 문장은 실행마다 한 번만."""
    key = (_current_run_id(), text)
    if key in _compat_warned:
        return
    _compat_warned.add(key)
    try:
        js.postMessage(json.dumps({"type": "warning", "runId": key[0], "text": text}))
    except Exception:
        pass


def _new_id(canvas_obj=None):
    global _object_counter
    _object_counter += 1
    result = f"obj_{_object_counter}"
    owner = canvas_obj or globals().get('_selected_canvas')
    if owner is not None:
        _object_canvases[result] = owner
    return result


# === vector 클래스 ===
class vector:
    """3차원 벡터. 물체의 pos·axis·size·color로 쓰이면 ball.pos.x += 1 처럼 성분만 바꿔도 화면에 반영된다."""
    def __init__(self, x=0, y=0, z=0, *extra):
        if extra:
            # GlowScript(JavaScript)는 남는 인자를 버린다 — vec(10, 10, 10, 10)은 vec(10, 10, 10)
            _compat_warning("vec()·vector()에는 숫자를 3개(x, y, z)만 넣습니다. GlowScript처럼 앞의 3개만 씁니다.")
        self._owner = None   # 이 벡터를 속성으로 가진 객체 (예: sphere)
        self._attr = None    # 그 객체에서의 속성 이름 (예: 'pos')
        if isinstance(x, vector):
            # vector(v) — GlowScript처럼 복사본을 만든다
            x, y, z = x._x, x._y, x._z
        elif isinstance(x, (list, tuple)) and len(x) == 3:
            # vector((x, y, z)) — 튜플·리스트도 받는다 (vpython-jupyter의 shapespaths가 사용)
            x, y, z = x
        self._x = float(x)
        self._y = float(y)
        self._z = float(z)

    def _changed(self):
        """성분이 바뀌면 소유 객체의 속성 세터를 다시 호출해 화면 갱신 커맨드를 보낸다."""
        owner = self._owner
        if owner is None:
            return
        slot = '_' + self._attr
        if getattr(owner, slot, None) is not self:
            return  # 이미 다른 값으로 교체된 벡터
        setattr(owner, self._attr, self)
        # 세터가 방향 정규화 등으로 복제본을 만들더라도 현재 벡터의 참조는 유지한다.
        updated = getattr(owner, slot)
        if updated is not self and isinstance(updated, vector):
            self._x, self._y, self._z = updated._x, updated._y, updated._z
            setattr(owner, slot, self)

    @property
    def x(self):
        return self._x

    @x.setter
    def x(self, value):
        self._x = float(value)
        self._changed()

    @property
    def y(self):
        return self._y

    @y.setter
    def y(self, value):
        self._y = float(value)
        self._changed()

    @property
    def z(self):
        return self._z

    @z.setter
    def z(self, value):
        self._z = float(value)
        self._changed()

    def __repr__(self):
        d = _print_digits
        return f"<{self.x:.{d}g}, {self.y:.{d}g}, {self.z:.{d}g}>"

    def __add__(self, other):
        return vector(self.x + other.x, self.y + other.y, self.z + other.z)

    def __sub__(self, other):
        return vector(self.x - other.x, self.y - other.y, self.z - other.z)

    def __mul__(self, s):
        if isinstance(s, (int, float)):
            return vector(self.x * s, self.y * s, self.z * s)
        return NotImplemented

    def __rmul__(self, s):
        return self.__mul__(s)

    def __truediv__(self, s):
        return vector(self.x / s, self.y / s, self.z / s)

    def __neg__(self):
        return vector(-self.x, -self.y, -self.z)

    def __eq__(self, other):
        if not isinstance(other, vector):
            return NotImplemented
        return self.x == other.x and self.y == other.y and self.z == other.z

    def __ne__(self, other):
        eq = self.__eq__(other)
        return NotImplemented if eq is NotImplemented else not eq

    def __hash__(self):
        return hash((self.x, self.y, self.z))

    @property
    def mag(self):
        return (self.x**2 + self.y**2 + self.z**2) ** 0.5

    @property
    def mag2(self):
        return self.x**2 + self.y**2 + self.z**2

    @mag.setter
    def mag(self, value):
        """v.mag = 5 — 방향은 그대로 두고 길이만 바꾼다 (GlowScript와 같음)"""
        direction = self.hat
        self._set_components(direction._x * value, direction._y * value, direction._z * value)

    @mag2.setter
    def mag2(self, value):
        self.mag = float(value) ** 0.5

    @property
    def hat(self):
        m = self.mag
        if m == 0:
            return vector(0, 0, 0)
        return self / m

    @hat.setter
    def hat(self, value):
        """v.hat = 방향 — 길이는 그대로 두고 방향만 바꾼다 (GlowScript와 같음)"""
        length = self.mag
        direction = _coerce_vector(value, vector(0, 0, 0)).hat
        self._set_components(direction._x * length, direction._y * length, direction._z * length)

    def _set_components(self, x, y, z):
        self._x, self._y, self._z = float(x), float(y), float(z)
        self._changed()

    def dot(self, other):
        return self.x * other.x + self.y * other.y + self.z * other.z

    def cross(self, other):
        return vector(
            self.y * other.z - self.z * other.y,
            self.z * other.x - self.x * other.z,
            self.x * other.y - self.y * other.x,
        )

    # GlowScript(JavaScript) 스타일 메서드 — v.add(w), v.sub(w), v.multiply(k), v.divide(k), v.equals(w)
    def add(self, other):
        return self + other

    def sub(self, other):
        return self - other

    def multiply(self, k):
        return self * k

    def divide(self, k):
        return self / k

    def equals(self, other):
        return isinstance(other, vector) and self.x == other.x and self.y == other.y and self.z == other.z

    def to_list(self):
        return [self.x, self.y, self.z]

    def clone(self):
        """벡터 복제 — 원본과 독립된 새 벡터 반환"""
        return vector(self.x, self.y, self.z)

    def proj(self, b):
        """self를 b 방향으로 투영한 벡터 (vector projection)"""
        bh = b.hat
        return bh * self.dot(bh)

    def comp(self, b):
        """self의 b 방향 스칼라 성분 (scalar projection)"""
        return self.dot(b.hat)

    def diff_angle(self, b):
        """두 벡터 사이의 각 (라디안)"""
        import math
        m1 = self.mag
        m2 = b.mag
        if m1 == 0 or m2 == 0:
            return 0.0
        cos_t = self.dot(b) / (m1 * m2)
        # 부동소수 오차 보정
        if cos_t > 1.0: cos_t = 1.0
        elif cos_t < -1.0: cos_t = -1.0
        return math.acos(cos_t)

    def rotate(self, angle, axis=None):
        """주어진 축을 중심으로 angle(라디안)만큼 회전한 새 벡터 (Rodrigues 공식)
        axis 미지정 시 z축(0,0,1) 사용"""
        import math
        if axis is None:
            axis = vector(0, 0, 1)
        k = axis.hat
        cos_a = math.cos(angle)
        sin_a = math.sin(angle)
        v = self
        return v * cos_a + k.cross(v) * sin_a + k * (k.dot(v) * (1 - cos_a))

    def norm(self):
        """단위 벡터 — hat과 같다 (GlowScript 호환)"""
        return self.hat

    def equals(self, other):
        """성분이 모두 같은지 비교 (GlowScript 호환)"""
        return self == other

    @staticmethod
    def random():
        """각 성분이 -1~1 사이인 난수 벡터"""
        return vector(
            _random_module.uniform(-1, 1),
            _random_module.uniform(-1, 1),
            _random_module.uniform(-1, 1),
        )


# vec() — vector()의 단축 별칭
vec = vector


def _texture_spec(value):
    """texture= 값을 브릿지로 보낼 모양으로. GlowScript처럼 사전 {'file', 'bumpmap', 'place', 'flipx', 'flipy', 'turn'}도 받는다."""
    if value is None or isinstance(value, str):
        return value
    if isinstance(value, dict):
        if not isinstance(value.get('file'), str):
            raise ValueError("You must specify a file name for a texture. (texture 사전에는 'file'을 꼭 넣습니다)")
        place = value.get('place')
        return {
            'file': value['file'],
            'bumpmap': value.get('bumpmap') if isinstance(value.get('bumpmap'), str) else None,
            'place': [place] if isinstance(place, str) else (list(place) if place else None),
            'flipx': bool(value.get('flipx', False)),
            'flipy': bool(value.get('flipy', False)),
            'turn': int(value.get('turn', 0) or 0),
        }
    return value


def _serialize_command_value(value):
    """Three.js 브릿지로 보낼 수 있는 JSON 친화 값으로 변환."""
    if isinstance(value, vector):
        return value.to_list()
    if value is None:
        return None
    if isinstance(value, dict):
        serialized = {}
        for key, item in value.items():
            converted = _serialize_command_value(item)
            if converted is None and item is not None:
                return None
            serialized[str(key)] = converted
        return serialized
    if isinstance(value, (int, float, bool, str)):
        return value
    if isinstance(value, (list, tuple)):
        serialized = []
        for item in value:
            converted = _serialize_command_value(item)
            if converted is None:
                return None
            serialized.append(converted)
        return serialized
    return None


def _coerce_vector(value, default=None):
    """vector, list, tuple을 vector로 맞춘다."""
    if isinstance(value, vector):
        # 사용자 벡터와 내부 상태 공유(aliasing) 방지 — 복제본 반환
        return value.clone()
    if isinstance(value, (list, tuple)) and len(value) >= 3:
        return vector(value[0], value[1], value[2])
    if isinstance(default, vector):
        return default.clone()
    return default


# === 한 번만 출력하는 안내 · group 인자 · 공통 회전 ===
_notices_shown = set()   # 실행 한 번에 한 번만 출력하는 안내문의 키


def _notice_once(key, message):
    """같은 안내문은 실행 한 번에 한 번만 출력한다."""
    if key in _notices_shown:
        return
    _notices_shown.add(key)
    print(message)


# 렌더러가 보낸 번호를 학생이 만든 실제 도형으로 되돌린다.
_pick_targets = {}


class _Pickable:
    # 이전 작품의 pick == ball._id 및 ID로 만든 건반 사전도 계속 사용할 수 있다.
    def __eq__(self, other):
        if isinstance(other, str):
            return self._id == other
        return self is other

    def __hash__(self):
        return hash(self._id)


class _JsUndefined:
    """GlowScript(JavaScript)에서는 없는 속성을 읽으면 오류 없이 undefined가 된다.
    'Web VPython 3.2' 표식으로 시작하는 코드에서만 같은 결과가 나오도록 None을 돌려주고 콘솔에 알린다.
    표식이 없는 파이썬 코드는 지금처럼 AttributeError를 낸다."""

    def __getattr__(self, name):
        if name.startswith('_') or not _glowscript_defaults:
            raise AttributeError(f"'{type(self).__name__}' object has no attribute '{name}'", name=name, obj=self)
        _compat_warning(f"{type(self).__name__.lstrip('_')}에는 '{name}' 속성이 없습니다. "
                        "GlowScript처럼 값이 없는 것(None)으로 보고 계속 실행합니다.")
        return None


def _keep_extra_attributes(obj, kwargs, handled=()):
    """GlowScript처럼 만들 때 준 다른 이름(예: sphere(v=vec(2,0,0)), box(mass=1))을 객체의 속성으로 둔다."""
    for key, value in kwargs.items():
        if key.startswith('_') or key in handled or hasattr(type(obj), key):
            continue
        object.__setattr__(obj, key, value)


def _track_scene_object(obj):
    _scene_objects.append(obj)
    _pick_targets[obj._id] = obj


def _picked_object(pick_id, canvas_id):
    obj = _pick_targets.get(pick_id)
    # compound 안의 부품을 맞힌 경우 가장 바깥쪽 완성품을 선택한다.
    while obj is not None:
        owner = _pick_targets.get(obj._id)
        if owner is obj:
            canvas_obj = _object_canvases.get(obj._id, scene)
            return obj if canvas_obj._id == canvas_id and getattr(obj, 'visible', True) else None
        obj = owner
    return None


def _untrack_scene_object(obj):
    try:
        _scene_objects.remove(obj)
    except ValueError:
        pass


def _group_ref(value):
    """group= 인자를 검사해 group 객체를 돌려준다. None이면 None."""
    if value is None:
        return None
    if not isinstance(value, group):
        raise TypeError("group= 인자에는 group()으로 만든 객체를 넘겨야 합니다")
    return value


def _rotate_object(obj, angle, axis=None, origin=None):
    """pos(와 있으면 axis·up)를 가진 객체를 origin을 지나는 axis 축으로 angle(라디안)만큼 회전한다.
    origin 미지정: 객체 자기 위치(자리는 그대로 두고 방향만 돈다).
    axis 미지정: 객체 자신의 axis (GlowScript와 같음). axis가 없는 객체(sphere 등)는 y축."""
    if axis is None:
        own = None if getattr(obj, '_type', None) == 'sphere' else getattr(obj, '_axis', None)
        axis = own.clone() if isinstance(own, vector) and own.mag > 0 else vector(0, 1, 0)
    else:
        axis = _coerce_vector(axis, vector(0, 1, 0))
    if origin is None:
        origin = obj.pos
    else:
        origin = _coerce_vector(origin, vector(0, 0, 0))
    rel = obj.pos - origin
    obj.pos = origin + rel.rotate(angle, axis=axis)
    if isinstance(getattr(obj, '_axis', None), vector):
        obj.axis = obj._axis.rotate(angle, axis=axis)
    if isinstance(getattr(obj, '_up', None), vector):
        obj.up = obj._up.rotate(angle, axis=axis)


# === 색상 팔레트 (30색) ===
# color.red, color['빨'], 색상['빨강'] 모두 가능

class _GrayColor(vector):
    """color.gray는 회색 벡터이면서, color.gray(0.2)처럼 밝기를 지정할 수도 있다 (GlowScript 호환)."""
    def __call__(self, level):
        level = float(level)
        return vector(level, level, level)


class _ColorPalette:
    """이름과 번호로 읽는 30색 팔레트."""

    # --- 기본 색 (기존 호환) ---
    red       = vector(1, 0, 0)
    green     = vector(0, 1, 0)
    blue      = vector(0, 0, 1)
    yellow    = vector(1, 1, 0)
    cyan      = vector(0, 1, 1)
    magenta   = vector(1, 0, 1)
    orange    = vector(1, 0.6, 0)
    white     = vector(1, 1, 1)
    black     = vector(0, 0, 0)
    gray      = _GrayColor(0.5, 0.5, 0.5)
    purple    = vector(0.4, 0.2, 0.6)

    # --- 확장 색 (학생 친화적) ---
    pink      = vector(1, 0.75, 0.8)
    brown     = vector(0.6, 0.3, 0.1)
    gold      = vector(1, 0.84, 0)
    silver    = vector(0.75, 0.75, 0.75)
    navy      = vector(0, 0, 0.5)
    skyblue   = vector(0.53, 0.81, 0.92)
    lime      = vector(0.5, 1, 0)
    olive     = vector(0.5, 0.5, 0)
    coral     = vector(1, 0.5, 0.31)
    salmon    = vector(0.98, 0.5, 0.45)
    violet    = vector(0.56, 0, 1)
    indigo    = vector(0.29, 0, 0.51)
    beige     = vector(0.96, 0.96, 0.86)
    mint      = vector(0.6, 1, 0.8)
    peach     = vector(1, 0.85, 0.73)
    lavender  = vector(0.71, 0.49, 0.86)
    maroon    = vector(0.5, 0, 0)
    teal      = vector(0, 0.5, 0.5)
    ivory     = vector(1, 1, 0.94)

    # 출력과 번호 조회는 같은 대표 이름을 씁니다. 다른 별칭은 추첨 확률에 영향을 주지 않습니다.
    _color_names = (
        '빨강', '초록', '파랑', '노랑', '청록', '자홍', '주황', '흰색', '검정', '회색',
        '보라', '분홍', '갈색', '금색', '은색', '남색', '하늘색', '연두', '올리브', '산호',
        '연어', '보랏빛', '남보라', '베이지', '민트', '복숭아', '라벤더', '적갈', '틸', '상아',
    )

    # 한글 → 영어 매핑
    _name_map = {
        # 기본 색
        '빨': 'red', '빨강': 'red', '빨간': 'red',
        '초': 'green', '초록': 'green', '녹': 'green', '녹색': 'green',
        '파': 'blue', '파랑': 'blue', '파란': 'blue',
        '노': 'yellow', '노랑': 'yellow', '노란': 'yellow',
        '하늘': 'skyblue', '하늘색': 'skyblue',
        '청록': 'cyan', '시안': 'cyan',
        '자홍': 'magenta', '마젠타': 'magenta',
        '주': 'orange', '주황': 'orange', '주황색': 'orange',
        '흰': 'white', '흰색': 'white', '하양': 'white', '하얀': 'white',
        '검': 'black', '검정': 'black', '까만': 'black', '검은': 'black',
        '회': 'gray', '회색': 'gray',
        '보': 'purple', '보라': 'purple', '보라색': 'purple',
        # 확장 색
        '분': 'pink', '분홍': 'pink', '핑크': 'pink',
        '갈': 'brown', '갈색': 'brown',
        '금': 'gold', '금색': 'gold', '황금': 'gold',
        '은': 'silver', '은색': 'silver',
        '남': 'navy', '남색': 'navy',
        '연두': 'lime', '라임': 'lime',
        '올리브': 'olive',
        '산호': 'coral', '코랄': 'coral',
        '연어': 'salmon', '살몬': 'salmon',
        '보랏빛': 'violet', '바이올렛': 'violet',
        '남보라': 'indigo', '인디고': 'indigo',
        '베이지': 'beige',
        '민트': 'mint',
        '살구': 'peach', '복숭아': 'peach', '피치': 'peach',
        '라벤더': 'lavender',
        '적갈': 'maroon', '밤색': 'maroon',
        '청록색': 'teal', '틸': 'teal',
        '상아': 'ivory', '아이보리': 'ivory',
    }

    @staticmethod
    def to_html(c):
        """GlowScript color.to_html(v) → 'rgb(r,g,b)' (0~255)"""
        c = _coerce_vector(c, vector(0, 0, 0))
        r, g, b = (int(math.floor(255 * v)) for v in (c.x, c.y, c.z))
        return f'rgb({r},{g},{b})'

    @staticmethod
    def to_html_rgba(c, a=1):
        """GlowScript color.to_html_rgba(v, a) → 'rgba(r,g,b,a)'"""
        c = _coerce_vector(c, vector(0, 0, 0))
        r, g, b = (int(math.floor(255 * v)) for v in (c.x, c.y, c.z))
        return f'rgba({r},{g},{b},{a})'

    @staticmethod
    def blend(c1, c2):
        """GlowScript color.blend(c1, c2) — 색상(hue)은 색상환에서 가까운 쪽으로 평균, 채도·명도는 평균 (lib/glow/color.js)"""
        h1 = color.rgb_to_hsv(_coerce_vector(c1, vector(0, 0, 0)))
        h2 = color.rgb_to_hsv(_coerce_vector(c2, vector(0, 0, 0)))
        small, big = sorted((h1.x, h2.x))
        if big - small > 0.5:
            small, big = big, small + 1
        hue = (small + big) / 2
        return color.hsv_to_rgb(vector(hue % 1, (h1.y + h2.y) / 2, (h1.z + h2.z) / 2))

    @staticmethod
    def hsv_to_rgb(c):
        """색상(h)·채도(s)·명도(v) 벡터 → RGB 벡터. 각 성분은 0~1 (GlowScript 호환)
        예: color.hsv_to_rgb(vector(0.33, 1, 1)) → 초록"""
        c = _coerce_vector(c, vector(0, 0, 0))
        r, g, b = colorsys.hsv_to_rgb(c.x, c.y, c.z)
        return vector(r, g, b)

    @staticmethod
    def rgb_to_hsv(c):
        """RGB 벡터 → 색상(h)·채도(s)·명도(v) 벡터 (GlowScript 호환)"""
        c = _coerce_vector(c, vector(0, 0, 0))
        channels = c.to_list()
        if max(channels) > 1 and all(0 <= v <= 255 and v.is_integer() for v in channels):
            channels = [v / 255 for v in channels]
        h, sat, v = colorsys.rgb_to_hsv(*channels)
        return vector(h, sat, v)

    def __str__(self):
        return ', '.join(self._color_names)

    def __len__(self):
        return len(self._color_names)

    def __getitem__(self, key):
        if isinstance(key, slice):
            return [self[name] for name in self._color_names[key]]
        if not isinstance(key, str):
            key = self._color_names[key]
        # 한글 이름 → 영어로 변환
        if key in self._name_map:
            return getattr(self, self._name_map[key])
        # 영어 이름 직접 접근
        if hasattr(self, key) and not key.startswith('_'):
            return getattr(self, key)
        # 못 찾으면 에러 + 사용 가능한 이름 안내
        kr_names = [k for k in self._name_map.keys() if len(k) <= 3]
        raise KeyError(f"'{key}' 색상을 찾을 수 없습니다. 사용 가능: {', '.join(kr_names[:15])}...")

    def __repr__(self):
        return "<색상 팔레트 30색 — color.red 또는 color['빨'] 사용>"


color = _ColorPalette()
색상 = color  # 한글 별칭


# === 텍스처 프리셋 ===
class _TexturePresets:
    """VPython textures.* 프리셋 — 프로시저럴 패턴 또는 외부 URL/data URI 사용 가능

    예:
        box(texture=textures.wood)
        sphere(texture="https://example.com/img.jpg")
        ground = box(texture=textures.checker, size=vector(20, 0.1, 20))
    """
    wood = "preset:wood"
    metal = "preset:metal"
    stones = "preset:stones"
    granite = "preset:granite"
    gravel = "preset:gravel"
    rough = "preset:rough"
    rug = "preset:rug"
    stucco = "preset:stucco"
    flower = "preset:flower"
    earth = "preset:earth"
    earth_dark = "preset:earth_dark"
    sun = "preset:sun"
    moon = "preset:moon"
    saturn = "preset:saturn"
    jupiter = "preset:jupiter"
    brick = "preset:brick"
    checker = "preset:checker"
    grid = "preset:grid"
    galaxy = "preset:galaxy"
    nebula = "preset:nebula"
    water = "preset:water"
    lava = "preset:lava"
    ice = "preset:ice"
    circuit = "preset:circuit"
    fire = "preset:fire"
    # GlowScript 문서에 있는 이름 — 가장 가까운 프리셋으로 그린다
    rock = "preset:granite"
    wood_old = "preset:wood"

    def __repr__(self):
        names = [k for k in dir(self) if not k.startswith('_') and isinstance(getattr(self, k), str)]
        return f"<텍스처 프리셋 {len(names)}종 — textures.wood, textures.metal 등>"


textures = _TexturePresets()
텍스처 = textures  # 한글 별칭


class _BumpmapPresets:
    """GlowScript의 bumpmaps.* 이름. 현재 렌더러는 범프맵을 그리지 않으므로 받기만 하고 무시한다."""
    wood = "bump:wood"
    wood_old = "bump:wood_old"
    stucco = "bump:stucco"
    stones = "bump:stones"
    rock = "bump:rock"
    gravel = "bump:gravel"

    def __repr__(self):
        return "<범프맵 프리셋 — 현재는 받기만 하고 그리지 않음>"


bumpmaps = _BumpmapPresets()

# scene.objects 조회용: 만들어진 3D 객체 목록
_scene_objects = []


# === 벡터 소유 추적 ===
class _VectorOwner:
    """_pos, _axis 같은 내부 속성에 벡터를 저장할 때 벡터에 소유자를 기록한다.
    같은 벡터를 다른 객체에도 넣으면 복제해 서로 영향을 주지 않게 한다 (GlowScript와 같은 동작)."""
    _vector_attrs = ()

    def __setattr__(self, name, value):
        if isinstance(value, vector) and name.startswith('_') and name[1:] in self._vector_attrs:
            # 사용자 변수나 다른 객체의 벡터를 그대로 보관하면 별칭이 되므로 복제한다 (VPython은 성분을 복사한다)
            if value._owner is not self or value._attr != name[1:]:
                value = value.clone()
            value._owner = self
            value._attr = name[1:]
        object.__setattr__(self, name, value)


class _Trailable:
    """궤적 속성 (GlowScript: 만든 뒤에도 make_trail·trail_color·trail_type·trail_radius·retain·interval·pps를
    바꿀 수 있다). 만들 때 준 값을 기억해 두었다가 나중에 궤적을 켜거나 설정을 바꿀 때 같은 값으로 다시 붙인다."""

    def _init_trail(self, kwargs):
        self._make_trail = bool(kwargs.pop('make_trail', False))
        self._trail_color = kwargs.pop('trail_color', None)
        self._trail_options = {
            'trail_type': str(kwargs.get('trail_type', 'curve')),
            'trail_radius': float(kwargs.get('trail_radius', 0) or 0),
            'retain': int(kwargs['retain']) if kwargs.get('retain') else 10000,
            'interval': int(kwargs.get('interval', 1) or 1),
            'pps': float(kwargs.get('pps', 0) or 0),
        }
        self._trail_started = self._make_trail

    def _send_trail_attach(self):
        """지금 설정으로 궤적을 붙이거나(처음) 색·길이를 갱신한다. 이미 그린 점은 지우지 않는다."""
        color_value = self._trail_color if isinstance(self._trail_color, vector) else self._color
        _add_command({
            "action": "trail_attach",
            "id": self._id,
            "trail_color": color_value.to_list() if color_value is not None else None,
            "pos": self._pos.to_list(),
            **self._trail_options,
        })
        self._trail_started = True

    @property
    def make_trail(self):
        return bool(self._make_trail)

    @make_trail.setter
    def make_trail(self, value):
        value = bool(value)
        if value and not self._trail_started:
            self._send_trail_attach()
        self._make_trail = value

    @property
    def trail_color(self):
        return self._trail_color if self._trail_color is not None else self._color

    @trail_color.setter
    def trail_color(self, value):
        self._trail_color = _coerce_vector(value, color.white)
        if self._trail_started:
            self._send_trail_attach()

    def _trail_option_property(name, cast):
        def getter(self):
            return self._trail_options[name]

        def setter(self, value):
            self._trail_options[name] = cast(value)
            if self._trail_started:
                self._send_trail_attach()
        return property(getter, setter)

    trail_type = _trail_option_property('trail_type', str)
    trail_radius = _trail_option_property('trail_radius', lambda v: float(v or 0))
    retain = _trail_option_property('retain', lambda v: int(v) if v and v > 0 else 10000)
    interval = _trail_option_property('interval', lambda v: int(v or 1))
    pps = _trail_option_property('pps', lambda v: float(v or 0))
    del _trail_option_property



# === 3D 객체 베이스 클래스 ===
class _GObject(_Trailable, _VectorOwner, _Pickable, _JsUndefined):
    _vector_attrs = ('pos', 'axis', 'size', 'up', 'color', 'velocity', 'trail_color')

    def __init__(self, obj_type, **kwargs):
        if 'display' in kwargs:   # 고전 VPython·GlowScript: display=는 canvas=와 같다
            kwargs.setdefault('canvas', kwargs.pop('display'))
        if 'texture' in kwargs:
            kwargs['texture'] = _texture_spec(kwargs['texture'])
        self._id = _new_id(kwargs.get('canvas'))
        self._type = obj_type
        self._group = _group_ref(kwargs.pop('group', None))
        self._init_trail(kwargs)
        pos_arg = kwargs.get('pos', None)
        if pos_arg is None:
            pos_arg = vector(0, 0, 0)
        elif not isinstance(pos_arg, vector):
            raise TypeError(f"pos에는 vector를 넣어야 합니다. 예: pos=vector(1, 2, 3)  (받은 값: {pos_arg!r})")
        self._pos = pos_arg
        self._color = kwargs.get('color', color.white)
        self._visible = kwargs.get('visible', True)
        self._opacity = kwargs.get('opacity', 1.0)
        self._emissive = kwargs.get('emissive', False)
        self._shininess = float(kwargs.get('shininess', 0.6))
        if not math.isfinite(self._shininess) or not 0 <= self._shininess <= 1:
            raise ValueError('shininess는 0~1 사이여야 합니다')
        _track_scene_object(self)
        self._velocity = kwargs.get('velocity', vector(0, 0, 0))
        self._texture = kwargs.get('texture', None)

        # 객체 생성 커맨드
        extra = {}
        for k, v in kwargs.items():
            if k in ('pos', 'color', 'visible', 'opacity', 'velocity'):
                continue
            serialized = _serialize_command_value(v)
            if serialized is not None:
                extra[k] = serialized
        if self._group is not None:
            # group(묶음)에 속한 객체 — pos는 묶음 기준의 상대 위치
            self._group._objects.append(self)
            extra['group'] = self._group._id

        _add_command({
            "action": "create",
            "id": self._id,
            "type": obj_type,
            "pos": self._pos.to_list(),
            "color": self._color.to_list(),
            "visible": self._visible,
            "opacity": self._opacity,
            "make_trail": self._make_trail,
            "trail_color": self._trail_color.to_list() if self._trail_color else None,
            **extra,
        })
        _keep_extra_attributes(self, kwargs, handled=('pos', 'color', 'visible', 'opacity', 'velocity', 'texture', 'shininess',
                                                     'emissive', 'trail_type', 'trail_radius', 'retain', 'interval', 'pps'))

    @property
    def canvas(self):
        return _object_canvases.get(self._id, scene)

    @canvas.setter
    def canvas(self, value):
        if not isinstance(value, _Scene):
            raise TypeError('canvas must be a canvas object')
        _object_canvases[self._id] = value
        _add_command({'action': 'canvas_move', 'id': self._id, 'canvas_id': value._id})

    @property
    def pos(self):
        return self._pos

    @pos.setter
    def pos(self, value):
        self._pos = value
        _add_command({
            "action": "update",
            "id": self._id,
            "pos": value.to_list(),
        })
        if self._make_trail:
            _add_command({
                "action": "trail_update",
                "id": self._id,
                "pos": value.to_list(),
            })

    @property
    def color(self):
        return self._color

    @color.setter
    def color(self, value):
        self._color = value
        _add_command({
            "action": "update",
            "id": self._id,
            "color": value.to_list(),
        })

    @property
    def visible(self):
        return self._visible

    @visible.setter
    def visible(self, value):
        self._visible = value
        _add_command({
            "action": "update",
            "id": self._id,
            "visible": value,
        })

    @property
    def velocity(self):
        return self._velocity

    @velocity.setter
    def velocity(self, value):
        self._velocity = value

    @property
    def opacity(self):
        return self._opacity

    @opacity.setter
    def opacity(self, value):
        self._opacity = value
        _add_command({
            "action": "update",
            "id": self._id,
            "opacity": value,
        })

    @property
    def shininess(self): return self._shininess

    @shininess.setter
    def shininess(self, value):
        value = float(value)
        if not math.isfinite(value) or not 0 <= value <= 1:
            raise ValueError('shininess는 0~1 사이여야 합니다')
        self._shininess = value
        _add_command({'action':'update','id':self._id,'shininess':value})

    @property
    def emissive(self):
        return self._emissive

    @emissive.setter
    def emissive(self, value):
        self._emissive = value
        _add_command({
            "action": "update",
            "id": self._id,
            "emissive": value,
        })

    @property
    def texture(self):
        return self._texture

    @texture.setter
    def texture(self, value):
        self._texture = _texture_spec(value)
        _add_command({
            "action": "update",
            "id": self._id,
            "texture": self._texture,
        })

    # === GlowScript bounding_box()·light_in_world() ===
    def _frame(self):
        """물체 좌표축 (axis 방향 x, up 방향 y, 그 둘에 수직인 z) — 단위 벡터"""
        axis = getattr(self, '_axis', None)
        x = axis.hat if isinstance(axis, vector) and axis.mag > 0 else vector(1, 0, 0)
        up = getattr(self, '_up', None)
        up = up if isinstance(up, vector) and up.mag > 0 else vector(0, 1, 0)
        y = up - x * up.dot(x)
        if y.mag < 1e-9:
            y = vector(0, 0, 1) - x * x.z if abs(x.y) >= 0.9 else vector(0, 1, 0) - x * x.y
        y = y.hat
        return x, y, x.cross(y)

    def bounding_box(self):
        """GlowScript obj.bounding_box(): 물체를 감싸는 상자의 꼭짓점 8개(세계 좌표)"""
        size = getattr(self, 'size', None)
        size = size if isinstance(size, vector) else vector(1, 1, 1)
        x, y, z = self._frame()
        # pos가 밑면에 있는 물체(cylinder·cone·pyramid·arrow·helix)는 axis 쪽으로 반만큼 옮긴 곳이 중심이다
        center = self._pos + (x * (size.x / 2) if self._type in ('cylinder', 'cone', 'pyramid', 'arrow', 'helix') else vector(0, 0, 0))
        corners = []
        for sx in (-0.5, 0.5):
            for sy in (-0.5, 0.5):
                for sz in (-0.5, 0.5):
                    corners.append(center + x * (sx * size.x) + y * (sy * size.y) + z * (sz * size.z))
        return corners

    def light_in_world(self, offset=None):
        """GlowScript obj.light_in_world(offset): 물체와 함께 도는 offset(물체 좌표)을 세계 좌표로"""
        offset = _coerce_vector(offset, vector(0, 0, 0))
        x, y, z = self._frame()
        return self._pos + x * offset.x + y * offset.y + z * offset.z

    # === 공통 메서드 ===
    def _clone_kwargs(self):
        """clone() 시 사용할 현재 속성 dict — 서브클래스에서 확장"""
        return {
            'pos': self._pos.clone() if isinstance(self._pos, vector) else self._pos,
            'color': self._color.clone() if isinstance(self._color, vector) else self._color,
            'visible': self._visible,
            'opacity': self._opacity,
            'emissive': self._emissive,
            'texture': self._texture,
        }

    def clone(self, **kwargs):
        """객체 복제 — 동일 속성으로 새 객체 생성. kwargs로 속성을 덮어쓸 수 있음.
        예: ball2 = ball.clone(pos=vector(2,0,0))"""
        args = self._clone_kwargs()
        args.update(kwargs)
        return self.__class__(**args)

    def rotate(self, angle, axis=None, origin=None):
        """원점을 중심으로 axis 축으로 angle(라디안)만큼 객체를 회전.
        - origin 미지정: 객체 자기 위치(self.pos)를 중심으로 회전
        - axis 미지정: 객체 자신의 axis (GlowScript와 같음). axis가 없는 sphere·ring 등은 y축(0,1,0).
          cylinder·cone처럼 axis가 대칭축인 객체는 축을 생략하면 모양 변화가 보이지 않는다.
        객체에 axis 속성이 있으면(cylinder, arrow, cone 등) 함께 회전"""
        _rotate_object(self, angle, axis, origin)

    def clear_trail(self):
        """누적된 궤적(trail)을 모두 지움"""
        _add_command({"action": "trail_clear", "id": self._id})

    def attach_trail(self, color=None, retain=10000, type='curve', pps=0, radius=0, interval=1):
        """객체에 궤적을 부착 (이미 있으면 색상/길이만 갱신). stop()/start()/clear()가 있는 손잡이를 돌려준다.
        type='points'면 점 궤적, interval=n이면 n번 움직일 때마다 한 점, pps=k면 초당 k점까지만 남긴다."""
        self._make_trail = True
        self._trail_started = True
        if color is not None:
            self._trail_color = color
        self._trail_options.update({
            "retain": int(retain) if retain and retain > 0 else 10000,
            "trail_type": str(type),
            "pps": float(pps or 0),
            "interval": int(interval or 1),
            "trail_radius": float(radius or 0),
        })
        _add_command({
            "action": "trail_attach",
            "id": self._id,
            "trail_color": color.to_list() if isinstance(color, vector) else None,
            "pos": self._pos.to_list(),
            **self._trail_options,
        })
        return _TrailHandle(self, color=color, radius=radius, retain=retain, type=type, pps=pps)


class _TrailHandle:
    """attach_trail()이 돌려주는 손잡이 — stop()으로 멈추고 start()로 다시 잇고 clear()로 지운다.
    속성 이름(radius·retain·pps·type)은 vpython-jupyter의 attach_trail과 같다 (값은 만들 때 정해진다)."""
    def __init__(self, obj, color=None, radius=0, retain=-1, type='curve', pps=0):
        self.obj = obj
        self.color = color
        self.radius = radius
        self.retain = retain
        self.type = type
        self.pps = pps

    def stop(self):
        self.obj._make_trail = False

    def start(self):
        self.obj._make_trail = True

    def clear(self):
        self.obj.clear_trail()


class _AxisLength:
    """axis가 있는 객체(cylinder, cone, arrow, helix)의 length — axis의 길이와 연동된다 (GlowScript 호환)"""

    @property
    def length(self):
        return self._axis.mag

    @length.setter
    def length(self, value):
        direction = self._axis.hat if self._axis.mag > 0 else vector(1, 0, 0)
        self.axis = direction * float(value)


class _AxialRound(_AxisLength):
    """cylinder·cone: GlowScript처럼 size = (길이, 지름y, 지름z). 지름 두 개가 다르면 단면이 타원이 된다.
    radius는 size.y의 절반이고, radius를 바꾸면 두 지름이 같아진다. axis의 길이가 곧 size.x다."""

    def _init_axial(self, kwargs):
        self._axis = vector(1, 0, 0)
        self._radius = 1.0
        self._radius_z = 1.0
        self._up = _coerce_vector(kwargs.pop('up', None), vector(0, 1, 0))
        # GlowScript init의 순서(radius → axis → size → length)로 적용한다: size는 radius와 axis 길이를, length는 size.x를 이긴다
        for key in ('radius', 'axis', 'size', 'length'):
            if key not in kwargs:
                continue
            value = kwargs.pop(key)
            if key == 'axis':
                self._axis = _coerce_vector(value, vector(1, 0, 0))
            elif key == 'size':
                size = _coerce_vector(value, vector(1, 2, 2))
                self._axis = self._axis_direction() * size.x
                self._radius, self._radius_z = size.y / 2, size.z / 2
            elif key == 'length':
                self._axis = self._axis_direction() * float(value)
            else:
                self._radius = self._radius_z = value
        return {'radius': self._radius, 'axis': self._axis.to_list(), 'up': self._up.to_list(),
                **({} if self._radius == self._radius_z else {'shape_size': self.size.to_list()})}

    def _axis_direction(self):
        return self._axis.hat if self._axis.mag > 0 else vector(1, 0, 0)

    def _send_shape(self):
        _add_command({"action": "update", "id": self._id, "radius": self._radius, "axis": self._axis.to_list(),
                      "shape_size": None if self._radius == self._radius_z else self.size.to_list()})

    @property
    def radius(self):
        return self._radius

    @radius.setter
    def radius(self, value):
        round_before = self._radius == self._radius_z
        self._radius = self._radius_z = value
        if round_before:
            _add_command({"action": "update", "id": self._id, "radius": value})
        else:
            self._send_shape()

    @property
    def axis(self):
        return self._axis

    @axis.setter
    def axis(self, value):
        self._axis = _coerce_vector(value, vector(1, 0, 0))
        _add_command({"action": "update", "id": self._id, "axis": self._axis.to_list()})

    @property
    def up(self):
        return self._up

    @up.setter
    def up(self, value):
        self._up = _coerce_vector(value, vector(0, 1, 0))
        _add_command({"action": "update", "id": self._id, "up": self._up.to_list()})

    @property
    def size(self):
        # 성분 대입(c.size.x = 3)이 화면에 반영되도록 소유자를 기록한 벡터를 돌려준다
        self._size = vector(self._axis.mag, 2 * self._radius, 2 * self._radius_z)
        return self._size

    @size.setter
    def size(self, value):
        value = _coerce_vector(value, vector(1, 2, 2))
        self._axis = self._axis_direction() * value.x
        self._radius, self._radius_z = value.y / 2, value.z / 2
        self._send_shape()

    def _clone_kwargs(self):
        return {**super()._clone_kwargs(), 'axis': self._axis.clone(), 'size': self.size, 'up': self._up.clone()}


# === 구체적 3D 객체 ===
class sphere(_GObject):
    """구. GlowScript처럼 size(가로·세로·깊이 지름)를 갖고, 세 값이 다르면 타원 모양이 된다.
    radius는 size.y의 절반이며, radius를 바꾸면 size가 (2r, 2r, 2r)이 된다."""

    def __init__(self, **kwargs):
        # GlowScript는 radius를 먼저, size를 나중에 적용한다(lib/glow/primitives.js init) — 둘 다 주면 size가 이긴다
        self._size = vector(2, 2, 2)
        for key in ('radius', 'size'):
            if key not in kwargs:
                continue
            value = kwargs.pop(key)
            if key == 'radius':
                self._size = vector(2 * value, 2 * value, 2 * value)
            else:
                self._size = _coerce_vector(value, vector(2, 2, 2))
        self._axis = _coerce_vector(kwargs.get('axis'), vector(1, 0, 0))
        self._up = _coerce_vector(kwargs.get('up'), vector(0, 1, 0))
        extra = {} if self._is_round() else {'shape_size': self._size.to_list()}
        super().__init__('sphere', radius=self._size.y / 2, **extra, **kwargs)

    def _is_round(self):
        return self._size.x == self._size.y == self._size.z

    def _send_size(self):
        _add_command({"action": "update", "id": self._id, "radius": self._size.y / 2,
                      "shape_size": None if self._is_round() else self._size.to_list()})

    @property
    def axis(self):
        return self._axis

    @axis.setter
    def axis(self, value):
        self._axis = _coerce_vector(value, vector(1, 0, 0))
        _add_command({"action": "update", "id": self._id, "axis": self._axis.to_list()})

    @property
    def up(self):
        return self._up

    @up.setter
    def up(self, value):
        self._up = _coerce_vector(value, vector(0, 1, 0))
        _add_command({"action": "update", "id": self._id, "up": self._up.to_list()})

    @property
    def radius(self):
        return self._size.y / 2

    @radius.setter
    def radius(self, value):
        self._size = vector(2 * value, 2 * value, 2 * value)
        self._send_size()

    @property
    def size(self):
        """지름 벡터 (GlowScript와 같음). 성분이 다르면 타원 모양의 구가 된다."""
        return self._size

    @size.setter
    def size(self, value):
        self._size = _coerce_vector(value, vector(2, 2, 2))
        self._send_size()

    def _clone_kwargs(self):
        return {**super()._clone_kwargs(), 'size': self._size.clone(), 'axis': self.axis.clone(), 'up': self.up.clone()}


simple_sphere = sphere   # GlowScript의 삼각형 수가 적은 구 — 같은 구로 그린다


class box(_GObject):
    _geometry_type = 'box'

    def __init__(self, **kwargs):
        size_arg = kwargs.pop('size', None)
        length_arg = kwargs.pop('length', None)
        height_arg = kwargs.pop('height', None)
        width_arg = kwargs.pop('width', None)
        axis_arg = _coerce_vector(kwargs.pop('axis', vector(1, 0, 0)), vector(1, 0, 0))
        up_arg = _coerce_vector(kwargs.pop('up', vector(0, 1, 0)), vector(0, 1, 0))

        if size_arg is None:
            length = length_arg if length_arg is not None else (axis_arg.mag if axis_arg.mag > 0 else 1)
            height = height_arg if height_arg is not None else 1
            width = width_arg if width_arg is not None else 1
            self._size = vector(length, height, width)
        else:
            self._size = _coerce_vector(size_arg, vector(1, 1, 1))
            if length_arg is not None:
                self._size.x = float(length_arg)
            if height_arg is not None:
                self._size.y = float(height_arg)
            if width_arg is not None:
                self._size.z = float(width_arg)

        axis_dir = axis_arg.hat if axis_arg.mag > 0 else vector(1, 0, 0)
        self._axis = axis_dir * self._size.x
        self._up = up_arg if up_arg.mag > 0 else vector(0, 1, 0)
        super().__init__(
            self._geometry_type,
            size=self._size,
            axis=self._axis,
            up=self._up,
            **kwargs,
        )

    @property
    def size(self):
        return self._size

    @size.setter
    def size(self, value):
        self._size = _coerce_vector(value, vector(1, 1, 1))
        axis_dir = self._axis.hat if self._axis.mag > 0 else vector(1, 0, 0)
        self._axis = axis_dir * self._size.x
        _add_command({
            "action": "update",
            "id": self._id,
            "size": self._size.to_list(),
            "axis": self._axis.to_list(),
        })

    @property
    def length(self):
        return self._size.x

    @length.setter
    def length(self, value):
        self._size.x = float(value)
        axis_dir = self._axis.hat if self._axis.mag > 0 else vector(1, 0, 0)
        self._axis = axis_dir * self._size.x
        _add_command({
            "action": "update",
            "id": self._id,
            "size": self._size.to_list(),
            "axis": self._axis.to_list(),
            "length": self._size.x,
        })

    @property
    def height(self):
        return self._size.y

    @height.setter
    def height(self, value):
        self._size.y = float(value)
        _add_command({
            "action": "update",
            "id": self._id,
            "size": self._size.to_list(),
            "height": self._size.y,
        })

    @property
    def width(self):
        return self._size.z

    @width.setter
    def width(self, value):
        self._size.z = float(value)
        _add_command({
            "action": "update",
            "id": self._id,
            "size": self._size.to_list(),
            "width": self._size.z,
        })

    @property
    def axis(self):
        return self._axis

    @axis.setter
    def axis(self, value):
        self._axis = _coerce_vector(value, vector(1, 0, 0))
        if self._axis.mag > 0:
            self._size.x = self._axis.mag
        _add_command({
            "action": "update",
            "id": self._id,
            "axis": self._axis.to_list(),
            "size": self._size.to_list(),
        })

    @property
    def up(self):
        return self._up

    @up.setter
    def up(self, value):
        self._up = _coerce_vector(value, vector(0, 1, 0))
        _add_command({"action": "update", "id": self._id, "up": self._up.to_list()})

    def _clone_kwargs(self):
        return {
            **super()._clone_kwargs(),
            'size': self._size.clone(),
            'axis': self._axis.clone(),
            'up': self._up.clone(),
        }


class cylinder(_AxialRound, _GObject):
    def __init__(self, **kwargs):
        shape = self._init_axial(kwargs)
        super().__init__('cylinder', **shape, **kwargs)


class arrow(_AxisLength, _GObject):
    """화살표. GlowScript처럼 shaftwidth·headwidth·headlength를 주지 않으면(0) 길이에 맞춰 자동으로 정한다:
    화살대 굵기 = 길이의 0.1배, 머리 너비 = 화살대의 2배, 머리 길이 = 화살대의 3배(길이의 절반을 넘지 않음).
    round=True면 둥근 화살대와 원뿔 머리, 아니면 네모 화살대와 사각뿔 머리다."""

    def __init__(self, **kwargs):
        self._axis = _coerce_vector(kwargs.pop('axis', None), vector(1, 0, 0))
        self._up = _coerce_vector(kwargs.pop('up', None), vector(0, 1, 0))
        for key in ('size', 'length'):   # GlowScript init 순서: axis → size → length
            if key not in kwargs:
                continue
            value = kwargs.pop(key)
            length = value.x if isinstance(value, vector) else float(value)
            direction = self._axis.hat if self._axis.mag > 0 else vector(1, 0, 0)
            self._axis = direction * length
        # GlowScript 코드이거나 GlowScript 옵션(headwidth·headlength·round)을 쓰면 GlowScript 모양,
        # 그 밖에는 VPyLab 기본 모양(둥근 화살대, 굵기 기본 0.1)
        self._style = 'glowscript' if _glowscript_defaults or any(k in kwargs for k in ('headwidth', 'headlength', 'round')) else 'vpylab'
        self._shaftwidth = kwargs.pop('shaftwidth', 0 if self._style == 'glowscript' else 0.1) or 0
        self._headwidth = kwargs.pop('headwidth', 0) or 0
        self._headlength = kwargs.pop('headlength', 0) or 0
        self._round = bool(kwargs.pop('round', self._style == 'vpylab'))
        super().__init__('arrow', axis=self._axis.to_list(), up=self._up.to_list(), shaftwidth=self._shaftwidth,
                         headwidth=self._headwidth, headlength=self._headlength, round=self._round, style=self._style,
                         **kwargs)

    def _effective_widths(self):
        """GlowScript arrow_update와 같은 계산: (화살대 굵기, 머리 너비, 머리 길이). VPyLab 모양은 (굵기, 굵기×3, 길이×0.2)"""
        length = self._axis.mag
        if self._style == 'vpylab':
            sw = self._shaftwidth or 0.1
            return sw, sw * 3, length * 0.2
        sw = self._shaftwidth or length * 0.1
        hw = self._headwidth or sw * 2
        hl = self._headlength or sw * 3
        if length > 0 and sw < length * 0.02:
            scale = length * 0.02 / sw
            sw = sw if self._shaftwidth else sw * scale
            hw = hw if self._headwidth else hw * scale
            hl = hl if self._headlength else hl * scale
        if length > 0 and hl > length * 0.5:
            scale = length * 0.5 / hl
            sw = sw if self._shaftwidth else sw * scale
            hw = hw if self._headwidth else hw * scale
            hl = hl if self._headlength else hl * scale
        return sw, hw, hl

    @property
    def axis(self):
        return self._axis

    @axis.setter
    def axis(self, value):
        self._axis = _coerce_vector(value, vector(1, 0, 0))
        _add_command({"action": "update", "id": self._id, "axis": self._axis.to_list()})

    @property
    def up(self):
        return self._up

    @up.setter
    def up(self, value):
        self._up = _coerce_vector(value, vector(0, 1, 0))
        _add_command({"action": "update", "id": self._id, "up": self._up.to_list()})

    @property
    def size(self):
        """GlowScript와 같음: (길이, 머리 너비, 머리 너비). size.x를 바꾸면 길이가 바뀐다."""
        _, hw, _ = self._effective_widths()
        self._size = vector(self._axis.mag, hw, hw)
        return self._size

    @size.setter
    def size(self, value):
        self.length = _coerce_vector(value, vector(1, 0.2, 0.2)).x

    @property
    def round(self):
        return self._round

    @round.setter
    def round(self, value):
        raise AttributeError('arrow의 round는 만들 때만 정할 수 있습니다 (GlowScript와 같음).')

    def _width_property(name):
        def getter(self):
            return getattr(self, '_' + name)

        def setter(self, value):
            setattr(self, '_' + name, value or 0)
            update = {"action": "update", "id": self._id, name: value or 0}
            if name != 'shaftwidth' and self._style != 'glowscript':
                self._style = 'glowscript'   # 머리 치수를 정하면 GlowScript 모양으로 그린다
                update['style'] = 'glowscript'
            _add_command(update)
        return property(getter, setter)

    shaftwidth = _width_property('shaftwidth')
    headwidth = _width_property('headwidth')
    headlength = _width_property('headlength')
    del _width_property

    def _clone_kwargs(self):
        args = {**super()._clone_kwargs(), 'axis': self._axis.clone(), 'up': self._up.clone(), 'shaftwidth': self._shaftwidth}
        if self._style == 'glowscript':
            args.update(headwidth=self._headwidth, headlength=self._headlength, round=self._round)
        return args


class cone(_AxialRound, _GObject):
    def __init__(self, **kwargs):
        shape = self._init_axial(kwargs)
        super().__init__('cone', **shape, **kwargs)


class ring(_GObject):
    """고리. GlowScript처럼 size = (2*thickness, 2*(radius+thickness), 2*(radius+thickness)).
    radius만 주면 thickness는 0.1(GlowScript 코드는 radius의 0.1배), 아무것도 주지 않으면 radius 1 · thickness 0.1이다."""

    def __init__(self, **kwargs):
        self._axis = _coerce_vector(kwargs.pop('axis', None), vector(1, 0, 0))
        size = _coerce_vector(kwargs.pop('size', None), vector(0.2, 2.2, 2.2))
        radius_arg = kwargs.pop('radius', None)
        thickness_arg = kwargs.pop('thickness', None)
        # GlowScript ring()의 규칙 (lib/glow/primitives.js): radius·thickness가 size보다 우선한다
        if radius_arg is None and thickness_arg is None:
            self._thickness = size.x / 2
            self._radius = size.y / 2 - self._thickness
        elif radius_arg is not None and thickness_arg is not None:
            self._radius, self._thickness = radius_arg, thickness_arg
        elif thickness_arg is not None:
            self._thickness = thickness_arg
            self._radius = size.y / 2 - thickness_arg
        else:
            self._radius = radius_arg
            # GlowScript 코드는 반지름의 0.1배, VPyLab 기본은 0.1
            self._thickness = 0.1 * radius_arg if _glowscript_defaults else 0.1
        super().__init__('ring', radius=self._radius, thickness=self._thickness, axis=self._axis, **kwargs)

    @property
    def axis(self):
        return self._axis

    @axis.setter
    def axis(self, value):
        self._axis = _coerce_vector(value, vector(1,0,0))
        _add_command({'action':'update', 'id':self._id, 'axis':self._axis.to_list()})

    @property
    def radius(self):
        return self._radius

    @radius.setter
    def radius(self, value):
        self._radius = value
        _add_command({"action": "update", "id": self._id, "radius": value})

    @property
    def thickness(self):
        return self._thickness

    @thickness.setter
    def thickness(self, value):
        self._thickness = value
        _add_command({"action": "update", "id": self._id, "thickness": value})

    @property
    def size(self):
        outer = 2 * (self._radius + self._thickness)
        self._size = vector(2 * self._thickness, outer, outer)
        return self._size

    @size.setter
    def size(self, value):
        value = _coerce_vector(value, vector(0.2, 2.2, 2.2))
        self._thickness = value.x / 2
        self._radius = value.y / 2 - self._thickness
        _add_command({"action": "update", "id": self._id, "radius": self._radius, "thickness": self._thickness})

    def _clone_kwargs(self):
        return {**super()._clone_kwargs(), 'radius': self._radius, 'thickness': self._thickness, 'axis': self._axis.clone()}


# === 새 프리미티브: pyramid (4면 피라미드) ===
class pyramid(box):
    """밑면 중심에서 axis 방향으로 뻗는 사각뿔. size·axis·up은 box와 연동됩니다."""
    _geometry_type = 'pyramid'


# === 새 프리미티브: ellipsoid (타원체) ===
class ellipsoid(box):
    """타원체: box와 같은 size·axis·up 규칙을 가지며 중심을 기준으로 회전한다."""
    _geometry_type = 'ellipsoid'


# === 새 프리미티브: helix (나선/스프링) ===
class helix(_GObject):
    """VPython 나선: size=(길이, 높이, 폭), thickness는 선의 지름."""
    def __init__(self, **kwargs):
        axis = kwargs.pop('axis', vector(1, 0, 0))
        radius = float(kwargs.pop('radius', 1))
        size = kwargs.pop('size', vector(axis.mag, 2*radius, 2*radius))
        length = kwargs.pop('length', size.x)
        self._size = vector(float(length), size.y, size.z)
        self._axis = (axis.hat if axis.mag else vector(1, 0, 0)) * self._size.x
        self._up = kwargs.pop('up', vector(0, 1, 0))
        self._coils = self._checked_coils(kwargs.pop('coils', 5))
        self._thickness = float(kwargs.pop('thickness', radius/20))
        self._ccw = bool(kwargs.pop('ccw', True))
        super().__init__('helix', size=self._size, axis=self._axis, up=self._up,
                         radius=self.radius, length=self.length, coils=self._coils,
                         thickness=self._thickness, ccw=self._ccw, **kwargs)

    @staticmethod
    def _checked_coils(value):
        value = float(value)
        if not math.isfinite(value) or abs(value) > 256:
            raise ValueError('helix.coils는 브라우저 자원 보호를 위해 -256~256 범위여야 합니다')
        return value

    def _emit_shape(self):
        _add_command({'action': 'update', 'id': self._id, 'size': self._size.to_list(),
                      'axis': self._axis.to_list(), 'up': self._up.to_list(),
                      'radius': self.radius, 'length': self.length, 'coils': self._coils,
                      'thickness': self._thickness, 'ccw': self._ccw})

    @property
    def size(self):
        return self._size

    @size.setter
    def size(self, value):
        self._size = _coerce_vector(value, vector(1, 2, 2))
        self._axis = (self._axis.hat if self._axis.mag else vector(1,0,0)) * self._size.x
        self._emit_shape()

    @property
    def radius(self):
        return self._size.y / 2

    @radius.setter
    def radius(self, value):
        self.size = vector(self.length, 2*float(value), 2*float(value))

    @property
    def axis(self):
        return self._axis

    @axis.setter
    def axis(self, value):
        self._axis = _coerce_vector(value, vector(1,0,0))
        self._size = vector(self._axis.mag, self._size.y, self._size.z)
        self._emit_shape()

    @property
    def up(self):
        return self._up

    @up.setter
    def up(self, value):
        self._up = _coerce_vector(value, vector(0,1,0))
        self._emit_shape()

    @property
    def length(self):
        return self._size.x

    @length.setter
    def length(self, value):
        self.size = vector(float(value), self._size.y, self._size.z)

    @property
    def thickness(self):
        return self._thickness

    @thickness.setter
    def thickness(self, value):
        self._thickness = float(value)
        self._emit_shape()

    @property
    def coils(self):
        return self._coils

    @coils.setter
    def coils(self, value):
        self._coils = self._checked_coils(value)
        self._emit_shape()

    @property
    def ccw(self):
        return self._ccw

    @ccw.setter
    def ccw(self, value):
        self._ccw = bool(value)
        self._emit_shape()

    def _clone_kwargs(self):
        return {**super()._clone_kwargs(), 'size': self._size.clone(),
                'axis': self._axis.clone(), 'up': self._up.clone(),
                'coils': self._coils, 'thickness': self._thickness, 'ccw': self._ccw}


# === 새 프리미티브: label (3D 텍스트 라벨) ===
class label(_Pickable, _JsUndefined):
    """화면에 늘 똑바로 보이는 글자.
    - VPyLab 기본: 글자만 그린다(height 16px, background·border 선택). color를 정하지 않으면 배경(background, 없으면 캔버스 배경)이
      밝으면 검정·어두우면 흰색으로 그리고, label.color는 None이다.
    - GlowScript 코드('Web VPython' 표식)이거나 GlowScript 옵션(box·xoffset·yoffset·line·linecolor·linewidth·font·align·
      space·pixel_pos)을 쓰면 GlowScript label과 같다: pos에서 xoffset·yoffset(픽셀, 위쪽이 +)만큼 떨어진 상자를 선으로 잇고,
      기본 height 15px, box=True, border 5px, 배경은 캔버스 배경색에 opacity 0.66, 글자색은 배경이 밝으면 검정·어두우면 흰색."""

    # 이름: (GlowScript 기본값, 화면에 보낼 때 바꾸는 함수)
    _OPTIONS = {
        'height': (15, float), 'box': (True, bool), 'border': (5, float), 'line': (True, bool),
        'linewidth': (1, float), 'font': ('sans', str), 'align': (None, lambda v: None if v is None else str(v)),
        'xoffset': (0, float), 'yoffset': (0, float), 'space': (0, float), 'opacity': (0.66, float),
        'pixel_pos': (False, bool),
    }
    _VECTOR_OPTIONS = ('color', 'background', 'linecolor')
    _GLOW_ONLY = ('box', 'line', 'linecolor', 'linewidth', 'font', 'align', 'xoffset', 'yoffset', 'space', 'pixel_pos')
    _VPYLAB_DEFAULTS = {'height': 16, 'border': 0, 'opacity': 1.0, 'box': False}

    def __init__(self, **kwargs):
        if 'display' in kwargs:
            kwargs.setdefault('canvas', kwargs.pop('display'))
        object.__setattr__(self, '_id', _new_id(kwargs.get('canvas')))
        _track_scene_object(self)
        self._pos = kwargs.get('pos', vector(0, 0, 0))
        self._text = kwargs.get('text', '')
        self._visible = kwargs.get('visible', True)
        self._explicit = {k for k in kwargs if k in self._OPTIONS or k in self._VECTOR_OPTIONS}
        self._glow = bool(_glowscript_defaults) or any(k in kwargs for k in self._GLOW_ONLY)
        for name, (default, _) in self._OPTIONS.items():
            if not self._glow:
                default = self._VPYLAB_DEFAULTS.get(name, default)
            setattr(self, '_' + name, kwargs.get(name, default))
        for name in self._VECTOR_OPTIONS:
            setattr(self, '_' + name, _coerce_vector(kwargs.get(name), None))
        if self._pixel_pos:
            _notice_once('label_pixel_pos', 'label(pixel_pos=True)는 pos를 캔버스 왼쪽 아래에서 잰 픽셀 위치로 씁니다.')
        _add_command({"action": "create", "id": self._id, "type": "label", "pos": self._pos.to_list(),
                      "text": str(self._text), "visible": self._visible, **self._shape_command()})
        _keep_extra_attributes(self, kwargs, handled=('pos', 'text', 'visible', 'canvas', *self._OPTIONS, *self._VECTOR_OPTIONS))

    def _shape_command(self):
        """GlowScript 모양이면 모든 옵션을, VPyLab 기본 모양이면 글자·색·높이·배경·테두리·불투명도만 보낸다."""
        if not self._glow:
            return {"color": self._color.to_list() if isinstance(self._color, vector) else None,
                    "height": float(self._height), "opacity": float(self._opacity),
                    "background": self._background.to_list() if isinstance(self._background, vector) else None,
                    "border": float(self._border)}
        values = {"glow": True}
        for name, (_, cast) in self._OPTIONS.items():
            value = getattr(self, '_' + name)
            values[name] = None if value is None else cast(value)
        for name in self._VECTOR_OPTIONS:
            value = getattr(self, '_' + name)
            values[name] = value.to_list() if isinstance(value, vector) else None
        return values

    def _become_glow(self):
        """VPyLab 라벨에 GlowScript 옵션을 주면 GlowScript 모양으로 바꾼다(학생이 정하지 않은 값은 GlowScript 기본값)."""
        self._glow = True
        for name, (default, _) in self._OPTIONS.items():
            if name not in self._explicit:
                setattr(self, '_' + name, default)
        if 'color' not in self._explicit:
            self._color = None
        _add_command({"action": "update", "id": self._id, **self._shape_command()})

    @property
    def pos(self):
        return self._pos

    @pos.setter
    def pos(self, value):
        self._pos = value
        _add_command({"action": "update", "id": self._id, "pos": value.to_list()})

    @property
    def text(self):
        return self._text

    @text.setter
    def text(self, value):
        self._text = str(value)
        _add_command({"action": "update", "id": self._id, "text": self._text})

    @property
    def visible(self):
        return self._visible

    @visible.setter
    def visible(self, value):
        self._visible = value
        _add_command({"action": "update", "id": self._id, "visible": value})

    def _option_property(name, cast):
        def getter(self):
            return getattr(self, '_' + name)

        def setter(self, value):
            setattr(self, '_' + name, value)
            self._explicit.add(name)
            if name in self._GLOW_ONLY and not self._glow:
                self._become_glow()
                return
            _add_command({"action": "update", "id": self._id, name: None if value is None else cast(value)})
        return property(getter, setter)

    def _vector_property(name):
        def getter(self):
            return getattr(self, '_' + name)

        def setter(self, value):
            value = _coerce_vector(value, None)
            setattr(self, '_' + name, value)
            self._explicit.add(name)
            if name in self._GLOW_ONLY and not self._glow:
                self._become_glow()
                return
            _add_command({"action": "update", "id": self._id, name: value.to_list() if isinstance(value, vector) else None})
        return property(getter, setter)

    height = _option_property('height', float)
    box = _option_property('box', bool)
    border = _option_property('border', float)
    line = _option_property('line', bool)
    linewidth = _option_property('linewidth', float)
    font = _option_property('font', str)
    align = _option_property('align', str)
    xoffset = _option_property('xoffset', float)
    yoffset = _option_property('yoffset', float)
    space = _option_property('space', float)
    opacity = _option_property('opacity', float)
    pixel_pos = _option_property('pixel_pos', bool)
    color = _vector_property('color')
    background = _vector_property('background')
    linecolor = _vector_property('linecolor')
    del _option_property, _vector_property

    def clone(self, **kwargs):
        args = {'pos': self._pos.clone(), 'text': self._text, 'visible': self._visible}
        for name in self._OPTIONS:
            if self._glow or name not in self._GLOW_ONLY:
                args[name] = getattr(self, '_' + name)
        for name in self._VECTOR_OPTIONS:
            value = getattr(self, '_' + name)
            if self._glow or name not in self._GLOW_ONLY:
                args[name] = value.clone() if isinstance(value, vector) else value
        args.update(kwargs)
        return label(**args)


# === 새 프리미티브: text (3D 입체 글자) ===
_LATIN_GLYPH_LIMIT = 0x0250   # 번들 글꼴(helvetiker)이 가진 글자 범위. 그 밖(한글 등)은 2D 라벨로 대체한다


def _text_is_latin(s):
    return all(ord(ch) < _LATIN_GLYPH_LIMIT for ch in s)


class text(_GObject):
    """3D 입체 글자 — text(text='Hello', pos=vector(0,0,0), height=1, depth=0.2, align='left', color=color.white)
    pos는 기준선 위치(align='left'면 왼쪽 끝, 'center'면 가운데, 'right'면 오른쪽 끝).
    axis 방향으로 글이 흐르고 up이 글자의 위쪽이다. billboard=True면 항상 카메라를 향한다.
    번들 글꼴은 라틴 문자만 담고 있어 한글 등은 카메라를 향하는 2D 라벨로 대체된다. 2D 화면 라벨은 label()을 사용한다."""
    _vector_attrs = _GObject._vector_attrs + ('start_face_color', 'end_face_color')

    # 속성 이름·기본값·검사는 vpython-jupyter vpython.py의 class text(MIT)를 따른다:
    # height=1, depth=0.2*height, align='left', font='sans'|'serif', billboard=False, size 없음, text 필수,
    # start/end_face_color 기본값은 color, upper_left·lower_right·start·end·vertical_spacing 계산식 이식.
    def __init__(self, **kwargs):
        if 'size' in kwargs:
            raise AttributeError("The text object has no size attribute.")
        if 'text' not in kwargs:
            raise AttributeError('A text object must have a text attribute')
        if 'length' in kwargs:
            raise AttributeError("text length can't be set when creating a text object")
        self._text = str(kwargs.pop('text'))
        self._height = float(kwargs.pop('height', 1.0))
        depth = kwargs.pop('depth', None)
        self._depth = float(depth) if depth is not None else 0.2 * self._height
        self._align = str(kwargs.pop('align', 'left'))
        font = str(kwargs.pop('font', 'sans'))
        if font not in ('sans', 'serif'):
            raise AttributeError("text font must be either 'sans' or 'serif' ")
        self._font = font
        self._billboard = bool(kwargs.pop('billboard', False))
        self._axis = _coerce_vector(kwargs.pop('axis', None), vector(1, 0, 0))
        self._up = _coerce_vector(kwargs.pop('up', None), vector(0, 1, 0))
        base_color = _coerce_vector(kwargs.get('color'), vector(1, 1, 1))
        self._start_face_color = _coerce_vector(kwargs.pop('start_face_color', None), base_color)
        self._end_face_color = _coerce_vector(kwargs.pop('end_face_color', None), base_color)
        self._show_start_face = bool(kwargs.pop('show_start_face', True))
        self._show_end_face = bool(kwargs.pop('show_end_face', True))
        self._lines = len(self._text.split('\\n'))
        self._length_override = None
        self._latin = _text_is_latin(self._text)
        if not self._latin:
            _notice_once('text-latin', "[text] 번들 글꼴에 없는 글자(한글 등)가 있어 입체 글자 대신 카메라를 향하는 2D 라벨로 표시합니다.")
        super().__init__(
            'text',
            text=self._text, height=self._height, depth=self._depth, align=self._align, font=self._font,
            billboard=self._billboard, axis=self._axis, up=self._up, latin=self._latin,
            start_face_color=self._start_face_color, end_face_color=self._end_face_color,
            **kwargs,
        )

    def _update(self, **fields):
        _add_command({"action": "update", "id": self._id, **fields})

    @property
    def text(self):
        return self._text

    @text.setter
    def text(self, value):
        self._text = str(value)
        self._lines = len(self._text.split('\\n'))
        latin = _text_is_latin(self._text)
        if not latin:
            _notice_once('text-latin', "[text] 번들 글꼴에 없는 글자(한글 등)가 있어 입체 글자 대신 카메라를 향하는 2D 라벨로 표시합니다.")
        self._latin = latin
        self._update(text=self._text, latin=latin)

    @property
    def height(self):
        return self._height

    @height.setter
    def height(self, value):
        self._height = float(value)
        self._update(height=self._height)

    @property
    def depth(self):
        return self._depth

    @depth.setter
    def depth(self, value):
        val = float(value)
        # 너무 얇은 두께는 글자 높이의 1%로 (vpython-jupyter와 같음)
        if abs(val) < 0.01 * self._height:
            val = -0.01 * self._height if val < 0 else 0.01 * self._height
        self._depth = val
        self._update(depth=self._depth)

    @property
    def align(self):
        return self._align

    @align.setter
    def align(self, value):
        self._align = str(value)
        self._update(align=self._align)

    @property
    def billboard(self):
        return self._billboard

    @billboard.setter
    def billboard(self, value):
        self._billboard = bool(value)
        self._update(billboard=self._billboard)

    @property
    def font(self):
        return self._font

    @font.setter
    def font(self, value):
        if value not in ('sans', 'serif'):
            raise AttributeError("text font must be either 'sans' or 'serif' ")
        self._font = value   # 번들 글꼴은 하나라 모양은 바뀌지 않는다

    @property
    def start_face_color(self):
        return self._start_face_color

    @property
    def end_face_color(self):
        return self._end_face_color

    @property
    def show_start_face(self):
        return self._show_start_face

    @property
    def show_end_face(self):
        return self._show_end_face

    @property
    def axis(self):
        return self._axis

    @axis.setter
    def axis(self, value):
        self._axis = _coerce_vector(value, vector(1, 0, 0))
        self._update(axis=self._axis.to_list(), up=self._up.to_list())

    @property
    def up(self):
        return self._up

    @up.setter
    def up(self, value):
        self._up = _coerce_vector(value, vector(0, 1, 0))
        self._update(axis=self._axis.to_list(), up=self._up.to_list())

    def _estimate_length(self):
        """글자 폭의 어림값 — 글꼴 측정은 브릿지가 하므로 평균 글자 폭(높이의 0.6배)으로 센다."""
        longest = max((len(line) for line in self._text.split('\\n')), default=0)
        return 0.6 * self._height * longest

    @property
    def length(self):
        """글의 가로 길이. 대입하면 글이 그 길이로 늘거나 준다."""
        if self._length_override is not None:
            return self._length_override
        return self._estimate_length()

    @length.setter
    def length(self, value):
        self._length_override = float(value)
        self._update(length=self._length_override)

    # --- 아래 계산식은 vpython-jupyter vpython.py의 class text에서 이식 (MIT) ---
    @property
    def descender(self):
        """기준선 아래로 내려가는 글자(g, p 등)의 깊이 (높이의 0.3배 어림값)"""
        return 0.3 * self._height

    @property
    def upper_left(self):
        if self.align == "right":
            dx = -self.length
        elif self.align == "center":
            dx = -self.length/2
        else:
            dx = 0
        ul = self.pos + (self.height * norm(self.up)) + dx*norm(self.axis)
        return ul

    @property
    def upper_right(self):
        return self.upper_left + norm(self.axis)*self.length

    @property
    def lower_left(self):
        return self.upper_left + norm(self.up)*(-self.height -self.descender - 1.5*self.height*(self._lines-1) )

    @property
    def lower_right(self):
        return self.lower_left + norm(self.axis)*self.length

    @property
    def start(self):
        """글의 왼쪽 끝 위치 (기준선 위)"""
        return self.upper_left - norm(self.up)*self.height

    @property
    def end(self):
        """글의 오른쪽 끝 위치 (기준선 위)"""
        return self.upper_right - norm(self.up)*self.height

    @property
    def vertical_spacing(self):
        """여러 줄일 때 줄 사이 간격"""
        return 1.5*self.height

    def _clone_kwargs(self):
        return {
            **super()._clone_kwargs(),
            'text': self._text,
            'height': self._height,
            'depth': self._depth,
            'align': self._align,
            'font': self._font,
            'billboard': self._billboard,
            'axis': self._axis.clone(),
            'up': self._up.clone(),
            'start_face_color': self._start_face_color.clone() if isinstance(self._start_face_color, vector) else None,
            'end_face_color': self._end_face_color.clone() if isinstance(self._end_face_color, vector) else None,
        }




# === 새 프리미티브: curve / points (점마다 위치·색·반지름을 가진 점 목록) ===
def _as_point(value):
    """vector 또는 (x, y, z)를 새 vector로"""
    if isinstance(value, vector):
        return value.clone()
    if isinstance(value, (list, tuple)) and len(value) == 3 and all(isinstance(c, (int, float)) for c in value):
        return vector(*value)
    raise TypeError(f"점은 vector 또는 (x, y, z) 형식이어야 합니다: {value!r}")


def _point_items(args):
    """curve/points의 생성자·append 인자를 점 항목 목록으로 편다.
    벡터 하나, (x, y, z), {'pos': v, 'color': c, 'radius': r}, 그리고 이들의 리스트와 여러 위치 인자를 모두 받는다."""
    items = []
    for a in args:
        if a is None:
            continue
        if isinstance(a, (vector, dict)):
            items.append(a)
        elif isinstance(a, (list, tuple)):
            if len(a) == 3 and all(isinstance(c, (int, float)) for c in a):
                items.append(vector(*a))
            else:
                items.extend(_point_items(a))
        else:
            raise TypeError(f"점은 vector, (x, y, z) 또는 {{'pos': ...}} 형식이어야 합니다: {a!r}")
    return items


class _PointList(_VectorOwner, _Pickable):
    """curve와 points의 공통 구현. 점마다 pos·color·radius를 저장하고 브릿지에 목록으로 보낸다."""
    _vector_attrs = ('color', 'origin', 'axis', 'up')
    _type = 'curve'

    def __init__(self, *args, **kwargs):
        self._id = _new_id(kwargs.get('canvas'))
        self._group = _group_ref(kwargs.pop('group', None))
        self._color = _coerce_vector(kwargs.get('color'), color.white)
        self._radius = float(kwargs.get('radius', 0))
        self._visible = bool(kwargs.get('visible', True))
        self._opacity = float(kwargs.get('opacity', 1.0))
        self._emissive = bool(kwargs.get('emissive', False))
        self._retain = int(kwargs.get('retain', -1))
        self._origin = _coerce_vector(kwargs.get('origin'), vector(0, 0, 0))
        self._axis = _coerce_vector(kwargs.get('axis'), vector(1, 0, 0))
        self._up = _coerce_vector(kwargs.get('up'), vector(0, 1, 0))
        self._pos_list = []
        self._color_list = []
        self._radius_list = []
        for item in _point_items(list(args) + [kwargs.get('pos')]):
            self._store(item)
        self._trim_retain()

        cmd = {
            "action": "create",
            "id": self._id,
            "type": self._type,
            "color": self._color.to_list(),
            "radius": self._radius,
            "visible": self._visible,
            "opacity": self._opacity,
            "emissive": self._emissive,
            "origin": self._origin.to_list(),
            "axis": self._axis.to_list(),
            "up": self._up.to_list(),
            "points": [p.to_list() for p in self._pos_list],
            "colors": [c.to_list() for c in self._color_list],
            "radii": list(self._radius_list),
        }
        cmd.update(self._extra_create(kwargs))
        if self._group is not None:
            self._group._objects.append(self)
            cmd['group'] = self._group._id
        _add_command(cmd)
        _track_scene_object(self)

    def _extra_create(self, kwargs):
        return {}

    def _store(self, item, index=None):
        """점 항목 하나를 (pos, color, radius)로 나눠 저장한다."""
        if isinstance(item, dict):
            if 'pos' not in item:
                raise ValueError("점 dict에는 'pos'가 있어야 합니다. 예: {'pos': vector(0,0,0), 'color': color.red}")
            pos = _as_point(item['pos'])
            col = _coerce_vector(item.get('color'), self._color)
            if col.x == col.y == col.z == -1:
                col = self._color.clone()   # GlowScript: (-1,-1,-1)은 곡선 전체 색을 쓴다는 뜻
            rad = float(item.get('radius', self._radius))
        else:
            pos = _as_point(item)
            col = self._color.clone()
            rad = self._radius
        if index is None:
            self._pos_list.append(pos)
            self._color_list.append(col)
            self._radius_list.append(rad)
        else:
            self._pos_list[index] = pos
            self._color_list[index] = col
            self._radius_list[index] = rad

    def _send_all(self):
        """점 목록 전체를 다시 보낸다 (modify·pop·shift 등 뒤)."""
        _add_command({
            "action": "curve_set",
            "id": self._id,
            "points": [p.to_list() for p in self._pos_list],
            "colors": [c.to_list() for c in self._color_list],
            "radii": list(self._radius_list),
        })

    def _trim_retain(self):
        if self._retain > 0 and len(self._pos_list) > self._retain:
            cut = len(self._pos_list) - self._retain
            del self._pos_list[:cut]
            del self._color_list[:cut]
            del self._radius_list[:cut]
            return True
        return False

    # --- 점 추가·수정 ---
    def append(self, *args, **kwargs):
        """점 추가 — append(v), append(v1, v2), append([v1, v2]), append(pos=v, color=c, radius=r), append({'pos': v})"""
        if 'retain' in kwargs:
            self._retain = int(kwargs.pop('retain'))
        items = _point_items(args)
        if 'pos' in kwargs:
            pos_arg = kwargs['pos']
            if isinstance(pos_arg, (list, tuple)) and not (
                len(pos_arg) == 3 and all(isinstance(c, (int, float)) for c in pos_arg)
            ):
                # append(pos=[v1, v2, ...]) — 점 목록
                pos_items = _point_items([pos_arg])
            else:
                pos_items = [pos_arg]
            for p in pos_items:
                spec = dict(p) if isinstance(p, dict) else {'pos': p}
                for key in ('color', 'radius'):
                    if key in kwargs:
                        spec[key] = kwargs[key]
                items.append(spec)
        elif kwargs:
            # append(v, color=c) — 위치 인자 점에 색·반지름을 적용
            styled = []
            for it in items:
                spec = dict(it) if isinstance(it, dict) else {'pos': it}
                for key in ('color', 'radius'):
                    if key in kwargs:
                        spec[key] = kwargs[key]
                styled.append(spec)
            items = styled
        if not items:
            return
        start = len(self._pos_list)
        for it in items:
            self._store(it)
        if self._trim_retain():
            self._send_all()
            return
        _add_command({
            "action": "curve_append",
            "id": self._id,
            "points": [p.to_list() for p in self._pos_list[start:]],
            "colors": [c.to_list() for c in self._color_list[start:]],
            "radii": list(self._radius_list[start:]),
        })

    def push(self, *args, **kwargs):
        """append와 같다 (GlowScript 별칭)"""
        self.append(*args, **kwargs)

    def _build_items(self, items):
        """점 항목들을 (pos 목록, color 목록, radius 목록)으로 만든다 (기존 목록은 건드리지 않는다)."""
        saved = (self._pos_list, self._color_list, self._radius_list)
        self._pos_list, self._color_list, self._radius_list = [], [], []
        try:
            for it in items:
                self._store(it)
            built = (self._pos_list, self._color_list, self._radius_list)
        finally:
            self._pos_list, self._color_list, self._radius_list = saved
        return built

    def unshift(self, *args):
        """맨 앞에 점을 끼워 넣는다."""
        new_pos, new_col, new_rad = self._build_items(_point_items(args))
        self._pos_list[0:0] = new_pos
        self._color_list[0:0] = new_col
        self._radius_list[0:0] = new_rad
        self._trim_retain()
        self._send_all()

    def modify(self, index, *args, **kwargs):
        """index번째 점을 바꾼다 — modify(i, pos=v), modify(i, color=c), modify(i, x=1.5), modify(i, vector)"""
        n = len(self._pos_list)
        if not -n <= index < n:
            raise IndexError(f"점 번호 {index}이(가) 범위를 벗어났습니다 (점 {n}개)")
        spec = {}
        if args:
            first = args[0]
            if isinstance(first, dict):
                spec.update(first)
            else:
                spec['pos'] = first
        spec.update(kwargs)
        pos = _as_point(spec['pos']) if 'pos' in spec else self._pos_list[index].clone()
        for comp in ('x', 'y', 'z'):
            if comp in spec:
                setattr(pos, comp, float(spec[comp]))
        self._pos_list[index] = pos
        if 'color' in spec:
            self._color_list[index] = _coerce_vector(spec['color'], self._color)
        if 'radius' in spec:
            self._radius_list[index] = float(spec['radius'])
        self._send_all()

    def point(self, index):
        """index번째 점의 정보 dict — {'pos', 'color', 'radius', 'visible'}"""
        return {
            'pos': self._pos_list[index].clone(),
            'color': self._color_list[index].clone(),
            'radius': self._radius_list[index],
            'visible': self._visible,
        }

    def slice(self, start, end=None):
        """start부터 end 앞까지의 점 정보 dict 목록"""
        rng = range(len(self._pos_list))[start:end]
        return [self.point(i) for i in rng]

    def pop(self, index=-1):
        """점 하나를 빼서 dict로 돌려준다 (기본: 마지막 점)."""
        info = self.point(index)
        del self._pos_list[index]
        del self._color_list[index]
        del self._radius_list[index]
        self._send_all()
        return info

    def shift(self):
        """첫 점을 빼서 dict로 돌려준다."""
        return self.pop(0)

    def splice(self, start, howmany, *items):
        """start부터 howmany개를 지우고 그 자리에 items를 넣는다. 음수 start는 끝에서 센다 (JavaScript splice와 같음)."""
        n = len(self._pos_list)
        start = int(start)
        if start < 0:
            start = max(n + start, 0)
        start = min(start, n)
        end = min(start + max(int(howmany), 0), n)
        new_pos, new_col, new_rad = self._build_items(_point_items(items))
        self._pos_list[start:end] = new_pos
        self._color_list[start:end] = new_col
        self._radius_list[start:end] = new_rad
        self._trim_retain()
        self._send_all()

    def clear(self):
        """모든 점 지우기"""
        self._pos_list = []
        self._color_list = []
        self._radius_list = []
        _add_command({"action": "curve_clear", "id": self._id})

    def rotate(self, angle, axis=None, origin=None):
        """origin을 지나는 axis(기본: 자기 axis) 축으로 전체를 회전한다 (점 좌표는 그대로 두고 방향만 바꾼다)."""
        if axis is None:
            axis = self._axis.clone() if self._axis.mag > 0 else vector(0, 1, 0)
        axis = _coerce_vector(axis, vector(0, 1, 0))
        origin = _coerce_vector(origin, vector(0, 0, 0)) if origin is not None else self._origin
        rel = self._origin - origin
        self._origin = origin + rel.rotate(angle, axis=axis)
        self._axis = self._axis.rotate(angle, axis=axis)
        self._up = self._up.rotate(angle, axis=axis)
        _add_command({
            "action": "update", "id": self._id,
            "origin": self._origin.to_list(), "axis": self._axis.to_list(), "up": self._up.to_list(),
        })

    # --- 속성 ---
    @property
    def npoints(self):
        return len(self._pos_list)

    def __len__(self):
        return len(self._pos_list)

    @property
    def origin(self):
        return self._origin

    @origin.setter
    def origin(self, value):
        self._origin = _coerce_vector(value, vector(0, 0, 0))
        _add_command({"action": "update", "id": self._id, "origin": self._origin.to_list()})

    # GlowScript에서 curve.pos는 origin과 같은 뜻이다
    pos = origin

    @property
    def axis(self):
        return self._axis

    @axis.setter
    def axis(self, value):
        self._axis = _coerce_vector(value, vector(1, 0, 0))
        _add_command({"action": "update", "id": self._id, "axis": self._axis.to_list(), "up": self._up.to_list()})

    @property
    def up(self):
        return self._up

    @up.setter
    def up(self, value):
        self._up = _coerce_vector(value, vector(0, 1, 0))
        _add_command({"action": "update", "id": self._id, "axis": self._axis.to_list(), "up": self._up.to_list()})

    @property
    def color(self):
        return self._color

    @color.setter
    def color(self, value):
        """전체 색 — 점마다 준 색도 모두 이 색으로 바뀐다 (GlowScript와 같음)"""
        self._color = _coerce_vector(value, color.white)
        self._color_list = [self._color.clone() for _ in self._color_list]
        _add_command({"action": "update", "id": self._id, "color": self._color.to_list()})

    @property
    def radius(self):
        return self._radius

    @radius.setter
    def radius(self, value):
        self._radius = float(value)
        self._radius_list = [self._radius for _ in self._radius_list]
        _add_command({"action": "update", "id": self._id, "radius": self._radius})

    @property
    def retain(self):
        return self._retain

    @retain.setter
    def retain(self, value):
        self._retain = int(value)
        if self._trim_retain():
            self._send_all()

    @property
    def visible(self):
        return self._visible

    @visible.setter
    def visible(self, value):
        self._visible = bool(value)
        _add_command({"action": "update", "id": self._id, "visible": self._visible})

    @property
    def opacity(self):
        return self._opacity

    @opacity.setter
    def opacity(self, value):
        self._opacity = float(value)
        _add_command({"action": "update", "id": self._id, "opacity": self._opacity})

    @property
    def emissive(self):
        return self._emissive

    @emissive.setter
    def emissive(self, value):
        self._emissive = bool(value)
        _add_command({"action": "update", "id": self._id, "emissive": self._emissive})


class curve(_PointList):
    """3D 폴리라인 — 점을 누적해 선을 그린다.
    c = curve(color=color.red); c.append(pos)
    c = curve(v1, v2, v3)                      # 위치 인자로 점 여러 개
    c = curve(pos=[{'pos': v, 'color': c}])    # 점마다 색·반지름
    c.npoints, c.point(i), c.modify(i, pos=v), c.rotate(angle=, axis=)"""
    _type = 'curve'


class points(_PointList):
    """3D 점 집합 — 작은 점으로 표시.
    size: 픽셀 크기(size_units='pixels', 기본) 또는 radius로 월드 크기(size_units='world')
    shape: 'round'(기본), 'square', VPyLab 확장 'mist'(부드러운 점), 'plume'(방출 입자)"""
    _type = 'points'

    def __init__(self, *args, **kwargs):
        self._size = float(kwargs.get('size', 5))
        self._size_units = str(kwargs.get('size_units', 'pixels'))
        self._flow_time = float(kwargs.get('flow_time', 0))
        self._shape = str(kwargs.get('shape', 'round'))
        super().__init__(*args, **kwargs)

    def _extra_create(self, kwargs):
        options = {"size": self._size, "size_units": self._size_units, "shape": self._shape}
        if self._shape == 'plume':
            options['flow_time'] = self._flow_time
        return options

    @property
    def size(self):
        return self._size

    @size.setter
    def size(self, value):
        self._size = float(value)
        _add_command({"action": "update", "id": self._id, "size": self._size})

    @property
    def flow_time(self):
        """plume 입자의 방출 시계(초). 같은 값이면 입자가 같은 위치에 멈춘다."""
        return self._flow_time

    @flow_time.setter
    def flow_time(self, value):
        self._flow_time = float(value)
        _add_command({"action": "update", "id": self._id, "flow_time": self._flow_time})

    @property
    def size_units(self):
        return self._size_units

    @property
    def shape(self):
        return self._shape


# === compound (복합 객체) ===
def _object_extent(obj):
    """객체의 대략적인 경계 상자 (lo, hi). compound의 중심·크기 어림용이며 회전은 무시한다."""
    vertices = getattr(obj, '_vertices', None)
    if vertices:
        points = [v.pos for v in vertices]
        return vector(*(min(getattr(p,k) for p in points) for k in ('x','y','z'))), \\
               vector(*(max(getattr(p,k) for p in points) for k in ('x','y','z')))
    pos = getattr(obj, 'pos', None)
    if not isinstance(pos, vector):
        return vector(0, 0, 0), vector(0, 0, 0)
    t = getattr(obj, '_type', None)
    if t == 'sphere':
        r = float(getattr(obj, '_radius', 1))
        return pos - vector(r, r, r), pos + vector(r, r, r)
    if t in ('box', 'ellipsoid'):
        s = getattr(obj, '_size', vector(1, 1, 1))
        h = vector(abs(s.x) / 2, abs(s.y) / 2, abs(s.z) / 2)
        return pos - h, pos + h
    if t == 'pyramid':
        s = getattr(obj, '_size', vector(1, 1, 1))
        a = getattr(obj, '_axis', vector(1, 0, 0))
        x = a.hat if a.mag > 1e-12 else vector(1, 0, 0)
        y = getattr(obj, '_up', vector(0, 1, 0))
        y = y - x * dot(y, x)
        if y.mag < 1e-12:
            y = vector(0, 1, 0) if abs(x.y) < .9 else vector(0, 0, 1)
            y = y - x * dot(y, x)
        y = y.hat
        z = cross(x, y)
        points = [pos + x*s.x] + [pos + y*(sy*s.y/2) + z*(sz*s.z/2) for sy in (-1,1) for sz in (-1,1)]
        return vector(*(min(getattr(p,k) for p in points) for k in ('x','y','z'))), \\
               vector(*(max(getattr(p,k) for p in points) for k in ('x','y','z')))
    if t in ('cylinder', 'cone', 'arrow', 'helix'):
        a = getattr(obj, '_axis', vector(1, 0, 0))
        r = float(getattr(obj, '_radius', getattr(obj, '_shaftwidth', 0.1)))
        end = pos + a
        return vector(min(pos.x, end.x) - r, min(pos.y, end.y) - r, min(pos.z, end.z) - r), \\
            vector(max(pos.x, end.x) + r, max(pos.y, end.y) + r, max(pos.z, end.z) + r)
    if t == 'ring':
        r = float(getattr(obj, '_radius', 1)) + float(getattr(obj, '_thickness', 0.1))
        return pos - vector(r, r, r), pos + vector(r, r, r)
    if isinstance(obj, compound):
        h = obj.size / 2
        center = obj.compound_to_world(obj._bounds_center)
        return center - h, center + h
    return pos.clone(), pos.clone()


class compound(_Trailable, _VectorOwner, _Pickable, _JsUndefined):
    """여러 객체를 하나로 묶기. 묶은 뒤에는 하나의 객체처럼 pos·color·rotate()·clone()을 쓴다.
    origin은 묶음의 기준점(기본값은 경계 상자 중심)이고, pos를 지정하면 기준점이 그 자리로 옮겨진다.
    (하위 객체를 나중에 따로 바꾸려면 group()을 사용한다.)"""
    _vector_attrs = ('pos', 'axis', 'up', 'color', 'trail_color', 'scale')

    def __setattr__(self, name, value):
        if not name.startswith('_') and getattr(self, '_consumed_by_compound', False):
            raise AttributeError('이 compound는 다른 compound의 고정 부품입니다. 전체 객체를 바꾸거나 group을 사용하세요.')
        super().__setattr__(name, value)

    def __init__(self, objects, *extra, **kwargs):
        if 'display' in kwargs:
            kwargs.setdefault('canvas', kwargs.pop('display'))
        if extra:
            # GlowScript(JavaScript)는 두 번째 리스트부터 버린다 — 그 물체들은 묶이지 않고 따로 남는다
            _compat_warning("compound()에는 묶을 물체를 리스트 하나에 모두 넣습니다. 예: compound([a, b, c]). "
                            "GlowScript처럼 첫 번째 리스트만 묶고 나머지 물체는 따로 둡니다.")
        self._consumed_by_compound = False
        self._appearance_explicit = {k for k in ('emissive','shininess') if k in kwargs}
        self._id = _new_id(kwargs.get('canvas'))
        self._objects = list(objects)
        self._group = _group_ref(kwargs.pop('group', None))
        # 부품들의 경계 상자 → 중심과 원래 크기 (회전은 무시한 어림값)
        lo, hi = None, None
        for obj in self._objects:
            a, b = _object_extent(obj)
            if lo is None:
                lo, hi = a.clone(), b.clone()
            else:
                lo = vector(min(lo.x, a.x), min(lo.y, a.y), min(lo.z, a.z))
                hi = vector(max(hi.x, b.x), max(hi.y, b.y), max(hi.z, b.z))
        if lo is None:
            lo = hi = vector(0, 0, 0)
        self._bounds_center = (lo + hi) / 2
        self._center0 = _coerce_vector(kwargs.get('origin'), self._bounds_center)
        self._size0 = vector(max(hi.x - lo.x, 1e-9), max(hi.y - lo.y, 1e-9), max(hi.z - lo.z, 1e-9))
        self._scale = vector(1, 1, 1)
        self._pos = _coerce_vector(kwargs.get('pos'), self._center0)
        axis_dir = _coerce_vector(kwargs.get('axis'), vector(1, 0, 0))
        axis_dir = axis_dir.hat if axis_dir.mag > 0 else vector(1, 0, 0)
        self._axis = axis_dir * self._size0.x
        self._up = _coerce_vector(kwargs.get('up'), vector(0, 1, 0))
        self._color = _coerce_vector(kwargs.get('color'), color.white)
        self._visible = kwargs.get('visible', True)
        self._opacity = self._check_unit(kwargs.get('opacity', 1.0), 'opacity')
        self._shininess = self._check_unit(kwargs.get('shininess', 0.6), 'shininess')
        self._emissive = kwargs.get('emissive', False)
        self._texture = _texture_spec(kwargs.get('texture', None))
        self._init_trail(kwargs)

        # 하위 객체 ID 수집 — 묶인 객체는 scene.objects에서 빠진다 (GlowScript와 같음)
        sub_ids = []
        for obj in self._objects:
            sub_ids.append(obj._id)
            _untrack_scene_object(obj)
            _pick_targets[obj._id] = self
            if isinstance(obj, compound): obj._consumed_by_compound = True

        cmd = {
            "action": "compound",
            "id": self._id,
            "sub_ids": sub_ids,
            "pos": self._pos.to_list(),
            "center": self._center0.to_list(),
            "axis": self._axis.to_list(),
            "up": self._up.to_list(),
            "color": self._color.to_list() if self._color else None,
            "visible": self._visible,
            "opacity": self._opacity,
            "texture": self._texture,
            "make_trail": self._make_trail,
            "trail_color": self._trail_color.to_list() if self._trail_color else None,
            **self._trail_options,
        }
        for key in self._appearance_explicit:
            cmd[key] = getattr(self, '_' + key)
        if self._group is not None:
            self._group._objects.append(self)
            cmd['group'] = self._group._id
        _add_command(cmd)
        _track_scene_object(self)
        # 생성 시 size / length / height / width — 만든 뒤 setter 경로로 배율을 적용한다
        if kwargs.get('size') is not None:
            self.size = kwargs['size']
        for name in ('length', 'height', 'width'):
            if kwargs.get(name) is not None:
                setattr(self, name, kwargs[name])

    @staticmethod
    def _check_unit(value, name):
        value = float(value)
        if not math.isfinite(value) or not 0 <= value <= 1:
            raise ValueError(f'compound.{name} must be between 0 and 1')
        return value

    def __getitem__(self, index):
        """compound[0] — 인덱스로 하위 객체 접근"""
        return self._objects[index]

    def __len__(self):
        return len(self._objects)

    @property
    def pos(self):
        return self._pos

    @pos.setter
    def pos(self, value):
        self._pos = _coerce_vector(value, vector(0, 0, 0))
        _add_command({"action": "update", "id": self._id, "pos": self._pos.to_list()})
        if self._make_trail:
            _add_command({"action": "trail_update", "id": self._id, "pos": self._pos.to_list()})

    @property
    def axis(self):
        return self._axis

    @axis.setter
    def axis(self, value):
        """방향과 길이 — axis의 길이가 length(axis 방향 크기)가 된다 (GlowScript와 같음)."""
        value = _coerce_vector(value, vector(1, 0, 0))
        if value.mag == 0:
            raise ValueError('compound.axis는 길이가 0이 아닌 벡터여야 합니다')
        self._axis = value
        self._scale = vector(value.mag / self._size0.x, self._scale.y, self._scale.z)
        _add_command({
            "action": "update", "id": self._id,
            "axis": self._axis.to_list(), "up": self._up.to_list(), "scale": self._scale.to_list(),
        })

    @property
    def up(self):
        return self._up

    @up.setter
    def up(self, value):
        self._up = _coerce_vector(value, vector(0, 1, 0))
        _add_command({"action": "update", "id": self._id, "axis": self._axis.to_list(), "up": self._up.to_list()})

    # --- 크기: 부품 경계 상자(어림값) × 배율 ---
    def _send_scale(self):
        _add_command({"action": "update", "id": self._id, "scale": self._scale.to_list()})

    @property
    def size(self):
        """vector(length, height, width) — 부품들의 경계 상자 크기(회전 무시) × 배율"""
        return vector(self._size0.x * self._scale.x, self._size0.y * self._scale.y, self._size0.z * self._scale.z)

    @size.setter
    def size(self, value):
        v = _coerce_vector(value, self.size)
        self._scale = vector(v.x / self._size0.x, v.y / self._size0.y, v.z / self._size0.z)
        direction = self._axis.hat if self._axis.mag > 0 else vector(1, 0, 0)
        self._axis = direction * v.x
        _add_command({"action": "update", "id": self._id, "axis": self._axis.to_list(), "up": self._up.to_list(), "scale": self._scale.to_list()})

    @property
    def length(self):
        return self._size0.x * self._scale.x

    @length.setter
    def length(self, value):
        s = self.size
        self.size = vector(float(value), s.y, s.z)

    @property
    def height(self):
        return self._size0.y * self._scale.y

    @height.setter
    def height(self, value):
        self._scale = vector(self._scale.x, float(value) / self._size0.y, self._scale.z)
        self._send_scale()

    @property
    def width(self):
        return self._size0.z * self._scale.z

    @width.setter
    def width(self, value):
        self._scale = vector(self._scale.x, self._scale.y, float(value) / self._size0.z)
        self._send_scale()

    @property
    def color(self):
        return self._color

    @color.setter
    def color(self, value):
        self._color = _coerce_vector(value, color.white)
        _add_command({"action": "update", "id": self._id, "color": self._color.to_list()})

    @property
    def visible(self):
        return self._visible

    @visible.setter
    def visible(self, value):
        self._visible = value
        _add_command({"action": "update", "id": self._id, "visible": value})

    @property
    def opacity(self):
        return self._opacity

    @opacity.setter
    def opacity(self, value):
        self._opacity = self._check_unit(value, "opacity")
        _add_command({"action": "update", "id": self._id, "opacity": self._opacity})

    @property
    def shininess(self):
        return self._shininess

    @shininess.setter
    def shininess(self, value):
        self._appearance_explicit.add('shininess')
        self._shininess = self._check_unit(value, 'shininess')
        _add_command({'action': 'update', 'id': self._id, 'shininess': self._shininess})

    @property
    def emissive(self):
        return self._emissive

    @emissive.setter
    def emissive(self, value):
        self._appearance_explicit.add('emissive')
        self._emissive = bool(value)
        _add_command({"action": "update", "id": self._id, "emissive": self._emissive})

    @property
    def texture(self):
        return self._texture

    @texture.setter
    def texture(self, value):
        self._texture = _texture_spec(value)
        _add_command({"action": "update", "id": self._id, "texture": self._texture})

    def rotate(self, angle, axis=None, origin=None):
        """origin(기본: 자기 위치)을 지나는 axis(기본: 자기 axis) 축으로 angle(라디안)만큼 전체를 회전"""
        _rotate_object(self, angle, axis, origin)

    # --- 좌표 변환: vpython-jupyter vpython.py의 compound.world_to_compound / compound_to_world 이식 (MIT) ---
    # 원본: https://github.com/vpython/vpython-jupyter/blob/master/vpython/vpython.py
    # Copyright (C) 2015 by John Coady, Ruth Chabay, and Bruce Sherwood — MIT License (전문은 shapes/paths 절 참조)
    @property
    def origin(self):
        """compound 좌표계의 원점(기본값은 부품 중심). 읽기 전용이며 위치는 pos로 바꾼다."""
        return self._center0.clone()

    @origin.setter
    def origin(self, value):
        raise AttributeError('The compound "origin" attribute is read-only; change "pos" instead.')

    def world_to_compound(self, v):
            v = v-self._pos
            x_axis = self._axis.hat
            y_axis = self._up.hat
            z_axis = x_axis.cross(y_axis)
            ox = self._size0.x/self.size.x # _size0 is the original size
            oy = self._size0.y/self.size.y
            oz = self._size0.z/self.size.z
            return self.origin + vector(v.dot(x_axis)*ox, v.dot(y_axis)*oy, v.dot(z_axis)*oz)

    def compound_to_world(self, v):
            v = v-self.origin
            x_axis = self._axis.hat
            y_axis = self._up.hat
            z_axis = x_axis.cross(y_axis)
            ox = self.size.x/self._size0.x # _size0 is the original size
            oy = self.size.y/self._size0.y
            oz = self.size.z/self._size0.z
            return self._pos + v.x*ox*x_axis + v.y*oy*y_axis + v.z*oz*z_axis

    def clear_trail(self):
        _add_command({"action": "trail_clear", "id": self._id})

    def attach_trail(self, color=None, retain=10000, type='curve', pps=0, radius=0, interval=1):
        return _GObject.attach_trail(self, color=color, retain=retain, type=type, pps=pps, radius=radius, interval=interval)

    def clone(self, **kwargs):
        """같은 부품으로 새 compound를 만든다. kwargs로 pos·color·group 등을 덮어쓸 수 있다.
        예: wheel2 = wheel.clone(pos=vector(4, 0, 0))"""
        parts = []
        for obj in self._objects:
            if not hasattr(obj.__class__, 'clone'):   # 클래스에서 찾는다 (GlowScript 코드의 None 규칙에 속지 않게)
                raise TypeError(f"compound.clone(): {type(obj).__name__} 객체는 복제할 수 없습니다")
            parts.append(obj.clone())
        args = {
            'pos': self._pos.clone(),
            'axis': self._axis.clone(),
            'up': self._up.clone(),
            'color': self._color.clone() if isinstance(self._color, vector) else self._color,
            'visible': self._visible,
            'opacity': self._opacity,
            'texture': self._texture,
            'origin': self.origin,
            'make_trail': self._make_trail,
            'trail_color': self._trail_color.clone() if isinstance(self._trail_color, vector) else self._trail_color,
        }
        for key in self._appearance_explicit:
            args[key] = getattr(self, '_' + key)
        args.update(kwargs)
        size = args.pop('size', None)
        copy = compound(parts, **args)
        if size is not None:
            copy.size = size
        elif self._scale != vector(1, 1, 1):
            copy.size = self.size
        return copy


# === group (객체 묶음 — 하위 객체를 나중에 따로 바꿀 수 있다) ===
# 명세: GlowScript lib/glow/primitives.js의 group (MIT, Copyright (C) 2011 by David Scherer and Bruce Sherwood,
#       https://github.com/vpython/glowscript/blob/master/lib/glow/primitives.js)
# - 하위 객체의 pos는 묶음 기준 상대 좌표이고 화면 위치는 g.pos를 더한 값이다 (group_to_world / world_to_group)
# - g.rotate(angle=, axis=, origin=)는 하위 객체를 하나씩 world 좌표에서 돌린 뒤 다시 상대 좌표로 바꾼다
# - g.axis를 바꾸면 옛 axis → 새 axis 각도만큼 같은 회전을 한다. g.up·g.color·g.visible은 하위 객체 모두에 전파된다
class group(_VectorOwner):
    """객체 묶음. g = group(); box(group=g, pos=vector(1, 0, 0))
    하위 객체의 pos는 묶음 기준(g.pos가 원점)의 상대 위치다. g.pos·g.rotate()·g.visible·g.color·g.up이 모든 하위 객체에
    적용되고, compound와 달리 하위 객체를 나중에 따로 바꿀 수 있다."""
    _vector_attrs = ('pos', 'axis', 'up', 'color')

    def __init__(self, **kwargs):
        self._id = _new_id(kwargs.get('canvas'))
        self._objects = []
        self._parent = _group_ref(kwargs.get('group'))
        self._pos = _coerce_vector(kwargs.get('pos'), vector(0, 0, 0))
        self._axis = _coerce_vector(kwargs.get('axis'), vector(1, 0, 0))
        self._up = _coerce_vector(kwargs.get('up'), vector(0, 1, 0))
        self._color = _coerce_vector(kwargs.get('color'), vector(1, 1, 1))
        self._visible = bool(kwargs.get('visible', True))
        cmd = {
            "action": "create",
            "id": self._id,
            "type": "group",
            "pos": self._pos.to_list(),
            "visible": self._visible,
        }
        if self._parent is not None:
            self._parent._objects.append(self)
            cmd['group'] = self._parent._id
        _add_command(cmd)

    @property
    def objects(self):
        """묶음에 든 객체 목록 (복사본). 객체는 box(group=g)처럼 만들 때 넣는다."""
        return list(self._objects)

    def __len__(self):
        return len(self._objects)

    def __getitem__(self, index):
        return self._objects[index]

    def group_to_world(self, v):
        """묶음 기준 좌표 → 화면 좌표"""
        return _coerce_vector(v, vector(0, 0, 0)) + self._pos

    def world_to_group(self, v):
        """화면 좌표 → 묶음 기준 좌표"""
        return _coerce_vector(v, vector(0, 0, 0)) - self._pos

    @property
    def pos(self):
        return self._pos

    @pos.setter
    def pos(self, value):
        self._pos = _coerce_vector(value, vector(0, 0, 0))
        _add_command({"action": "update", "id": self._id, "pos": self._pos.to_list()})

    @property
    def axis(self):
        return self._axis

    @axis.setter
    def axis(self, value):
        """옛 axis에서 새 axis로 가는 회전을 하위 객체에 적용한다 (GlowScript axis_changed)"""
        new_axis = _coerce_vector(value, vector(1, 0, 0))
        old_axis = self._axis
        if old_axis.mag > 0 and new_axis.mag > 0:
            ang = old_axis.diff_angle(new_axis)
            ax = old_axis.cross(new_axis)
            if ang > 1e-12 and ax.mag < 1e-12:
                # 정반대 방향(외적이 0) — 옛 축에 수직인 축으로 π 회전
                ax = old_axis.cross(vector(0, 1, 0))
                if ax.mag < 1e-12:
                    ax = old_axis.cross(vector(1, 0, 0))
                ang = math.pi
            if ang > 1e-12:
                self._rotate_children(ang, ax, self._pos)
                self._up = self._up.rotate(ang, axis=ax)
        self._axis = new_axis

    @property
    def up(self):
        return self._up

    @up.setter
    def up(self, value):
        """하위 객체의 up을 모두 이 값으로 (GlowScript와 같음)"""
        self._up = _coerce_vector(value, vector(0, 1, 0))
        for obj in self._objects:
            if isinstance(getattr(obj, '_up', None), vector):
                obj.up = self._up.clone()

    @property
    def color(self):
        return self._color

    @color.setter
    def color(self, value):
        """하위 객체의 색을 모두 이 색으로"""
        self._color = _coerce_vector(value, vector(1, 1, 1))
        for obj in self._objects:
            if hasattr(obj.__class__, 'color'):
                obj.color = self._color.clone()

    @property
    def visible(self):
        return self._visible

    @visible.setter
    def visible(self, value):
        """묶음 전체를 숨기거나 보인다. 하위 객체 각각의 visible 값은 그대로 두므로(GlowScript와 다른 점),
        먼저 숨겨 둔 하위 객체는 묶음을 다시 보여도 숨겨진 채로 남는다."""
        self._visible = bool(value)
        _add_command({"action": "update", "id": self._id, "visible": self._visible})

    def _rotate_children(self, angle, axis, origin):
        """origin(화면 좌표)을 지나는 axis 축으로 하위 객체를 하나씩 돌린다. 상대 좌표이므로 origin에서 g.pos를 뺀다."""
        rel_origin = _coerce_vector(origin, self._pos) - self._pos
        for obj in self._objects:
            if hasattr(obj.__class__, 'rotate'):
                obj.rotate(angle, axis=axis, origin=rel_origin)

    def rotate(self, angle, axis=None, origin=None):
        """origin(기본: g.pos)을 지나는 axis(기본: g.axis) 축으로 묶음 전체를 회전. 하위 객체를 하나씩 돌리고 g.axis·g.up도 돌린다."""
        if axis is None:
            axis = self._axis.clone() if self._axis.mag > 0 else vector(0, 1, 0)
        axis = _coerce_vector(axis, vector(0, 1, 0))
        origin = self._pos if origin is None else _coerce_vector(origin, self._pos)
        self._rotate_children(angle, axis, origin)
        self._axis = self._axis.rotate(angle, axis=axis)
        self._up = self._up.rotate(angle, axis=axis)


# === 조명 객체 ===
# scene.lights 조회용: 사용자가 만든 조명 목록
_user_lights = []


class local_light(_VectorOwner):
    """점광원 — 특정 위치에서 모든 방향으로 빛을 발산"""
    _vector_attrs = ('pos', 'color')

    def __init__(self, **kwargs):
        self._id = _new_id(kwargs.get('canvas'))
        _user_lights.append(self)
        self._pos = kwargs.get('pos', vector(0, 0, 0))
        self._color = kwargs.get('color', color.white)
        self._intensity = kwargs.get('intensity', 1.0)

        _add_command({
            "action": "create",
            "id": self._id,
            "type": "local_light",
            "distance_falloff": "intensity" in kwargs,
            "pos": self._pos.to_list(),
            "color": self._color.to_list(),
            "intensity": self._intensity,
        })

    @property
    def pos(self):
        return self._pos

    @pos.setter
    def pos(self, value):
        self._pos = value
        _add_command({"action": "update", "id": self._id, "pos": value.to_list()})

    @property
    def color(self):
        return self._color

    @color.setter
    def color(self, value):
        self._color = value
        _add_command({"action": "update", "id": self._id, "color": value.to_list()})

    @property
    def intensity(self):
        return self._intensity

    @intensity.setter
    def intensity(self, value):
        self._intensity = value
        _add_command({"action": "update", "id": self._id, "intensity": value})


class distant_light(_VectorOwner):
    """평행광 — 특정 방향에서 무한히 먼 곳으로부터 오는 빛"""
    _vector_attrs = ('direction', 'color')

    def __init__(self, **kwargs):
        self._id = _new_id(kwargs.get('canvas'))
        _user_lights.append(self)
        self._direction = kwargs.get('direction', vector(0, -1, 0))
        self._color = kwargs.get('color', color.white)
        self._intensity = kwargs.get('intensity', 1.0)

        _add_command({
            "action": "create",
            "id": self._id,
            "type": "distant_light",
            "direction": self._direction.to_list(),
            "color": self._color.to_list(),
            "intensity": self._intensity,
        })

    @property
    def direction(self):
        return self._direction

    @direction.setter
    def direction(self, value):
        self._direction = value
        _add_command({"action": "update", "id": self._id, "direction": value.to_list()})

    @property
    def color(self):
        return self._color

    @color.setter
    def color(self, value):
        self._color = value
        _add_command({"action": "update", "id": self._id, "color": value.to_list()})

    @property
    def intensity(self):
        return self._intensity

    @intensity.setter
    def intensity(self, value):
        self._intensity = value
        _add_command({"action": "update", "id": self._id, "intensity": value})


# === 저수준 메시: vertex / triangle / quad / extrusion ===
_dirty_mesh_faces = {}


def _vertex_property(name, vector_value=False):
    def get(self):
        return getattr(self, '_' + name)

    def set(self, value):
        if vector_value:
            if not isinstance(value, vector):
                raise TypeError(name + ' must be a vector')
            if name == 'texpos' and value.z != 0:
                raise ValueError('texpos.z must be zero')
        setattr(self, '_' + name, value)
        for face in self._faces:
            _dirty_mesh_faces[face._id] = face
    return property(get, set)


class vertex(_VectorOwner):
    """공유 정점을 바꾸면 연결된 모든 면의 좌표·법선·UV를 갱신한다."""
    _vector_attrs = ('pos', 'color', 'normal', 'texpos', 'bumpaxis')
    pos = _vertex_property('pos', True)
    color = _vertex_property('color', True)
    normal = _vertex_property('normal', True)
    texpos = _vertex_property('texpos', True)
    bumpaxis = _vertex_property('bumpaxis', True)
    opacity = _vertex_property('opacity')
    shininess = _vertex_property('shininess')
    emissive = _vertex_property('emissive')

    def __init__(self, pos=None, color=None, normal=None, opacity=1.0,
                 texpos=None, bumpaxis=None, shininess=0.6, emissive=False):
        self._faces = set()
        self.pos = pos if pos is not None else vector(0,0,0)
        self.color = color if color is not None else vector(1,1,1)
        self.normal = normal if normal is not None else vector(0,0,1)
        self.texpos = texpos if texpos is not None else vector(0,0,0)
        self.bumpaxis = bumpaxis if bumpaxis is not None else vector(1,0,0)
        self.opacity = float(opacity)
        self.shininess = float(shininess)
        self.emissive = bool(emissive)

    def to_dict(self):
        return {name: getattr(self, name).to_list() for name in self._vector_attrs} | {
            'opacity': self.opacity, 'shininess': self.shininess, 'emissive': self.emissive}


class _MeshFace(_Pickable):
    _count = 3
    _type = 'triangle'

    def __init__(self, verts, vs, **kwargs):
        self._id = _new_id(kwargs.get('canvas'))
        verts = list(vs) if vs is not None else verts
        if len(verts) != self._count or any(v is None for v in verts):
            raise ValueError(f'{self._type} requires {self._count} vertices')
        self._vertices = [v if isinstance(v, vertex) else vertex(pos=v) for v in verts]
        for v in self._vertices:
            v._faces.add(self)
        self._visible = bool(kwargs.get('visible', True))
        self._texture = kwargs.get('texture')
        _track_scene_object(self)
        _add_command({'action': 'create', 'id': self._id, 'type': self._type,
                      'vertices': [v.to_dict() for v in self._vertices],
                      'texture': self._texture, 'visible': self._visible})

    @property
    def visible(self):
        return self._visible

    @visible.setter
    def visible(self, value):
        self._visible = bool(value)
        _add_command({'action': 'update', 'id': self._id, 'visible': self._visible})

    @property
    def texture(self):
        return self._texture

    @texture.setter
    def texture(self, value):
        self._texture = _texture_spec(value)
        _add_command({'action': 'update', 'id': self._id, 'texture': self._texture})

    @property
    def vs(self):
        return list(self._vertices)


class triangle(_MeshFace):
    def __init__(self, v0=None, v1=None, v2=None, vs=None, **kwargs):
        super().__init__([v0, v1, v2], vs, **kwargs)


class quad(_MeshFace):
    _count = 4
    _type = 'quad'

    def __init__(self, v0=None, v1=None, v2=None, v3=None, vs=None, **kwargs):
        super().__init__([v0, v1, v2, v3], vs, **kwargs)


def _is_point2d(p):
    return isinstance(p, vector) or (
        isinstance(p, (list, tuple)) and len(p) >= 2 and all(isinstance(c, (int, float)) for c in p[:2])
    )


def _is_contour(c):
    return isinstance(c, (list, tuple)) and len(c) > 0 and all(_is_point2d(p) for p in c)


def _contour_points(c):
    return [[float(p.x), float(p.y)] if isinstance(p, vector) else [float(p[0]), float(p[1])] for p in c]


def _normalize_shape(shape):
    """extrusion의 shape 인자 → [[바깥 외곽선, 구멍, ...], ...] (고체 목록, 점은 [x, y])
    받는 형식: [x, y] 점 목록 / [바깥, 구멍...] 목록(shapes.circle(thickness=)의 결과) / 고체 여러 개의 목록"""
    if shape is None:
        return [[[[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5], [-0.5, -0.5]]]]
    if _is_contour(shape):
        return [[_contour_points(shape)]]
    if isinstance(shape, (list, tuple)) and shape and all(_is_contour(c) for c in shape):
        return [[_contour_points(c) for c in shape]]
    solids = []
    for s in shape or []:
        if _is_contour(s):
            solids.append([_contour_points(s)])
        elif isinstance(s, (list, tuple)) and s and all(_is_contour(c) for c in s):
            solids.append([_contour_points(c) for c in s])
        else:
            raise TypeError("shape는 [x, y] 점 목록, [바깥, 구멍, ...] 목록, 또는 그런 목록의 목록이어야 합니다 (shapes.* 결과)")
    if not solids:
        raise ValueError("shape에 점이 없습니다")
    return solids


# extrusion 입력 상한 — 정점 수가 경로 점 수 × 단면 점 수 × 6에 비례한다
_EXTRUSION_MAX_PATH_POINTS = 2000
_EXTRUSION_MAX_SHAPE_POINTS = 2000
_EXTRUSION_MAX_PRODUCT = 2_000_000


def _normalize_path(path):
    """extrusion의 path 인자 → [[x, y, z], ...]"""
    pts = []
    for p in (path or []):
        if isinstance(p, vector):
            pts.append(p.to_list())
        elif isinstance(p, (list, tuple)) and len(p) >= 2 and all(isinstance(c, (int, float)) for c in p):
            pts.append([float(p[0]), float(p[1]), float(p[2]) if len(p) > 2 else 0.0])
        else:
            raise TypeError("path는 vector 목록이어야 합니다 (paths.* 결과). 예: path=[vector(0,0,0), vector(0,0,2)]")
    if len(pts) < 2:
        raise ValueError("path에는 점이 2개 이상 필요합니다")
    return pts


class extrusion(_GObject):
    """2D 단면(shape)을 경로(path)를 따라 쓸어 만든 입체.
    extrusion(path=paths.circle(radius=2), shape=shapes.rectangle(width=0.4, height=0.2))
    - shape: [x, y] 점 목록, [바깥, 구멍] 목록(shapes.circle(thickness=)의 결과), 또는 고체 여러 개의 목록
    - pos: 기본값은 경로의 중심. 지정하면 입체 전체가 그 위치로 옮겨진다
    - color: 색 하나 또는 경로 점마다의 색 목록. scale: 숫자 또는 경로 점마다의 배율 목록
    - start_face_color / end_face_color: 열린 경로 양 끝면의 색
    - rotate()·clone()·axis·up은 다른 객체와 같다"""
    # 인자 검사와 오류 문구는 vpython-jupyter vpython.py의 class extrusion(MIT)을 따른다.
    # (열리지 않은 단면은 원본과 달리 오류 대신 첫 점을 끝에 더해 닫는다 — VPyLab 기존 예제 호환)
    def __init__(self, path=None, shape=None, **kwargs):
        if path is None:
            raise AttributeError("An extrusion must have a path.")
        if shape is None:
            raise AttributeError("An extrusion must have a shape.")
        self._path = _normalize_path(path)
        self._shape = _normalize_shape(shape)
        pathlength = len(self._path)
        # 정점 수는 경로 점 수 × 단면 점 수에 비례하므로 상한을 둔다 (브라우저가 멈추지 않도록)
        shape_points = sum(len(contour) for solid in self._shape for contour in solid)
        if pathlength > _EXTRUSION_MAX_PATH_POINTS:
            raise ValueError(f"extrusion의 path 점은 {_EXTRUSION_MAX_PATH_POINTS}개까지입니다 (받은 값: {pathlength}개)")
        if shape_points > _EXTRUSION_MAX_SHAPE_POINTS:
            raise ValueError(f"extrusion의 shape 점은 모두 합쳐 {_EXTRUSION_MAX_SHAPE_POINTS}개까지입니다 (받은 값: {shape_points}개)")
        if pathlength * shape_points > _EXTRUSION_MAX_PRODUCT:
            raise ValueError(
                f"extrusion이 너무 큽니다: path 점 수 × shape 점 수가 {_EXTRUSION_MAX_PRODUCT:,}을 넘을 수 없습니다 "
                f"(받은 값: {pathlength} × {shape_points} = {pathlength * shape_points:,}). np나 점 개수를 줄이세요."
            )
        for attr in ['scale', 'xscale', 'yscale', 'twist', 'color']:
            value = kwargs.get(attr)
            if isinstance(value, (list, tuple)) and attr != 'color' and len(value) != pathlength:
                raise AttributeError("The "+attr+" list must be the same length as the list of points on the path ("+str(pathlength)+").")
            if attr == 'color' and isinstance(value, (list, tuple)) and value and isinstance(value[0], vector) and len(value) != pathlength:
                raise AttributeError("The color list must be the same length as the list of points on the path ("+str(pathlength)+").")
        self._axis = _coerce_vector(kwargs.pop('axis', None), vector(1, 0, 0))
        self._up = _coerce_vector(kwargs.pop('up', None), vector(0, 1, 0))
        scale = kwargs.pop('scale', 1.0)
        self._scale = [float(s) for s in scale] if isinstance(scale, (list, tuple)) else float(scale)
        self._start_face_color = _coerce_vector(kwargs.pop('start_face_color', None), None)
        self._end_face_color = _coerce_vector(kwargs.pop('end_face_color', None), None)
        self._show_start_face = bool(kwargs.pop('show_start_face', True))
        self._show_end_face = bool(kwargs.pop('show_end_face', True))
        # GlowScript extrusion의 xscale·yscale(단면 가로·세로 배율)와 twist(단면 회전, 점마다 누적) — lib/glow/extrude.js
        xscale = kwargs.pop('xscale', None)
        yscale = kwargs.pop('yscale', None)
        if (xscale is not None or yscale is not None) and scale != 1.0:
            raise ValueError('One cannot specify both "scale" and "xscale" or "yscale". (scale과 xscale·yscale은 함께 쓰지 않습니다)')
        per_point = lambda v: [float(x) for x in v] if isinstance(v, (list, tuple)) else ([float(v)] * pathlength if v is not None else None)
        self._xscale = per_point(xscale)
        self._yscale = per_point(yscale)
        twist = kwargs.pop('twist', 0)
        total, self._twist = 0.0, []
        if isinstance(twist, (list, tuple)):
            for value in twist:
                total += float(value)
                self._twist.append(total)
        else:
            self._twist = [float(twist) * i for i in range(pathlength)]
        if not any(self._twist):
            self._twist = None
        for unsupported in ('smooth', 'smooth_joints', 'sharp_joints', 'start_normal', 'end_normal'):
            if kwargs.pop(unsupported, None) is not None:
                _notice_once(f'extrusion_{unsupported}',
                             f'extrusion의 {unsupported}는 아직 모양에 반영하지 않습니다. 경로 모서리는 이어 붙여 그립니다.')

        # 경로 점마다 다른 색 (Conch 예제처럼 color=[v1, v2, ...])
        color_arg = kwargs.get('color', None)
        self._colors = None
        if isinstance(color_arg, (list, tuple)) and color_arg and not (
            len(color_arg) == 3 and all(isinstance(c, (int, float)) for c in color_arg)
        ):
            self._colors = [_coerce_vector(c, color.white) for c in color_arg]
            kwargs['color'] = self._colors[0].clone()
        elif color_arg is not None and not isinstance(color_arg, vector):
            kwargs['color'] = _coerce_vector(color_arg, color.white)
        if kwargs.get('pos') is None:
            kwargs['pos'] = self._path_center()

        super().__init__(
            'extrusion',
            path=self._path,
            shape=self._shape,
            axis=self._axis,
            up=self._up,
            scale=self._scale,
            xscale=self._xscale,
            yscale=self._yscale,
            twist=self._twist,
            colors=self._colors,
            start_face_color=self._start_face_color,
            end_face_color=self._end_face_color,
            show_start_face=self._show_start_face,
            show_end_face=self._show_end_face,
            **kwargs,
        )

    def _path_center(self):
        xs = [p[0] for p in self._path]
        ys = [p[1] for p in self._path]
        zs = [p[2] for p in self._path]
        return vector((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, (min(zs) + max(zs)) / 2)

    @property
    def path(self):
        return [vector(*p) for p in self._path]

    @property
    def shape(self):
        return [[[list(p) for p in contour] for contour in solid] for solid in self._shape]

    @property
    def axis(self):
        return self._axis

    @axis.setter
    def axis(self, value):
        """방향만 바뀐다. 기본 axis=vector(1,0,0)이 만든 그대로의 방향이다."""
        self._axis = _coerce_vector(value, vector(1, 0, 0))
        _add_command({"action": "update", "id": self._id, "axis": self._axis.to_list(), "up": self._up.to_list()})

    @property
    def up(self):
        return self._up

    @up.setter
    def up(self, value):
        self._up = _coerce_vector(value, vector(0, 1, 0))
        _add_command({"action": "update", "id": self._id, "axis": self._axis.to_list(), "up": self._up.to_list()})

    def _clone_kwargs(self):
        args = {
            **super()._clone_kwargs(),
            'path': [vector(*p) for p in self._path],
            'shape': self.shape,
            'axis': self._axis.clone(),
            'up': self._up.clone(),
            'scale': list(self._scale) if isinstance(self._scale, list) else self._scale,
            'start_face_color': self._start_face_color.clone() if isinstance(self._start_face_color, vector) else None,
            'end_face_color': self._end_face_color.clone() if isinstance(self._end_face_color, vector) else None,
            'show_start_face': self._show_start_face,
            'show_end_face': self._show_end_face,
        }
        if self._colors:
            args['color'] = [c.clone() for c in self._colors]
        return args


# === 2D 그래프 시스템 ===
# graph는 별도 캔버스(DOM 오버레이)에서 그려지는 2D 플롯입니다.
# gcurve(선), gdots(점), gvbars(세로막대), ghbars(가로막대)를 지원.

_active_graphs = {}  # id → graph 인스턴스 (디버그용)

class graph:
    """2D 플롯 캔버스 — gcurve/gdots/gvbars/ghbars의 컨테이너"""
    def __init__(self, **kwargs):
        self._id = _new_id(kwargs.get('canvas'))
        self._title = kwargs.get('title', '')
        self._xtitle = kwargs.get('xtitle', '')
        self._ytitle = kwargs.get('ytitle', '')
        self._width = int(kwargs.get('width', 480))
        self._height = int(kwargs.get('height', 320))
        self._fast = bool(kwargs.get('fast', True))
        self._xmin = kwargs.get('xmin', None)
        self._xmax = kwargs.get('xmax', None)
        self._ymin = kwargs.get('ymin', None)
        self._ymax = kwargs.get('ymax', None)
        if (self._xmin is None) != (self._xmax is None):
            raise ValueError("You must specify both xmin and xmax. (xmin과 xmax는 함께 정합니다)")
        if (self._ymin is None) != (self._ymax is None):
            raise ValueError("You must specify both ymin and ymax. (ymin과 ymax는 함께 정합니다)")
        # GlowScript graph 옵션 (lib/glow/graph.js)
        self._scroll = bool(kwargs.get('scroll', False))
        if self._scroll and not (self._xmin is not None and self._xmin < self._xmax):
            raise ValueError("graph(scroll=True)에는 xmin < xmax를 함께 정합니다 (GlowScript와 같음)")
        self._logx = bool(kwargs.get('logx', False))
        self._logy = bool(kwargs.get('logy', False))
        self._align = kwargs.get('align', 'none')
        self._foreground = _coerce_vector(kwargs.get('foreground'), None)
        self._background = _coerce_vector(kwargs.get('background'), None)
        self._series = []
        _active_graphs[self._id] = self

        _add_command({
            "action": "graph_create",
            "id": self._id,
            "title": self._title,
            "xtitle": self._xtitle,
            "ytitle": self._ytitle,
            "width": self._width,
            "height": self._height,
            "fast": self._fast,
            "xmin": self._xmin, "xmax": self._xmax,
            "ymin": self._ymin, "ymax": self._ymax,
            "scroll": self._scroll, "logx": self._logx, "logy": self._logy, "align": self._align,
            "foreground": self._foreground.to_list() if self._foreground else None,
            "background": self._background.to_list() if self._background else None,
        })

    def _graph_property(name, cast=lambda v: v):
        def getter(self):
            return getattr(self, '_' + name)

        def setter(self, value):
            value = cast(value)
            setattr(self, '_' + name, value)
            _add_command({"action": "graph_update", "id": self._id,
                          name: value.to_list() if isinstance(value, vector) else value})
        return property(getter, setter)

    # GlowScript: 만든 뒤에도 제목·범위·로그 축·색을 바꿀 수 있다
    title = _graph_property('title', str)
    xtitle = _graph_property('xtitle', str)
    ytitle = _graph_property('ytitle', str)
    xmin = _graph_property('xmin')
    xmax = _graph_property('xmax')
    ymin = _graph_property('ymin')
    ymax = _graph_property('ymax')
    logx = _graph_property('logx', bool)
    logy = _graph_property('logy', bool)
    scroll = _graph_property('scroll', bool)
    foreground = _graph_property('foreground', lambda v: _coerce_vector(v, None))
    background = _graph_property('background', lambda v: _coerce_vector(v, None))
    del _graph_property

    @property
    def width(self):
        return self._width

    @property
    def height(self):
        return self._height

    @property
    def align(self):
        return self._align

    def select(self):
        """이 그래프를 새 시리즈가 들어갈 그래프로 고른다 (GlowScript graph.select())"""
        _active_graphs.pop(self._id, None)
        _active_graphs[self._id] = self

    @staticmethod
    def get_selected():
        """자동 선택되는 가장 최근의 활성 그래프. 삭제한 그래프는 돌려주지 않는다."""
        return next(reversed(_active_graphs.values()), None)

    def _add_series(self, series):
        self._series.append(series)

    def delete(self):
        _add_command({"action": "graph_delete", "id": self._id})
        _active_graphs.pop(self._id, None)


class _GSeriesBase:
    """그래프 시리즈 공통 부모 — gcurve/gdots/gvbars/ghbars"""
    _kind = 'curve'

    def __init__(self, **kwargs):
        self._id = _new_id(kwargs.get('canvas'))
        # graph 인스턴스 — 미지정 시 기본 graph 1개를 자동 생성
        g = kwargs.get('graph', None)
        if g is None:
            # 기존에 만들어진 가장 최근 graph 재사용 (없으면 새로 생성)
            if _active_graphs:
                g = next(reversed(list(_active_graphs.values())))
            else:
                g = graph()
        self._graph = g
        self._color = kwargs.get('color', vector(0.2, 0.5, 0.9))
        self._width = float(kwargs.get('width', 1.5))
        self._size = float(kwargs.get('size', 2 * kwargs.get('radius', 2)))   # gdots: size는 지름, radius는 반지름
        self._label = kwargs.get('label', '')
        self._visible = kwargs.get('visible', True)
        # GlowScript 시리즈 옵션 (lib/glow/graph.js)
        self._options = {
            'legend': bool(kwargs.get('legend', bool(self._label))),
            'markers': bool(kwargs.get('markers', False)),
            'marker_color': _coerce_vector(kwargs.get('marker_color'), None),
            'dot': bool(kwargs.get('dot', False)),
            'dot_color': _coerce_vector(kwargs.get('dot_color'), None),
            'dot_radius': kwargs.get('dot_radius'),
            'interval': int(kwargs.get('interval', -1)),
            'delta': float(kwargs.get('delta', 1)),
        }
        if (self._options['markers'] or self._options['dot']) and self._kind != 'curve':
            raise ValueError("markers·dot은 gcurve에서만 쓸 수 있습니다 (GlowScript와 같음)")
        self._data = []
        g._add_series(self)

        _add_command({
            "action": "graph_series_create",
            "id": self._id,
            "graph_id": g._id,
            "kind": self._kind,
            "color": self._color.to_list(),
            "width": self._width,
            "size": self._size,
            "label": self._label,
            "visible": self._visible,
            **{k: (v.to_list() if isinstance(v, vector) else v) for k, v in self._options.items()},
        })

        if kwargs.get('data') is not None:
            self.data = kwargs['data']

    @staticmethod
    def _pairs(value):
        values = list(value)
        if len(values) == 2 and all(not hasattr(v, '__iter__') for v in values):
            return [(float(values[0]), float(values[1]))]
        points = []
        for item in values:
            pair = list(item)
            if len(pair) != 2:
                raise ValueError('그래프의 각 점은 (x, y) 두 값이어야 합니다')
            points.append((float(pair[0]), float(pair[1])))
        return points

    def plot(self, *args, pos=None, data=None):
        """점 한 쌍, 점 목록, pos=/data=, x/y 목록과 여러 x,y 인자를 받는다."""
        if (pos is not None) + (data is not None) + bool(args) > 1:
            raise TypeError('plot에는 위치 인자, pos=, data= 중 한 형식만 사용하세요')
        if pos is not None or data is not None:
            pts = self._pairs(pos if pos is not None else data)
        elif len(args) == 1:
            pts = self._pairs(args[0])
        elif len(args) == 2 and all(hasattr(a, '__iter__') for a in args):
            # VPyLab의 기존 plot(x목록, y목록) 형식도 보존한다.
            xs, ys = list(args[0]), list(args[1])
            if len(xs) != len(ys):
                raise ValueError('x 목록과 y 목록의 길이가 같아야 합니다')
            pts = [(float(x), float(y)) for x, y in zip(xs, ys)]
        elif len(args) >= 2 and len(args) % 2 == 0:
            pts = [(float(args[i]), float(args[i + 1])) for i in range(0, len(args), 2)]
        else:
            raise ValueError('plot(x, y), plot(pos=(x,y)), plot(data=[(x,y), ...]) 형식이어야 합니다')
        self._data.extend(pts)
        _add_command({"action": "graph_series_plot", "id": self._id, "points": pts})

    @property
    def data(self):
        return [list(point) for point in self._data]

    @data.setter
    def data(self, value):
        pts = self._pairs(value)
        self._data = pts
        _add_command({"action": "graph_series_clear", "id": self._id})
        _add_command({"action": "graph_series_plot", "id": self._id, "points": pts})

    @property
    def color(self):
        return self._color

    @color.setter
    def color(self, value):
        self._color = value
        _add_command({"action": "graph_series_update", "id": self._id, "color": value.to_list()})

    @property
    def width(self):
        return self._width

    @width.setter
    def width(self, value):
        self._width = float(value)
        _add_command({"action": "graph_series_update", "id": self._id, "width": self._width})

    @property
    def size(self):
        return self._size

    @size.setter
    def size(self, value):
        value = float(value)
        if value < 0 or not math.isfinite(value):
            raise ValueError('점의 지름은 0 이상의 유한한 값이어야 합니다')
        self._size = value
        _add_command({"action": "graph_series_update", "id": self._id, "size": value})

    @property
    def radius(self):
        return self._size / 2

    @radius.setter
    def radius(self, value):
        self.size = 2 * float(value)

    @property
    def visible(self):
        return self._visible

    @visible.setter
    def visible(self, value):
        self._visible = bool(value)
        _add_command({"action": "graph_series_update", "id": self._id, "visible": self._visible})

    def _series_option(name, cast=lambda v: v):
        def getter(self):
            return self._options[name]

        def setter(self, value):
            value = cast(value)
            self._options[name] = value
            _add_command({"action": "graph_series_update", "id": self._id,
                          name: value.to_list() if isinstance(value, vector) else value})
        return property(getter, setter)

    legend = _series_option('legend', bool)
    markers = _series_option('markers', bool)
    marker_color = _series_option('marker_color', lambda v: _coerce_vector(v, None))
    dot = _series_option('dot', bool)
    dot_color = _series_option('dot_color', lambda v: _coerce_vector(v, None))
    dot_radius = _series_option('dot_radius')
    interval = _series_option('interval', int)
    delta = _series_option('delta', float)
    del _series_option

    @property
    def label(self):
        return self._label

    @label.setter
    def label(self, value):
        self._label = str(value)
        _add_command({"action": "graph_series_update", "id": self._id, "label": self._label,
                      "legend": self._options['legend'] or bool(self._label)})

    @property
    def graph(self):
        return self._graph

    def delete(self):
        _add_command({"action": "graph_series_delete", "id": self._id})

    def clear(self):
        """시리즈의 점만 비우고 같은 그래프/색/핸들러는 유지"""
        self._data.clear()
        _add_command({"action": "graph_series_clear", "id": self._id})


class gcurve(_GSeriesBase):
    """선 그래프"""
    _kind = 'curve'


class gdots(_GSeriesBase):
    """점 그래프"""
    _kind = 'dots'


class gvbars(_GSeriesBase):
    """세로 막대 그래프"""
    _kind = 'vbars'


class ghbars(_GSeriesBase):
    """가로 막대 그래프"""
    _kind = 'hbars'


# === 이벤트 시스템 (scene.bind, scene.mouse) ===
class _MouseState(_JsUndefined):
    """scene.mouse — 마우스 상태 폴링 객체. 최신 위치는 메인 스레드가 갱신."""
    def __init__(self, canvas_obj=None):
        self._canvas = canvas_obj
        self._pos = vector(0, 0, 0)   # 월드 좌표 (3D 평면 z=0 가정)
        self._pick = None              # 현재 마우스 아래 객체 id

    def __call__(self):
        """문서의 scene.mouse()와 scene.mouse 속성 표기를 함께 지원한다."""
        return self

    @property
    def pos(self):
        # JS의 _getMousePos를 통해 최신 좌표 갱신
        try:
            p = js._getMousePos(self._canvas._id if self._canvas else 'scene')
            if p is not None:
                self._pos = vector(p[0], p[1], p[2])
        except Exception:
            pass
        return self._pos

    @property
    def pick(self):
        try:
            canvas_id = self._canvas._id if self._canvas else 'scene'
            return _picked_object(js._getMousePick(canvas_id), canvas_id)
        except Exception:
            return None

    @property
    def camera(self):
        """카메라 위치 ((self._canvas or scene).camera.pos와 같다)"""
        return (self._canvas or scene).camera.pos

    @property
    def ray(self):
        """카메라에서 마우스가 가리키는 점을 향하는 단위 벡터"""
        direction = self.pos - (self._canvas or scene).camera.pos
        if direction.mag == 0:
            return (self._canvas or scene).forward
        return direction.hat

    def project(self, normal=None, point=None, d=None):
        """마우스 광선을 평면에 투영한 점. 평면은 normal(법선)과 point(평면 위 한 점) 또는 d(원점에서 법선 방향 거리)로 준다.
        광선이 평면과 만나지 않으면 None. 예: scene.mouse.project(normal=vector(0,1,0), point=vector(0,0,0))"""
        normal = _coerce_vector(normal, vector(0, 0, 1))
        if normal.mag == 0:
            raise ValueError('project의 normal은 길이가 0이 아닌 벡터여야 합니다')
        if point is None:
            point = normal.hat * float(d or 0)
        else:
            point = _coerce_vector(point, vector(0, 0, 0))
        cam = (self._canvas or scene).camera.pos
        ray = self.ray
        denom = normal.dot(ray)
        if abs(denom) < 1e-12:
            return None
        t = normal.dot(point - cam) / denom
        if t < 0:
            return None
        return cam + ray * t

    # 보조 키 상태 (GlowScript scene.mouse.alt·ctrl·shift) — 지금 눌린 키(keysdown)에서 읽는다
    @property
    def alt(self):
        return 'alt' in keysdown()

    @property
    def ctrl(self):
        return 'ctrl' in keysdown()

    @property
    def shift(self):
        return 'shift' in keysdown()


_mouse_singleton = _MouseState()


def _vpython_key(key):
    """브라우저 키 이름을 VPython 키 이름으로 변환한다."""
    special = {
        'ArrowLeft': 'left', 'ArrowRight': 'right', 'ArrowUp': 'up', 'ArrowDown': 'down',
        'Enter': '\\n', 'Backspace': 'backspace', 'Delete': 'delete', 'Escape': 'esc',
        'Shift': 'shift', 'Control': 'ctrl', 'Alt': 'alt', 'Tab': 'tab',
        'CapsLock': 'caps lock', 'PageUp': 'pageup', 'PageDown': 'pagedown',
        'Home': 'home', 'End': 'end', 'Insert': 'insert', 'Pause': 'break',
    }
    if isinstance(key, str) and re.fullmatch(r'F\\d{1,2}', key):
        return key.lower()
    return special.get(key, key)


class _EventInfo:
    """on_click/on_mousedown 등에 전달되는 이벤트 객체"""
    def __init__(self, name, pos=None, pick=None, key=None, shift=None, ctrl=None, alt=None):
        self.event = name
        self.pos = pos if pos is not None else vector(0, 0, 0)
        self.pick = pick
        self.raw_key = key
        self.key = _vpython_key(key)
        # GlowScript 이벤트의 보조 키 — 마우스 이벤트는 그 순간의 값, 그 밖에는 지금 눌린 키에서 읽는다
        held = None if None not in (shift, ctrl, alt) else set(keysdown())
        self.shift = bool(shift) if shift is not None else 'shift' in held
        self.ctrl = bool(ctrl) if ctrl is not None else 'ctrl' in held
        self.alt = bool(alt) if alt is not None else 'alt' in held
        self.which = 1 if name in ('mousedown', 'mouseup', 'click') else None
        # GlowScript 마우스 이벤트: 왼쪽 버튼만 이벤트를 만들므로 press/release는 'left' 또는 None
        self.press = 'left' if name == 'mousedown' else None
        self.release = 'left' if name in ('mouseup', 'click') else None
        self.type = name


# bind된 핸들러 저장: { event_name: [handler, ...] }
_event_handlers = {}


def _process_pending_events():
    """JS 이벤트 큐에서 이벤트를 가져와 등록된 핸들러 호출. rate()에서 호출됨."""
    try:
        while True:
            evt_json = js._popEvent()
            if evt_json is None:
                return
            try:
                import json as _json
                # PyProxy → str 강제 변환
                evt = _json.loads(str(evt_json))
            except Exception:
                continue
            name = evt.get('name')
            widget_id = evt.get('widget')
            handlers = _event_handlers.get(_scene_event_key(evt.get('canvas_id', 'scene'), name), [])
            if not handlers:
                # widget 이벤트는 widget id로도 디스패치
                w_id = evt.get('widget')
                if w_id and w_id in _event_handlers:
                    handlers = _event_handlers[w_id]
            if not handlers:
                continue
            pos = evt.get('pos')
            info = _EventInfo(
                name=name,
                pos=vector(*pos) if pos else None,
                pick=_picked_object(evt.get('pick'), evt.get('canvas_id', 'scene')),
                key=evt.get('key'),
                shift=evt.get('shift'), ctrl=evt.get('ctrl'), alt=evt.get('alt'),
            )
            if 'clientX' in evt:
                info.clientX = info.pageX = evt['clientX']
                info.clientY = info.pageY = evt['clientY']
            info.canvas = _canvases.get(evt.get('canvas_id', 'scene'), scene)
            # VPython 위젯 콜백에는 해당 위젯을 전달한다(.selected/.index/.checked 포함).
            widget = _widget_instances.get(widget_id)
            if widget is not None:
                if 'value' in evt:
                    _widget_values[widget_id] = evt['value']
                info = widget
            elif 'value' in evt:
                info.value = evt['value']
            for h in handlers:
                try:
                    import inspect as _inspect
                    try:
                        signature = _inspect.signature(h)
                    except (TypeError, ValueError):
                        result = h(info)
                    else:
                        try:
                            signature.bind(info)
                        except TypeError:
                            # 인자 없는 callback도 지원한다. 함수 내부 TypeError로 재호출하지 않는다.
                            signature.bind()
                            result = h()
                        else:
                            result = h(info)
                    # 핸들러 안에서 rate()·sleep()을 쓰면 변환기가 async def로 바꾼다.
                    # 그 코루틴은 별도 태스크로 돌려 메인 루프와 나란히 진행한다(GlowScript와 같다).
                    if asyncio.iscoroutine(result):
                        _spawn_task(result, 'event handler')
                except Exception as e:
                    _task_errors.append(e)
    except Exception:
        # _popEvent 미정의 등 — 조용히 무시
        return


def keysdown():
    """현재 눌려있는 모든 키의 리스트를 반환 (VPython 호환).
    예: 'up' in keysdown() — 위 화살표가 현재 눌려있으면 True
    여러 키를 동시에 처리하는 게임 루프에 유용."""
    try:
        import json as _json
        raw = js._getPressedKeys()
        return [_vpython_key(key) for key in _json.loads(str(raw))]
    except Exception:
        return []


def _scene_event_key(canvas_id, event_name):
    return event_name if canvas_id == 'scene' else canvas_id + ':' + event_name


def _bind(event_name, handler):
    _event_handlers.setdefault(event_name, []).append(handler)


def _unbind(event_name, handler=None):
    if handler is None:
        _event_handlers.pop(event_name, None)
    else:
        lst = _event_handlers.get(event_name)
        if lst and handler in lst:
            lst.remove(handler)


# === UI 위젯 ===
# slider, button, checkbox, radio, menu, winput
# 모두 DOM 요소로 메인 스레드에서 렌더링되며, 이벤트는 _event_handlers로 디스패치.

_widget_values = {}  # widget id → 최신 value (JS와 동기화)
_widget_instances = {}  # widget id → 콜백에 전달할 실제 위젯


def _anchor_canvas(pos):
    if isinstance(pos, (list, tuple)) and len(pos) == 2 and isinstance(pos[0], int):
        key = 'scene' if pos[0] == 0 else f'canvas_{pos[0]}'
        return _canvases.get(key)
    return None


class _Widget(_JsUndefined):
    _kind = 'widget'

    def __init__(self, **kwargs):
        self._id = _new_id(kwargs.get('canvas') or _anchor_canvas(kwargs.get('pos')))
        _widget_instances[self._id] = self
        self._bind = kwargs.pop('bind', None)
        self._visible = kwargs.pop('visible', True)
        self._disabled = kwargs.pop('disabled', False)
        # bind 핸들러 등록 (id 기반)
        if callable(self._bind):
            _event_handlers.setdefault(self._id, []).append(self._bind)
        _widget_values[self._id] = kwargs.get('value', None)

    def _emit_create(self, extra):
        cmd = {
            "action": "widget_create",
            "id": self._id,
            "kind": self._kind,
            "visible": self._visible,
            "disabled": self._disabled,
        }
        cmd.update(extra)
        _add_command(cmd)

    @property
    def value(self):
        # JS에서 갱신된 최신값 동기화
        try:
            v = js._getWidgetValue(self._id)
            if v is not None:
                _widget_values[self._id] = v
        except Exception:
            pass
        return _widget_values.get(self._id)

    @value.setter
    def value(self, v):
        _widget_values[self._id] = v
        _add_command({"action": "widget_update", "id": self._id, "value": v})

    @property
    def disabled(self):
        return self._disabled

    @disabled.setter
    def disabled(self, v):
        self._disabled = bool(v)
        _add_command({"action": "widget_update", "id": self._id, "disabled": self._disabled})

    def delete(self):
        _add_command({"action": "widget_delete", "id": self._id})

    @property
    def visible(self):
        return self._visible

    @visible.setter
    def visible(self, v):
        self._visible = bool(v)
        _add_command({"action": "widget_update", "id": self._id, "visible": self._visible})

    @property
    def text(self):
        return getattr(self, '_text', '')

    @text.setter
    def text(self, v):
        self._text = str(v)
        _add_command({"action": "widget_update", "id": self._id, "text": self._text})


class slider(_Widget):
    _kind = 'slider'

    def __init__(self, min=0, max=1, step=0.01, value=None, length=200, text='', **kwargs):
        self._min = float(min)
        self._max = float(max)
        self._step = float(step)
        self._value = float(value) if value is not None else self._min
        self._length = int(length)
        self._text = str(text)
        super().__init__(value=self._value, **kwargs)
        self._emit_create({
            "min": self._min, "max": self._max, "step": self._step,
            "value": self._value, "length": self._length, "text": self._text,
        })

    def _setting_property(name, cast):
        def getter(self):
            return getattr(self, '_' + name)

        def setter(self, value):
            setattr(self, '_' + name, cast(value))
            _add_command({"action": "widget_update", "id": self._id, name: getattr(self, '_' + name)})
        return property(getter, setter)

    # GlowScript: 만든 뒤에도 min·max·step·length를 바꿀 수 있다
    min = _setting_property('min', float)
    max = _setting_property('max', float)
    step = _setting_property('step', float)
    length = _setting_property('length', int)
    del _setting_property


class button(_Widget):
    _kind = 'button'

    def __init__(self, text='Button', **kwargs):
        self._text = str(text)
        # GlowScript button(color=글자색, background=바탕색), textcolor는 color의 옛 이름
        self._color = _coerce_vector(kwargs.pop('color', kwargs.pop('textcolor', None)), None)
        self._background = _coerce_vector(kwargs.pop('background', None), None)
        super().__init__(**kwargs)
        self._emit_create({"text": self._text,
                           "color": self._color.to_list() if self._color else None,
                           "background": self._background.to_list() if self._background else None})

    @property
    def color(self):
        return self._color

    @color.setter
    def color(self, v):
        self._color = _coerce_vector(v, None)
        _add_command({"action": "widget_update", "id": self._id, "color": self._color.to_list() if self._color else None})

    textcolor = color

    @property
    def background(self):
        return self._background

    @background.setter
    def background(self, v):
        self._background = _coerce_vector(v, None)
        _add_command({"action": "widget_update", "id": self._id,
                      "background": self._background.to_list() if self._background else None})

    @property
    def text(self):
        return self._text

    @text.setter
    def text(self, v):
        self._text = str(v)
        _add_command({"action": "widget_update", "id": self._id, "text": self._text})


class checkbox(_Widget):
    _kind = 'checkbox'

    def __init__(self, text='', checked=False, **kwargs):
        self._text = str(text)
        self._checked = bool(checked)
        super().__init__(value=self._checked, **kwargs)
        self._emit_create({"text": self._text, "checked": self._checked})

    @property
    def checked(self):
        return bool(self.value)

    @checked.setter
    def checked(self, v):
        self.value = bool(v)


class radio(_Widget):
    _kind = 'radio'

    def __init__(self, text='', name='radio_group', value=None, checked=False, **kwargs):
        self._text = str(text)
        self._name = str(name)
        self._radio_value = value
        self._checked = bool(checked)
        super().__init__(value=(value if value is not None else self._text) if checked else None, **kwargs)
        self._emit_create({
            "text": self._text, "name": self._name,
            "radio_value": self._radio_value, "checked": self._checked,
        })

    def _own_value(self):
        return self._radio_value if self._radio_value is not None else self._text

    @property
    def checked(self):
        """선택되었는지 (GlowScript와 같음). 화면에서 누르면 바뀌고, 같은 이름의 다른 라디오를 누르면 꺼진다."""
        return self.value is not None and self.value == self._own_value()

    @checked.setter
    def checked(self, v):
        self._checked = bool(v)
        _widget_values[self._id] = self._own_value() if self._checked else None
        if self._checked:
            for other in list(_widget_instances.values()):
                if other is not self and isinstance(other, radio) and other._name == self._name:
                    _widget_values[other._id] = None
        _add_command({"action": "widget_update", "id": self._id, "checked": self._checked})


class menu(_Widget):
    _kind = 'menu'

    def __init__(self, choices=None, selected=None, **kwargs):
        self._choices = list(choices) if choices else []
        self._selected = selected if selected is not None else (self._choices[0] if self._choices else None)
        super().__init__(value=self._selected, **kwargs)
        self._emit_create({"choices": self._choices, "selected": self._selected})

    @property
    def choices(self):
        return list(self._choices)

    @property
    def selected(self):
        """현재 선택된 항목 (GlowScript 호환, value와 같다)"""
        return self.value

    @selected.setter
    def selected(self, v):
        self.value = v

    @property
    def index(self):
        """선택된 항목의 번호. 목록에 없으면 -1"""
        v = self.value
        return self._choices.index(v) if v in self._choices else -1

    @index.setter
    def index(self, i):
        self.value = self._choices[int(i)]


class winput(_Widget):
    """텍스트/숫자 입력 — Enter 키 또는 blur 시 bind 호출.
    GlowScript처럼 bind 없이 쓰면 x = winput(prompt='질문') 이 입력을 기다렸다가 값을 돌려준다
    (type='numeric'이면 숫자, 'string'이면 글자). 변환기가 await를 붙인다."""
    _kind = 'winput'

    def __new__(cls, prompt='', type='numeric', **kwargs):
        if kwargs.get('bind') is None:
            return _winput_prompt(str(prompt), str(type))
        return super().__new__(cls)

    def __await__(self):
        # bind가 있는 winput은 위젯 그대로다 (변환기가 붙인 await는 곧바로 끝난다)
        if False:
            yield
        return self

    def __init__(self, prompt='', type='numeric', **kwargs):
        self._prompt = str(prompt)
        self._type = str(type)
        super().__init__(**kwargs)
        self._emit_create({"prompt": self._prompt, "input_type": self._type})

    @property
    def text(self):
        """입력 칸의 글자 (GlowScript 호환). 아직 입력이 없으면 빈 문자열"""
        v = self.value
        return '' if v is None else str(v)

    @text.setter
    def text(self, v):
        self.value = str(v)

    @property
    def number(self):
        """입력값을 숫자로 바꾼 값. 숫자가 아니면 None"""
        t = self.text.strip()
        if not t:
            return None
        try:
            return float(t)
        except ValueError:
            return None


async def _winput_prompt(prompt, kind):
    """bind 없는 winput(): 입력 칸을 띄우고 기다린다. 숫자로 읽을 수 없으면 다시 묻는다(GlowScript와 같음)."""
    while True:
        answer = await input(prompt)
        if kind != 'numeric':
            return answer
        try:
            value = float(answer)
            return int(value) if value.is_integer() and 'e' not in answer.lower() and '.' not in answer else value
        except ValueError:
            prompt = '숫자를 입력하세요. ' + (prompt or '')


# === scene 객체 (카메라/배경 제어) ===
def _camera_state(canvas_id='scene'):
    """메인 스레드가 약 10Hz로 보내는 카메라 상태 (pos, center, forward, up, range, fov, width, height)."""
    try:
        raw = js._getCameraState(canvas_id)
        if raw is None:
            return None
        return json.loads(str(raw))
    except Exception:
        return None


class _Camera:
    """scene.camera — GlowScript VPython과 같은 의미의 카메라 제어
    scene.camera.pos = vector(0, 5, 10)   # 카메라를 옮기고 중심도 같이 이동 (방향·거리 유지)
    scene.camera.axis = vector(0, -5, -10)  # 카메라는 그대로 두고 중심을 pos + axis로
    scene.camera.follow(ball)              # ball을 계속 화면 중심에 둠, follow(None)이면 해제
    """
    def __init__(self, scene):
        self._scene = scene
        self._pos = None
        self._axis = None
        self.follower = None

    @property
    def pos(self):
        state = self._scene._fresh_state()
        if state and state.get('pos'):
            return vector(*state['pos'])
        if self._pos is not None:
            return self._pos.clone()
        return self._scene.center - self._scene._forward * self._scene._distance()

    @pos.setter
    def pos(self, value):
        value = _coerce_vector(value, vector(0,0,0))
        axis = self.axis
        self._pos = value.clone()
        self._axis = axis.clone()
        self._scene._center = value + axis
        self._scene._autoscale = False
        self._scene._mark_set()
        self._scene._add_command({'action':'scene','property':'camera_pos','value':value.to_list()})

    @property
    def axis(self):
        state = self._scene._fresh_state()
        if state and state.get('pos') and state.get('center'):
            return vector(*state['center']) - vector(*state['pos'])
        if self._axis is not None:
            return self._axis.clone()
        return self._scene._forward * self._scene._distance()

    @axis.setter
    def axis(self, value):
        value = _coerce_vector(value, vector(0,0,-1))
        if value.mag == 0:
            raise ValueError('scene.camera.axis는 길이가 0이 아닌 벡터여야 합니다')
        pos = self.pos
        self._pos = pos.clone()
        self._axis = value.clone()
        self._scene._center = pos + value
        self._scene._autoscale = False
        self._scene._forward = value.hat
        self._scene._range = value.mag * math.tan(self._scene._fov/2) * min(1, self._scene._aspect())
        self._scene._mark_set()
        self._scene._add_command({'action':'scene','property':'camera_axis','value':value.to_list()})

    def rotate(self, angle=0, axis=None, origin=None):
        """카메라 위치·시선·up을 회전한다. 기본 origin은 camera.pos, axis는 scene.forward다."""
        axis = _coerce_vector(axis, self._scene.forward)
        old_pos, old_axis = self.pos, self.axis
        origin = _coerce_vector(origin, old_pos)
        new_pos = origin + (old_pos - origin).rotate(angle, axis=axis)
        new_axis = old_axis.rotate(angle, axis=axis)
        new_up = self._scene.up.rotate(angle, axis=axis)
        self.pos = new_pos
        self.axis = new_axis
        self._scene.up = new_up

    def follow(self, obj=None):
        """객체를 계속 화면 중심에 둔다. None이면 추적을 멈춘다."""
        old_pos, old_axis = self.pos, self.axis
        self.follower = obj
        if obj is not None:
            self._scene._center = obj.pos.clone()
            self._pos = self._scene._center - old_axis
            self._axis = old_axis
        else:
            self._pos, self._axis = old_pos, old_axis
        self._scene._mark_set()
        obj_id = getattr(obj, '_id', None) if obj is not None else None
        self._scene._add_command({"action": "scene", "property": "camera_follow", "value": obj_id})


class _Scene(_VectorOwner, _JsUndefined):
    """씬 전역 제어 — VPython의 scene과 유사
    scene.background = color.black
    scene.range = 5         # 화면 짧은 변 방향으로 보이는 범위의 절반 (GlowScript와 같음)
    scene.center = vector(0,0,0)
    scene.forward = vector(0,-1,-1)   # 보는 방향
    scene.up = vector(0,1,0)
    scene.fov = pi/3                  # 시야각 (라디안)
    scene.camera.pos / scene.camera.axis / scene.camera.follow(obj)
    scene.ambient = color.gray(0.3)   # 환경광
    scene.lights = []                 # 기본 조명 끄기
    scene.autoscale = True/False
    scene.title = "..."     # 3D 화면 위쪽 글자
    scene.caption = "..."   # 3D 화면 아래쪽 글자
    """
    _vector_attrs = ('background', 'center', 'forward', 'up', 'ambient')

    def __init__(self, canvas_id='scene'):
        self._id = canvas_id
        self._mouse = _MouseState(self)
        self._background = vector(0.97, 0.98, 0.98)
        self._range = None
        self._center = vector(0, 0, 0)
        self._autoscale = True
        self._title = ''
        self._caption = ''
        self._forward = vector(0, 0, -1)
        self._up = vector(0, 1, 0)
        self._fov = math.pi / 3   # VPython 기본 시야각 60도
        self._ambient = vector(0.6, 0.6, 0.6)
        self._lights = None
        self._camera = _Camera(self)
        self._view_revision = 0
        self._set_seq = None   # 마지막으로 카메라 값을 지정했을 때의 상태 번호
        self._width = None     # scene.width = 800 처럼 지정한 값 (화면 크기는 바뀌지 않고 값만 기억한다)
        self._height = None
        self._align = 'none'
        self._resizable = True
        self._visible = True

    def _add_command(self, cmd):
        if self._id != 'scene':
            cmd['canvas_id'] = self._id
        if cmd.get('action') == 'scene' and cmd.get('property') in ('range','center','forward','up','fov','autoscale','camera_pos','camera_axis','camera_follow'):
            cmd['camera_revision'] = self._view_revision
        _add_command(cmd)

    def _mark_set(self):
        """카메라 값을 지정한 직후에는 메인 스레드 상태가 아직 옛 값이므로 로컬 값을 쓰게 한다."""
        self._view_revision += 1
        state = _camera_state(self._id)
        self._set_seq = state.get('seq', 0) if state else -1

    def _fresh_state(self):
        """지정한 카메라 명령을 실제 적용했다는 revision이 있는 스냅샷만 채택한다."""
        state = _camera_state(self._id)
        if not state:
            return None
        if 'revision' in state:
            if state['revision'] < self._view_revision:
                return None
        elif self._set_seq is not None and state.get('seq', 0) <= self._set_seq:
            return None
        for name in ('center','forward','up'):
            if state.get(name) is not None:
                setattr(self, '_' + name, vector(*state[name]))
        if state.get('range'):
            self._range = float(state['range'])
        if state.get('fov'):
            self._fov = float(state['fov'])
        if 'autoscale' in state:
            self._autoscale = bool(state['autoscale'])
        if state.get('pos') is not None:
            self._camera._pos = vector(*state['pos'])
            self._camera._axis = self._center - self._camera._pos
        return state

    def _aspect(self):
        state = _camera_state(self._id) or {}
        if state.get('aspect') and float(state['aspect']) > 0:
            return float(state['aspect'])
        width = self._width or state.get('width') or 640
        height = self._height or state.get('height') or 400
        return float(width) / max(1, float(height))

    def _reset(self):
        """새 실행 전에 카메라·조명 설정을 기본값으로 되돌린다."""
        self.__init__(self._id)

    def _distance(self):
        """중심에서 카메라까지 거리 — range / tan(fov/2)"""
        r = self._range if self._range else 10.0
        return r / (math.tan(self._fov / 2) * min(1, self._aspect()))

    @property
    def background(self):
        return self._background

    @background.setter
    def background(self, value):
        self._background = value
        self._add_command({"action": "scene", "property": "background", "value": value.to_list()})

    @property
    def range(self):
        state = self._fresh_state()
        if state and state.get('range'):
            return float(state['range'])
        return self._range if self._range is not None else 10.0

    @range.setter
    def range(self, value):
        value = float(value)
        if not math.isfinite(value) or value <= 0:
            raise ValueError('scene.range는 0보다 큰 유한수여야 합니다')
        self._fresh_state()
        self._range = value
        self._camera._pos = self._center - self._forward * self._distance()
        self._camera._axis = self._center - self._camera._pos
        self._autoscale = False   # GlowScript처럼 range를 지정하면 자동 맞춤을 끈다
        self._mark_set()
        self._add_command({"action": "scene", "property": "range", "value": self._range})

    @property
    def forward(self):
        state = self._fresh_state()
        if state and state.get('forward'):
            self._forward = vector(*state['forward'])
        return self._forward

    @forward.setter
    def forward(self, value):
        value = _coerce_vector(value, vector(0, 0, -1))
        if mag(value) == 0:
            raise ValueError('scene.forward는 길이가 0이 아닌 벡터여야 합니다')
        distance = self._camera.axis.mag
        self._forward = norm(value)
        self._camera._pos = self._center - self._forward * distance
        self._camera._axis = self._forward * distance
        self._mark_set()
        self._add_command({"action": "scene", "property": "forward", "value": self._forward.to_list()})

    @property
    def up(self):
        state = self._fresh_state()
        if state and state.get('up'):
            self._up = vector(*state['up'])
        return self._up

    @up.setter
    def up(self, value):
        value = _coerce_vector(value, vector(0, 1, 0))
        if mag(value) == 0:
            raise ValueError('scene.up은 길이가 0이 아닌 벡터여야 합니다')
        self._up = norm(value)
        self._mark_set()
        self._add_command({"action": "scene", "property": "up", "value": self._up.to_list()})

    @property
    def fov(self):
        state = self._fresh_state()
        if state and state.get('fov'):
            self._fov = float(state['fov'])
        return self._fov

    @fov.setter
    def fov(self, value):
        value = float(value)
        if not 0 < value < math.pi:
            raise ValueError('scene.fov는 라디안 단위로 0과 pi 사이여야 합니다 (예: pi/3)')
        self._fresh_state()
        self._fov = value
        self._camera._pos = self._center - self._forward * self._distance()
        self._camera._axis = self._center - self._camera._pos
        self._mark_set()
        self._add_command({"action": "scene", "property": "fov", "value": self._fov})

    @property
    def camera(self):
        return self._camera

    @property
    def width(self):
        if self._width is not None:
            return self._width
        state = _camera_state(self._id)
        return int(state['width']) if state and state.get('width') else 640

    @width.setter
    def width(self, value):
        """GlowScript 코드가 멈추지 않도록 값을 기억한다. 3D 화면 크기는 레이아웃이 정하므로 바뀌지 않는다."""
        self._width = int(value)
        self._add_command({'action': 'canvas_resize', 'width': self._width})

    @property
    def height(self):
        if self._height is not None:
            return self._height
        state = _camera_state(self._id)
        return int(state['height']) if state and state.get('height') else 400

    @height.setter
    def height(self, value):
        self._height = int(value)
        self._add_command({'action': 'canvas_resize', 'height': self._height})

    @property
    def align(self):
        return self._align

    @align.setter
    def align(self, value):
        self._align = str(value)

    @property
    def resizable(self):
        return self._resizable

    @resizable.setter
    def resizable(self, value):
        self._resizable = bool(value)

    @property
    def caption_anchor(self):
        """wtext(pos=scene.caption_anchor) 위치 표시 — vpython-jupyter처럼 [캔버스 번호, 2]. 위젯은 전용 패널에 놓이므로 위젯에서는 무시된다."""
        return [0 if self._id == 'scene' else int(self._id.split('_')[-1]), 2]

    @property
    def title_anchor(self):
        """wtext(pos=scene.title_anchor)면 글자가 제목 영역에 놓인다 — [캔버스 번호, 1]"""
        return [0 if self._id == 'scene' else int(self._id.split('_')[-1]), 1]

    # vpython-jupyter canvas의 userzoom·userspin·userpan — 값만 기억한다 (VPyLab의 카메라 조작은 뷰포트 설정이 정한다)
    @property
    def userzoom(self):
        return getattr(self, '_userzoom', True)

    @userzoom.setter
    def userzoom(self, value):
        object.__setattr__(self, '_userzoom', bool(value))
        self._add_command({'action': 'scene', 'property': 'userzoom', 'value': bool(value)})

    @property
    def userspin(self):
        return getattr(self, '_userspin', True)

    @userspin.setter
    def userspin(self, value):
        object.__setattr__(self, '_userspin', bool(value))
        self._add_command({'action': 'scene', 'property': 'userspin', 'value': bool(value)})

    @property
    def userpan(self):
        return getattr(self, '_userpan', True)

    @userpan.setter
    def userpan(self, value):
        object.__setattr__(self, '_userpan', bool(value))
        self._add_command({'action': 'scene', 'property': 'userpan', 'value': bool(value)})

    @property
    def objects(self):
        """현재 보이는 3D 객체 목록. for o in scene.objects: o.visible = False 로 모두 숨길 수 있다."""
        return [o for o in _scene_objects if getattr(o, '_visible', True) and _object_canvases.get(o._id, scene) is self]

    @property
    def visible(self):
        return self._visible

    @visible.setter
    def visible(self, value):
        """scene.visible = False 면 3D 화면 전체를 숨긴다 (객체는 남아 있다)."""
        self._visible = bool(value)
        self._add_command({"action": "scene", "property": "visible", "value": self._visible})

    def delete(self):
        """3D 화면의 객체를 모두 지운다 (GlowScript의 canvas.delete()). 사용자가 만든 조명(local_light·distant_light·
        attach_light)과 부착물(attach_arrow·attach_trail), 해당 화면의 위젯·그래프·캡션도 정리한다."""
        for obj in list(self.objects):
            try:
                obj._visible = False
            except Exception:
                pass
        for pick_id in list(_pick_targets):
            if _object_canvases.get(pick_id, scene) is self:
                del _pick_targets[pick_id]
        _scene_objects[:] = [o for o in _scene_objects if _object_canvases.get(o._id, scene) is not self]
        # 지워진 객체를 rate()마다 갱신하려는 부착물도 함께 정리한다
        _user_lights[:] = [o for o in _user_lights if _object_canvases.get(o._id, scene) is not self]
        _attached_arrows[:] = [a for a in _attached_arrows if _object_canvases.get(a.obj._id, scene) is not self]
        for item in [f for f in _attached_followers if _object_canvases.get(getattr(getattr(f, 'obj', None), '_id', None), scene) is self]:
            if hasattr(item, 'stop'):
                item.stop()
        _attached_followers[:] = [f for f in _attached_followers if _object_canvases.get(getattr(getattr(f, 'obj', None), '_id', None), scene) is not self]
        self._lights = None
        self._add_command({"action": "scene", "property": "delete", "value": True})

    def select(self):
        """다음 객체가 만들어질 활성 캔버스를 선택한다."""
        global _selected_canvas
        _selected_canvas = self
        return self

    @property
    def pixel_to_world(self):
        """화면 픽셀 하나가 중심 거리에서 차지하는 월드 길이"""
        return 2 * self.range / max(1, min(self.width, self.height))

    @property
    def ambient(self):
        return self._ambient.clone()

    @ambient.setter
    def ambient(self, value):
        value = _coerce_vector(value, vector(0.6, 0.6, 0.6))
        self._ambient = value
        self._add_command({"action": "scene", "property": "ambient", "value": value.to_list()})

    @property
    def lights(self):
        return list(self._lights) if self._lights is not None else [o for o in _user_lights if _object_canvases.get(o._id, scene) is self]

    @lights.setter
    def lights(self, value):
        lights = list(value) if value else []
        self._lights = lights
        ids = [light._id for light in lights if hasattr(light, '_id')]
        self._add_command({"action": "scene", "property": "lights", "value": ids})

    @property
    def center(self):
        self._fresh_state()
        return self._center

    @center.setter
    def center(self, value):
        value = _coerce_vector(value, vector(0,0,0))
        axis = self._camera.axis
        self._center = value
        self._camera._axis = axis
        self._camera._pos = value - axis
        self._mark_set()
        self._add_command({"action": "scene", "property": "center", "value": value.to_list()})

    @property
    def autoscale(self):
        self._fresh_state()
        return self._autoscale

    @autoscale.setter
    def autoscale(self, value):
        self._autoscale = bool(value)
        self._mark_set()
        self._add_command({"action": "scene", "property": "autoscale", "value": self._autoscale})

    @property
    def title(self):
        return self._title

    @title.setter
    def title(self, value):
        self._title = str(value)
        self._add_command({"action": "scene", "property": "title", "value": self._title})

    def append_to_title(self, *values):
        """3D 화면 위쪽 글자에 덧붙인다."""
        text = ''.join(str(v) for v in values)
        self._title += text
        self._add_command({"action": "scene", "property": "append_title", "value": text})

    def append_to_caption(self, *values):
        """3D 화면 아래쪽 글자에 덧붙인다."""
        text = ''.join(str(v) for v in values)
        self._caption += text
        self._add_command({"action": "scene", "property": "append_caption", "value": text})

    @property
    def caption(self):
        return self._caption

    @caption.setter
    def caption(self, value):
        self._caption = str(value)
        self._add_command({"action": "scene", "property": "caption", "value": self._caption})

    @property
    def mouse(self):
        return self._mouse

    def bind(self, event_names, handler=None):
        """이벤트 핸들러 등록.
        scene.bind('click', on_click)
        scene.bind('mousedown mouseup mousemove', on_mouse)  # 공백 구분 다중
        @scene.bind('keydown')  # 데코레이터로도 사용 가능"""
        # 데코레이터 형태: scene.bind('click') 후 함수에 적용
        if handler is None:
            def _decorator(fn):
                self.bind(event_names, fn)
                return fn
            return _decorator
        names = event_names.split() if isinstance(event_names, str) else list(event_names)
        for n in names:
            _bind(_scene_event_key(self._id, n), handler)
        # 메인 스레드에 이 이벤트를 디스패치 시작하라고 알림
        self._add_command({"action": "scene_bind", "events": names})

    def unbind(self, event_names, handler=None):
        names = event_names.split() if isinstance(event_names, str) else list(event_names)
        for n in names:
            _unbind(_scene_event_key(self._id, n), handler)

    def trigger(self, event_name, data=None):
        """GlowScript scene.trigger(type, data) — 그 이름으로 bind한 함수를 지금 부른다.
        함수가 받는 이벤트 객체의 .type은 이름, .event는 data, .canvas는 이 캔버스다."""
        info = _EventInfo(event_name)
        info.type = event_name
        info.event = data
        info.canvas = self
        import inspect as _inspect
        for h in list(_event_handlers.get(_scene_event_key(self._id, event_name), [])):
            try:
                _inspect.signature(h).bind(info)
                result = h(info)
            except TypeError:
                result = h()
            if asyncio.iscoroutine(result):
                _spawn_task(result, 'event handler')

    @property
    def axis(self):
        """GlowScript canvas.axis — forward와 같은 뜻(카메라가 보는 방향)"""
        return self.forward

    @axis.setter
    def axis(self, value):
        self.forward = value

    def capture(self, filename='', include_overlay=True):
        """GlowScript scene.capture(filename) — 지금 3D 화면을 PNG 파일로 내려받는다(라벨 포함)."""
        name = str(filename or 'capture')
        if not name.lower().endswith('.png'):
            name += '.png'
        self._add_command({"action": "capture", "filename": name, "include_overlay": bool(include_overlay)})
        _send_commands()

    async def waitfor(self, event_names):
        """이벤트가 올 때까지 기다렸다가 이벤트 객체를 돌려준다 (GlowScript scene.waitfor).
        ev = scene.waitfor('click')            # ev.pos, ev.pick
        ev = scene.waitfor('keydown')          # ev.key
        scene.waitfor('redraw')                # 한 프레임 그리기
        변환기가 호출 앞에 await를 붙이므로 학생 코드에서는 평범한 함수처럼 쓴다.
        기다리는 동안 중단 버튼이 동작하고, 다른 핸들러도 평소처럼 호출된다."""
        names = event_names.split() if isinstance(event_names, str) else list(event_names)
        if not names:
            raise ValueError("scene.waitfor에 이벤트 이름을 넣어 주세요 (예: 'click')")
        if all(n in ('redraw', 'draw_complete') for n in names):
            await rate(60)
            return _EventInfo(names[0])
        received = []

        def _catch(ev):
            received.append(ev)

        for n in names:
            _bind(_scene_event_key(self._id, n), _catch)
        # waiting 표시는 하네스가 대기 중인 이벤트를 알아보는 데 쓴다. 브릿지는 무시한다.
        self._add_command({"action": "scene_bind", "events": names, "waiting": True})
        _send_commands()
        try:
            ticks = 0
            while not received:
                _raise_if_stopped()
                _raise_task_error()
                _process_pending_events()
                if received:
                    break
                if ticks % 10 == 0:
                    _heartbeat()
                ticks += 1
                await asyncio.sleep(0.05)
        finally:
            for n in names:
                _unbind(_scene_event_key(self._id, n), _catch)
            freed = [n for n in names if not _event_handlers.get(_scene_event_key(self._id, n))]
            if freed:
                self._add_command({"action": "scene_unbind", "events": freed})
        return received[0]

    async def pause(self, text=''):
        """화면을 클릭할 때까지 멈춘다 (GlowScript scene.pause). 안내 문구를 줄 수 있다."""
        notice_id = _new_id()
        self._add_command({"action": "pause_notice", "id": notice_id,
                      "text": str(text) if text else "▶ 화면을 클릭하면 계속합니다"})
        try:
            return await self.waitfor('click')
        finally:
            self._add_command({"action": "widget_delete", "id": notice_id})
            _send_commands()


scene = _Scene()
_canvases = {'scene': scene}
_selected_canvas = scene
_canvas_calls = 0


def _make_canvas(**kwargs):
    """독립된 객체·카메라·입력·오버레이를 가진 VPython 캔버스."""
    global _canvas_calls, _selected_canvas
    _canvas_calls += 1
    result = _Scene(f'canvas_{_canvas_calls}')
    _canvases[result._id] = result
    _selected_canvas = result
    _add_command({'action': 'canvas_create', 'canvas_id': result._id})
    if _glowscript_defaults and 'background' not in kwargs:
        result.background = color.black   # GlowScript 캔버스의 기본 배경
    for key, value in kwargs.items():
        if key in ('aria_label', 'caption_aria_live', 'title_aria_live'):
            object.__setattr__(result, key, value)   # 화면 읽기 프로그램용 설명 — 값만 기억한다
            continue
        setattr(result, key, value)
    return result


class _CanvasFactory:
    """canvas(...)로 새 캔버스를 만든다. GlowScript처럼 canvas.selected · canvas.get_selected() · canvas.all도 있다."""

    def __call__(self, **kwargs):
        return _make_canvas(**kwargs)

    @property
    def selected(self):
        return _selected_canvas if _selected_canvas is not None else scene

    def get_selected(self):
        return _selected_canvas

    # GlowScript lib/glow/canvas.js에서도 canvas.all은 늘 빈 리스트다
    all = []

    def __repr__(self):
        return '<canvas>'


canvas = _CanvasFactory()


# === attach_arrow — 객체의 벡터 속성을 따라다니는 화살표 ===
_attached_arrows = []


class attach_arrow:
    """attach_arrow(ball, 'velocity', scale=0.5) — ball.velocity를 화살표로 계속 표시한다.
    rate()나 sleep()을 지날 때마다 위치와 방향이 갱신된다. .stop()으로 숨기고 .start()로 다시 켠다."""
    def __init__(self, obj, attr, scale=1.0, shaftwidth=None, color=None):
        if not hasattr(obj, attr):
            raise AttributeError(f"attach_arrow: 객체에 '{attr}' 속성이 없습니다")
        self.obj = obj
        self.attr = attr
        self.scale = scale
        self._active = True
        self._last = None
        kwargs = {'pos': obj.pos, 'axis': self._axis()}
        if shaftwidth is None and _glowscript_defaults:
            # GlowScript attach_arrow: 화살대 굵기 기본값은 물체 크기(size.y)의 절반
            size = getattr(obj, 'size', None)
            shaftwidth = 0.5 * size.y if isinstance(size, vector) else None
        if shaftwidth is not None:
            kwargs['shaftwidth'] = shaftwidth
        kwargs['color'] = color if color is not None else obj.color
        self.arrow = arrow(**kwargs)
        self._last = (obj.pos.to_list(), kwargs['axis'].to_list())
        _attached_arrows.append(self)

    def _axis(self):
        value = getattr(self.obj, self.attr, None)
        if not isinstance(value, vector):
            return vector(0, 0, 0)
        return value * self.scale

    def update(self):
        if not self._active:
            return
        pos = self.obj.pos
        axis = self._axis()
        key = (pos.to_list(), axis.to_list())
        if key == self._last:
            return
        self._last = key
        self.arrow.pos = pos
        self.arrow.axis = axis

    def stop(self):
        self._active = False
        self.arrow.visible = False

    def start(self):
        self._active = True
        self.arrow.visible = True
        self._last = None
        self.update()


def _update_attached_arrows():
    for item in _attached_arrows:
        try:
            item.update()
        except Exception as e:
            print(f"[attach_arrow] 갱신 실패: {e}")


# === rate()·sleep()마다 갱신하는 부착물: attach_trail(함수)·attach_light ===
_attached_followers = []


def _update_attached_followers():
    for item in _attached_followers:
        try:
            item.update()
        except Exception as e:
            print(f"[{type(item).__name__}] 갱신 실패: {e}")


class _FunctionTrail:
    """attach_trail(함수, ...) — rate()·sleep()을 지날 때마다 함수가 돌려준 벡터를 궤적에 더한다."""
    def __init__(self, fn, color=None, radius=0, retain=-1, type='curve', pps=0, interval=1):
        self.fn = fn
        self._active = True
        self._pps = float(pps or 0)
        self._interval = max(1, int(interval or 1))   # interval=n: n번째 갱신마다 한 점
        self._counter = 0
        self._last_time = None
        kwargs = {'color': color if color is not None else vector(1, 1, 1), 'retain': int(retain)}
        if type == 'points':
            if radius and radius > 0:
                kwargs['radius'] = float(radius)
                kwargs['size_units'] = 'world'
            self.trail = points(**kwargs)
        else:
            kwargs['radius'] = float(radius or 0)
            self.trail = curve(**kwargs)
        _attached_followers.append(self)

    def update(self):
        if not self._active:
            return
        self._counter += 1
        if self._interval > 1 and self._counter % self._interval != 0:
            return
        if self._pps > 0:
            import time as _time
            now = _time.time()
            if self._last_time is not None and now - self._last_time < 1.0 / self._pps:
                return
            self._last_time = now
        value = self.fn()
        if isinstance(value, vector):
            self.trail.append(value)

    def stop(self):
        self._active = False

    def start(self):
        self._active = True

    def clear(self):
        self.trail.clear()


def attach_trail(obj, color=None, radius=0, retain=-1, type='curve', pps=0, interval=1):
    """객체 또는 함수에 궤적을 붙인다. 돌려주는 손잡이로 stop()·start()·clear()를 한다.
    attach_trail(ball, color=color.green, retain=100)   # 객체가 움직일 때마다 점을 남긴다
    attach_trail(lambda: ball.pos + vector(0, 1, 0))     # 함수 값이 궤적이 된다 (rate()마다 한 점)
    type='points'면 점 궤적, pps=k면 초당 k점까지만, interval=n이면 n번 움직일 때마다 한 점."""
    if hasattr(obj.__class__, 'attach_trail'):   # 매개변수 type이 내장 type()을 가린다
        return obj.attach_trail(color=color, retain=retain, type=type, pps=pps, radius=radius, interval=interval)
    if callable(obj):
        return _FunctionTrail(obj, color=color, radius=radius, retain=retain, type=type, pps=pps, interval=interval)
    raise TypeError("attach_trail의 첫 인자는 3D 객체이거나 벡터를 돌려주는 함수여야 합니다")


class attach_light:
    """attach_light(obj, offset=vector(0,0,0), color=color.white) — 객체를 따라다니는 점광원.
    rate()·sleep()마다 광원 위치를 obj.pos + offset으로 옮긴다. .color·.offset·.visible을 바꿀 수 있다."""
    # 인자 이름·기본값은 vpython-jupyter의 attach_light(MIT)와 같다: color 기본값은 객체의 색, offset 기본값은 vector(0,0,0)
    def __init__(self, obj, offset=None, color=None, intensity=1.0):
        if not isinstance(getattr(obj, 'pos', None), vector):
            raise AttributeError("Cannot attach a light to an object that has no pos attribute.")
        if color is not None and not isinstance(color, vector):
            raise AttributeError("The color attribute must be a vector.")
        if offset is not None and not isinstance(offset, vector):
            raise AttributeError('The attach_light attribute "offset" must be a vector.')
        self.obj = obj
        self._offset = _coerce_vector(offset, vector(0, 0, 0))
        light_color = _coerce_vector(color, _coerce_vector(getattr(obj, 'color', None), vector(1, 1, 1)))
        self.light = local_light(pos=obj.pos + self._offset, color=light_color, intensity=intensity)
        self._visible = True
        self._last = None
        _attached_followers.append(self)

    @property
    def _id(self):
        """scene.lights = [L] 처럼 조명 목록에 넣을 수 있도록 광원의 id를 돌려준다."""
        return self.light._id

    @property
    def pos(self):
        return self.light.pos

    @property
    def intensity(self):
        return self.light.intensity

    @intensity.setter
    def intensity(self, value):
        self.light.intensity = value

    def update(self):
        if not self._visible:
            return
        pos = self.obj.pos + self._offset
        key = pos.to_list()
        if key == self._last:
            return
        self._last = key
        self.light.pos = pos

    @property
    def offset(self):
        return self._offset

    @offset.setter
    def offset(self, value):
        self._offset = _coerce_vector(value, vector(0, 0, 0))
        self._last = None
        self.update()

    @property
    def color(self):
        return self.light.color

    @color.setter
    def color(self, value):
        self.light.color = _coerce_vector(value, vector(1, 1, 1))

    @property
    def visible(self):
        return self._visible

    @visible.setter
    def visible(self, value):
        self._visible = bool(value)
        _add_command({"action": "update", "id": self.light._id, "visible": self._visible})
        if self._visible:
            self._last = None
            self.update()


# === wtext — 캡션(또는 제목) 영역의 글자 ===
# vpython-jupyter와 같은 표현: title_anchor = [canvas 번호, 1], caption_anchor = [canvas 번호, 2], print_anchor = 3
_TITLE_ANCHOR = [0, 1]
_CAPTION_ANCHOR = [0, 2]
print_anchor = 3


class wtext:
    """캡션 영역에 글자를 표시하고 나중에 바꾼다 — 슬라이더 값 표시에 쓴다.
    w = wtext(text='0.0')
    w.text = f'{s.value:.1f}'
    pos=scene.title_anchor면 제목 영역에 표시한다. (인자 이름은 vpython-jupyter의 wtext와 같다)"""
    def __init__(self, text='', pos=None, **kwargs):
        self._id = _new_id(kwargs.get('canvas') or _anchor_canvas(pos))
        self._text = str(text)
        if pos == print_anchor:
            raise AttributeError('wtext: Cannot specify "print_anchor" in VPython 7.')
        self.location = pos
        self._anchor = 'title' if (isinstance(pos, (list, tuple)) and len(pos) == 2 and pos[1] == 1) else 'caption'
        _add_command({"action": "wtext_create", "id": self._id, "text": self._text, "anchor": self._anchor})

    @property
    def text(self):
        return self._text

    @text.setter
    def text(self, value):
        self._text = str(value)
        _add_command({"action": "wtext_update", "id": self._id, "text": self._text})

    def delete(self):
        _add_command({"action": "wtext_delete", "id": self._id})


# === shapes / paths — vpython-jupyter의 shapespaths.py를 그대로 이식 (MIT) ===
# 원본: https://github.com/vpython/vpython-jupyter/blob/master/vpython/shapespaths.py
#       (https://raw.githubusercontent.com/vpython/vpython-jupyter/master/vpython/shapespaths.py)
# 이식 방식: 상대 import 한 줄을 VPyLab의 vector로 바꾸고 __all__ 선언만 뺐다. 나머지 코드는 손대지 않았다.
# 결과(2D 단면은 [x, y] 목록, 경로는 vector 목록)는 extrusion이 그대로 받는다. 끝의 pointlist 별칭만 VPyLab이 덧붙였다.
#
# Copyright (C) 2015 by John Coady, Ruth Chabay, and Bruce Sherwood
#
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
#
# The above copyright notice and this permission notice shall be included in
# all copies or substantial portions of the Software.
#
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
# THE SOFTWARE.
# === 이식 코드 시작 ===
from math import sqrt, sin, cos, tan, asin, acos, atan, floor, pi

# (VPyLab) vec·vector·mag·norm은 이 파일 앞부분의 VPyLab 구현을 그대로 사용한다


 # The path and shape objects were designed and implemented by Kadir Haldenbilen
 # for Classic VPython 5. Modified by Bruce Sherwood for GlowScript/Jupyter VPython,
 # eliminating dependency on Polygon library.

 # GlowScript API:
 # shape = [2Ds], hole = [2Ds] or shape = [ [shape 2Ds], [hole 2Ds] ]
 # Another option for hole is [ [hole1], [hole2], ..... ]
 # If hole represents multiple holes, len([hole[0]]) > 1

   ##################################
   ## ----------- shapes ------------
   ##################################

npdefault = 64 # default number of points for a circle. ellipse, and arc

def roundc(cps, roundness=0.1, invert=False, nseg=16):
    cp = []
    for i in range(len(cps)): cp.append(vec(cps[i][0], cps[i][1], 0)) # convert [x,y] => vec(x,y,0), so can use vector functions

    # If points are ordered counterclockwise, vord will be > 0
    vord = 0
    cp.pop() # remove the final point, which is equal to the initial point
    lcp = len(cp)
    for i in range(lcp):
        i1 = (i + 1) % lcp
        i2 = (i + 2) % lcp
        v1 = cp[i1] - cp[i]
        v2 = cp[i2] - cp[i1]
        dv = v1.cross(v2).z
        vord += dv

    if vord < 0: cp.reverse() # force points to be in counterclockwise order

    # Determine shortest side
    L = 1e200
    for i in range(lcp):
        p1 = cp[i]
        p2 = cp[(i + 1) % lcp]
        lm = mag(p2 - p1)
        if (lm < L):
            L = lm

    r = L * roundness # radius of rounded curve connecting adjacent sides

    ncp = [[0,0]] # starting point will be modified later
    for i in range(lcp):
        v1 = cp[(i+1) % lcp] - cp[i % lcp]   # first side
        v2 = cp[(i+2) % lcp] - cp[(i+1) % lcp] # next side
        theta = v1.diff_angle(v2)   # angle of change of direction from first side to next side
        d = r*tan(theta/2)         # how much to shorten the end of a side and the start of the next
        p1 = cp[i] + v1 - d*norm(v1)   # end of first side, start of bend
        p2 = cp[(i+1) % lcp] + d*norm(v2) # start of next side, end of bend
        ncp.append([p1.x, p1.y])
        N = norm(v1).cross(norm(v2))
        center = p1 + r*norm(N.cross(v1)) # center of circular arc
        v = p1 - center
        dtheta = theta/(nseg+1)
        if N.z < 0: dtheta = -dtheta
        if invert:
            c = 0.5*(p1 + p2) # midpoint along line connecting p1 and p2
            center = c + (c-center)    # move center to other side of corner
            v = p1 - center
            dtheta = -dtheta

        for j in range(1,nseg): # don't repeat the starting point of this arc
            v1 = center + v.rotate(j*dtheta)
            ncp.append([v1.x, v1.y])

        ncp.append([p2.x, p2.y])

    v1 = cp[1] - cp[0]
    v1 = cp[0] + d*norm(v1) # start of first side, at end of preceding bend
    ncp[0] = [v1.x, v1.y]
    return ncp

def rotatecp(cp, pos=[0,0], rotate=0):
    sinr = sin(rotate)
    cosr = cos(rotate)
    xRel = pos[0]
    yRel = pos[1]
    cpr = []
    for i in range(len(cp)):
        p = cp[i]
        x = p[0]
        y = p[1]
        newx = x * cosr - y * sinr - xRel * cosr + yRel * sinr + xRel
        newy = x * sinr + y * cosr - xRel * sinr - yRel * cosr + yRel
        cpr.append([ newx, newy ])
    return cpr

def scalecp(cp, xscale=1, yscale=1):
    cpr = []
    for i in range(len(cp)):
        p = cp[i]
        cpr.append([ xscale * p[0], yscale * p[1] ])
    return cpr

def addpos(cp, pos=[0,0]):
    for i in range(len(cp)):
        p = cp[i]
        p[0] += pos[0]
        p[1] += pos[1]
    return cp

##The following script has been developed and based on the
##Blender 235 script "Blender Mechanical Gears"
##developed in 2004 by Stefano <S68> Selleri,
##released under the Blender Artistic License (BAL).
##See www.blender.org.

####################################################################
#CREATES THE BASE INVOLUTE PROFILE
####################################################################
def ToothOutline(n=30, res=1, phi=20, radius=50, addendum=0.4, dedendum=0.5, fradius=0.1, bevel=0.05):
    TOOTHGEO = {
        'PitchRadius' : radius,
        'TeethN'      : n,
        'PressureAng' : phi,
        'Addendum'    : addendum,
        'Dedendum'    : dedendum,
        'Fillet'      : fradius,
        'Bevel'       : bevel,
        'Resolution'  : res,
        }
    ####################################################################
    #Basic Math computations: Radii
    #
    R = {
        'Bottom'  : TOOTHGEO['PitchRadius'] - TOOTHGEO['Dedendum'] - TOOTHGEO['Fillet'],
        'Ded'     : TOOTHGEO['PitchRadius'] - TOOTHGEO['Dedendum'],
        'Base'    : TOOTHGEO['PitchRadius'] * cos(TOOTHGEO['PressureAng']*pi/180.0),
        'Bevel'   : TOOTHGEO['PitchRadius'] + TOOTHGEO['Addendum'] - TOOTHGEO['Bevel'],
        'Add'     : TOOTHGEO['PitchRadius'] + TOOTHGEO['Addendum']
    }

    ####################################################################
    #Basic Math computations: Angles
    #
    DiametralPitch = TOOTHGEO['TeethN']/(2*TOOTHGEO['PitchRadius'])
    ToothThickness = 1.5708/DiametralPitch
    CircularPitch  = pi / DiametralPitch

    U1 = sqrt((1-cos(TOOTHGEO['PressureAng']*pi/180.0))/
                   cos(TOOTHGEO['PressureAng']*pi/180.0))
    U2 = sqrt(R['Bevel']*R['Bevel']/(R['Ded']*R['Ded'])-1)

    ThetaA1 = atan((sin(U1)-U1*cos(U1))/(cos(U1)+U1*sin(U1)))
    ThetaA2 = atan((sin(U2)-U2*cos(U2))/(cos(U2)+U2*sin(U2)))
    ThetaA3 = ThetaA1 + ToothThickness/(TOOTHGEO['PitchRadius']*2.0)

    A = {
        'Theta0' : CircularPitch/(TOOTHGEO['PitchRadius']*2.0),
        'Theta1' : ThetaA3 + TOOTHGEO['Fillet']/R['Ded'],
        'Theta2' : ThetaA3,
        'Theta3' : ThetaA3 - ThetaA2,
        'Theta4' : ThetaA3 - ThetaA2 - TOOTHGEO['Bevel']/R['Add']
    }

    ####################################################################
    # Profiling
    #
    N = TOOTHGEO['Resolution']
    points  = []
    normals = []
    # Top half bottom of tooth
    for i in range(2*N):
        th = (A['Theta1'] - A['Theta0'])*i/(2*N-1) + A['Theta0']
        points.append ([R['Bottom']*cos(th),
                        R['Bottom']*sin(th)])
        normals.append([-cos(th),
                        -sin(th)])

    # Bottom Fillet
    xc = R['Ded']*cos(A['Theta1'])
    yc = R['Ded']*sin(A['Theta1'])
    Aw = pi/2.0 + A['Theta2'] - A['Theta1']
    for i in range(N):
        th = (Aw)*(i+1)/(N) + pi + A['Theta1']
        points.append ([xc + TOOTHGEO['Fillet']*cos(th),
                        yc + TOOTHGEO['Fillet']*sin(th)])
        normals.append([cos(th),
                        sin(th)])

    # Straight part
    for i in range(N):
        r = (R['Base']-R['Ded'])*(i+1)/(N) + R['Ded']
        points.append ([r*cos(A['Theta2']),
                        r*sin(A['Theta2'])])
        normals.append([cos(A['Theta2']-pi/2.0),
                        sin(A['Theta2']-pi/2.0)])

    # Tooth Involute
    for i in range(3*N):
        r = (R['Bevel'] - R['Base'])*(i+1)/(3*N) + R['Base']
        u = sqrt(r*r/(R['Base']*R['Base'])-1)
        xp = R['Base']*(cos(u)+u*sin(u))
        yp = - R['Base']*(sin(u)-u*cos(u))
        points.append ([xp*cos(A['Theta2'])-yp*sin(A['Theta2']),
                        +xp*sin(A['Theta2'])+yp*cos(A['Theta2'])])
        normals.append([-sin(u),
                        -cos(u)])

    # Tooth Bevel
    auxth = -u
    auxth = auxth + ThetaA3 + pi/2.0
    m     = tan(auxth)
    P0    = points[len(points)-1]
    rA    = TOOTHGEO['Bevel']/(1-cos(auxth-A['Theta4']))
    xc    = P0[0] - rA*cos(auxth)
    yc    = P0[1] - rA*sin(auxth)
    for i in range(N):
        th = (A['Theta4'] - auxth)*(i+1)/(N) + auxth
        points.append ([xc + rA*cos(th),
                        yc +rA*sin(th)])
        normals.append([-cos(th),
                        -sin(th)])

    # Tooth Top
    P0    = points[len(points)-1]
    A['Theta4'] = atan (P0[1]/P0[0])
    Ra = sqrt(P0[0]*P0[0]+P0[1]*P0[1])
    for i in range(N):
        th = (-A['Theta4'])*(i+1)/(N) + A['Theta4']
        points.append ([Ra*cos(th),
                        Ra*sin(th)])
        normals.append([-cos(th),
                        -sin(th)])

    # Mirrors this!
    N = len(points)
    for i in range(N-1):
        P = points[N-2-i]
        points.append([P[0],-P[1]])
        V = normals[N-2-i]
        normals.append([V[0],-V[1]])

    return points               # ,normals

####################################################################
#CREATES THE BASE RACK PROFILE
####################################################################
def RackOutline(n=30, res=1, phi=20, radius=5, addendum=0.4, dedendum=0.5, fradius=0.1, bevel=0.05):
    TOOTHGEO = {
        'PitchRadius' : radius,
        'TeethN'      : n,
        'PressureAng' : phi,
        'Addendum'    : addendum,
        'Dedendum'    : dedendum,
        'Fillet'      : fradius,
        'Bevel'       : bevel,
        'Resolution'  : res,
        }
    ####################################################################
    #Basic Math computations: QUotes
    #
    X = {
        'Bottom'  :  - TOOTHGEO['Dedendum'] - TOOTHGEO['Fillet'],
        'Ded'     :  - TOOTHGEO['Dedendum'],
        'Bevel'   : TOOTHGEO['Addendum'] - TOOTHGEO['Bevel'],
        'Add'     : TOOTHGEO['Addendum']
    }

    ####################################################################
    #Basic Math computations: Angles
    #
    DiametralPitch = TOOTHGEO['TeethN']/(2*TOOTHGEO['PitchRadius'])
    ToothThickness = 1.5708/DiametralPitch
    CircularPitch  = pi / DiametralPitch

    Pa = TOOTHGEO['PressureAng']*pi/180.0

    yA1 = ToothThickness/2.0
    yA2 = (-X['Ded']+TOOTHGEO['Fillet']*sin(Pa))*tan(Pa)
    yA3 = TOOTHGEO['Fillet']*cos(Pa)

    A = {
        'y0' : CircularPitch/2.0,
        'y1' : yA1+yA2+yA3,
        'y2' : yA1+yA2,
        'y3' : yA1 -(X['Add']-TOOTHGEO['Bevel'])*tan(Pa),
        'y4' : yA1 -(X['Add']-TOOTHGEO['Bevel'])*tan(Pa)
                - cos(Pa)/(1-sin(Pa))*TOOTHGEO['Bevel']
    }

    ####################################################################
    # Profiling
    #
    N = TOOTHGEO['Resolution']
    points  = []
    normals = []
    ist = 0
    if fradius: ist = 1
    # Top half bottom of tooth
    for i in range(ist, 2*N):
        y = (A['y1'] - A['y0'])*i/(2*N-1) + A['y0']
        points.append ([X['Bottom'],
                        y])
        normals.append([-1.0,
                        -0.0])

    # Bottom Fillet
    xc = X['Ded']
    yc = A['y1']
    Aw = pi/2.0 - Pa

    for i in range(N):
        th = (Aw)*(i+1)/(N) + pi
        points.append ([xc + TOOTHGEO['Fillet']*cos(th),
                        yc + TOOTHGEO['Fillet']*sin(th)])
        normals.append([cos(th),
                        sin(th)])

    # Straight part
    Xded = X['Ded'] - TOOTHGEO['Fillet']*sin(Pa)
    for i in range(4*N):
        x = (X['Bevel']-Xded)*(i+1)/(4*N) + Xded
        points.append ([x,
                        yA1-tan(Pa)*x])
        normals.append([-sin(Pa),
                        -cos(Pa)])

    # Tooth Bevel
    rA    = TOOTHGEO['Bevel']/(1-sin(Pa))
    xc    =  X['Add'] - rA
    yc    =  A['y4']
    for i in range(N):
        th = (-pi/2.0+Pa)*(i+1)/(N) + pi/2.0-Pa
        points.append ([xc + rA*cos(th),
                        yc + rA*sin(th)])
        normals.append([-cos(th),
                        -sin(th)])

    # Tooth Top
    for i in range(N):
        y = -A['y4']*(i+1)/(N) + A['y4']
        points.append ([X['Add'],
                        y])
        normals.append([-1.0,
                        0.0])

    # Mirrors this!
    N = len(points)
    for i in range(N-1):
        P = points[N-2-i]
        points.append([P[0],-P[1]])
        V = normals[N-2-i]
        normals.append([V[0],-V[1]])

    return points               # ,normals

####################################################################
## CREATES THE BASE CROWN INVOLUTE -- NOT CURRENTLY IMPLEMENTED IN GLOWSCRIPT -- GAVE ERRORS
####################################################################
# def CrownOutline(n=30, res=1, phi=20., radius=5.0, addendum=0.4, dedendum=0.5, fradius=0.1, bevel=0.05):
    # TOOTHGEO = {
        # 'PitchRadius' : radius,
        # 'TeethN'      : n,
        # 'PressureAng' : phi,
        # 'Addendum'    : addendum,
        # 'Dedendum'    : dedendum,
        # 'Fillet'      : fradius,
        # 'Bevel'       : bevel,
        # 'Resolution'  : res,
        # }
    ###################################################################
    ## Basic Math computations: Radii

    # R = {
        # 'Bottom'  : TOOTHGEO['PitchRadius'] * cos(TOOTHGEO['PressureAng']*pi/180.0) ,
        # 'Base'    : TOOTHGEO['PitchRadius'] * cos(TOOTHGEO['PressureAng']*pi/180.0) + TOOTHGEO['Fillet'],
        # 'Ded'     : TOOTHGEO['PitchRadius'] + TOOTHGEO['Dedendum']
    # }

    ###################################################################
    ## Basic Math computations: Angles

    # DiametralPitch = TOOTHGEO['TeethN']/(2*TOOTHGEO['PitchRadius'])
    # ToothThickness = 1.5708/DiametralPitch
    # CircularPitch  = pi / DiametralPitch

    # U1 = sqrt((1-cos(TOOTHGEO['PressureAng']*pi/180.0))/
                   # cos(TOOTHGEO['PressureAng']*pi/180.0))
    # U2 = sqrt(R['Ded']*R['Ded']/(R['Base']*R['Base'])-1)

    # ThetaA1 = atan((sin(U1)-U1*cos(U1))/(cos(U1)+U1*sin(U1)))
    # ThetaA2 = atan((sin(U2)-U2*cos(U2))/(cos(U2)+U2*sin(U2)))
    # ThetaA3 = ThetaA1 + ToothThickness/(TOOTHGEO['PitchRadius']*2.0)

    # A = {
        # 'Theta0' : CircularPitch/(TOOTHGEO['PitchRadius']*2.0),
        # 'Theta1' : (ThetaA3 + TOOTHGEO['Fillet']/R['Base']),
        # 'Theta2' : ThetaA3,
        # 'Theta3' : ThetaA3 - ThetaA2,
        # 'Theta4' : ThetaA3 - ThetaA2 - TOOTHGEO['Bevel']/R['Ded']
    # }

    # M = A['Theta0']
    # A['Theta0'] = 0
    # A['Theta1'] = A['Theta1']-M
    # A['Theta2'] = A['Theta2']-M
    # A['Theta3'] = A['Theta3']-M
    # A['Theta4'] = A['Theta4']-M

    ###################################################################
    ## Profiling

    # N = TOOTHGEO['Resolution']
    # apoints  = []
    # anormals = []

    ## Top half top of tooth
    # for i in range(2*N):
        # th = (A['Theta1'] - A['Theta0'])*i/(2*N-1) + A['Theta0']
        # apoints.append ([R['Bottom']*cos(th),
                        # R['Bottom']*sin(th)])
        # anormals.append([cos(th),
                        # sin(th)])

    ## Bottom Bevel
    # xc = R['Base']*cos(A['Theta1'])
    # yc = R['Base']*sin(A['Theta1'])
    # Aw = pi/2.0 + A['Theta2'] - A['Theta1']
    # for i in range(N):
        # th = (Aw)*(i+1)/(N) + pi + A['Theta1']
        # apoints.append ([xc + TOOTHGEO['Fillet']*cos(th),
                        # yc + TOOTHGEO['Fillet']*sin(th)])
        # anormals.append([-cos(th),
                        # -sin(th)])

    ## Tooth Involute
    # for i in range(4*N):
        # r = (R['Ded'] - R['Base'])*(i+1)/(4*N) + R['Base']
        # u = sqrt(r*r/(R['Base']*R['Base'])-1)
        # xp = R['Base']*(cos(u)+u*sin(u))
        # yp = - R['Base']*(sin(u)-u*cos(u))
        # apoints.append ([xp*cos(A['Theta2'])-yp*sin(A['Theta2']),
                        # +xp*sin(A['Theta2'])+yp*cos(A['Theta2'])])
        # anormals.append([sin(u),
                        # cos(u)])

    ## Tooth Bevel
    # auxth = -u
    # auxth = auxth + ThetaA3 + pi/2.0
    # m     = tan(auxth)
    # P0    = apoints[len(apoints)-1]
    # rA    = TOOTHGEO['Bevel']/(1-cos(auxth-A['Theta4']))
    # xc    = P0[0] - rA*cos(auxth)
    # yc    = P0[1] - rA*sin(auxth)
    # for i in range(N):
        # th = (A['Theta4'] - auxth)*(i+1)/(N) + auxth
        # apoints.append ([xc + rA*cos(th),
                        # yc +rA*sin(th)])
        # anormals.append([cos(th),
                        # sin(th)])

    ## Tooth Top
    # P0    = apoints[len(apoints)-1]
    # A['Theta4'] = atan (P0[1]/P0[0])
    # Ra = sqrt(P0[0]*P0[0]+P0[1]*P0[1])
    # for i in range(N):
        # th = (-M - A['Theta4'])*(i+1)/(N) + A['Theta4']
        # apoints.append ([Ra*cos(th),
                        # Ra*sin(th)])
        # anormals.append([cos(th),
                        # sin(th)])
    # points = []
    # normals = []
    # N = len(apoints)
    # for i in range(N):
        # points.append(apoints[N-1-i])
        # normals.append(anormals[N-1-i])

    ## Mirrors this!
    # N = len(points)
    # for i in range(N-1):
        # P = points[N-2-i]
        # points.append([P[0],-P[1]])
        # V = normals[N-2-i]
        # normals.append([V[0],-V[1]])

    # return points           #,normals       process nromals later

class shape_object(object):

    def rframe(self, pos=[0,0], width=1, height=None, rotate=0, thickness=None,
                    roundness=0, invert=False, scale=1, xscale=1, yscale=1):
        if height is None:
            height = width
        if thickness is None: thickness = min(height, width) * .2
        else: thickness = min(height, width) * thickness * 2
        outer = self.rectangle(pos=pos, width=width, height=height)
        inner = self.rectangle(pos=pos, width=width - thickness, height=height - thickness)
        if rotate != 0:
            outer = rotatecp(outer, pos=pos, rotate=rotate)
            inner = rotatecp(inner, pos=pos, rotate=rotate)
        if xscale != 1 or yscale != 1:
            outer = scalecp(outer, xscale=xscale, yscale=yscale)
            inner = scalecp(inner, xscale=xscale, yscale=yscale)
        if roundness > 0:
            outer = roundc(outer, roundness=roundness, invert=invert)
            inner = roundc(inner, roundness=roundness, invert=invert)
        return [ outer, inner ]

    def rectangle(self, pos=[0,0], width=1, height=None, rotate=0, thickness=0,
                    roundness=0, invert=False, scale=1, xscale=1, yscale=1):
        if height is None:
            height = width
        if thickness == 0:
            cp = []
            w2 = width / 2
            h2 = height / 2
            cp = [ [ w2, -h2 ], [ w2, h2 ], [ -w2, h2 ], [ -w2, -h2 ], [ w2, -h2 ] ]
            cp = addpos(cp, pos=pos)
            if rotate != 0: cp = rotatecp(cp, pos, rotate)
            if scale != 1: xscale = yscale = scale
            if xscale != 1 or yscale != 1: cp = scalecp(cp, xscale, yscale)
            if roundness > 0: cp = roundc(cp, roundness=roundness, invert=invert)
        else:
            cp = self.rframe(pos=pos, width=width, height=height, rotate=rotate, thickness=thickness,
                    roundness=roundness, invert=invert, scale=scale, xscale=xscale, yscale=yscale)
        return cp

    def cross(self, pos=[0,0], width=1, rotate=0, thickness=0.2,
                    roundness=0, invert=False, scale=1, xscale=1, yscale=1):
        wtp = (width + thickness) / 2
        w2 = width / 2
        t2 = thickness / 2
        cp = [ [ w2, -t2 ], [ w2, t2 ], [ t2, t2 ], [ t2, w2 ], [ -t2, w2 ], [ -t2, t2 ], [ -w2, t2 ],
               [ -w2, -t2 ], [ -t2, -t2 ], [ -t2, -w2 ], [ t2, -w2 ], [ t2, -t2 ], [ w2, -t2 ] ]
        cp = addpos(cp, pos=pos)
        if rotate != 0: cp = rotatecp(cp, pos=pos, rotate=rotate)
        if scale != 1: xscale = yscale = scale
        if xscale != 1 or yscale != 1: cp = scalecp(cp, xscale=xscale, yscale=yscale)
        if roundness > 0: cp = roundc(cp, roundness=roundness, invert=invert)
        return cp

    def trframe(self, pos=[0,0], width=2, height=1, top=None, rotate=0, thickness=None,
                    roundness=0, invert=False, scale=1, xscale=1, yscale=1):
        if top is None: top = width / 2
        if thickness is None:
            thickness = min(height, top) * .2
        else:
            thickness = min(height, top) * thickness * 2

        outer = self.trapezoid(pos=pos, width=width, height=height, top=top)
        angle = atan((width - top) / 2 / height)
        db = thickness / cos(angle)
        inner = self.trapezoid(pos=pos, width=width - db - thickness * tan(angle),
                                height=height - thickness, top=top - (db - thickness * tan(angle)))
        outer = addpos(outer, pos=pos)
        inner = addpos(inner, pos=pos)
        if rotate != 0:
            outer = rotatecp(outer, pos=pos, rotate=rotate)
            inner = rotatecp(inner, pos=pos, rotate=rotate)

        if scale != 1: xscale = yscale = scale
        if xscale != 1 or yscale != 1:
            outer = scalecp(outer, xscale=xscale, yscale=yscale)
            inner = scalecp(inner, xscale=xscale, yscale=yscale)

        if roundness > 0:
            outer = roundc(outer, roundness=roundness, invert=invert)
            inner = roundc(inner, roundness=roundness, invert=invert)

        return [ outer, inner ]

    def trapezoid(self, pos=[0,0], width=2, height=1, top=None, rotate=0, thickness=0,
                    roundness=0, invert=False, scale=1, xscale=1, yscale=1):
        w2 = width / 2
        h2 = height / 2
        if top is None: top = w2
        t2 = top / 2
        if thickness == 0:
            cp = [ [ w2, -h2 ], [ t2, h2 ], [ -t2, h2 ], [ -w2, -h2 ], [ w2, -h2 ] ]
            cp = addpos(cp, pos=pos)
            if rotate != 0: cp = rotatecp(cp, pos=pos, rotate=rotate)
            if scale != 1: xscale = yscale = scale
            if xscale != 1 or yscale != 1: cp = scalecp(cp, xscale=xscale, yscale=yscale)
            if roundness > 0: cp = roundc(cp, roundness=roundness, invert=invert)
        else:
            cp = self.trframe(pos=pos, width=width, height=height, top=top, rotate=rotate, thickness=thickness,
                    roundness=roundness, invert=invert, scale=scale, xscale=xscale, yscale=yscale)
        return cp

    def circframe(self, pos=[0,0], radius=0.5, np=npdefault, rotate=0, iradius=None,
                    angle1=0, angle2=2*pi, scale=1, xscale=1, yscale=1):
        thickness = 0
        if iradius is None: iradius = radius * .8
        outer = self.circle(pos=pos, radius=radius, np=np, rotate=rotate, iradius=iradius,
                       angle1=angle1, angle2=angle2, scale=scale, xscale=xscale, yscale=yscale)
        if angle1 == 0 and angle2 == 2*pi:
            radius = iradius
            inner = self.circle(pos=pos, radius=radius, np=np, rotate=rotate, thickness=thickness,
                       angle1=angle1, angle2=angle2, scale=scale, xscale=xscale, yscale=yscale)
        else:
            t = radius - iradius
            angle = (angle1 + angle2)/2 # pos and center lie on this line
            offset = t/sin((angle2-angle1)/2)
            corner = [pos[0]+offset*cos(angle), pos[1]+offset*sin(angle)]
            dangle = asin(t/iradius)
            angle1 = angle1 + dangle
            angle2 = angle2 - dangle
            radius = iradius
            inner = self.circle(pos=pos, radius=radius, np=np, rotate=rotate, thickness=thickness, corner=corner,
                       angle1=angle1, angle2=angle2, scale=scale, xscale=xscale, yscale=yscale)
        if rotate != 0:
            outer = rotatecp(outer, pos=pos, rotate=rotate)
            inner = rotatecp(inner, pos=pos, rotate=rotate)
        if scale != 1: xscale = yscale = scale
        if xscale != 1 or yscale != 1:
            outer = scalecp(outer, xscale=xscale, yscale=yscale)
            inner = scale(inner, xscale=xscale, yscale=yscale)
        return [ outer, inner ]

    def circle(self, pos=[0,0], radius=0.5, np=npdefault, rotate=0, thickness=0, corner=None, iradius=None,
                    angle1=0, angle2=2*pi, scale=1, xscale=1, yscale=1):
        if corner is None: corner = pos # where the two straight edges meet
        cp = []
        if thickness > 0:
            iradius = radius - radius*thickness
            cp = self.circframe(pos=pos, radius=radius, np=np, rotate=rotate, iradius=iradius,
                    angle1=angle1, angle2=angle2, scale=scale, xscale=xscale, yscale=yscale)
        else:
            if angle1 != 0 or angle2 != 2 *pi:
                cp.append([ corner[0], corner[1] ])
            seg = 2 * pi / np
            nseg = int(floor(abs((angle2 - angle1) / seg + .5)))
            seg = (angle2 - angle1) / nseg
            if angle1 != 0 or angle2 != 2 * pi: nseg += 1
            c = radius * cos(angle1)
            s = radius * sin(angle1)
            dc = cos(seg)
            ds = sin(seg)
            x0 = pos[0]
            y0 = pos[1]
            cp.append([ x0 + c, y0 + s ])
            for i in range(nseg-1):
                c2 = c * dc - s * ds
                s2 = s * dc + c * ds
                cp.append([ x0 + c2, y0 + s2 ])
                c = c2
                s = s2
            cp.append(cp[0])
            if rotate != 0: cp = rotatecp(cp, pos=pos, rotate=rotate)
            if scale != 1: xscale = yscale = scale
            if xscale != 1 or yscale != 1: cp = scalecp(cp, xscale=xscale, yscale=yscale)
        return cp

    def arc(self, pos=[0,0], radius=0.5, np=npdefault, rotate=0, thickness=None,
                    angle1=0, angle2=2*pi, scale=1, xscale=1, yscale=1, path=False):
        if thickness is None: thickness = .01 * radius
        cp = []  # outer arc
        cpi = [] # inner arc
        seg = 2 * pi / np
        nseg = int(floor(abs(angle2 - angle1) / seg) + 1)
        seg = (angle2 - angle1) / nseg
        for i in range(nseg+1):
            x = cos(angle1 + i * seg)
            y = sin(angle1 + i * seg)
            cp.append([radius * x + pos[0], radius * y + pos[1]])
            if not path: cpi.append([(radius - thickness) * x + pos[0],
                                      (radius - thickness) * y + pos[1]])
        if not path:
            cpi.reverse()
            for i in range(len(cpi)): cp.append(cpi[i])
            cp.append(cp[0])
        if rotate != 0: cp = rotatecp(cp, pos, rotate)
        if scale != 1: xscale = yscale = scale
        if xscale != 1 or yscale != 1: scalecp(cp, xscale, yscale)
        return cp

    def ellipse(self, pos=[0,0], width=1, height=None, np=npdefault, rotate=0, thickness=0,
                    angle1=0, angle2=2*pi, scale=1, xscale=1, yscale=1):
        if height is None: height = .5 * width
        yscale *= height/width
        radius = width
        return self.circle(pos=pos, radius=radius, np=np, rotate=rotate,
                    angle1=angle1, angle2=angle2, scale=scale, xscale=xscale, yscale=yscale)

    # line is not called by paths.line()
    def line(self, pos=[0,0], width=1, height=None, np=2, rotate=0, thickness=None,
                    start=[0,0], end=[0,1], scale=1, xscale=1, yscale=1):
        v = vec(end[0] - start[0], end[1] - start[1], 0)
        if thickness is None: thickness = .01 * mag(v)
        dv = thickness * norm(vec(0, 0, 1).cross(v))
        dx = dv.x
        dy = dv.y
        cp = []   # outer line
        cpi = []  # inner line
        vstart = vec(start[0], start[1], 0)
        v = vec(end[0]-start[0], end[1]-start[1], 0)
        vline = v/(floor(np-1))
        for i in range(np):
            v = i*vline
            x = start[0] + v.x
            y = start[1] + v.y
            cp.append([x + pos[0], y + pos[1]])
            cpi.append([x + pos[0] + dx, y + pos[1] + dy])

        cpi.reverse()
        for i in range(len(cpi)): cp.append(cpi[i])
        cp.append(cp[0])
        if rotate != 0: cp = rotatecp(cp, pos, rotate)
        if scale != 1: xscale = yscale = scale
        if xscale != 1 or yscale != 1: scalecp(cp, xscale, yscale)
        return cp

    def nframe(self, pos=[0,0], length=1, rotate=0, thickness=None, np=3,
                    roundness=0, invert=False, scale=1, xscale=1, yscale=1):
        if thickness is None:
            thickness = length * .1
        else:
            thickness = length * thickness

        outer = self.ngon(pos=pos, np=np, length=length)
        angle = pi * (.5 - 1 / np)
        length2 = length - 2 * thickness / tan(angle)
        inner = self.ngon(pos=pos, np=np, length=length2)
        if rotate != 0:
            outer = rotatecp(outer, pos, rotate)
            inner = rotatecp(inner, pos, rotate)

        if scale != 1: xscale = yscale = scale
        if xscale != 1 or yscale != 1:
            outer = scale(outer, xscale, yscale)
            inner = scale(inner, xscale, yscale)

        if roundness > 0:
            outer = roundc(outer, roundness=roundness, invert=invert)
            inner = roundc(inner, roundness=roundness, invert=invert)

        return [ outer, inner ]

    def ngon(self, pos=[0,0], length=1, rotate=0, thickness=0, np=None,
                    roundness=0, invert=False, scale=1, xscale=1, yscale=1):
        cp = []
        if np is None:  raise AttributeError("must specify np for ngon shape")
        if np < 3: raise AttributeError("number of sides can not be less than 3")
        angle = 2 * pi / np
        radius = length / 2 / sin(angle / 2)
        if thickness == 0:
            seg = 2 * pi / np
            angle = 0
            for i in range(np):
                x = radius * cos(angle) + pos[0]
                y = radius * sin(angle) + pos[1]
                cp.append([ x, y ])
                angle += seg
            cp.append(cp[0])
            if rotate != 0: cp = rotatecp(cp, pos, rotate)
            if scale != 1: xscale = yscale = scale
            if xscale != 1 or yscale != 1: scalecp(cp, xscale, yscale)
            if roundness > 0: cp = roundc(cp, roundness=roundness, invert=invert)
        else:
            cp = self.nframe(pos=pos, length=length, rotate=rotate, thickness=thickness, np=np,
                    roundness=roundness, invert=invert, scale=scale, xscale=xscale, yscale=yscale)
        return cp

    def triangle(self, pos=[0,0], length=1, rotate=0, thickness=0,
                    roundness=0, invert=False, scale=1, xscale=1, yscale=1):
        return self.ngon(pos=pos, np=3, length=length, rotate=rotate-pi/6,
                   roundness=roundness, invert=invert, scale=scale,
                   xscale=xscale, yscale=yscale, thickness=thickness)

    def pentagon(self, pos=[0,0], length=1, rotate=0, thickness=0,
                    roundness=0, invert=False, scale=1, xscale=1, yscale=1):
        return self.ngon(pos=pos, np=5, length=length, rotate=rotate-pi/10,
                   roundness=roundness, invert=invert, scale=scale,
                   xscale=xscale, yscale=yscale, thickness=thickness)

    def hexagon(self, pos=[0,0], length=1, rotate=0, thickness=0,
                    roundness=0, invert=False, scale=1, xscale=1, yscale=1):
        return self.ngon(pos=pos, np=6, length=length, rotate=rotate,
                   roundness=roundness, invert=invert, scale=scale,
                   xscale=xscale, yscale=yscale, thickness=thickness)

    def octagon(self, pos=[0,0], length=1, rotate=0, thickness=0,
                    roundness=0, invert=False, scale=1, xscale=1, yscale=1):
        return self.ngon(pos=pos, np=8, length=length, rotate=rotate+pi/8,
                   roundness=roundness, invert=invert, scale=scale,
                   xscale=xscale, yscale=yscale, thickness=thickness)

    def sframe(self, pos=[0,0], rotate=0, thickness=None, radius=1, n=5, iradius=None,
                    roundness=0, invert=False, scale=1, xscale=1, yscale=1):
        if iradius is None:
            iradius = .5 * radius
        if thickness is None:
            thickness = .2 * radius
        else:
            thickness = thickness * 2 * iradius

        outer = self.star(pos=pos, n=n, radius=radius, iradius=iradius)
        inner = self.star(pos=pos, n=n, radius=radius - thickness, iradius=(radius - thickness) * iradius / radius)
        if rotate != 0:
            outer = rotatecp(outer, pos, rotate)
            inner = rotatecp(inner, pos, rotate)

        if scale != 1: xscale = yscale = scale
        if xscale != 1 or yscale != 1:
            outer = scale(outer, xscale, yscale)
            inner = scale(inner, xscale, yscale)

        if roundness > 0:
            outer = roundc(outer, roundness=roundness, invert=invert)
            inner = roundc(inner, roundness=roundness, invert=invert)

        return [ outer, inner ]

    def star(self, pos=[0,0], rotate=0, thickness=0, radius=1, n=5, iradius=None,
                    roundness=0, invert=False, scale=1, xscale=1, yscale=1):
        ## radius is from center to outer point of the star
        ## iradius is from center to inner corners of the star
        if iradius is None: iradius = radius * .5
        if thickness == 0:
            cp = []
            dtheta = pi / n
            theta = 0
            for i in range(2*n+1):
                if i % 2 == 0:
                    cp.append([ -radius * sin(theta), radius * cos(theta) ])
                else:
                    cp.append([ -iradius * sin(theta), iradius * cos(theta) ])
                theta += dtheta
            cp = addpos(cp, pos)
            cp[-1] = cp[0] # take care of possible rounding errors
            if rotate != 0: cp = rotatecp(cp, pos, rotate)
            if scale != 1: xscale = yscale = scale
            if xscale != 1 or yscale != 1: scalecp(cp, xscale, yscale)
            if roundness > 0: cp = roundc(cp, roundness=roundness, invert=invert)
        else:
            cp = self.sframe(pos=pos, rotate=rotate, thickness=thickness, radius=radius, iradius=iradius,
                    n=n, roundness=roundness, invert=invert, scale=scale, xscale=xscale, yscale=yscale)
        return cp

    def points(self, pos=[], rotate=0, path=False, roundness=0, invert=False, scale=1, xscale=1, yscale=1):
        cp = pos
        closed = cp[-1][0] == cp[0][0] and cp[-1][1] == cp[0][1]
        if not closed and not path: cp.append(cp[0])
        if len(cp) > 0 and rotate != 0: cp = rotatecp(cp, [0,0], rotate)
        if scale != 1: xscale = yscale = scale
        if xscale != 1 or yscale != 1: scalecp(cp, xscale, yscale)
        if roundness > 0: cp = roundc(cp, roundness=roundness, invert=invert)
        return cp

    def gear(self, pos=[0,0], n=20, radius=1, phi=20, addendum=None, dedendum=None,
                fradius=None, rotate=0, scale=1, res=1, bevel=0):
            if addendum is None: addendum = 0.08*radius
            if dedendum is None: dedendum = 0.1*radius
            if fradius is None: fradius = 0.02*radius
            tooth = ToothOutline(n=n, res=res, phi=phi, radius=radius,
                        addendum=addendum, dedendum=dedendum, fradius=fradius, bevel=0)
            g = []
            for i in range(n):
                rotan = -i * 2 * pi / n
                rtooth = []
                for j in range(len(tooth)):
                    p = tooth[j]
                    x = p[0]
                    y = p[1]
                    rx = x * cos(rotan) - y * sin(rotan) +  pos[0]
                    ry = x * sin(rotan) + y * cos(rotan) +  pos[1]
                    rtooth.append([rx, ry])
                g.extend(rtooth)
            if scale != 1: g = scalecp(g, scale, scale)
            if rotate != 0: g = rotatecp(g, pos, rotate)
            pts = []
            i = 0
            while i < len(g):
                ### must eliminate neighboring repeated points and collinear points; poly2tri.js chokes on them
                g1 = g[i]
                pts.append(g1)
                if i == len(g)-1: break
                g2 = g[i+1]
                if i < len(g)-2:
                    g3 = g[i+2]
                    # check for a-b-a instance of collinear points
                    if abs(g3[0]-g1[0]) < .001*radius and abs(g3[1]-g1[1]) < .001*radius: i += 2
                    g2 = g[i]
                    if abs(g1[0] - g2[0]) < .001*radius and abs(g1[1] - g2[1]) < .001*radius:
                        i += 1
                if abs(g1[0] - g2[0]) < .001*radius and abs(g1[1] - g2[1]) < .001*radius:
                    i += 1
                i += 1
            g1 = pts[0]
            g2 = pts[-1]
            if not (g1[0] == g2[0] and g1[1] == g2[1]): pts.append(g1)
            return pts

    def rackgear(self, pos=(0,0), n=30, radius=5., phi=20., addendum=0.4, dedendum=0.5,
             fradius=0.1, rotate=0, scale=1.0, length=10*pi, res=1, bevel=0.05, depth=(0.4+0.6+0.1)):
            if addendum is None: addendum = 0.08*radius
            if dedendum is None: dedendum = 0.1*radius
            if fradius is None: fradius = 0.02*radius
            tooth = RackOutline(n=n, res=res, phi=phi, radius=radius,
                        addendum=addendum, dedendum=dedendum, fradius=fradius, bevel=bevel)
            toothl = tooth[0][1] - tooth[-1][1]
            nt = int(floor(length / toothl))
            flength = nt * toothl
            g = []
            lastx = lasty = 1e9
            for i in range(nt):
                ntooth = []
                for j in range(len(tooth)):
                    p = tooth[j]
                    x = p[0]
                    y = p[1]
                    if x == lastx or y == lasty: continue
                    nx = x + pos[0]
                    ny = -i * toothl + y + pos[1]
                    ntooth.append([nx, ny])
                    lastx = x
                    lasty = y
                g.extend(ntooth)

            g.append([g[-1][0] - depth, g[-1][1]])
            g.append([g[0][0] - depth, g[0][1]])
            g.append(g[0])
            left = 1e9
            right = -1e9
            bottom = 1e9
            top = -1e9
            for i in range(len(g)):
                g1 = g[i]
                x = g1[0]
                y = g1[1]
                if x < left: left = x
                if x > right: right = x
                if y < bottom: bottom = y
                if y > top: top = y

            center = [ (left + right) / 2, (bottom + top) / 2 ]
            dx = pos[0] - center[0]
            dy = pos[1] - center[1]
            g2 = []
            for i in range(len(g)):
                temp = g[i]
                g2.append([ temp[0] + dx, temp[1] + dy ])
            if scale != 1: g2 = scalecp(g2, scale, scale)
            if rotate != 0: g2 = rotatecp(g2, pos, rotate)
            a1 = g2[0]
            a2 = g2[-1]
            if not a1[0] == a2[0] and a1[1] == a2[1]: g2.append(a1)
            return g2

def convert(pos=(0,0,0), up=(0,1,0), points=None, closed=True):
        pos = vector(pos)
        up = norm(vector(up))
        up0 = vector(0,1,0)
        angle = acos(up.dot(up0))
        reorient = (angle > 0.0)
        axis = up0.cross(up)
        pts = []
        for pt in points:
            newpt = vector(pt[0],0,-pt[1])
            if reorient: newpt = newpt.rotate(angle=angle, axis=axis)
            pts.append(pos+newpt)
        if closed and not pts[-1].equals(pts[0]): pts.append(pts[0])
        return pts

class path_object(object):

    def rectangle(self, pos=vec(0,0,0), width=6, height=None, rotate=0.0, thickness=None,
                      roundness=0.0, invert=False, scale=1.0, xscale=1.0, yscale=1.0, up=vec(0,1,0)):
            if height == None: height = width
            if thickness is not None:
                raise AttributeError("Thickness is not allowed in a rectangular path")
            c = shapes.rectangle(width=width, height=height, rotate=rotate, thickness=0,
                      roundness=roundness, invert=invert, scale=scale, xscale=xscale, yscale=yscale)
            return convert(pos=pos, up=up, points=c)

    def cross(self, pos=vec(0,0,0), width=5, thickness=2, rotate=0.0,
                      roundness=0.0, invert=False, scale=1.0, xscale=1.0, yscale=1.0, up=vec(0,1,0)):
            c = shapes.cross(width=width, rotate=rotate, thickness=thickness,
                      roundness=roundness, invert=invert, scale=scale, xscale=xscale, yscale=yscale)
            return convert(pos=pos, up=up, points=c)

    def trapezoid(self, pos=vec(0,0,0), width=6, height=3, top=None, rotate=0.0, thickness=None,
                      roundness=0.0, invert=False, scale=1.0, xscale=1.0, yscale=1.0, up=vec(0,1,0)):
            if height == None: height = width
            if thickness is not None:
                raise AttributeError("Thickness is not allowed in a trapezoidal path")
            c = shapes.trapezoid(width=width, height=height, top=top, rotate=rotate, thickness=0,
                      roundness=roundness, invert=invert, scale=scale, xscale=xscale, yscale=yscale)
            return convert(pos=pos, up=up, points=c)

    def circle(self, pos=vec(0,0,0), radius=3, np=32, thickness=None,
                      scale=1.0, xscale=1.0, yscale=1.0, up=vec(0,1,0)):
            if thickness is not None:
                raise AttributeError("Thickness is not allowed in a circular path")
            c = shapes.circle(radius=radius, np=np, scale=scale, xscale=xscale, yscale=yscale)
            return convert(pos=pos, up=up, points=c)

    def line(self, start=vec(0,0,0), end=vec(0,0,-1), np=2):
            if np < 2:
                raise AttributeError("The minimum value of np is 2 (one segment)")
            start = vector(start)
            end = vector(end)
            vline = (end-start)/(np-1)
            pos = []
            for i in range(np):
                pos.append(start + i*vline)
            return pos

    def arc(self, pos=vec(0,0,0), radius=3, np=32, rotate=0.0, angle1=0, angle2=pi, thickness=None,
                      scale=1.0, xscale=1.0, yscale=1.0, up=vec(0,1,0)):
            if thickness is not None:
                raise AttributeError("Thickness is not allowed in a circular path")
            c = shapes.arc(radius=radius, angle1=angle1, angle2=angle2, rotate=rotate, np=np,
                       scale=scale, xscale=xscale, yscale=yscale, path=True)
            return convert(pos=pos, up=up, points=c, closed=False)

    def ellipse(self, pos=vec(0,0,0), width=6, height=None, np=32, thickness=None,
                      scale=1.0, xscale=1.0, yscale=1.0, up=vec(0,1,0)):
            if thickness is not None:
                raise AttributeError("Thickness is not allowed in an elliptical path")
            c = shapes.ellipse(width=width, height=height, np=np, scale=scale, xscale=xscale, yscale=yscale)
            return convert(pos=pos, up=up, points=c)

    def ngon(self, pos=vec(0,0,0), np=3, length=6, radius=3.0, rotate=0.0, thickness=None,
                      roundness=0.0, invert=False, scale=1.0, xscale=1.0, yscale=1.0, up=vec(0,1,0)):
            if thickness is not None:
                raise AttributeError("Thickness is not allowed in an ngon path")
            c = shapes.ngon(np=np, length=length, radius=radius, rotate=rotate, thickness=0,
                      roundness=roundness, invert=invert, scale=scale, xscale=xscale, yscale=yscale)
            return convert(pos=pos, up=up, points=c)

    def triangle(self, pos=vec(0,0,0), np=3, length=6, rotate=0.0, thickness=None,
                      roundness=0.0, invert=False, scale=1.0, xscale=1.0, yscale=1.0, up=vec(0,1,0)):
            if thickness is not None:
                raise AttributeError("Thickness is not allowed in a triangular path")
            c = shapes.ngon(np=np, length=length, rotate=rotate-pi/6.0, thickness=0,
                      roundness=roundness, invert=invert, scale=scale, xscale=xscale, yscale=yscale)
            return convert(pos=pos, up=up, points=c)

    def pentagon(self, pos=vec(0,0,0), np=5, length=6, rotate=0.0, thickness=None,
                      roundness=0.0, invert=False, scale=1.0, xscale=1.0, yscale=1.0, up=vec(0,1,0)):
            if thickness is not None:
                raise AttributeError("Thickness is not allowed in a pentagonal path")
            c = shapes.ngon(np=np, length=length, rotate=rotate+pi/10, thickness=0,
                      roundness=roundness, invert=invert, scale=scale, xscale=xscale, yscale=yscale)
            return convert(pos=pos, up=up, points=c)

    def hexagon(self, pos=vec(0,0,0), np=6, length=6, rotate=0.0, thickness=None,
                      roundness=0.0, invert=False, scale=1.0, xscale=1.0, yscale=1.0, up=vec(0,1,0)):
            if thickness is not None:
                raise AttributeError("Thickness is not allowed in a hexagonal path")
            c = shapes.ngon(np=np, length=length, rotate=rotate, thickness=0,
                      roundness=roundness, invert=invert, scale=scale, xscale=xscale, yscale=yscale)
            return convert(pos=pos, up=up, points=c)

    def octagon(self, pos=vec(0,0,0), np=8, length=6, rotate=0.0, thickness=None,
                      roundness=0.0, invert=False, scale=1.0, xscale=1.0, yscale=1.0, up=vec(0,1,0)):
            # GlowScript paths.octagon (lib/glow/shapespaths.js)
            if thickness is not None:
                raise AttributeError("Thickness is not allowed in an octagonal path")
            c = shapes.ngon(np=np, length=length, rotate=rotate + pi/8, thickness=0,
                      roundness=roundness, invert=invert, scale=scale, xscale=xscale, yscale=yscale)
            return convert(pos=pos, up=up, points=c)

    def star(self, pos=vec(0,0,0), radius=3, n=5, iradius=None, rotate=0.0, thickness=None,
                      roundness=0.0, invert=False, scale=1.0, xscale=1.0, yscale=1.0, up=vec(0,1,0)):
            if thickness is not None:
                raise AttributeError("Thickness is not allowed in a star path")
            c = shapes.star(n=n, radius=radius, iradius=iradius, rotate=rotate,
                      roundness=roundness, invert=invert, scale=scale, xscale=xscale, yscale=yscale)
            return convert(pos=pos, up=up, points=c)

    def pointlist(self, pos=[], rotate=0.0, thickness=None,
                      roundness=0.0, invert=False, scale=1.0, xscale=1.0, yscale=1.0, up=vec(0,1,0)):
            if thickness is not None:
                raise AttributeError("Thickness is not allowed in a pointlist path")
            # pos may be either a list of points or a Polygon object
            try:
                points = pos.contour(0)
                if len(pos) > 1:
                    raise AttributeError("pointlist can deal with only a single contour.")
            except:
                points = pos[:]
            closed = (points[-1] == points[0])
            if not closed:
                points.append(points[0])
            c = shapes.pointlist(pos=points, rotate=rotate, roundness=roundness, invert=invert,
                             scale=scale, xscale=xscale, yscale=yscale, path=True)
            return convert(pos=(0,0,0), up=up, points=c, closed=closed)

shapes = shape_object()
paths = path_object()
# === 이식 코드 끝 ===
# 원본의 paths.pointlist는 존재하지 않는 shapes.pointlist를 부른다 — shapes.points와 같은 뜻이므로 별칭을 둔다 (VPyLab 보정)
shape_object.pointlist = shape_object.points


# === frame 별칭 (compound와 동일) ===
# VPython 구버전 호환 — frame은 사실상 compound와 같은 그룹화
frame = compound


# === 중단 신호 확인 ===
def _check_stop():
    """JS의 shouldStop 플래그를 확인하여 중단 여부 반환"""
    try:
        return js._checkStopSignal()
    except:
        return False


class _StopExecution(BaseException):
    """사용자가 실행을 중지했을 때 발생하는 예외.
    학생 코드의 \`except Exception:\`·\`except:\`가 정지 신호를 삼키지 못하도록 BaseException을 상속한다."""
    pass


def _heartbeat():
    """커맨드를 보내거나, 보낼 것이 없으면 빈 배치를 보낸다 (메인 스레드의 10초 무응답 타이머 초기화)."""
    if _command_buffer or _dirty_mesh_faces:
        _send_commands()
    else:
        js.postMessage(json.dumps({"type": "batch", "runId": _current_run_id(), "commands": []}))


def _raise_if_stopped():
    if _check_stop():
        _send_commands()
        raise _StopExecution("실행이 중지되었습니다")


_HEARTBEAT_INTERVAL = 0.2   # 메인 스레드의 정지 확인(750ms 뒤 하드 스톱)보다 충분히 짧게


async def _sleep_chunked(seconds):
    """긴 대기를 0.5초 단위로 나눠 하트비트를 보내고 정지 버튼을 확인한다 (sleep(15)도 무응답으로 끊기지 않는다)."""
    remaining = max(0.0, float(seconds))
    while True:
        chunk = min(_HEARTBEAT_INTERVAL, remaining)
        await asyncio.sleep(chunk)
        remaining -= chunk
        if remaining <= 1e-9:
            return
        _raise_if_stopped()
        _raise_task_error()
        _heartbeat()


# === 나란히 도는 태스크 (async 이벤트 핸들러, rate(fps, callback)) ===
_pending_tasks = set()
_task_errors = []           # 태스크 안에서 난 예외 — 메인 흐름이 다음 대기 지점에서 올린다
_MAX_PENDING_CALLBACKS = 64  # while True: rate(60, tick) 같은 코드가 콜백을 무한히 쌓지 못하게


def _spawn_task(coro, label):
    """코루틴을 별도 태스크로 돌린다. 끝날 때 커맨드를 내보내고, 예외는 메인 흐름으로 넘긴다.
    코루틴을 태스크에 직접 넣어야 시작 전에 취소돼도 'never awaited' 경고가 나지 않는다."""
    task = asyncio.ensure_future(coro)
    _pending_tasks.add(task)

    def _done(finished):
        _pending_tasks.discard(finished)
        if finished.cancelled():
            return
        exc = finished.exception()
        if exc is not None and not isinstance(exc, _StopExecution):
            _task_errors.append(exc)
        try:
            _send_commands()
        except Exception:
            pass

    task.add_done_callback(_done)
    return task


def _raise_task_error():
    """핸들러·콜백 태스크에서 난 예외를 트레이스백 그대로 메인 흐름에 올린다 (한국어 설명·줄 번호가 붙는다)."""
    if _task_errors:
        exc = _task_errors.pop(0)
        raise exc


async def _cancel_pending_tasks():
    """실행이 끝나거나 멈출 때 남은 태스크를 취소하고 회수한다."""
    tasks = list(_pending_tasks)
    for task in tasks:
        task.cancel()
    if tasks:
        await asyncio.gather(*tasks, return_exceptions=True)
    _pending_tasks.clear()
    _task_errors.clear()


async def _wait_pending_tasks():
    """모듈 수준 코드가 끝난 뒤에도 돌고 있는 태스크가 있으면 기다린다. 그동안 하트비트를 보내고 중단 버튼이 동작한다."""
    ticks = 0
    while _pending_tasks or _task_errors:
        _raise_task_error()
        if _check_stop():
            await _cancel_pending_tasks()
            _send_commands()
            raise _StopExecution("실행이 중지되었습니다")
        if ticks % 10 == 0:
            _heartbeat()
        ticks += 1
        await asyncio.sleep(0.05)


def _before_wait():
    """rate()·sleep()이 기다리기 전에 하는 공통 일: 정지 확인, 태스크 오류, 이벤트 디스패치, 화살표 갱신, 커맨드 전송"""
    _raise_if_stopped()
    _raise_task_error()
    if _event_handlers:
        _process_pending_events()
        _raise_task_error()
    if _attached_arrows:
        _update_attached_arrows()
    if _attached_followers:
        _update_attached_followers()
    _heartbeat()


# === rate() 함수 ===
async def rate(fps, callback=None):
    """
    프레임 레이트 제어 + 커맨드 버퍼 플러시 + 이벤트 디스패치
    rate(100) = 초당 100회 루프, 각 반복 후 커맨드 배치 전송 및 등록된 핸들러 호출
    rate(100, move) = GlowScript의 콜백 형식. 한 프레임 뒤에 move()를 별도 태스크로 부르고 바로 돌아온다.
      그래서 move() 다음 줄은 애니메이션보다 먼저 실행된다 (GlowScript와 같다).
    """
    _before_wait()
    delay = 1.0 / fps
    if callback is not None:
        async def _later():
            await _sleep_chunked(delay)
            result = callback()
            if asyncio.iscoroutine(result):
                await result
        _spawn_task(_later(), 'rate callback')
        # 양보해서 정지 메시지와 콜백 태스크가 처리될 기회를 준다
        await asyncio.sleep(0)
        # 미완료 콜백이 너무 많으면(while True: rate(60, tick)) 줄어들 때까지 기다린다.
        # 콜백 태스크 안에서 다시 예약하는 경우 자기 자신은 세지 않는다 (교착 방지).
        me = asyncio.current_task()
        while len(_pending_tasks - {me}) > _MAX_PENDING_CALLBACKS:
            _raise_if_stopped()
            _raise_task_error()
            _heartbeat()
            await asyncio.sleep(delay)
        return
    await _sleep_chunked(delay)


# 콜백과 학생 본문은 각자의 박자를 따른다. 끝난 태스크가 남지 않게 약한 참조로 보관한다.
_music_deadlines = _WeakKeyDictionary()
_beat_clock = _time_module.monotonic


async def sleep(seconds):
    """음 바로 뒤의 VPyLab 대기는 박자를 유지한다. 일반 대기는 호출할 때부터 센다."""
    notes = [cmd for cmd in _command_buffer
             if cmd.get('action') == 'sound' and cmd.get('method') in ('note', 'chord', 'beep')]
    task = asyncio.current_task()
    if not notes:
        _music_deadlines.pop(task, None)
        _before_wait()
        await _sleep_chunked(seconds)
        return

    interval = max(0.0, float(seconds))
    now = _beat_clock()
    beat = _music_deadlines.get(task, now)
    # 긴 계산·입력·백그라운드 탭에서 돌아오면 밀린 음을 몰아 재생하지 않는다.
    if abs(now - beat) > min(interval, 0.032):
        beat = now
    for cmd in notes:
        cmd['beatTime'] = beat
    deadline = beat + interval
    _music_deadlines[task] = deadline
    _before_wait()
    await _sleep_chunked(max(0.0, deadline - _beat_clock()))


# === 씬 제어 ===
def scene_background(c):
    """배경색 변경"""
    _add_command({"action": "scene", "property": "background", "value": c.to_list()})


# === 수학 유틸 ===
def mag(v):
    return v.mag

def mag2(v):
    return v.mag2

def hat(v):
    return v.hat

def dot(a, b):
    return a.dot(b)

def cross(a, b):
    return a.cross(b)

def norm(v):
    return v.hat

def proj(a, b):
    """a를 b 방향으로 투영한 벡터"""
    return a.proj(b)

def comp(a, b):
    """a의 b 방향 스칼라 성분"""
    return a.comp(b)

def diff_angle(a, b):
    """두 벡터 사이의 각 (라디안)"""
    return a.diff_angle(b)

def rotate(obj, angle=0, axis=None, origin=None):
    """벡터면 회전한 새 벡터를 돌려주고, 3D 객체면 그 자리에서 회전시킨다 (GlowScript 함수형)"""
    if isinstance(obj, vector):
        return obj.rotate(angle, axis=axis)
    if origin is None:
        return obj.rotate(angle, axis=axis)
    return obj.rotate(angle, axis=axis, origin=origin)


class _RandomCompat:
    """GlowScript의 random() — 0 이상 1 미만의 난수.
    random.randint(1, 6)처럼 표준 random 모듈의 함수도 그대로 쓸 수 있다."""
    def __call__(self):
        return _random_module.random()

    def __getattr__(self, name):
        return getattr(_random_module, name)

    def __repr__(self):
        return "<random: random()은 0~1 난수, random.randint(a, b) 등도 사용 가능>"


random = _RandomCompat()


def arange(start, stop=None, step=1):
    """start부터 stop 전까지 step 간격의 숫자 목록 (GlowScript 호환)"""
    if stop is None:
        start, stop = 0, start
    if step == 0:
        raise ValueError('arange의 step은 0이 될 수 없습니다')
    count = int(math.ceil((stop - start) / step))
    return [start + i * step for i in range(max(count, 0))]


def clock():
    """프로그램 실행 중 경과 시간(초)"""
    return _time_module.time()


def msclock():
    """프로그램 실행 중 경과 시간(밀리초)"""
    return _time_module.time() * 1000


def sign(x):
    """부호: 양수면 1, 음수면 -1, 0이면 0"""
    return (x > 0) - (x < 0)


def combin(n, k):
    """조합의 수 nCk"""
    return math.comb(int(n), int(k))


def print_options(digits=None, **kwargs):
    """vector 출력 자릿수 지정. 예: print_options(digits=3)"""
    global _print_digits
    if digits is not None:
        _print_digits = max(1, int(digits))


# === 한글 노트 이름 → 영어 변환 ===
_KOREAN_NOTE_MAP = {
    '도': 'C', '레': 'D', '미': 'E', '파': 'F',
    '솔': 'G', '라': 'A', '시': 'B',
    '도#': 'C#', '레#': 'D#', '파#': 'F#', '솔#': 'G#', '라#': 'A#',
    '레b': 'Db', '미b': 'Eb', '솔b': 'Gb', '라b': 'Ab', '시b': 'Bb',
}

def _resolve_note_name(name):
    """한글 또는 영어 노트 이름을 영어로 통일
    옥타브 번호가 없으면 기본 4(가운데 옥타브)를 자동 추가
    예: "도" → "C4", "솔#" → "G#4", "C" → "C4"
    """
    if not name:
        return name

    # 한글 → 영어 변환
    for kr in sorted(_KOREAN_NOTE_MAP, key=len, reverse=True):
        en = _KOREAN_NOTE_MAP[kr]
        if name.startswith(kr):
            rest = name[len(kr):]
            # 옥타브 번호가 없으면 기본 4
            if not rest or not rest[0].isdigit():
                rest = '4' + rest
            return en + rest

    # 영어 노트도 옥타브 없으면 기본 4 추가
    # "C" → "C4", "F#" → "F#4", "Bb" → "Bb4"
    if len(name) == 1 and name[0] in 'ABCDEFG':
        return name + '4'
    if len(name) == 2 and name[0] in 'ABCDEFG' and name[1] in '#b':
        return name + '4'

    return name


# === 사운드 API ===

def play_sound(frequency=440, duration=0.3, type='sine', volume=0.3):
    """
    기본 비프음 재생
    frequency: 주파수 (Hz)
    duration: 길이 (초)
    type: 파형 ('sine', 'square', 'sawtooth', 'triangle')
    volume: 볼륨 (0~1)
    """
    _add_command({
        "action": "sound",
        "method": "beep",
        "frequency": frequency,
        "duration": duration,
        "type": type,
        "volume": volume,
    })


def play_note(name, duration=0.5, type='sine', volume=0.4):
    """
    노트 이름으로 재생 (예: 'C4', 'F#5', 'Bb3', '도4', '솔#5')
    한글 노트 이름도 지원합니다.
    """
    resolved = _resolve_note_name(name)
    _add_command({
        "action": "sound",
        "method": "note",
        "name": resolved,
        "duration": duration,
        "type": type,
        "volume": volume,
    })


def _note_frequency(name):
    """음 이름을 숫자 주파수로 바꾸어 실행 화면과 HTML 내보내기에서 함께 사용합니다."""
    match = re.fullmatch(r'([A-G])([#b]?)(-?\\d+)', _resolve_note_name(name))
    if not match:
        raise ValueError(f'음 이름을 확인해주세요: {name}')
    letter, accidental, octave = match.groups()
    pitch = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}[letter]
    pitch += 1 if accidental == '#' else -1 if accidental == 'b' else 0
    return 440 * 2 ** (((int(octave) - 4) * 12 + pitch - 9) / 12)


def play_chord(frequencies, duration=1.0, type='sine', volume=0.25):
    """
    여러 주파수를 동시에 재생 (화음)
    frequencies: 주파수 또는 음 이름 리스트 [261.63, '미4', 'G4']
    """
    _add_command({
        "action": "sound",
        "method": "chord",
        "frequencies": [_note_frequency(value) if isinstance(value, str) else value for value in frequencies],
        "duration": duration,
        "type": type,
        "volume": volume,
    })


def play_sequence(notes):
    """
    노트 배열을 순차적으로 재생
    notes: [{"freq": 261.63, "duration": 0.3}, ...]
    """
    note_list = []
    for n in notes:
        item = {"freq": n.get("freq", 440), "duration": n.get("duration", 0.3)}
        if "type" in n:
            item["type"] = n["type"]
        if "volume" in n:
            item["volume"] = n["volume"]
        note_list.append(item)
    _add_command({
        "action": "sound",
        "method": "sequence",
        "notes": note_list,
    })


def play_sfx(name):
    """
    이름으로 게임 효과음 재생
    사용 가능: jump, coin, powerup, death, fireball, pipe, 1up,
               select, warning, explosion, laser, success, error, levelup
    """
    _add_command({
        "action": "sound",
        "method": "sfx",
        "name": name,
    })


def start_bgm(name, loop=True):
    """
    배경음악 시작
    내장곡 이름 또는 두근두근러닝 MP3·M4A 경로/주소를 사용한다.
    """
    _add_command({
        "action": "sound",
        "method": "bgm_start",
        "name": name,
        "loop": loop,
    })


def stop_bgm():
    """배경음악 정지"""
    _add_command({
        "action": "sound",
        "method": "bgm_stop",
    })


# 음표 주파수 상수 (자주 쓰는 노트)
class note:
    """음표 주파수 상수"""
    C3 = 130.81; D3 = 146.83; E3 = 164.81; F3 = 174.61; G3 = 196.00; A3 = 220.00; B3 = 246.94
    C4 = 261.63; D4 = 293.66; E4 = 329.63; F4 = 349.23; G4 = 392.00; A4 = 440.00; B4 = 493.88
    C5 = 523.25; D5 = 587.33; E5 = 659.25; F5 = 698.46; G5 = 783.99; A5 = 880.00; B5 = 987.77
    C6 = 1046.50


# === 3D 차트 API ===

def scatter3d(points, y=None, z=None, colors=None, size=0.08, colormap='rainbow', opacity=0.9, show_axes=True, color=None):
    """3D 산점도 — 미디어아트 스타일
    points: [[x,y,z], ...] 또는 numpy array. scatter3d(x목록, y목록, z목록)처럼 좌표 목록 세 개로도 부를 수 있다
    colors: [[r,g,b], ...] (선택) — 없으면 z값 기반 컬러맵
    color: 점 전체에 적용할 색 하나 (선택)
    """
    if y is not None and z is not None:
        points = list(zip(points, y, z))
    pts = [list(p) for p in points]  # numpy array → list 변환
    if colors is None and color is not None:
        colors = [color] * len(pts)
    cols = [c.to_list() if isinstance(c, vector) else list(c) for c in colors] if colors else None  # vector도 받는다
    _add_command({
        "action": "chart",
        "chart_type": "scatter3d",
        "points": pts,
        "colors": cols,
        "size": size,
        "colormap": colormap,
        "opacity": opacity,
        "show_axes": show_axes,
    })
    _send_commands()


def surface3d(z_data, x_range=None, y_range=None, colormap='viridis', wireframe=True, opacity=0.85, show_axes=True):
    """3D 표면 그래프 — Plotly 스타일
    z_data: 2D 리스트 [[z00, z01, ...], ...]
    """
    z = [list(row) for row in z_data]  # numpy array → list
    _add_command({
        "action": "chart",
        "chart_type": "surface3d",
        "z_data": z,
        "x_range": list(x_range) if x_range else [-5, 5],
        "y_range": list(y_range) if y_range else [-5, 5],
        "colormap": colormap,
        "wireframe": wireframe,
        "opacity": opacity,
        "show_axes": show_axes,
    })
    _send_commands()


def line3d(points, color=None, width=0.03, show_axes=True):
    """3D 선 그래프 — 글로우 효과
    points: [[x,y,z], ...]
    """
    pts = [list(p) for p in points]
    _add_command({
        "action": "chart",
        "chart_type": "line3d",
        "points": pts,
        "color": color.to_list() if hasattr(color, 'to_list') else color,
        "width": width,
        "show_axes": show_axes,
    })
    _send_commands()


def bar3d(values, labels=None, colors=None, colormap='plasma', bar_width=0.6, show_axes=True):
    """3D 막대 그래프
    values: [v1, v2, v3, ...]
    """
    _add_command({
        "action": "chart",
        "chart_type": "bar3d",
        "values": list(values),
        "labels": list(labels) if labels else None,
        "colors": [c.to_list() if isinstance(c, vector) else list(c) for c in colors] if colors else None,
        "colormap": colormap,
        "bar_width": bar_width,
        "show_axes": show_axes,
    })
    _send_commands()


# 한글 별칭
산점도 = scatter3d
표면그래프 = surface3d
선그래프 = line3d
막대그래프 = bar3d


# === 짧은 별칭 (Short Aliases) ===
# 기존 함수를 유지하면서 학생 친화적인 짧은 이름 제공

def sound(frequency=440, duration=0.3, type='sine', volume=0.3):
    """play_sound()의 짧은 별칭 — 소리 재생"""
    play_sound(frequency, duration, type, volume)

def sfx(name):
    """play_sfx()의 짧은 별칭 — 게임 효과음 재생"""
    play_sfx(name)

def bgm(name, loop=True):
    """start_bgm()의 짧은 별칭 — 배경음악 시작"""
    start_bgm(name, loop)

def chord(frequencies, duration=1.0, type='sine', volume=0.25):
    """play_chord()의 짧은 별칭 — 화음 재생"""
    play_chord(frequencies, duration, type, volume)


def 소리(frequency=440, duration=0.3, type='sine', volume=0.3):
    """sound()의 한글 별칭"""
    play_sound(frequency, duration, type, volume)

async def 음표(name, duration=0.5, type='sine', volume=0.4):
    """play_note()의 한글 별칭 — 한글 노트 이름 지원 + 자동 순차 대기.
    예: 음표("도4", 0.4), 음표("솔#5", 0.3)
    duration 만큼 기다려 학생이 sleep을 명시하지 않아도 음이 분리되어 들립니다.
    변환기가 await를 붙이며, 기다리는 동안 하트비트·정지 확인·이벤트 디스패치를 합니다.
    """
    play_note(_resolve_note_name(name), duration, type, volume)
    await sleep(duration)

# 대기형 영문 명령. 기존 play_note는 즉시 반환하는 동작을 유지합니다.
play_note_and_wait = 음표

def 효과음(name):
    """play_sfx()의 한글 별칭"""
    play_sfx(name)

def 배경음악(name, loop=True):
    """start_bgm()의 한글 별칭"""
    start_bgm(name, loop)

def 배경음악정지():
    """stop_bgm()의 한글 별칭"""
    stop_bgm()

async def 화음(frequencies, duration=1.0, type='sine', volume=0.25):
    """play_chord()의 한글 별칭 — 동시 발음 + 자동 순차 대기.
    음표와 같이 duration 만큼 기다려 다음 화음과 분리됩니다. 변환기가 await를 붙입니다.
    """
    play_chord(frequencies, duration, type, volume)
    await sleep(duration)


# ===================================================================
# 기본 리스트 — 학생이 바로 불러서 사용
# ===================================================================

# ===================================================================
# NamedList — 인덱스 [0]과 이름 ['도'] 모두 가능한 리스트
# ===================================================================

class NamedList(list):
    """인덱스와 이름 모두로 접근 가능한 리스트
    예: 음계[0], 음계['도'], 무지개['빨']
    """
    def __init__(self, items, name_map=None):
        super().__init__(items)
        self._name_map = name_map or {}

    def __getitem__(self, key):
        if isinstance(key, str):
            if key in self._name_map:
                return super().__getitem__(self._name_map[key])
            raise KeyError(f"'{key}' 이름을 찾을 수 없습니다. 사용 가능: {list(self._name_map.keys())}")
        return super().__getitem__(key)


# 기본 음계 (가운데 옥타브, C4~C5)
_scale_names = {'도': 0, '레': 1, '미': 2, '파': 3, '솔': 4, '라': 5, '시': 6, '높은도': 7,
                'C': 0, 'D': 1, 'E': 2, 'F': 3, 'G': 4, 'A': 5, 'B': 6}
음계 = NamedList([note.C4, note.D4, note.E4, note.F4, note.G4, note.A4, note.B4, note.C5], _scale_names)
scale = 음계

# 높은 음계 (C5~C6)
높은음계 = NamedList([note.C5, note.D5, note.E5, note.F5, note.G5, note.A5, note.B5, note.C6], _scale_names)
high_scale = 높은음계

# 낮은 음계 (C3~C4)
낮은음계 = NamedList([note.C3, note.D3, note.E3, note.F3, note.G3, note.A3, note.B3, note.C4], _scale_names)
low_scale = 낮은음계

# 기본 색깔 (무지개 7색)
_rainbow_names = {'빨': 0, '빨강': 0, '주': 1, '주황': 1, '노': 2, '노랑': 2,
                  '초': 3, '초록': 3, '하늘': 4, '청': 4, '파': 5, '파랑': 5,
                  '보': 6, '보라': 6,
                  'red': 0, 'orange': 1, 'yellow': 2, 'green': 3, 'cyan': 4, 'blue': 5, 'purple': 6}
무지개 = NamedList([color.red, color.orange, color.yellow, color.green, color.cyan, color.blue, color.purple], _rainbow_names)
rainbow = 무지개

# 따뜻한 색
따뜻한색 = NamedList([color.red, color.orange, color.yellow], {'빨': 0, '주': 1, '노': 2})
warm_colors = 따뜻한색

# 차가운 색
차가운색 = NamedList([color.cyan, color.blue, color.purple], {'하늘': 0, '파': 1, '보': 2})
cool_colors = 차가운색

# 기본 색 (흰검빨녹파)
기본색 = NamedList(
    [color.white, color.black, color.red, color.green, color.blue],
    {'흰': 0, '흰색': 0, '검': 1, '검정': 1, '빨': 2, '빨강': 2, '초': 3, '초록': 3, '파': 4, '파랑': 4,
     'white': 0, 'black': 1, 'red': 2, 'green': 3, 'blue': 4}
)
basic_colors = 기본색

# 파스텔 색
파스텔 = NamedList([
    vector(1, 0.7, 0.7),    # 파스텔 핑크
    vector(1, 0.85, 0.7),   # 파스텔 오렌지
    vector(1, 1, 0.7),      # 파스텔 노랑
    vector(0.7, 1, 0.7),    # 파스텔 초록
    vector(0.7, 0.9, 1),    # 파스텔 하늘
    vector(0.8, 0.7, 1),    # 파스텔 보라
    vector(1, 0.7, 0.9),    # 파스텔 자홍
], {'핑크': 0, '주황': 1, '노랑': 2, '초록': 3, '하늘': 4, '보라': 5, '자홍': 6})
pastel_colors = 파스텔


# ===================================================================
# 악기 음색 시스템
# ===================================================================

# 악기별 파형 + 볼륨 프리셋
_INSTRUMENT_PRESETS = {
    'piano': {'type': 'triangle', 'volume': 0.35},
    'organ': {'type': 'sine', 'volume': 0.3},
    'guitar': {'type': 'sawtooth', 'volume': 0.2},
    'flute': {'type': 'sine', 'volume': 0.25},
    'trumpet': {'type': 'square', 'volume': 0.2},
    'bass': {'type': 'triangle', 'volume': 0.4},
    'chiptune': {'type': 'square', 'volume': 0.15},
    'synth': {'type': 'sawtooth', 'volume': 0.25},
}

# 한글 악기 이름 매핑
_INSTRUMENT_KR = {
    '피아노': 'piano',
    '오르간': 'organ',
    '기타': 'guitar',
    '플루트': 'flute',
    '트럼펫': 'trumpet',
    '베이스': 'bass',
    '칩튠': 'chiptune',
    '신스': 'synth',
}

def _resolve_instrument(name):
    """악기 이름 → 프리셋 반환"""
    if not name:
        return _INSTRUMENT_PRESETS['piano']
    resolved = _INSTRUMENT_KR.get(name, name).lower()
    return _INSTRUMENT_PRESETS.get(resolved, _INSTRUMENT_PRESETS['piano'])

def play_instrument(instrument, name, duration=0.5, volume=None):
    """
    악기를 지정하여 노트 재생
    instrument: 'piano', 'guitar', 'trumpet', 'flute', 'chiptune' 등
               한글도 가능: '피아노', '기타', '트럼펫'
    name: 노트 이름 ('도', 'C4', '솔#5' 등)
    """
    preset = _resolve_instrument(instrument)
    vol = volume if volume is not None else preset['volume']
    resolved = _resolve_note_name(name)
    _add_command({
        "action": "sound",
        "method": "note",
        "name": resolved,
        "duration": duration,
        "type": preset['type'],
        "volume": vol,
    })

async def 악기(instrument, name, duration=0.5, volume=None):
    """play_instrument()의 한글 별칭 + 자동 대기
    예: 악기("피아노", "도"), 악기("기타", "솔4", 0.8)
    """
    play_instrument(instrument, name, duration, volume)
    await sleep(duration)


# === input() — 화면 입력 위젯으로 받는다 ===
async def input(prompt=''):
    """GlowScript처럼 input()으로 값을 받는다. Worker에는 표준 입력이 없으므로
    3D 화면 위에 입력 위젯을 띄우고 학생이 입력할 때까지 기다린다. 변환기가 await를 붙인다.
    돌려주는 값은 내장 input()과 같이 문자열이다."""
    prompt = str(prompt)
    request_id = _new_id()
    _add_command({"action": "input_request", "id": request_id, "prompt": prompt})
    _send_commands()
    value = None
    try:
        ticks = 0
        while True:
            _raise_if_stopped()
            _raise_task_error()
            raw = None
            try:
                raw = js._getInputValue(request_id)
            except Exception:
                raise RuntimeError("이 화면에서는 input()을 사용할 수 없습니다. winput()을 사용하세요.")
            if raw is not None:
                data = json.loads(str(raw))
                if data.get('cancelled'):
                    raise EOFError("입력이 취소되었습니다")
                value = '' if data.get('value') is None else str(data.get('value'))
                break
            if _event_handlers:
                _process_pending_events()
            if ticks % 10 == 0:
                _heartbeat()
            ticks += 1
            await asyncio.sleep(0.05)
    finally:
        _add_command({"action": "widget_delete", "id": request_id})
        _send_commands()
    # 터미널처럼 질문과 답을 콘솔에 남긴다
    print(f"{prompt}{value}")
    return value


# GlowScript print_anchor — 출력 창 위치. VPyLab 위젯은 캔버스 옆 위젯 칸에 놓이므로 caption_anchor와 같이 쓴다
print_anchor = [0, 2]

# === GlowScript 호환: 옛 이름·버전·파일·출력 ===
display = canvas                      # 고전 VPython 이름 (GlowScript에서도 canvas와 같다)
gdisplay = vp_graph = graph           # 고전 이름 (GlowScript lib/glow/graph.js)
version = ['3.2', 'glowscript']       # GlowScript가 프로그램 안에 만들어 두는 값


def glowVersion():
    """GlowScript 버전 글자 — VPyLab에서 돌고 있다는 것도 함께 알린다"""
    return 'Web VPython 3.2 (VPyLab)'


def update():
    """GlowScript update() — 지금까지 바꾼 것을 화면에 보낸다(기다리지 않는다)."""
    _send_commands()


def series(type='lines', **kwargs):
    """GlowScript의 옛 그래프 시리즈 series(type='lines'|'scatter'|'bar', ...)"""
    kinds = {'lines': gcurve, 'line': gcurve, 'scatter': gdots, 'bar': gvbars}
    if kwargs.pop('horizontal', False) and type == 'bar':
        return ghbars(**kwargs)
    if type not in kinds:
        raise ValueError(f"series(type=...)에는 'lines', 'scatter', 'bar'만 쓸 수 있습니다 (받은 값: {type!r})")
    return kinds[type](**kwargs)


def ghistogram(*args, **kwargs):
    """GlowScript에서도 쓸 수 없는 이름이다 (같은 오류를 낸다)"""
    raise NotImplementedError("ghistogram is not currently implemented in GlowScript.")


def set_crosshairs_disabled(value=True):
    """GlowScript 빠른 그래프의 십자선을 끈다. VPyLab 그래프에는 십자선이 없으므로 할 일이 없다."""
    return None


def get_library(url):
    """GlowScript get_library는 JavaScript 파일을 웹에서 불러온다. 파이썬으로 도는 VPyLab에서는
    JavaScript 라이브러리를 쓸 수 없고, 학생 코드가 인터넷에 접속하지 못하게 막아 두었다."""
    raise RuntimeError("get_library()는 GlowScript에서 JavaScript 라이브러리를 불러오는 기능이라 VPyLab(파이썬)에서는 쓸 수 없습니다. "
                       "파이썬 패키지는 import로 불러오세요(예: import numpy).")


def download(filename, data):
    """GlowScript download(filename, data) — 글자 데이터를 파일로 내려받게 한다."""
    if not isinstance(filename, str) or not isinstance(data, str):
        raise TypeError("download(filename, data)의 두 값은 모두 글자(str)여야 합니다")
    _add_command({"action": "download", "filename": filename, "data": data})
    _send_commands()


class _LocalFile:
    """read_local_file()이 돌려주는 값 — name, text, size, type, date (GlowScript와 같은 이름)"""

    def __init__(self, data):
        self.name = data.get('name', '')
        self.text = data.get('text', '')
        self.size = data.get('size', 0)
        self.type = data.get('type', '')
        self.date = data.get('date', '')

    def __repr__(self):
        return f"<file {self.name!r} {self.size} bytes>"


async def read_local_file(place=None):
    """GlowScript read_local_file() — 화면에 파일 고르기 칸을 띄우고, 고른 파일의 글자를 돌려준다."""
    request_id = _new_id()
    _add_command({"action": "input_request", "id": request_id, "prompt": "", "kind": "file"})
    _send_commands()
    try:
        ticks = 0
        while True:
            _raise_if_stopped()
            _raise_task_error()
            raw = js._getInputValue(request_id)
            if raw is not None:
                data = json.loads(str(raw))
                if data.get('cancelled'):
                    raise EOFError("파일 고르기가 취소되었습니다")
                return _LocalFile(json.loads(data.get('value') or '{}'))
            if _event_handlers:
                _process_pending_events()
            if ticks % 10 == 0:
                _heartbeat()
            ticks += 1
            await asyncio.sleep(0.05)
    finally:
        _add_command({"action": "widget_delete", "id": request_id})
        _send_commands()


class _Console:
    """GlowScript 문서에 있는 console.log() — VPyLab에서는 출력 창에 쓴다"""

    @staticmethod
    def log(*args):
        print(*args)


console = _Console()


def alert(message=''):
    """GlowScript 문서에 있는 alert() — VPyLab에서는 출력 창에 눈에 띄게 쓴다(대화 상자는 띄우지 않는다)"""
    print(f"⚠️ {message}")


# === 학생 코드 실행기 ===
def _new_student_namespace():
    """실행마다 새로 만드는 학생 전역. API의 공개 이름(밑줄로 시작하지 않는 이름)을 미리 넣어
    \`from vpython import *\`가 없어도 전과 같이 동작하고, 학생이 \`_reset_runtime_state\` 같은
    내부 이름을 덮어써도 다음 실행이 깨지지 않는다."""
    import builtins
    namespace = {'__name__': '__main__', '__builtins__': builtins}
    for name, value in globals().items():
        if not name.startswith('_'):
            namespace[name] = value
    return namespace


async def _standard_wait(seconds):
    has_output = bool(_command_buffer or _dirty_mesh_faces)
    _before_wait()
    if has_output and hasattr(js, '_waitForPresentation'):
        await js._waitForPresentation()
        _raise_if_stopped()
    await _sleep_chunked(seconds)
    _raise_if_stopped()


async def _vpylab_run(source, filename='<student>', namespace=None):
    """학생 코드를 변환(student-code-transform.py)해 모듈 수준에서 실행한다.
    함수로 감싸지 않으므로 global 선언이 동작하고, 줄 번호는 학생 코드 그대로다.
    모듈 수준 코드가 끝난 뒤에는 남은 태스크(async 핸들러, rate 콜백)가 끝날 때까지 기다리고,
    예외·정지로 끝나도 finally에서 태스크를 취소·회수한다.
    Worker·하네스가 API 전역 \`_vpylab_transform\`에 변환기 모듈을 넣어 둔다 (sys.modules에는 없다)."""
    import inspect
    transform = globals()['_vpylab_transform']
    code, warnings = transform.compile_student_code(source, filename)
    # 'Web VPython 3.2' 같은 표식으로 시작하는 GlowScript 코드는 GlowScript처럼 검은 배경에서 시작하고
    # (학생이 scene.background를 정하면 그 값이 이긴다), label·arrow·ring의 기본 모양과 마우스 위치 규칙도 GlowScript를 따른다.
    # 표식이 없는 코드는 VPyLab 기본 모양 그대로다. 조명은 둘 다 VPyLab 기본값을 쓴다.
    global _glowscript_defaults
    _glowscript_defaults = transform.strip_glowscript_header(source)[1]
    if _glowscript_defaults:
        scene.background = color.black
        # 마우스 위치도 GlowScript 규칙(scene.center를 지나는 화면 평면)으로 잰다
        _add_command({"action": "scene", "property": "mouse_plane", "value": "screen"})
    for text in warnings:
        js.postMessage(json.dumps({"type": "warning", "runId": _current_run_id(), "text": text}))
    scope = _new_student_namespace() if namespace is None else namespace
    # 실행마다 필요한 함수만 담은 얇은 객체를 넣는다 (학생이 바꿔도 다음 실행에 남지 않는다)
    import types as _types
    scope[transform.RUNTIME_NAME] = _types.SimpleNamespace(maybe_await=transform.maybe_await,
        sleep_dispatch=transform.make_sleep_dispatch(_standard_wait),
        # GlowScript 코드 호환 (student-code-transform.py가 조건 안의 대입·글자 잇기에 쓴다)
        js_truthy=transform.js_truthy, assign_attr=transform.assign_attr, assign_item=transform.assign_item,
        gs_add=transform.gs_add)
    try:
        result = eval(code, scope)
        if inspect.iscoroutine(result):
            await result
        await _wait_pending_tasks()
    finally:
        await _cancel_pending_tasks()


async def _vpylab_dispatch_events():
    """본문이 끝난 뒤 들어온 이벤트를 처리한다. 핸들러 태스크가 끝날 때까지 기다리고,
    오류·정지로 끝나도 finally에서 남은 태스크를 취소·회수한 뒤 커맨드를 내보낸다."""
    try:
        _process_pending_events()
        await _wait_pending_tasks()
    finally:
        await _cancel_pending_tasks()
        _send_commands()


async def _vpylab_reset_runtime():
    """새 실행 전 정리 — 이전 실행의 태스크를 취소·회수(await)한 뒤 상태를 초기화한다."""
    await _cancel_pending_tasks()
    _reset_runtime_state()


def _reset_runtime_state():
    """새 코드 실행 전 Python 측 런타임 상태를 정리"""
    global _command_buffer, _object_counter, _glowscript_defaults
    _command_buffer = []
    _object_counter = 0
    _glowscript_defaults = False
    _music_deadlines.clear()
    _active_graphs.clear()
    _event_handlers.clear()
    _widget_values.clear()
    _widget_instances.clear()
    _attached_arrows.clear()
    _user_lights.clear()
    for task in list(_pending_tasks):
        task.cancel()
    _pending_tasks.clear()
    _task_errors.clear()
    _scene_objects.clear()
    _pick_targets.clear()
    _dirty_mesh_faces.clear()
    _attached_followers.clear()
    _notices_shown.clear()
    global _canvas_calls
    _canvas_calls = 0
    global _selected_canvas
    _object_canvases.clear()
    _canvases.clear()
    _canvases['scene'] = scene
    _selected_canvas = scene
    scene._reset()
`,_n=`"""
VPyLab 학생 코드 변환기 — GlowScript와 같은 실행 의미를 만든다.

브라우저에는 블로킹 대기가 없으므로 rate()·sleep()·scene.pause()·scene.waitfor()·input()·악기()는
코루틴이다. 학생은 GlowScript처럼 평범한 함수로 쓰므로, 실행 전에 이 모듈이 코드를 다음과 같이 바꾼다.

1. 위 호출(대기 함수)이 들어 있는 def(중첩 함수·클래스 메서드 포함)를 async def로 바꾼다.
2. 그렇게 바뀐 함수를 부르는 자리에도 await를 붙인다. 호출 그래프를 따라 변하지 않을 때까지 반복한다.
3. 모듈 수준의 호출에는 최상위 await를 붙인다(PyCF_ALLOW_TOP_LEVEL_AWAIT). 코드를 함수로 감싸지
   않으므로 모듈 전역이 진짜 전역이고 global 선언이 동작한다.

호출은 세 가지로 나눈다.
- 확정 대기: 이름이 스코프 사슬에서 대기 함수(또는 async로 바뀐 def)로 풀리는 호출 → \`await f()\`.
- 확정 동기: def·class·import·lambda 등으로 풀리고 대기가 아닌 호출 → 그대로.
- 미확정: 매개변수·대입·첨자·호출 결과를 부르거나, 수신자를 모르는 메서드 이름이 async 메서드 이름과
  겹치는 호출 → \`await __vpylab_rt__.maybe_await(f())\`. 코루틴이면 기다리고 일반 값이면 그대로 돌려주므로
  \`for b in balls: b.update()\`·\`fn()\`·\`actions[k]()\`가 모두 동작하고, 같은 이름의 다른 객체(\`random.choice\`)도
  깨지지 않는다.

문자열·주석 안의 가짜 호출은 ast가 파싱 단계에서 걸러 낸다. 줄 번호는 ast 노드가 그대로 갖고 있으므로
변환된 코드 객체의 트레이스백 줄 번호가 학생이 쓴 줄 번호와 같다.

GlowScript(lib/compiling/GScompiler.js)는 rate·sleep·get_library·read_local_file과 scene.pause·
scene.waitfor·scene.capture를 대기 함수로 두고 사용자 함수 전부를 async로 바꾼다. 여기서는 대기
함수를 실제로(직접·간접으로) 부르는 함수만 바꾼다. 그래야 평범한 함수의 반환값·속도가 그대로 유지된다.

이 파일은 Pyodide(CPython 3.12)와 하네스(CPython 3.11 이상) 양쪽에서 실행된다. js 모듈을 쓰지 않는다.
실행기(vpython-api.py의 _vpylab_run)는 이 모듈 객체를 학생 네임스페이스에 \`__vpylab_rt__\`로 넣는다.
"""
import ast
import inspect
import io
import math
import operator
import re
import time
import tokenize

# 바로 부르는 코루틴 이름 (vpython-api.py에서 async def로 정의)
BLOCKING_NAMES = frozenset({'rate', 'sleep', '악기', '음표', 'play_note_and_wait', '화음', 'input', 'read_local_file', 'winput'})
# scene.<이름>(...) 형태의 코루틴 메서드
SCENE_BLOCKING_ATTRS = frozenset({'pause', 'waitfor'})
# \`import vpython as vp\` 뒤 vp.rate()·vp.scene.pause()를 인식하기 위한 모듈 이름
VPYTHON_MODULES = frozenset({'vpython'})
# 변환된 코드가 런타임 보조를 부를 때 쓰는 이름 (학생 네임스페이스에 실행기가 넣는다)
RUNTIME_NAME = '__vpylab_rt__'

_FUNC_NODES = (ast.FunctionDef, ast.AsyncFunctionDef)
_SCOPE_NODES = (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)
_COMPREHENSIONS = (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)

CERTAIN_ASYNC = 'async'
CERTAIN_SYNC = 'sync'
UNCERTAIN = 'maybe'


async def maybe_await(value):
    """미확정 호출의 결과가 코루틴(또는 Future·Task 같은 awaitable)이면 기다리고, 아니면 그대로 돌려준다."""
    if inspect.isasyncgen(value):
        raise TypeError("rate()·sleep() 같은 대기 함수가 든 제너레이터는 쓸 수 없습니다. for 문이나 리스트로 바꾸세요.")
    if inspect.isawaitable(value):
        return await value
    return value


def js_truthy(value):
    """GlowScript(JavaScript)의 참·거짓: 0·빈 문자열·None·NaN만 거짓이고, 빈 리스트와 객체는 참이다."""
    if value is None or value is False:
        return False
    if isinstance(value, (int, float)):
        return value == value and value != 0
    if isinstance(value, str):
        return value != ''
    return True


def assign_attr(target, name, value):
    """조건 안의 대입 \`if obj.attr = value:\` — 대입한 값을 돌려준다(GlowScript와 같음)."""
    setattr(target, name, value)
    return value


def assign_item(target, key, value):
    """조건 안의 대입 \`if seq[i] = value:\` — 대입한 값을 돌려준다."""
    target[key] = value
    return value


def _js_str(value):
    """JavaScript가 문자열을 이을 때 쓰는 표기(리스트는 쉼표로 잇고, 정수 값 실수는 소수점 없이)."""
    if isinstance(value, str):
        return value
    if value is None:
        return 'null'
    if isinstance(value, bool):
        return 'true' if value else 'false'
    if isinstance(value, float) and value.is_integer() and abs(value) < 1e21:
        return str(int(value))
    if isinstance(value, (list, tuple)):
        # GlowScript(RapydScript) 리스트를 글자로 바꾸면 '[x, y]' (안의 글자에 따옴표가 없다)
        return '[' + ', '.join(_js_str(item) for item in value) + ']'
    return str(value)


def gs_add(left, right):
    """GlowScript 코드의 \`+\`: 파이썬에서 되는 덧셈은 그대로 하고, 문자열과 다른 값을 더해 TypeError가 나면
    GlowScript처럼 글자로 이어 붙인다. 예: 'ab' + ['c', 'd'] → 'ab[c, d]'"""
    try:
        return left + right
    except TypeError:
        if isinstance(left, str) or isinstance(right, str):
            return _js_str(left) + _js_str(right)
        raise


def make_sleep_dispatch(wait):
    """가려진 이름의 실제 호출 대상을 보존하고, 표준 대기만 화면·이벤트 처리기에 연결한다."""
    builtin_sleep = time.sleep

    async def standard_sleep(seconds, /):
        if not isinstance(seconds, float):
            seconds = operator.index(seconds)
        if math.isnan(seconds):
            raise ValueError("Invalid value NaN (not a number)")
        if not math.isfinite(seconds) or seconds >= 2**63 / 1e9:
            raise OverflowError("timestamp out of range for platform time_t")
        if seconds < 0:
            raise ValueError("sleep length must be non-negative")
        # 브라우저 타이머가 일찍 깨어나도 요청한 시간 전에는 학생 코드로 돌아가지 않는다.
        deadline = time.monotonic() + seconds
        await wait(seconds)
        while (remaining := deadline - time.monotonic()) > 0:
            await wait(remaining)

    def dispatch(function):
        return standard_sleep if function is builtin_sleep else function

    return dispatch


# async def로 바꾸면 파이썬 규약이 깨지는 특수 메서드 — 대기 함수를 넣으면 경고만 낸다
SYNC_ONLY_DUNDERS = frozenset({
    '__str__', '__repr__', '__format__', '__eq__', '__ne__', '__lt__', '__le__', '__gt__', '__ge__',
    '__len__', '__bool__', '__hash__', '__iter__', '__next__', '__getitem__', '__setitem__', '__delitem__',
    '__contains__', '__enter__', '__exit__', '__del__', '__getattr__', '__setattr__', '__index__',
    '__int__', '__float__', '__add__', '__sub__', '__mul__', '__truediv__', '__neg__', '__call__',
})


# === 스코프와 바인딩 ===
class _Binding:
    __slots__ = ('kind', 'node', 'value', 'target')

    def __init__(self, kind, node=None, value=None, target=None):
        # kind: def · class · lambda · param · assign · import · vpmodule · vpname
        self.kind = kind
        self.node = node        # def/class/lambda 노드, vpname이면 원래 이름(str)
        self.value = value      # assign이면 대입된 값 노드
        self.target = target


class _Scope:
    __slots__ = ('kind', 'node', 'parent', 'bindings', 'globals', 'nonlocals', 'star_vpython', 'children')

    def __init__(self, kind, node, parent):
        self.kind = kind            # module · function · class · lambda
        self.node = node
        self.parent = parent
        self.bindings = {}          # name → [_Binding, ...]
        self.globals = set()
        self.nonlocals = set()
        self.star_vpython = False   # from vpython import * 가 있는 스코프
        self.children = []

    def bind(self, name, binding):
        self.bindings.setdefault(name, []).append(binding)


def _target_names(target):
    """대입 대상에서 이름들을 (이름, 값 위치) 없이 평탄하게 뽑는다."""
    if isinstance(target, ast.Name):
        return [target.id]
    if isinstance(target, (ast.Tuple, ast.List)):
        names = []
        for elt in target.elts:
            names.extend(_target_names(elt))
        return names
    if isinstance(target, ast.Starred):
        return _target_names(target.value)
    return []


class _ScopeBuilder(ast.NodeVisitor):
    """AST를 한 번 돌며 스코프 트리와 바인딩을 만든다."""

    def __init__(self):
        self.module = None
        self.scope = None
        self.scope_of = {}     # id(노드) → 그 노드가 만드는 _Scope
        self.enclosing = {}    # id(노드) → 노드가 놓인 _Scope

    def visit_Module(self, node):
        self.module = _Scope('module', node, None)
        self.scope = self.module
        self.scope_of[id(node)] = self.module
        self.generic_visit(node)

    def _enter(self, kind, node):
        scope = _Scope(kind, node, self.scope)
        self.scope.children.append(scope)
        self.scope_of[id(node)] = scope
        self.enclosing[id(node)] = self.scope
        return scope

    def _visit_function(self, node):
        self.scope.bind(node.name, _Binding('def', node))
        # 데코레이터·기본 인수·반환 주석은 바깥 스코프에서 평가된다
        for dec in node.decorator_list:
            self.visit(dec)
        for default in list(node.args.defaults) + [d for d in node.args.kw_defaults if d is not None]:
            self.visit(default)
        if node.returns is not None:
            self.visit(node.returns)
        inner = self._enter('function', node)
        saved, self.scope = self.scope, inner
        args = node.args
        for arg in list(args.posonlyargs) + list(args.args) + list(args.kwonlyargs):
            inner.bind(arg.arg, _Binding('param', arg))
        if args.vararg:
            inner.bind(args.vararg.arg, _Binding('param', args.vararg))
        if args.kwarg:
            inner.bind(args.kwarg.arg, _Binding('param', args.kwarg))
        for stmt in node.body:
            self.visit(stmt)
        self.scope = saved

    visit_FunctionDef = _visit_function
    visit_AsyncFunctionDef = _visit_function

    def visit_Lambda(self, node):
        for default in list(node.args.defaults) + [d for d in node.args.kw_defaults if d is not None]:
            self.visit(default)
        inner = self._enter('lambda', node)
        saved, self.scope = self.scope, inner
        args = node.args
        for arg in list(args.posonlyargs) + list(args.args) + list(args.kwonlyargs):
            inner.bind(arg.arg, _Binding('param', arg))
        if args.vararg:
            inner.bind(args.vararg.arg, _Binding('param', args.vararg))
        if args.kwarg:
            inner.bind(args.kwarg.arg, _Binding('param', args.kwarg))
        self.visit(node.body)
        self.scope = saved

    def visit_ClassDef(self, node):
        self.scope.bind(node.name, _Binding('class', node))
        for dec in node.decorator_list:
            self.visit(dec)
        for base in node.bases:
            self.visit(base)
        for kw in node.keywords:
            self.visit(kw)
        inner = self._enter('class', node)
        saved, self.scope = self.scope, inner
        for stmt in node.body:
            self.visit(stmt)
        self.scope = saved

    def _bind_assign_targets(self, targets, value):
        for target in targets:
            if isinstance(target, ast.Name):
                self.scope.bind(target.id, _Binding('assign', value=value, target=target))
            elif isinstance(target, (ast.Tuple, ast.List)):
                elts = target.elts
                # p1, p2 = Player(), Player() → 짝을 맞춰 값 노드를 기록한다
                if isinstance(value, (ast.Tuple, ast.List)) and len(value.elts) == len(elts) \\
                        and not any(isinstance(e, ast.Starred) for e in elts):
                    for elt, val in zip(elts, value.elts):
                        self._bind_assign_targets([elt], val)
                else:
                    for name in _target_names(target):
                        self.scope.bind(name, _Binding('assign', value=None))
            elif isinstance(target, ast.Starred):
                for name in _target_names(target):
                    self.scope.bind(name, _Binding('assign', value=None))
            # 속성·첨자 대상은 이름을 바인딩하지 않는다

    def visit_Assign(self, node):
        self.visit(node.value)
        self._bind_assign_targets(node.targets, node.value)
        for target in node.targets:
            self.visit(target)

    def visit_AnnAssign(self, node):
        if node.value is not None:
            self.visit(node.value)
            self._bind_assign_targets([node.target], node.value)
        self.visit(node.target)
        self.visit(node.annotation)

    def visit_AugAssign(self, node):
        self.visit(node.value)
        self._bind_assign_targets([node.target], None)
        self.visit(node.target)

    def visit_NamedExpr(self, node):
        self.visit(node.value)
        self.scope.bind(node.target.id, _Binding('assign', value=node.value))

    def _bind_loop_target(self, target):
        for name in _target_names(target):
            self.scope.bind(name, _Binding('assign', value=None))

    def visit_For(self, node):
        self._bind_loop_target(node.target)
        self.generic_visit(node)

    visit_AsyncFor = visit_For

    def visit_comprehension(self, node):
        # 컴프리헨션 변수는 가까운 스코프의 바인딩으로 본다 (근사)
        self._bind_loop_target(node.target)
        self.generic_visit(node)

    def visit_With(self, node):
        for item in node.items:
            if item.optional_vars is not None:
                self._bind_loop_target(item.optional_vars)
        self.generic_visit(node)

    visit_AsyncWith = visit_With

    def visit_ExceptHandler(self, node):
        if node.name:
            self.scope.bind(node.name, _Binding('assign', value=None))
        self.generic_visit(node)

    def visit_MatchAs(self, node):
        if node.name:
            self.scope.bind(node.name, _Binding('assign', value=None))
        self.generic_visit(node)

    def visit_MatchStar(self, node):
        if node.name:
            self.scope.bind(node.name, _Binding('assign', value=None))

    def visit_MatchMapping(self, node):
        if node.rest:
            self.scope.bind(node.rest, _Binding('assign', value=None))
        self.generic_visit(node)

    def visit_Import(self, node):
        for alias in node.names:
            bound = alias.asname or alias.name.split('.')[0]
            if alias.name == 'time':
                self.scope.bind(bound, _Binding('timemodule'))
            elif alias.name in VPYTHON_MODULES:
                self.scope.bind(bound, _Binding('vpmodule'))
            else:
                self.scope.bind(bound, _Binding('import'))

    def visit_ImportFrom(self, node):
        if node.module in VPYTHON_MODULES:
            for alias in node.names:
                if alias.name == '*':
                    self.scope.star_vpython = True
                else:
                    self.scope.bind(alias.asname or alias.name, _Binding('vpname', node=alias.name))
        else:
            for alias in node.names:
                if not node.level and node.module == 'time' and alias.name == 'sleep':
                    self.scope.bind(alias.asname or alias.name, _Binding('timesleep'))
                elif alias.name != '*':
                    self.scope.bind(alias.asname or alias.name, _Binding('import'))

    def visit_Global(self, node):
        self.scope.globals.update(node.names)

    def visit_Nonlocal(self, node):
        self.scope.nonlocals.update(node.names)


# === 분석 ===
class _Analysis:
    def __init__(self, tree):
        builder = _ScopeBuilder()
        builder.visit(tree)
        self.module_scope = builder.module
        self.scope_of = builder.scope_of
        self.functions = []            # 모든 def 노드 (등장 순)
        self.func_scope = {}           # id(def) → _Scope (그 def 본문 스코프)
        self.class_of_method = {}      # id(def) → ClassDef (메서드일 때)
        self.async_nodes = set()       # async def로 바꿀 def의 id
        self.sync_only = set()         # 바꿀 수 없는 def의 id (생성기·__init__)
        self.async_method_names = set()
        self.warnings = []
        self._visiting = set()
        self._collect(self.module_scope)

    def _collect(self, scope):
        for child in scope.children:
            if child.kind == 'function':
                node = child.node
                self.functions.append(node)
                self.func_scope[id(node)] = child
                if scope.kind == 'class':
                    self.class_of_method[id(node)] = scope.node
                if isinstance(node, ast.AsyncFunctionDef):
                    self.async_nodes.add(id(node))
            self._collect(child)

    # --- 이름 풀이 ---
    def resolve(self, scope, name):
        """스코프 사슬에서 이름의 바인딩 목록과 그 스코프를 찾는다. 없으면 (None, None)."""
        current = scope
        first = True
        while current is not None:
            if name in current.globals and current is not self.module_scope:
                # global 선언 — 모듈 전역만 본다 (모듈 수준의 global 선언은 아무 뜻이 없다)
                module = self.module_scope
                if name in module.bindings:
                    return module.bindings[name], module
                return None, None
            if current.kind == 'class' and not first:
                current = current.parent
                continue
            if name in current.bindings and name not in current.nonlocals:
                return current.bindings[name], current
            current = current.parent
            first = False
        return None, None

    def star_imports_vpython(self, scope):
        current = scope
        while current is not None:
            if current.star_vpython:
                return True
            current = current.parent
        return False

    def _class_binding(self, scope, name):
        bindings, _ = self.resolve(scope, name)
        if bindings and len(bindings) == 1 and bindings[0].kind == 'class':
            return bindings[0].node
        return None

    def _find_method(self, class_node, method_name, seen=None):
        """클래스(와 사용자 기반 클래스)에서 메서드 def를 찾는다."""
        seen = seen or set()
        if id(class_node) in seen:
            return None
        seen.add(id(class_node))
        for stmt in class_node.body:
            if isinstance(stmt, _FUNC_NODES) and stmt.name == method_name:
                return stmt
        class_scope = self.scope_of.get(id(class_node))
        outer = class_scope.parent if class_scope else self.module_scope
        for base in class_node.bases:
            if isinstance(base, ast.Name):
                base_node = self._class_binding(outer, base.id)
                if base_node is not None:
                    found = self._find_method(base_node, method_name, seen)
                    if found is not None:
                        return found
        return None

    def _func_kind(self, node):
        if id(node) in self.async_nodes and id(node) not in self.sync_only:
            return CERTAIN_ASYNC
        return CERTAIN_SYNC

    def _lambda_kind(self, node):
        """람다는 async가 될 수 없다. 본문에 대기 호출이 있으면 코루틴을 돌려줄 수 있으므로 미확정."""
        if id(node) in self._visiting:
            return UNCERTAIN  # f = lambda: f() 같은 자기 참조
        self._visiting.add(id(node))
        try:
            for call in _iter_scope_calls(node):
                if self.classify_call(call, self.scope_of[id(node)]) != CERTAIN_SYNC:
                    return UNCERTAIN
            return CERTAIN_SYNC
        finally:
            self._visiting.discard(id(node))

    def _name_kind(self, scope, name, depth=0):
        """이름으로 부르는 호출의 분류"""
        if depth > 8:
            return UNCERTAIN
        bindings, _ = self.resolve(scope, name)
        if not bindings:
            # 바인딩이 없으면 API 전역(또는 from vpython import *)에서 온 이름이다
            return CERTAIN_ASYNC if name in BLOCKING_NAMES else CERTAIN_SYNC
        if len(bindings) > 1:
            kinds = {b.kind for b in bindings}
            if kinds == {'def'}:
                func_kinds = {self._func_kind(b.node) for b in bindings}
                return func_kinds.pop() if len(func_kinds) == 1 else UNCERTAIN
            return UNCERTAIN
        b = bindings[0]
        if b.kind == 'def':
            return self._func_kind(b.node)
        if b.kind == 'class':
            return CERTAIN_SYNC
        if b.kind == 'lambda':
            return self._lambda_kind(b.node)
        if b.kind == 'vpname':
            return CERTAIN_ASYNC if b.node in BLOCKING_NAMES else CERTAIN_SYNC
        if b.kind in ('import', 'vpmodule'):
            return CERTAIN_SYNC
        if b.kind == 'assign' and isinstance(b.value, ast.Lambda):
            return self._lambda_kind(b.value)
        if b.kind == 'assign' and isinstance(b.value, ast.Call) and isinstance(b.value.func, ast.Name) \\
                and self._class_binding(scope, b.value.func.id) is not None:
            return CERTAIN_SYNC  # 인스턴스를 바로 부르면 __call__ — 대기와 무관
        if b.kind == 'assign' and isinstance(b.value, ast.Name):
            return self._name_kind(scope, b.value.id, depth + 1)  # vec = vector, f = move
        if b.kind == 'assign' and isinstance(b.value, ast.Attribute) and isinstance(b.value.value, ast.Name):
            mod, _ = self.resolve(scope, b.value.value.id)
            if mod and len(mod) == 1 and mod[0].kind == 'import':
                return CERTAIN_SYNC  # choice = random.choice
        return UNCERTAIN  # 매개변수·대입·반복 변수 등

    def _receiver_class(self, scope, receiver):
        """수신자 이름이 어느 사용자 클래스의 인스턴스인지 확정할 수 있으면 ClassDef"""
        if not isinstance(receiver, ast.Name):
            return None
        if receiver.id in ('self', 'cls'):
            s = scope
            while s is not None and s.kind != 'function':
                s = s.parent
            if s is not None:
                return self.class_of_method.get(id(s.node))
            return None
        bindings, _ = self.resolve(scope, receiver.id)
        if not bindings or len(bindings) != 1:
            return None
        b = bindings[0]
        if b.kind == 'assign' and isinstance(b.value, ast.Call) and isinstance(b.value.func, ast.Name):
            return self._class_binding(scope, b.value.func.id)
        return None

    def _is_scene(self, scope, node):
        if isinstance(node, ast.Name):
            if node.id == 'scene':
                bindings, _ = self.resolve(scope, 'scene')
                if not bindings:
                    return True
                return len(bindings) == 1 and bindings[0].kind == 'vpname' and bindings[0].node == 'scene'
            bindings, _ = self.resolve(scope, node.id)
            if bindings and len(bindings) == 1:
                b = bindings[0]
                if b.kind == 'vpname':
                    return b.node == 'scene'
                if b.kind == 'assign' and b.value is not None:
                    return self._is_scene(scope, b.value)
            return False
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.attr == 'scene':
            bindings, _ = self.resolve(scope, node.value.id)
            return bool(bindings) and len(bindings) == 1 and bindings[0].kind == 'vpmodule'
        return False

    def may_be_standard_sleep(self, func, scope, depth=0):
        if depth > 8:
            return False
        if isinstance(func, ast.Attribute) and func.attr == 'sleep' and isinstance(func.value, ast.Name):
            bindings, _ = self.resolve(scope, func.value.id)
            return any(b.kind == 'timemodule' for b in bindings or ())
        if isinstance(func, ast.Name):
            bindings, owner = self.resolve(scope, func.id)
            return any(b.kind == 'timesleep' or
                       (b.kind == 'assign' and self.may_be_standard_sleep(b.value, owner, depth + 1))
                       for b in bindings or ())
        return False

    def classify_call(self, call, scope):
        """Call 노드를 확정 대기·확정 동기·미확정으로 나눈다."""
        func = call.func
        if self.may_be_standard_sleep(func, scope):
            return UNCERTAIN  # 실제로 호출할 때 같은 이름의 사용자 함수를 구분한다.
        if isinstance(func, ast.Name):
            return self._name_kind(scope, func.id)
        if isinstance(func, ast.Attribute):
            attr = func.attr
            receiver = func.value
            if attr in SCENE_BLOCKING_ATTRS and self._is_scene(scope, receiver):
                return CERTAIN_ASYNC
            if isinstance(receiver, ast.Name):
                bindings, _ = self.resolve(scope, receiver.id)
                if bindings and len(bindings) == 1 and bindings[0].kind == 'vpmodule':
                    return CERTAIN_ASYNC if attr in BLOCKING_NAMES else CERTAIN_SYNC
                if bindings and len(bindings) == 1 and bindings[0].kind == 'import':
                    return CERTAIN_SYNC  # math.sqrt(), random.choice()
            class_node = self._receiver_class(scope, receiver)
            if class_node is not None:
                method = self._find_method(class_node, attr)
                if method is not None:
                    kind = self._func_kind(method)
                    if kind == CERTAIN_SYNC and attr in self.async_method_names:
                        return UNCERTAIN  # 자식 클래스가 대기 메서드로 재정의했을 수 있다
                    return kind
            if attr in self.async_method_names or attr in SCENE_BLOCKING_ATTRS:
                return UNCERTAIN
            return CERTAIN_SYNC
        # 첨자·호출 결과·람다식 등을 바로 부르는 경우
        return UNCERTAIN

    # --- 고정점 ---
    def mark_async(self):
        changed = True
        while changed:
            changed = False
            for node in self.functions:
                if id(node) in self.async_nodes or id(node) in self.sync_only:
                    continue
                scope = self.func_scope[id(node)]
                needs = any(self.classify_call(c, scope) != CERTAIN_SYNC for c in _iter_scope_calls(node))
                if not needs:
                    continue
                if _contains_yield(node):
                    self.sync_only.add(id(node))
                    self.warnings.append(
                        f"{node.lineno}번 줄: yield가 있는 함수 {node.name}() 안에서는 rate()·sleep() 같은 대기 함수를 쓸 수 없습니다.")
                    continue
                if node.name == '__init__' and id(node) in self.class_of_method:
                    self.sync_only.add(id(node))
                    self.warnings.append(
                        f"{node.lineno}번 줄: __init__ 안에서는 rate()·sleep() 같은 대기 함수를 쓸 수 없습니다. 별도 메서드로 옮기세요.")
                    continue
                if id(node) in self.class_of_method and (node.name in SYNC_ONLY_DUNDERS or _is_property(node)):
                    self.sync_only.add(id(node))
                    self.warnings.append(
                        f"{node.lineno}번 줄: {node.name}() 같은 특수 메서드·property 안에서는 rate()·sleep() 같은 대기 함수를 쓸 수 없습니다.")
                    continue
                self.async_nodes.add(id(node))
                if id(node) in self.class_of_method:
                    self.async_method_names.add(node.name)
                changed = True
        # 학생이 직접 쓴 async def 메서드 이름도 미확정 판단에 포함
        for node in self.functions:
            if id(node) in self.async_nodes and id(node) in self.class_of_method:
                self.async_method_names.add(node.name)

    def is_async_def(self, node):
        return id(node) in self.async_nodes and id(node) not in self.sync_only

    def register_replacement(self, old, new):
        """변환기가 def를 async def 노드로 바꿀 때 분석 결과를 새 노드에도 잇는다."""
        self.async_nodes.add(id(new))
        if id(old) in self.func_scope:
            self.func_scope[id(new)] = self.func_scope[id(old)]
            self.scope_of[id(new)] = self.scope_of[id(old)]
        if id(old) in self.class_of_method:
            self.class_of_method[id(new)] = self.class_of_method[id(old)]


def _is_property(func):
    """@property·@x.setter·@x.getter·@x.deleter가 붙은 메서드"""
    for dec in func.decorator_list:
        if isinstance(dec, ast.Name) and dec.id == 'property':
            return True
        if isinstance(dec, ast.Attribute) and dec.attr in ('setter', 'getter', 'deleter'):
            return True
    return False


def _contains_yield(func):
    for child in _iter_scope(func):
        if isinstance(child, (ast.Yield, ast.YieldFrom)):
            return True
    return False


def _iter_scope(node):
    """노드 아래를 순회하되 중첩된 함수·람다·클래스 안으로는 들어가지 않는다.
    데코레이터·기본 인수는 바깥 스코프에 속하므로 중첩 def의 그 부분은 포함한다."""
    stack = list(ast.iter_child_nodes(node))
    while stack:
        child = stack.pop()
        yield child
        if isinstance(child, _FUNC_NODES):
            stack.extend(child.decorator_list)
            stack.extend(child.args.defaults)
            stack.extend(d for d in child.args.kw_defaults if d is not None)
            continue
        if isinstance(child, ast.Lambda):
            stack.extend(child.args.defaults)
            stack.extend(d for d in child.args.kw_defaults if d is not None)
            continue
        if isinstance(child, ast.ClassDef):
            stack.extend(child.decorator_list)
            stack.extend(child.bases)
            stack.extend(child.keywords)
            continue
        stack.extend(ast.iter_child_nodes(child))


def _iter_scope_calls(node):
    for child in _iter_scope(node):
        if isinstance(child, ast.Call):
            yield child


# === 변환 ===
class _Transformer(ast.NodeTransformer):
    """async def 전환과 await 삽입. 호출의 분류는 그 호출이 놓인 스코프에서 한다."""

    def __init__(self, analysis):
        self.analysis = analysis
        self.scope = analysis.module_scope
        # (awaitable, 문맥 이름) — 모듈·async 함수는 await 가능
        self.context = [(True, 'module')]
        self.genexp_depth = 0
        self.already_awaited = set()

    def _enter_scope(self, node):
        return self.analysis.scope_of[id(node)]

    def _visit_outer_parts(self, node):
        node.decorator_list = [self.visit(d) for d in node.decorator_list]
        node.args.defaults = [self.visit(d) for d in node.args.defaults]
        node.args.kw_defaults = [self.visit(d) if d is not None else None for d in node.args.kw_defaults]
        if getattr(node, 'returns', None) is not None:
            node.returns = self.visit(node.returns)

    def _visit_body(self, node, awaitable, label):
        saved_scope, self.scope = self.scope, self._enter_scope(node)
        self.context.append((awaitable, label))
        node.body = [self.visit(stmt) for stmt in node.body]
        self.context.pop()
        self.scope = saved_scope

    def visit_FunctionDef(self, node):
        self._visit_outer_parts(node)
        make_async = self.analysis.is_async_def(node)
        self._visit_body(node, make_async, 'async' if make_async else 'sync')
        if not make_async:
            return node
        new = ast.AsyncFunctionDef(
            name=node.name, args=node.args, body=node.body, decorator_list=node.decorator_list,
            returns=node.returns, type_comment=getattr(node, 'type_comment', None),
        )
        if hasattr(node, 'type_params'):
            new.type_params = node.type_params
        # 클래스 본문에서 바뀐 메서드 노드를 뒤에 오는 호출의 분류(_find_method)가 다시 찾을 수 있게 등록
        self.analysis.register_replacement(node, new)
        return ast.copy_location(new, node)

    def visit_AsyncFunctionDef(self, node):
        self._visit_outer_parts(node)
        self._visit_body(node, True, 'async')
        return node

    def visit_Lambda(self, node):
        node.args.defaults = [self.visit(d) for d in node.args.defaults]
        node.args.kw_defaults = [self.visit(d) if d is not None else None for d in node.args.kw_defaults]
        saved_scope, self.scope = self.scope, self._enter_scope(node)
        self.context.append((False, 'lambda'))
        node.body = self.visit(node.body)
        self.context.pop()
        self.scope = saved_scope
        return node

    def visit_ClassDef(self, node):
        node.decorator_list = [self.visit(d) for d in node.decorator_list]
        node.bases = [self.visit(b) for b in node.bases]
        node.keywords = [self.visit(k) for k in node.keywords]
        self._visit_body(node, False, 'class')
        return node

    def visit_GeneratorExp(self, node):
        self.genexp_depth += 1
        self.generic_visit(node)
        self.genexp_depth -= 1
        return node

    def visit_Await(self, node):
        if isinstance(node.value, ast.Call):
            self.already_awaited.add(id(node.value))
        self.generic_visit(node)
        return node

    def visit_Call(self, node):
        self.generic_visit(node)
        kind = self.analysis.classify_call(node, self.scope)
        if self.analysis.may_be_standard_sleep(node.func, self.scope):
            helper = ast.Attribute(value=ast.Name(id=RUNTIME_NAME, ctx=ast.Load()),
                                   attr='sleep_dispatch', ctx=ast.Load())
            node.func = ast.copy_location(ast.Call(func=helper, args=[node.func], keywords=[]), node.func)
        if id(node) in self.already_awaited:
            return node
        if kind == CERTAIN_SYNC:
            return node
        awaitable, label = self.context[-1]
        maybe = '' if kind == CERTAIN_ASYNC else ' (대기 함수를 부를 수 있는 호출)'
        if self.genexp_depth:
            self.analysis.warnings.append(
                f"{node.lineno}번 줄: 제너레이터식 안에서는 {_label(node)}(){maybe}을 기다릴 수 없습니다. for 문이나 리스트 컴프리헨션으로 바꾸세요.")
            return node
        if not awaitable:
            if label == 'lambda':
                self.analysis.warnings.append(
                    f"{node.lineno}번 줄: lambda 안의 {_label(node)}(){maybe}은 기다릴 수 없습니다. def로 바꾸세요.")
            elif label == 'class':
                self.analysis.warnings.append(
                    f"{node.lineno}번 줄: 클래스 본문에서는 {_label(node)}(){maybe}을 기다릴 수 없습니다. 메서드 안으로 옮기세요.")
            # sync(생성기·__init__·특수 메서드)는 mark_async에서 이미 경고했다
            return node
        if kind == CERTAIN_ASYNC:
            return ast.copy_location(ast.Await(value=node), node)
        helper = ast.Attribute(value=ast.Name(id=RUNTIME_NAME, ctx=ast.Load()), attr='maybe_await', ctx=ast.Load())
        wrapped = ast.Call(func=helper, args=[node], keywords=[])
        return ast.copy_location(ast.Await(value=wrapped), node)


def _label(call):
    try:
        return ast.unparse(call.func)
    except Exception:
        return '대기 함수'


# === GlowScript(Web VPython) 코드 호환 ===
# glowscript.org의 컴파일러(RapydScript)는 CPython이 문법 오류로 막는 몇 가지 쓰기를 받아들인다.
# 학생 작품이 glowscript.org에서처럼 돌도록, 파싱 전에 아래 경우만 같은 뜻의 파이썬으로 고친다.
# 줄 수는 바꾸지 않으므로 오류·경고의 줄 번호는 학생이 쓴 줄 그대로다. 고친 곳은 경고로 알린다.
# 그 밖의 문법 오류는 고치지 않고 그대로 올린다(glowscript.org에서도 오류인 코드다).

# 첫 줄의 버전 표식: "Web VPython 3.2", "GlowScript 3.2 VPython", "GlowScript 2.9 VPython" 등
_GLOWSCRIPT_HEADER = re.compile(
    r'^[ \\t]*(?:Web[ \\t]*VPython(?:[ \\t]+\\d+(?:\\.\\d+)*)?|GlowScript[ \\t]+\\d+(?:\\.\\d+)*(?:[ \\t]+(?:VPython|RapydScript))?)[ \\t]*(?:#.*)?$',
    re.IGNORECASE)
_MAX_REPAIRS = 200


def strip_glowscript_header(source):
    """첫 번째 내용 줄이 GlowScript 버전 표식이면 빈 줄로 바꾼다. (새 코드, 표식이 있었는지)"""
    lines = source.replace('\\r\\n', '\\n').replace('\\r', '\\n').split('\\n')
    for i, line in enumerate(lines):
        if not line.strip():
            continue
        if _GLOWSCRIPT_HEADER.match(line):
            lines[i] = ''
            return '\\n'.join(lines), True
        break
    return source, False


def _line_starts(source):
    starts = [0]
    for i, ch in enumerate(source):
        if ch == '\\n':
            starts.append(i + 1)
    return starts


def _safe_tokens(source):
    """앞에서부터 읽을 수 있는 데까지의 토큰. 뒤쪽에 문법 오류가 있어도 그 앞 토큰은 돌려준다."""
    tokens = []
    try:
        for tok in tokenize.generate_tokens(io.StringIO(source).readline):
            tokens.append(tok)
    except (tokenize.TokenError, IndentationError, SyntaxError):
        pass
    return tokens


_SKIP_TOKENS = (tokenize.NL, tokenize.NEWLINE, tokenize.COMMENT, tokenize.INDENT, tokenize.DEDENT)


def _enclosing_call(source, tokens, position):
    """position(절대 위치)을 품은 가장 안쪽 호출 괄호. (여는 토큰 번호, 닫는 토큰 번호) 또는 None"""
    starts = _line_starts(source)
    absolute = lambda pos: starts[pos[0] - 1] + pos[1]
    stack = []
    target = None
    for i, tok in enumerate(tokens):
        if absolute(tok.start) >= position and target is None:
            target = stack[-1] if stack else None
            if target is None:
                return None
        if tok.type == tokenize.OP and tok.string in '([{':
            stack.append(i)
        elif tok.type == tokenize.OP and tok.string in ')]}':
            if not stack:
                return None
            opened = stack.pop()
            if target is not None and opened == target:
                if tokens[opened].string != '(':
                    return None
                prev = tokens[opened - 1] if opened else None
                is_call = prev is not None and (prev.type == tokenize.NAME and prev.string not in _KEYWORDS_BEFORE_PAREN
                                                or prev.string in (')', ']') or prev.type == tokenize.STRING)
                return (opened, i) if is_call else None
    return None


_KEYWORDS_BEFORE_PAREN = frozenset({'if', 'elif', 'while', 'for', 'in', 'not', 'and', 'or', 'return', 'yield',
                                    'assert', 'del', 'lambda', 'await', 'is', 'else', 'with', 'from', 'import'})


def _split_args(tokens, opened, closed):
    """호출 괄호 안의 인자를 최상위 쉼표로 나눈다. 인자마다 (첫 토큰 번호, 끝 토큰 번호)"""
    args, depth, first = [], 0, None
    for i in range(opened + 1, closed):
        tok = tokens[i]
        if tok.type == tokenize.OP and tok.string in '([{':
            depth += 1
        elif tok.type == tokenize.OP and tok.string in ')]}':
            depth -= 1
        if depth == 0 and tok.type == tokenize.OP and tok.string == ',':
            if first is not None:
                args.append((first, last))
            first = None
            continue
        if tok.type in _SKIP_TOKENS:
            continue
        if first is None:
            first = i
        last = i
    if first is not None:
        args.append((first, last))
    return args


def _is_keyword_arg(tokens, arg):
    first, last = arg
    return (last > first and tokens[first].type == tokenize.NAME
            and tokens[first + 1].type == tokenize.OP and tokens[first + 1].string == '=')


def _repair_positional_after_keyword(source, error):
    """f(a=1, [x, y]) → f([x, y], a=1). RapydScript는 위치 인자를 순서대로, 이름 인자를 따로 모아 넘긴다."""
    if error.msg != 'positional argument follows keyword argument' or not error.lineno:
        return None
    starts = _line_starts(source)
    position = starts[error.lineno - 1] + max(0, (error.offset or 1) - 1)
    tokens = _safe_tokens(source)
    call = _enclosing_call(source, tokens, position)
    if call is None:
        return None
    opened, closed = call
    args = _split_args(tokens, opened, closed)
    absolute = lambda pos: starts[pos[0] - 1] + pos[1]
    text = lambda arg: source[absolute(tokens[arg[0]].start):absolute(tokens[arg[1]].end)]
    named = [a for a in args if _is_keyword_arg(tokens, a) or tokens[a[0]].string == '**']
    plain = [a for a in args if a not in named]
    inner_start, inner_end = absolute(tokens[opened].end), absolute(tokens[closed].start)
    rebuilt = ', '.join(text(a) for a in plain + named)
    missing = source.count('\\n', inner_start, inner_end) - rebuilt.count('\\n')
    rebuilt += '\\n' * max(0, missing)
    line = tokens[opened].start[0]
    return (source[:inner_start] + rebuilt + source[inner_end:],
            f"{line}번 줄: 이름을 붙인 인자(이름=값) 뒤에 값만 쓴 인자가 있습니다. "
            "GlowScript처럼 값만 쓴 인자를 앞으로 옮겨 실행합니다. 파이썬에서는 값만 쓴 인자를 먼저 씁니다.")


def _repair_bare_global(source, error):
    """이름 없이 쓴 global / nonlocal 한 줄 — RapydScript는 건너뛴다."""
    if not error.lineno or not error.msg.startswith('invalid syntax'):
        return None
    lines = source.split('\\n')
    line = lines[error.lineno - 1] if error.lineno <= len(lines) else ''
    code = line.split('#', 1)[0]
    if code.strip() not in ('global', 'nonlocal'):
        return None
    indent = line[:len(line) - len(line.lstrip())]
    lines[error.lineno - 1] = indent + 'pass'
    return ('\\n'.join(lines),
            f"{error.lineno}번 줄: 이름 없이 쓴 {code.strip()}은 GlowScript처럼 건너뜁니다. 바꿀 전역 변수 이름을 함께 쓰세요.")


_CONDITION_ASSIGN = re.compile(r'^(?P<indent>[ \\t]*)(?P<kw>if|elif)(?P<sp>[ \\t]+)(?P<target>[^=#\\n]+?)[ \\t]*=(?!=)[ \\t]*(?P<value>[^#\\n]+?)[ \\t]*:(?P<rest>[ \\t]*(?:#.*)?)$')


def _repair_condition_assignment(source, error):
    """\`if obj.color = vec(1,1,1):\` — RapydScript는 조건 안의 =를 대입으로 읽고(대입한 값이 참인지 본다) 그대로 실행한다."""
    if not error.lineno or "instead of '='" not in error.msg:
        return None
    lines = source.split('\\n')
    match = _CONDITION_ASSIGN.match(lines[error.lineno - 1]) if error.lineno <= len(lines) else None
    if not match:
        return None
    try:
        target = ast.parse(match['target'].strip(), mode='eval').body
        ast.parse(match['value'].strip(), mode='eval')
    except SyntaxError:
        return None
    value = f"({match['value'].strip()})"
    if isinstance(target, ast.Name):
        assigned = f"({target.id} := {value})"
    elif isinstance(target, ast.Attribute):
        assigned = f"{RUNTIME_NAME}.assign_attr({ast.unparse(target.value)}, {target.attr!r}, {value})"
    elif isinstance(target, ast.Subscript):
        assigned = f"{RUNTIME_NAME}.assign_item({ast.unparse(target.value)}, {ast.unparse(target.slice)}, {value})"
    else:
        return None
    lines[error.lineno - 1] = (f"{match['indent']}{match['kw']}{match['sp']}{RUNTIME_NAME}.js_truthy({assigned}):{match['rest']}")
    return ('\\n'.join(lines),
            f"{error.lineno}번 줄: 조건에 =를 하나만 썼습니다. 비교하려면 ==를 씁니다. "
            "GlowScript는 이 값을 대입한 뒤 조건을 참으로 보고 실행했으므로 같은 결과가 나오도록 그대로 실행합니다.")


def _repair_chained_keyword(source, error):
    """f(color=color = vec(...)) — RapydScript는 color에 값을 대입하고 그 값을 인자로 넘긴다."""
    if not error.lineno or not error.msg.startswith('invalid syntax'):
        return None
    starts = _line_starts(source)
    position = starts[error.lineno - 1] + max(0, (error.offset or 1) - 1)
    tokens = _safe_tokens(source)
    call = _enclosing_call(source, tokens, position)
    if call is None:
        return None
    absolute = lambda pos: starts[pos[0] - 1] + pos[1]
    for first, last in _split_args(tokens, *call):
        toks = tokens[first:last + 1]
        if (len(toks) >= 5 and toks[0].type == tokenize.NAME and toks[1].string == '='
                and toks[2].type == tokenize.NAME and toks[3].string == '='
                and absolute(toks[0].start) <= position <= absolute(toks[-1].end)):
            rest = source[absolute(toks[4].start):absolute(toks[-1].end)]
            fixed = f"{toks[0].string}=({toks[2].string} := {rest})"
            begin, end = absolute(toks[0].start), absolute(toks[-1].end)
            missing = source.count('\\n', begin, end) - fixed.count('\\n')
            return (source[:begin] + fixed + '\\n' * max(0, missing) + source[end:],
                    f"{error.lineno}번 줄: {toks[0].string}={toks[2].string} = 처럼 =를 두 번 썼습니다. "
                    f"GlowScript처럼 {toks[2].string}에 값을 넣고 그 값을 {toks[0].string}=로 넘깁니다.")
    return None


def _repair_odd_keyword(source, error):
    """RapydScript가 받아들이는 이상한 이름 인자 두 가지:
    - 괄호로 싼 이름 인자 f(a=1, (color=color.yellow)) → 보통 이름 인자 color=color.yellow
    - 이름 자리에 숫자 f(1=vector(...)) → GlowScript는 '1'이라는 쓸모없는 속성으로 두므로 그 인자를 뺀다"""
    if not error.lineno:
        return None
    starts = _line_starts(source)
    position = starts[error.lineno - 1] + max(0, (error.offset or 1) - 1)
    tokens = _safe_tokens(source)
    absolute = lambda pos: starts[pos[0] - 1] + pos[1]
    call = _enclosing_call(source, tokens, position)
    if call is None:
        # 오류 위치가 괄호 묶음 (k=v) 안이면, 그 괄호를 품은 호출을 찾는다
        stack = []
        for tok in tokens:
            if absolute(tok.start) >= position:
                break
            if tok.type == tokenize.OP and tok.string in '([{':
                stack.append(absolute(tok.start))
            elif tok.type == tokenize.OP and tok.string in ')]}' and stack:
                stack.pop()
        if stack:
            position = stack[-1]
            call = _enclosing_call(source, tokens, position)
    if call is None:
        return None
    args = _split_args(tokens, *call)
    for index, (first, last) in enumerate(args):
        toks = tokens[first:last + 1]
        begin, end = absolute(toks[0].start), absolute(toks[-1].end)
        if not (begin <= position <= end):
            continue
        if (len(toks) >= 5 and toks[0].string == '(' and toks[-1].string == ')' and toks[1].type == tokenize.NAME
                and toks[2].string == '='):
            inner = source[absolute(toks[1].start):absolute(toks[-2].end)]
            fixed = inner + '\\n' * max(0, source.count('\\n', begin, end) - inner.count('\\n'))
            return (source[:begin] + fixed + source[end:],
                    f"{error.lineno}번 줄: 이름 인자를 괄호로 쌌습니다({toks[1].string}=…). GlowScript처럼 보통 이름 인자로 읽습니다.")
        if len(toks) >= 3 and toks[0].type == tokenize.NUMBER and toks[1].string == '=':
            # 앞뒤 쉼표까지 지워 인자 하나를 뺀다(줄 수는 유지)
            if index + 1 < len(args):
                end = absolute(tokens[args[index + 1][0]].start)
            elif index > 0:
                begin = absolute(tokens[args[index - 1][1]].end)
            removed = source[begin:end]
            return (source[:begin] + '\\n' * removed.count('\\n') + source[end:],
                    f"{error.lineno}번 줄: 이름 자리에 숫자를 쓴 인자({toks[0].string}=…)는 GlowScript에서도 아무 일을 하지 않으므로 빼고 실행합니다.")
    return None


def _repair_operator_line(source, error):
    """줄 맨 앞의 | (예: '|+sphere(...)') — GlowScript는 앞 줄 표식과 이어 읽어 sphere(...)를 그대로 실행한다."""
    if not error.lineno or not error.msg.startswith('invalid syntax'):
        return None
    lines = source.split('\\n')
    line = lines[error.lineno - 1] if error.lineno <= len(lines) else ''
    match = re.match(r'^([ \\t]*)\\|[ \\t]*\\+?[ \\t]*(?=[A-Za-z_])', line)
    if not match:
        return None
    lines[error.lineno - 1] = match.group(1) + line[match.end():]
    return ('\\n'.join(lines), f"{error.lineno}번 줄: 줄 맨 앞의 |는 GlowScript처럼 무시하고 실행합니다.")


_SYNTAX_REPAIRS = (_repair_positional_after_keyword, _repair_bare_global, _repair_condition_assignment, _repair_chained_keyword,
                   _repair_odd_keyword, _repair_operator_line)


def _parse_tolerant(source, filename):
    """ast.parse가 실패하면 GlowScript가 받아들이는 경우만 고쳐 다시 시도한다. (트리, 경고 목록)"""
    warnings = []
    for _ in range(_MAX_REPAIRS):
        try:
            return ast.parse(source, filename=filename, type_comments=False), warnings
        except SyntaxError as error:
            for repair in _SYNTAX_REPAIRS:
                fixed = repair(source, error)
                if fixed is not None:
                    source, warning = fixed
                    warnings.append(warning)
                    break
            else:
                raise
    return ast.parse(source, filename=filename, type_comments=False), warnings


class _RepeatedKeywords(ast.NodeTransformer):
    """f(radius=1, radius=2) — RapydScript는 이름 인자를 객체 하나로 모으므로 마지막 값이 남는다."""

    def __init__(self, warnings):
        self.warnings = warnings

    def visit_Call(self, node):
        self.generic_visit(node)
        last = {}
        for i, kw in enumerate(node.keywords):
            if kw.arg is not None:
                last[kw.arg] = i
        if len(last) == sum(1 for kw in node.keywords if kw.arg is not None):
            return node
        repeated = sorted({kw.arg for i, kw in enumerate(node.keywords) if kw.arg is not None and last[kw.arg] != i})
        node.keywords = [kw for i, kw in enumerate(node.keywords) if kw.arg is None or last[kw.arg] == i]
        names = ', '.join(f'{name}=' for name in repeated)
        self.warnings.append(f"{node.lineno}번 줄: {names}를 두 번 이상 썼습니다. GlowScript처럼 마지막에 쓴 값을 씁니다.")
        return node


class _GlowScriptAdd(ast.NodeTransformer):
    """GlowScript 표식이 있는 코드에서 글자와 다른 값을 더하는 \`+\`(예: label.text + keysdown())를
    GlowScript(JavaScript)처럼 글자로 잇는다. 글자가 들어갈 수 있는 덧셈만 바꾸므로 숫자·벡터 계산은 그대로다."""
    TEXT_ATTRS = frozenset({'text', 'caption', 'title'})

    def _texty(self, node):
        return ((isinstance(node, ast.Constant) and isinstance(node.value, str)) or isinstance(node, ast.JoinedStr)
                or (isinstance(node, ast.Attribute) and node.attr in self.TEXT_ATTRS)
                or (isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == 'str'))

    def _call(self, left, right, like):
        call = ast.Call(func=ast.Attribute(value=ast.Name(id=RUNTIME_NAME, ctx=ast.Load()), attr='gs_add', ctx=ast.Load()),
                        args=[left, right], keywords=[])
        return ast.copy_location(call, like)

    def visit_BinOp(self, node):
        self.generic_visit(node)
        if isinstance(node.op, ast.Add) and (self._texty(node.left) or self._texty(node.right)):
            return self._call(node.left, node.right, node)
        return node

    def visit_AugAssign(self, node):
        self.generic_visit(node)
        if (isinstance(node.op, ast.Add) and isinstance(node.target, ast.Attribute) and node.target.attr in self.TEXT_ATTRS):
            load = ast.Attribute(value=node.target.value, attr=node.target.attr, ctx=ast.Load())
            return ast.copy_location(ast.Assign(targets=[node.target], value=self._call(load, node.value, node)), node)
        return node


def parse_student_code(source, filename='<student>'):
    """GlowScript 표식 줄을 지우고, GlowScript가 받아들이는 쓰기를 고쳐 파싱한다. (트리, 경고 목록)"""
    # 윈도에서 저장한 파일(CRLF)도 표식 줄을 알아보도록 줄 끝을 맞춘다(줄 수는 같다)
    source = source.replace('\\r\\n', '\\n').replace('\\r', '\\n')
    source, is_glowscript = strip_glowscript_header(source)
    tree, warnings = _parse_tolerant(source, filename)
    tree = _RepeatedKeywords(warnings).visit(tree)
    if is_glowscript:
        tree = _GlowScriptAdd().visit(tree)
    return tree, warnings


def transform_student_code(source, filename='<student>'):
    """학생 코드를 변환한 ast.Module과 경고 목록을 돌려준다. SyntaxError는 그대로 올라간다."""
    tree, compat_warnings = parse_student_code(source, filename)
    analysis = _Analysis(tree)
    analysis.warnings.extend(compat_warnings)
    analysis.mark_async()
    tree = _Transformer(analysis).visit(tree)
    ast.fix_missing_locations(tree)
    return tree, analysis.warnings


def compile_student_code(source, filename='<student>'):
    """변환 뒤 최상위 await를 허용해 컴파일한 코드 객체와 경고 목록"""
    tree, warnings = transform_student_code(source, filename)
    code = compile(tree, filename, 'exec', flags=ast.PyCF_ALLOW_TOP_LEVEL_AWAIT, dont_inherit=True)
    return code, warnings


def unparse_student_code(source):
    """테스트·디버깅용: 변환된 코드를 문자열로 (Python 3.9 이상)"""
    tree, warnings = transform_student_code(source)
    return ast.unparse(tree), warnings
`,vn=`"""
VPyLab 피지컬 컴퓨팅 키트 — 학생 코드에서 \`from 피지컬키트 import *\`로 불러 쓴다.

미션의 본질(센서 함수와 판단 조건문)에 집중하도록, 장면·친구·출력 장치를 만드는 코드를 이 모듈에 숨긴다.
학생 화면에는 \`만두 = 만두_친구(vector(-5.5, 0, 0.4))\`처럼 이름 붙인 변수만 남는다.

- Worker(pyodide-worker.js)와 테스트 하네스(src/test/run-vpython.py)가 vpython 모듈 다음에 이 파일을
  \`피지컬키트\` 모듈로 등록한다. 모듈은 한 번만 만들어지므로 실행마다 장면 함수(…_만들기)가 상태를 비운다.
- 키트 함수는 rate()·sleep()·음표() 같은 대기 함수를 부르지 않는다(학생 코드 변환기가 import한 함수에는
  await를 붙이지 않는다). 소리는 기다리지 않는 소리()·play_sequence()만 사용한다.
- 친구 모양은 첫 화면 친구 명세(welcome-friends.js)에서 생성한 코드이고, physical-kit.test.js가 일치를 확인한다.
- 채점: 점검 함수가 정해진 위치·값으로 학생 함수를 시험해 라벨 '① 거리 센서: 통과'·'② 판단하기: 통과'를 만든다.
"""
from vpython import *
from math import sin, cos, pi

__all__ = [
    # 장면
    '밤길_만들기', '주차장_만들기', '운전_연습장_만들기',
    # 친구와 장치
    '만두_친구', '공구상자_친구', '손전등_가로등', '거리_센서', '경고_장치',
    '주차_벽', '자동차_만들기', '후방_경보기',
    # 움직임
    '왕복_걷기', '뒤로_주차하기',
    # 점검
    '가로등_점검', '주차_점검', '후진_점검',
]

# <<FRIENDS>>
def make_dumpling(origin=None, scale=1):
    origin = vector(0,0,0) if origin is None else origin
    body = ellipsoid(pos=origin+vector(0, -0.12, 0)*scale, size=vector(1.85, 1.36, 1.1)*scale, color=vector(1, 0.89412, 0.72549))
    fold_0 = ellipsoid(pos=origin+vector(-0.42, 0.43, 0)*scale, size=vector(0.18, 0.43, 0.66)*scale, color=vector(0.97255, 0.83922, 0.64314))
    fold_0.rotate(angle=0.32, axis=vector(0,0,1))
    fold_1 = ellipsoid(pos=origin+vector(-0.21, 0.485, 0)*scale, size=vector(0.18, 0.43, 0.66)*scale, color=vector(0.97255, 0.83922, 0.64314))
    fold_1.rotate(angle=0.16, axis=vector(0,0,1))
    fold_2 = ellipsoid(pos=origin+vector(0, 0.54, 0)*scale, size=vector(0.18, 0.43, 0.66)*scale, color=vector(0.97255, 0.83922, 0.64314))
    fold_3 = ellipsoid(pos=origin+vector(0.21, 0.485, 0)*scale, size=vector(0.18, 0.43, 0.66)*scale, color=vector(0.97255, 0.83922, 0.64314))
    fold_3.rotate(angle=-0.16, axis=vector(0,0,1))
    fold_4 = ellipsoid(pos=origin+vector(0.42, 0.43, 0)*scale, size=vector(0.18, 0.43, 0.66)*scale, color=vector(0.97255, 0.83922, 0.64314))
    fold_4.rotate(angle=-0.32, axis=vector(0,0,1))
    left_foot = ellipsoid(pos=origin+vector(-0.39, -0.83, 0.09)*scale, size=vector(0.32, 0.22, 0.43)*scale, color=vector(0.6549, 0.84314, 0.76863))
    right_foot = ellipsoid(pos=origin+vector(0.39, -0.83, 0.09)*scale, size=vector(0.32, 0.22, 0.43)*scale, color=vector(0.6549, 0.84314, 0.76863))
    left_hand = ellipsoid(pos=origin+vector(-0.96, -0.22, 0)*scale, size=vector(0.22, 0.48, 0.24)*scale, color=vector(0.6549, 0.84314, 0.76863))
    left_hand.rotate(angle=-0.48, axis=vector(0,0,1))
    right_hand = ellipsoid(pos=origin+vector(0.96, 0.25, 0)*scale, size=vector(0.23, 0.55, 0.25)*scale, color=vector(0.6549, 0.84314, 0.76863))
    right_hand.rotate(angle=-0.5, axis=vector(0,0,1))
    eye_minus1 = ellipsoid(pos=origin+vector(-0.25, 0.12, 0.54)*scale, size=vector(0.105, 0.145, 0.045)*scale, color=vector(0.16078, 0.2, 0.25882))
    cheek_minus1 = ellipsoid(pos=origin+vector(-0.43, -0.055, 0.505)*scale, size=vector(0.21, 0.115, 0.035)*scale, color=vector(0.95294, 0.65098, 0.68235))
    eye_1 = ellipsoid(pos=origin+vector(0.25, 0.12, 0.54)*scale, size=vector(0.105, 0.145, 0.045)*scale, color=vector(0.16078, 0.2, 0.25882))
    cheek_1 = ellipsoid(pos=origin+vector(0.43, -0.055, 0.505)*scale, size=vector(0.21, 0.115, 0.035)*scale, color=vector(0.95294, 0.65098, 0.68235))
    # curve는 compound에 넣을 수 없어, 구와 원기둥으로 매끄럽게 잇습니다.
    mouth = []
    previous = None
    for i in range(25):
        angle = i*pi/24
        point = origin + vector(-0.12*cos(angle), -0.09-0.08*sin(angle), 0.56)*scale
        mouth.append(sphere(pos=point, radius=0.012*scale, color=vector(0.16078, 0.2, 0.25882)))
        if previous is not None:
            mouth.append(cylinder(pos=previous, axis=point-previous, radius=0.012*scale, color=vector(0.16078, 0.2, 0.25882)))
        previous = point
    return compound([body, fold_0, fold_1, fold_2, fold_3, fold_4, left_foot, right_foot, left_hand, right_hand, eye_minus1, cheek_minus1, eye_1, cheek_1] + mouth)


def make_flashlight(origin=None, scale=1):
    origin = vector(0,0,0) if origin is None else origin
    body = cylinder(pos=origin+vector(0, -0.73, 0)*scale, axis=vector(0, 1.4, 0)*scale, radius=0.46*scale, color=vector(0.72157, 0.69804, 0.93333))
    head = cone(pos=origin+vector(0, 1.05, 0)*scale, axis=vector(0, -0.55, 0)*scale, radius=0.69*scale, color=vector(0.65098, 0.61569, 0.89412))
    light = cylinder(pos=origin+vector(0, 1.05, 0)*scale, axis=vector(0, 0.045, 0)*scale, radius=0.65*scale, color=vector(1, 0.94902, 0.74902))
    rim = ring(pos=origin+vector(0, 1.09, 0)*scale, axis=vector(0, 1, 0)*scale, radius=0.67*scale, thickness=0.035*scale, color=vector(0.5451, 0.50588, 0.77255))
    switch = box(pos=origin+vector(0, -0.43, 0.47)*scale, size=vector(0.19, 0.25, 0.09)*scale, color=vector(1, 0.89412, 0.63922))
    left_foot = ellipsoid(pos=origin+vector(-0.39, -0.84, 0.09)*scale, size=vector(0.32, 0.22, 0.43)*scale, color=vector(0.6549, 0.84314, 0.76863))
    right_foot = ellipsoid(pos=origin+vector(0.39, -0.84, 0.09)*scale, size=vector(0.32, 0.22, 0.43)*scale, color=vector(0.6549, 0.84314, 0.76863))
    left_hand = ellipsoid(pos=origin+vector(-0.57, -0.22, 0)*scale, size=vector(0.22, 0.48, 0.24)*scale, color=vector(0.72157, 0.69804, 0.93333))
    left_hand.rotate(angle=-0.48, axis=vector(0,0,1))
    right_hand = ellipsoid(pos=origin+vector(0.57, 0.25, 0)*scale, size=vector(0.23, 0.55, 0.25)*scale, color=vector(0.72157, 0.69804, 0.93333))
    right_hand.rotate(angle=-0.5, axis=vector(0,0,1))
    eye_minus1 = ellipsoid(pos=origin+vector(-0.25, 0.28, 0.465)*scale, size=vector(0.105, 0.145, 0.045)*scale, color=vector(0.16078, 0.2, 0.25882))
    cheek_minus1 = ellipsoid(pos=origin+vector(-0.43, 0.105, 0.43)*scale, size=vector(0.21, 0.115, 0.035)*scale, color=vector(0.95294, 0.65098, 0.68235))
    eye_1 = ellipsoid(pos=origin+vector(0.25, 0.28, 0.465)*scale, size=vector(0.105, 0.145, 0.045)*scale, color=vector(0.16078, 0.2, 0.25882))
    cheek_1 = ellipsoid(pos=origin+vector(0.43, 0.105, 0.43)*scale, size=vector(0.21, 0.115, 0.035)*scale, color=vector(0.95294, 0.65098, 0.68235))
    # curve는 compound에 넣을 수 없어, 구와 원기둥으로 매끄럽게 잇습니다.
    mouth = []
    previous = None
    for i in range(25):
        angle = i*pi/24
        point = origin + vector(-0.12*cos(angle), 0.07-0.08*sin(angle), 0.485)*scale
        mouth.append(sphere(pos=point, radius=0.012*scale, color=vector(0.16078, 0.2, 0.25882)))
        if previous is not None:
            mouth.append(cylinder(pos=previous, axis=point-previous, radius=0.012*scale, color=vector(0.16078, 0.2, 0.25882)))
        previous = point
    return compound([body, head, light, rim, switch, left_foot, right_foot, left_hand, right_hand, eye_minus1, cheek_minus1, eye_1, cheek_1] + mouth)


def make_toolbox(origin=None, scale=1):
    origin = vector(0,0,0) if origin is None else origin
    handle = ring(pos=origin+vector(0, 0.83, 0)*scale, axis=vector(0, 0, 1)*scale, radius=0.32*scale, thickness=0.085*scale, color=vector(0.91765, 0.79608, 0.49412))
    body = box(pos=origin+vector(0, -0.04, 0)*scale, size=vector(1.55, 1.05, 0.85)*scale, color=vector(0.96078, 0.57255, 0.5098))
    left_edge = ellipsoid(pos=origin+vector(-0.76, -0.04, 0)*scale, size=vector(0.22, 1.05, 0.85)*scale, color=vector(0.96078, 0.57255, 0.5098))
    right_edge = ellipsoid(pos=origin+vector(0.76, -0.04, 0)*scale, size=vector(0.22, 1.05, 0.85)*scale, color=vector(0.96078, 0.57255, 0.5098))
    lid = box(pos=origin+vector(0, 0.47, 0)*scale, size=vector(1.8, 0.26, 0.98)*scale, color=vector(0.97255, 0.63137, 0.55686))
    clasp = box(pos=origin+vector(0, 0.35, 0.53)*scale, size=vector(0.32, 0.28, 0.12)*scale, color=vector(0.94902, 0.82353, 0.54118))
    left_foot = ellipsoid(pos=origin+vector(-0.39, -0.72, 0.09)*scale, size=vector(0.32, 0.22, 0.43)*scale, color=vector(0.6549, 0.84314, 0.76863))
    right_foot = ellipsoid(pos=origin+vector(0.39, -0.72, 0.09)*scale, size=vector(0.32, 0.22, 0.43)*scale, color=vector(0.6549, 0.84314, 0.76863))
    left_hand = ellipsoid(pos=origin+vector(-0.96, -0.22, 0)*scale, size=vector(0.22, 0.48, 0.24)*scale, color=vector(0.6549, 0.84314, 0.76863))
    left_hand.rotate(angle=-0.48, axis=vector(0,0,1))
    right_hand = ellipsoid(pos=origin+vector(0.96, 0.25, 0)*scale, size=vector(0.23, 0.55, 0.25)*scale, color=vector(0.6549, 0.84314, 0.76863))
    right_hand.rotate(angle=-0.5, axis=vector(0,0,1))
    eye_minus1 = ellipsoid(pos=origin+vector(-0.25, 0.05, 0.44)*scale, size=vector(0.105, 0.145, 0.045)*scale, color=vector(0.16078, 0.2, 0.25882))
    cheek_minus1 = ellipsoid(pos=origin+vector(-0.43, -0.125, 0.405)*scale, size=vector(0.21, 0.115, 0.035)*scale, color=vector(0.95294, 0.65098, 0.68235))
    eye_1 = ellipsoid(pos=origin+vector(0.25, 0.05, 0.44)*scale, size=vector(0.105, 0.145, 0.045)*scale, color=vector(0.16078, 0.2, 0.25882))
    cheek_1 = ellipsoid(pos=origin+vector(0.43, -0.125, 0.405)*scale, size=vector(0.21, 0.115, 0.035)*scale, color=vector(0.95294, 0.65098, 0.68235))
    # curve는 compound에 넣을 수 없어, 구와 원기둥으로 매끄럽게 잇습니다.
    mouth = []
    previous = None
    for i in range(25):
        angle = i*pi/24
        point = origin + vector(-0.12*cos(angle), -0.16-0.08*sin(angle), 0.46)*scale
        mouth.append(sphere(pos=point, radius=0.012*scale, color=vector(0.16078, 0.2, 0.25882)))
        if previous is not None:
            mouth.append(cylinder(pos=previous, axis=point-previous, radius=0.012*scale, color=vector(0.16078, 0.2, 0.25882)))
        previous = point
    return compound([handle, body, left_edge, right_edge, lid, clasp, left_foot, right_foot, left_hand, right_hand, eye_minus1, cheek_minus1, eye_1, cheek_1] + mouth)
# <</FRIENDS>>

# === 실행마다 비우는 상태 ===
_현재 = {}
_기준위치 = {}


def _초기화():
    _현재.clear()
    _기준위치.clear()


def _기억(물체):
    _기준위치[id(물체)] = vector(물체.pos)


def _숫자인가(값):
    if isinstance(값, bool):
        return False
    return isinstance(값, (int, float))


def _결과_표시(위치, 거리_맞음, 거리_전체, 판단_맞음, 판단_전체):
    """점검 결과를 화면 라벨로 보여 준다. 채점기는 이 라벨 글자를 확인한다."""
    if 거리_맞음 == 거리_전체:
        거리_글 = '① 거리 센서: 통과'
        거리_색 = color.green
    else:
        거리_글 = '① 거리 센서: 다시 확인 (' + str(거리_맞음) + '/' + str(거리_전체) + ')'
        거리_색 = color.orange
    if 판단_맞음 == 판단_전체:
        판단_글 = '② 판단하기: 통과'
        판단_색 = color.green
    else:
        판단_글 = '② 판단하기: 다시 확인 (' + str(판단_맞음) + '/' + str(판단_전체) + ')'
        판단_색 = color.orange
    label(pos=위치, text=거리_글, color=거리_색, height=15, box=False)
    label(pos=위치 - vector(0, 0.6, 0), text=판단_글, color=판단_색, height=15, box=False)
    if 거리_맞음 == 거리_전체 and 판단_맞음 == 판단_전체:
        play_sequence([{"freq": 523.25, "duration": 0.12}, {"freq": 783.99, "duration": 0.22}])


def _거리_점검(거리센서, 옮기기, 물체, 센서, 위치들):
    """물체를 정해진 위치에 놓고 학생 거리센서()가 실제 거리를 돌려주는지 센다."""
    맞음 = 0
    for x in 위치들:
        옮기기(x)
        값 = 거리센서()
        if _숫자인가(값):
            실제 = mag(물체.pos - 센서.pos)
            if abs(값 - 실제) < 0.05:
                맞음 += 1
    return 맞음


# ═══════════════════════════════════════════════
# 장면
# ═══════════════════════════════════════════════

def 밤길_만들기():
    """가로등 미션의 밤길(도로·인도·차선)"""
    _초기화()
    scene.background = vector(0.03, 0.04, 0.1)
    scene.range = 5.5
    scene.center = vector(0, 1.4, 0)
    scene.forward = vector(0, -0.35, -1)
    box(pos=vector(0, -0.05, 0.6), size=vector(20, 0.1, 3), color=vector(0.22, 0.23, 0.27))
    box(pos=vector(0, 0.02, -1.6), size=vector(20, 0.14, 1.4), color=vector(0.42, 0.42, 0.46))
    for x in range(-9, 10, 3):
        box(pos=vector(x, 0.01, 0.6), size=vector(1.2, 0.02, 0.1), color=vector(0.9, 0.85, 0.5))


def 주차장_만들기():
    """후진 경고 미션의 주차장(바닥·주차선·벽)"""
    _초기화()
    scene.background = vector(0.08, 0.09, 0.13)
    scene.range = 5
    scene.center = vector(0, 1.3, 0)
    scene.forward = vector(0, -0.3, -1)
    box(pos=vector(0, -0.05, 0), size=vector(12, 0.1, 4), color=vector(0.3, 0.31, 0.35))
    for x in [-1.5, 1.5]:
        box(pos=vector(x, 0.01, 0), size=vector(0.08, 0.02, 3.6), color=vector(0.85, 0.85, 0.85))
    box(pos=vector(-4, 1.5, 0), size=vector(0.3, 3, 4), color=vector(0.55, 0.5, 0.48))


def 운전_연습장_만들기():
    """엑셀·브레이크 후진 미션의 연습장(바닥·주차 칸)"""
    _초기화()
    scene.background = vector(0.55, 0.72, 0.9)
    scene.range = 5
    scene.center = vector(-1.2, 0.8, 0)
    scene.forward = vector(0, -0.45, -1)
    box(pos=vector(0, -0.05, 0), size=vector(14, 0.1, 5), color=vector(0.36, 0.37, 0.4))
    for z in [-0.95, 0.95]:
        box(pos=vector(-3, 0.01, z), size=vector(3, 0.02, 0.08), color=vector(0.95, 0.95, 0.95))


# ═══════════════════════════════════════════════
# 친구 (위치는 발이 닿는 바닥 지점)
# ═══════════════════════════════════════════════

def 만두_친구(위치):
    크기 = 0.7
    친구 = make_dumpling(origin=위치 + vector(0, 0.94, 0) * 크기, scale=크기)
    _기억(친구)
    _현재['친구'] = 친구
    return 친구


def 공구상자_친구(위치):
    크기 = 0.8
    친구 = make_toolbox(origin=위치 + vector(0, 0.83, 0) * 크기, scale=크기)
    _기억(친구)
    _현재['친구'] = 친구
    return 친구


# ═══════════════════════════════════════════════
# 장치
# ═══════════════════════════════════════════════

def 거리_센서(위치):
    """하늘색 거리 센서. pos가 센서 한가운데다."""
    센서 = box(pos=위치 + vector(0, 0.15, 0), size=vector(0.3, 0.3, 0.3),
             color=vector(0.3, 0.85, 1), emissive=True)
    _현재['센서'] = 센서
    return 센서


class _손전등가로등:
    """손전등 친구가 가로등 역할을 한다. 켜기()·끄기()로 불을 바꾼다."""

    def __init__(self, 위치):
        크기 = 1.1
        중심 = 위치 + vector(0, 0.95 * 크기 + 0.09, 0)
        self.몸 = make_flashlight(origin=중심, scale=크기)
        self.빛판 = cylinder(pos=중심 + vector(0, 1.1, 0) * 크기, axis=vector(0, 0.02, 0) * 크기,
                           radius=0.64 * 크기, color=vector(0.5, 0.5, 0.55))
        self.빛줄기 = cone(pos=중심 + vector(0, 1.62, 0) * 크기, axis=vector(0, -0.52, 0) * 크기,
                          radius=0.8 * 크기, color=vector(1, 0.91, 0.54), opacity=0, emissive=True)
        self.땅빛 = cylinder(pos=vector(위치.x, 0.02, 위치.z + 2.1), axis=vector(0, 0.02, 0), radius=2.4,
                           color=vector(1, 0.85, 0.45), emissive=True, opacity=0.22, visible=False)
        self.빛 = local_light(pos=중심 + vector(0, 1.6, 1.2) * 크기, color=vector(0, 0, 0))
        self.켜짐 = False

    @property
    def pos(self):
        return self.몸.pos

    def 켜기(self):
        self.켜짐 = True
        self.빛판.color = vector(1, 0.93, 0.6)
        self.빛판.emissive = True
        self.빛줄기.opacity = 0.15
        self.땅빛.visible = True
        self.빛.color = vector(1, 0.88, 0.55)

    def 끄기(self):
        self.켜짐 = False
        self.빛판.color = vector(0.5, 0.5, 0.55)
        self.빛판.emissive = False
        self.빛줄기.opacity = 0
        self.땅빛.visible = False
        self.빛.color = vector(0, 0, 0)


def 손전등_가로등(위치):
    등 = _손전등가로등(위치)
    _현재['가로등'] = 등
    return 등


class _경고장치:
    """경고등 하나와 부저. 안전()·주의()·위험()으로 상태를 바꾸고, 소리내기(시간)가 상태에 맞게 삐 소리를 낸다."""

    def __init__(self, 위치):
        self.등 = sphere(pos=위치, radius=0.3, color=vector(0.35, 0.35, 0.38))
        self.빛 = local_light(pos=위치 + vector(0.7, 0, 1), color=vector(0, 0, 0))
        self.모드 = None

    def _바꾸기(self, 모드, 색, 빛색):
        self.모드 = 모드
        self.등.color = 색
        self.등.emissive = True
        self.빛.color = 빛색

    def 안전(self):
        self._바꾸기('안전', vector(0.3, 0.9, 0.45), vector(0.1, 0.4, 0.15))

    def 주의(self):
        self._바꾸기('주의', vector(1, 0.82, 0.25), vector(0.5, 0.4, 0.1))

    def 위험(self):
        self._바꾸기('위험', vector(1, 0.3, 0.25), vector(0.6, 0.12, 0.1))

    def 끄기(self):
        self.모드 = None
        self.등.color = vector(0.35, 0.35, 0.38)
        self.등.emissive = False
        self.빛.color = vector(0, 0, 0)

    def 소리내기(self, 시간):
        if self.모드 == '주의' and 시간 % 12 == 0:
            소리(523, 0.07, 'square', 0.15)
        elif self.모드 == '위험' and 시간 % 4 == 0:
            소리(880, 0.05, 'square', 0.15)


def 경고_장치(위치):
    장치 = _경고장치(위치)
    _현재['경고'] = 장치
    return 장치


def 주차_벽(위치):
    """낮은 주차 벽. pos는 벽 한가운데이고, 높이가 자동차 후방 센서와 같다."""
    벽 = box(pos=위치 + vector(0, 0.4, 0), size=vector(0.3, 0.8, 3.2), color=vector(0.85, 0.78, 0.35))
    for z in [-1.2, -0.4, 0.4, 1.2]:
        box(pos=위치 + vector(0.16, 0.4, z), size=vector(0.02, 0.8, 0.4), color=vector(0.2, 0.2, 0.22))
    _현재['벽'] = 벽
    return 벽


class _자동차:
    """만두 친구가 운전하는 자동차. 앞이 +x, 뒤가 -x(벽 쪽)다.
    운전하기()가 키보드를 읽는다: ↓ 또는 s = 엑셀(후진), ↑ 또는 w = 앞으로, 스페이스 = 브레이크."""

    길이 = 2.2

    def __init__(self, 위치):
        self.몸체 = box(pos=위치 + vector(0, 0.45, 0), size=vector(self.길이, 0.5, 1.15), color=vector(0.95, 0.45, 0.4))
        self.지붕 = box(pos=위치 + vector(-0.15, 0.95, 0), size=vector(1.2, 0.5, 1.05), color=vector(0.75, 0.9, 1), opacity=0.35)
        self.운전자 = make_dumpling(origin=위치 + vector(0.05, 0.98, 0), scale=0.36)
        self.바퀴들 = []
        for x in [-0.7, 0.7]:
            for z in [-0.58, 0.58]:
                바퀴 = cylinder(pos=위치 + vector(x, 0.24, z - 0.06), axis=vector(0, 0, 0.12), radius=0.24, color=vector(0.15, 0.15, 0.17))
                self.바퀴들.append(바퀴)
        self.브레이크등들 = []
        self.후진등들 = []
        for z in [-0.42, 0.42]:
            self.브레이크등들.append(box(pos=위치 + vector(-1.11, 0.55, z), size=vector(0.04, 0.12, 0.22), color=vector(0.45, 0.08, 0.08)))
            self.후진등들.append(box(pos=위치 + vector(-1.11, 0.4, z), size=vector(0.04, 0.08, 0.16), color=vector(0.5, 0.5, 0.5)))
        self.후방센서 = box(pos=위치 + vector(-1.15, 0.4, 0), size=vector(0.06, 0.12, 0.12), color=vector(0.3, 0.85, 1), emissive=True)
        self.부품들 = [self.몸체, self.지붕, self.운전자, self.후방센서] + self.바퀴들 + self.브레이크등들 + self.후진등들
        self.속도 = 0
        self.시작_x = 위치.x
        self.부딪힘 = False

    @property
    def pos(self):
        return self.몸체.pos

    def 옮기기(self, x):
        """자동차 가운데를 x로 옮긴다 (부품 전체를 함께 옮긴다)."""
        dx = x - self.몸체.pos.x
        for 부품 in self.부품들:
            부품.pos = 부품.pos + vector(dx, 0, 0)

    def _등_켜기(self, 등들, 켜짐, 켜진색, 꺼진색):
        for 등 in 등들:
            if 켜짐:
                등.color = 켜진색
            else:
                등.color = 꺼진색
            등.emissive = 켜짐

    def 운전하기(self):
        키 = keysdown()
        엑셀 = ('down' in 키) or ('s' in 키)
        앞으로 = ('up' in 키) or ('w' in 키)
        브레이크 = ' ' in 키
        if 브레이크:
            if self.속도 > 0.006:
                self.속도 -= 0.006
            elif self.속도 < -0.006:
                self.속도 += 0.006
            else:
                self.속도 = 0
        elif 엑셀:
            self.속도 = max(-0.06, self.속도 - 0.002)
        elif 앞으로:
            self.속도 = min(0.06, self.속도 + 0.002)
        else:
            self.속도 = self.속도 * 0.97
        self._등_켜기(self.브레이크등들, 브레이크, vector(1, 0.15, 0.12), vector(0.45, 0.08, 0.08))
        self._등_켜기(self.후진등들, 엑셀, vector(1, 1, 0.95), vector(0.5, 0.5, 0.5))

        새_x = self.몸체.pos.x + self.속도
        벽 = _현재.get('벽')
        if 벽 is not None:
            닿는_x = 벽.pos.x + 벽.size.x / 2 + self.길이 / 2 + 0.06
            if 새_x < 닿는_x:
                새_x = 닿는_x
                if not self.부딪힘 and self.속도 < -0.02:
                    소리(110, 0.25, 'square', 0.3)
                    print("쿵! 벽에 닿았습니다. ↑ 키로 앞으로 빼 보세요.")
                self.부딪힘 = True
                self.속도 = 0
            else:
                self.부딪힘 = False
        새_x = min(새_x, self.시작_x + 1.5)
        self.옮기기(새_x)


def 자동차_만들기(위치):
    차 = _자동차(위치)
    _현재['자동차'] = 차
    _현재['센서'] = 차.후방센서
    return 차


class _후방경보기:
    """주차 보조 표시등(막대 4칸)과 부저.
    조용히()·느리게()·빠르게()·아주_빠르게()로 상태를 바꾸고, 소리내기(시간)가 뚜— 뚜— / 뚜뚜뚜 / 뚜두두두두 소리를 낸다."""

    색들 = [vector(0.3, 0.9, 0.45), vector(1, 0.85, 0.25), vector(1, 0.55, 0.2), vector(1, 0.25, 0.22)]

    def __init__(self, 위치):
        self.막대들 = []
        for i in range(4):
            막대 = box(pos=위치 + vector(0, 0, -0.75 + i * 0.5), size=vector(0.1, 0.18 + i * 0.08, 0.38),
                     color=vector(0.3, 0.3, 0.33))
            self.막대들.append(막대)
        self.모드 = None

    def _바꾸기(self, 모드, 칸수):
        self.모드 = 모드
        for i in range(4):
            막대 = self.막대들[i]
            if i < 칸수:
                막대.color = self.색들[i]
                막대.emissive = True
            else:
                막대.color = vector(0.3, 0.3, 0.33)
                막대.emissive = False

    def 조용히(self):
        self._바꾸기('조용히', 0)

    def 느리게(self):
        self._바꾸기('느리게', 2)

    def 빠르게(self):
        self._바꾸기('빠르게', 3)

    def 아주_빠르게(self):
        self._바꾸기('아주_빠르게', 4)

    def 소리내기(self, 시간):
        if self.모드 == '느리게' and 시간 % 15 == 0:
            소리(660, 0.08, 'square', 0.15)
        elif self.모드 == '빠르게' and 시간 % 6 == 0:
            소리(880, 0.06, 'square', 0.15)
        elif self.모드 == '아주_빠르게' and 시간 % 2 == 0:
            소리(988, 0.04, 'square', 0.15)


def 후방_경보기(위치):
    장치 = _후방경보기(위치)
    _현재['경보기'] = 장치
    return 장치


# ═══════════════════════════════════════════════
# 움직임
# ═══════════════════════════════════════════════

def 왕복_걷기(친구, 시간, 왼쪽=-5.5, 오른쪽=5.5, 한쪽=150):
    """친구가 왼쪽에서 오른쪽으로 걸어갔다가 돌아온다. 한쪽은 가는 데 걸리는 반복 횟수다."""
    기준 = _기준위치[id(친구)]
    단계 = 시간 % (2 * 한쪽)
    if 단계 < 한쪽:
        걸음 = 단계
    else:
        걸음 = 2 * 한쪽 - 단계
    x = 왼쪽 + (오른쪽 - 왼쪽) * 걸음 / 한쪽
    통통 = 0.08 * abs(sin(시간 * 0.35))
    친구.pos = vector(x, 기준.y + 통통, 기준.z)


def 뒤로_주차하기(친구, 시간, 멈출_x=-2.5):
    """친구가 처음 자리에서 벽 쪽으로 뒷걸음질하고, 잠깐 멈췄다가 다시 나간다."""
    기준 = _기준위치[id(친구)]
    거리 = 기준.x - 멈출_x
    if 시간 < 150:
        x = 기준.x - 거리 * 시간 / 150
        흔들 = 0.05 * abs(sin(시간 * 0.4))
    elif 시간 < 180:
        x = 멈출_x
        흔들 = 0
    else:
        x = 멈출_x + 거리 * min(1, (시간 - 180) / 150)
        흔들 = 0.05 * abs(sin(시간 * 0.4))
    친구.pos = vector(x, 기준.y + 흔들, 기준.z)


# ═══════════════════════════════════════════════
# 점검 (채점용 라벨을 만든다)
# ═══════════════════════════════════════════════

def 가로등_점검(거리센서, 반응하기):
    친구 = _현재['친구']
    센서 = _현재['센서']
    등 = _현재['가로등']
    기준 = _기준위치[id(친구)]

    def 옮기기(x):
        친구.pos = vector(x, 기준.y, 기준.z)

    거리_맞음 = _거리_점검(거리센서, 옮기기, 친구, 센서, [-5, -2, 0, 3])
    친구.pos = 기준

    판단_맞음 = 0
    for 값, 켜져야 in [(1, True), (2.5, True), (4, False), (8, False)]:
        등.켜짐 = None
        반응하기(값)
        if 등.켜짐 == 켜져야:
            판단_맞음 += 1
    등.끄기()
    _결과_표시(vector(0, 4.4, 0), 거리_맞음, 4, 판단_맞음, 4)


def 주차_점검(거리센서, 반응하기):
    친구 = _현재['친구']
    센서 = _현재['센서']
    장치 = _현재['경고']
    기준 = _기준위치[id(친구)]

    def 옮기기(x):
        친구.pos = vector(x, 기준.y, 기준.z)

    거리_맞음 = _거리_점검(거리센서, 옮기기, 친구, 센서, [3, 0, -2])
    친구.pos = 기준

    판단_맞음 = 0
    for 값, 정답 in [(6, '안전'), (4, '안전'), (3, '주의'), (2, '주의'), (1.5, '위험')]:
        장치.모드 = None
        반응하기(값)
        if 장치.모드 == 정답:
            판단_맞음 += 1
    장치.끄기()
    _결과_표시(vector(0, 4.2, 0), 거리_맞음, 3, 판단_맞음, 5)


def 후진_점검(거리센서, 반응하기):
    차 = _현재['자동차']
    벽 = _현재['벽']
    장치 = _현재['경보기']
    시작 = 차.pos.x

    거리_맞음 = _거리_점검(거리센서, 차.옮기기, 벽, 차.후방센서, [2, 0, -2])
    차.옮기기(시작)

    판단_맞음 = 0
    정답들 = [(6, '조용히'), (4, '조용히'), (3, '느리게'), (2.5, '느리게'),
            (1.5, '빠르게'), (1.2, '빠르게'), (0.8, '아주_빠르게')]
    for 값, 정답 in 정답들:
        장치.모드 = None
        반응하기(값)
        if 장치.모드 == 정답:
            판단_맞음 += 1
    장치.조용히()
    _결과_표시(vector(-0.8, 3.7, 0), 거리_맞음, 3, 판단_맞음, 7)
`;function yn(){return typeof navigator<`u`&&`serviceWorker`in navigator&&typeof window<`u`&&window.isSecureContext}function bn(e,t){yn()&&typeof e==`string`&&navigator.serviceWorker.ready.then(n=>{n.active?.postMessage({type:`WARM_PYODIDE`,base:e,stdlib:t})}).catch(()=>{})}var xn=45e3,Sn=6e5,Cn=750,I=null,L=`idle`,wn=null,Tn=null,En=/* @__PURE__ */ new Set,Dn=0,On=0,kn=!1,An=null,jn=0,Mn=null,Nn=0;function Pn(){clearTimeout(An),An=null,jn=0}function Fn(){!En.size&&jn&&(Date.now()>=jn||Date.now()<jn-Sn)&&nr()}function In(e){let t=Mn;Mn=null,clearTimeout(t?.timer),e?t?.reject(e):t?.resolve()}function Ln(){if(Pn(),!I||En.size)return;let e=I;jn=Date.now()+Sn,An=setTimeout(()=>{!En.size&&I===e&&nr()},Sn)}function Rn(){let e=En.size>0;nr(),e&&qn().catch(()=>{})}function zn(){Mn&&Mn.phase!==`parking`&&(Mn.phase=`parking`,On=0,I.postMessage({type:`park`,token:Mn.token}))}function Bn(){if(kn=!0,dt(),!I)return;if(L===`loading`){Ln();return}if(Mn)return;if(![`ready`,`running`,`stopping`].includes(L)){nr();return}let e=L,t,n,r=new Promise((e,r)=>{t=e,n=r});r.catch(()=>{}),Mn={instance:I,token:++Nn,phase:`stopping`,promise:r,resolve:t,reject:n},Mn.timer=setTimeout(Rn,Cn),Hn(`stopping`);try{e===`ready`?zn():I.postMessage({type:`stop`})}catch{Rn()}}function Vn(e){for(let t of En)t.onMessage(e)}function Hn(e){L=e,Vn({type:`status`,status:L})}function Un(e){clearTimeout(Tn),Tn=null;let t=wn;wn=null,e?t?.reject(e):t?.resolve()}function Wn(){let e=I;I=null,e&&(e.onmessage=null,e.onerror=null,e.onmessageerror=null,e.terminate())}function Gn(e,t){Pn(),In(Error(e)),kn=!0,dt(),Wn(),Hn(`error`),Un(Error(e)),Vn({type:`error`,error:e,phase:t,fatal:!0,...t===`runtime`?{runId:On}:{}})}function Kn(){let e=globalThis.__VPYLAB_CREATE_WORKER__();return e.onmessage=t=>{if(e!==I)return;let n=t.data;if(typeof n==`string`)try{n=JSON.parse(n)}catch{return}if(n&&typeof n==`object`){if(Mn?.instance===e){if(Mn.phase===`parking`&&n.type===`parked`&&n.token===Mn.token){if(n.error){Rn();return}In(),Hn(`ready`),Vn({type:`ready`,reused:!0}),Ln()}else if(Mn.phase===`stopping`&&n.runId===On&&[`done`,`event_done`,`error`].includes(n.type))try{zn()}catch{Rn()}}else if(n.runId==null||n.runId===On){if(n.type===`presentation`){let t=()=>{e===I&&n.runId===On&&e.postMessage({type:`presented`,runId:n.runId,token:n.token})};if(document.visibilityState===`hidden`)t();else{let e=setTimeout(()=>{cancelAnimationFrame(n),t()},100),n=requestAnimationFrame(()=>{clearTimeout(e),t()})}}else{if(n.type===`batch`&&kn&&Array.isArray(n.commands)&&(n={...n,commands:n.commands.filter(e=>e.action!==`sound`)}),n.type===`error`&&(kn=!0,dt()),n.type===`ready`)Hn(`ready`),Un(),bn(n.source,n.stdlib),Ln();else if(n.type===`error`&&L===`loading`){Gn(n.error||`Python 엔진을 준비하지 못했습니다.`,`init`);return}else n.type===`event_start`?!kn&&L!==`stopping`&&Hn(`running`):[`done`,`error`,`event_done`].includes(n.type)&&Hn(`ready`);Vn(n)}}}},e.onerror=t=>{e===I&&(Mn?Rn():Gn(`Worker 오류: ${t?.message||`Python 엔진의 응답이 끊겼습니다.`}`,L===`loading`?`init`:`runtime`))},e.onmessageerror=()=>{e===I&&(Mn?Rn():Gn(`Python 엔진의 응답을 읽지 못했습니다. 다시 준비해 주세요.`,L===`loading`?`init`:`runtime`))},e}function qn(){if(Fn(),Mn)return Mn.promise;if([`ready`,`running`,`stopping`].includes(L))return Promise.resolve();if(wn)return wn.promise;let e,t,n=new Promise((n,r)=>{e=n,t=r});wn={promise:n,resolve:e,reject:t},Hn(`loading`),Tn=setTimeout(()=>{Gn(`Python 엔진 준비 시간이 초과되었습니다. 네트워크를 확인한 뒤 다시 준비해 주세요.`,`init`)},xn);try{I=Kn(),I.postMessage({type:`init`,presentationSupport:!0,vpythonApi:gn,transformSource:_n,physicalKit:vn})}catch(e){Gn(`Python 엔진 초기화 실패: ${e.message}`,`init`)}return n}function Jn(e){return!I||L!==`ready`?null:(kn=!1,On=++Dn,Hn(`running`),I.postMessage({type:`run`,code:e,runId:On}),On)}function Yn(){return kn=!0,dt(),I?L===`ready`?(I.postMessage({type:`stop`}),!1):L===`running`&&(Hn(`stopping`),I.postMessage({type:`stop`}),!0):!1}function Xn(e){!kn&&I&&[`running`,`ready`].includes(L)&&I.postMessage({type:`event`,payload:e})}function Zn(e,t){!kn&&I&&[`running`,`ready`].includes(L)&&I.postMessage({type:`widget_value`,id:e,value:t})}function Qn(e,t){I&&[`running`,`stopping`].includes(L)&&I.postMessage({type:`input_value`,id:e,value:t})}function $n(e,t,n=`scene`){I&&[`running`,`ready`].includes(L)&&I.postMessage({type:`mouse`,pos:e,pick:t,canvas_id:n})}function er(e){I&&[`running`,`ready`].includes(L)&&I.postMessage({type:`keys`,keys:e})}function tr(e,t=`scene`){I&&[`running`,`ready`].includes(L)&&I.postMessage({type:`camera`,state:e,canvas_id:t,runId:On})}function nr(){Pn(),kn=!0,dt(),Wn();let e=/* @__PURE__ */ Error(`Python 엔진 준비가 취소되었습니다.`);e.name=`AbortError`,In(e),Un(e),On=0,Hn(`idle`)}function rr(e){return Fn(),Pn(),En.add(e),()=>{En.delete(e)&&En.size===0&&Bn()}}typeof document<`u`&&(document.addEventListener(`visibilitychange`,Fn),globalThis.addEventListener?.(`pageshow`,Fn));function ir(){return L}function ar(){function e(e){if(!Array.isArray(e)||e.length!==3)return e;let[t,n,r]=e;return t<=1&&n<=1&&r<=1||!e.every(e=>Number.isInteger(e)&&e>=0&&e<=255)?e:[t/255,n/255,r/255]}function t(e,t){let n=e;for(let r=0;r<e.length;r++){let i=t(e[r]);i!==e[r]&&(n===e&&(n=e.slice()),n[r]=i)}return n}function n(t){if(!t?.color)return t;let n=e(t.color);return n===t.color?t:{...t,color:n}}let r=[`color`,`background`,`trail_color`,`start_face_color`,`end_face_color`];return function(i){if(i.action===`scene`){if(i.property!==`background`&&i.property!==`ambient`)return i;let t=e(i.value);return t===i.value?i:{...i,value:t}}if(!i.color&&!i.colors&&!i.vertices&&!i.background&&!i.trail_color&&!i.start_face_color&&!i.end_face_color)return i;let a=i;function o(e,t){t!==i[e]&&(a===i&&(a={...i}),a[e]=t)}for(let t of r)i[t]&&o(t,e(i[t]));return Array.isArray(i.colors)&&o(`colors`,t(i.colors,e)),Array.isArray(i.vertices)&&o(`vertices`,t(i.vertices,n)),a}}var or=ar(),sr=/* @__PURE__ */ new WeakMap,cr=/* @__PURE__ */ new WeakMap;new e.Vector3,new e.Vector3;function lr(e,t){ur(t);let n=sr.get(e);n||sr.set(e,n=/* @__PURE__ */ new Set),n.add(t),cr.set(t,n)}function ur(e){cr.get(e)?.delete(e),cr.delete(e)}var dr=/* @__PURE__ */ new WeakMap;function fr(e){let t=`#include <emissivemap_fragment>`;e.fragmentShader=e.fragmentShader.replace(t,`${t}
    float mu = max(dot(normal, normalize(vViewPosition)), 0.0);
    totalEmissiveRadiance *= mix(vec3(.64, .40, .24), vec3(1.16), sqrt(mu));
  `)}function pr(t){let n=t.material,r=n?.userData?.textureSpec===`preset:sun`&&n.emissiveIntensity>0;r&&n.onBeforeCompile!==fr?(n.onBeforeCompile=fr,n.needsUpdate=!0):!r&&n?.onBeforeCompile===fr&&(delete n.onBeforeCompile,n.needsUpdate=!0);let i=dr.get(t);if(r&&!i){let n=document.createElement(`canvas`);n.width=n.height=128;let r=n.getContext(`2d`);if(!r)return;let a=r.createRadialGradient(64,64,0,64,64,64);for(let[e,t]of[[0,.5],[.3,.38],[.44,.16],[.69,.04],[1,0]])a.addColorStop(e,`rgba(255,152,57,${t})`);r.fillStyle=a,r.fillRect(0,0,128,128);let o=new e.CanvasTexture(n);i=new e.Sprite(new e.SpriteMaterial({map:o,transparent:!0,depthWrite:!1,blending:e.AdditiveBlending})),i.raycast=()=>{},t.add(i),dr.set(t,i)}i&&(i.visible=r,i.scale.setScalar(5.5*t.geometry.parameters.radius))}function mr(e){return{pyramid(t){return new e.ConeGeometry(1,1,4,1,!1,Math.PI/4).rotateZ(-Math.PI/2).translate(.5,0,0).scale(t[0],t[1]/Math.SQRT2,t[2]/Math.SQRT2)},cylinder(t,n){return new e.CylinderGeometry(t,t,n,32).translate(0,n/2,0)},cone(t,n){return new e.ConeGeometry(t,n,32).translate(0,n/2,0)}}}function hr(e){let t=/* @__PURE__ */ new WeakMap,n=(e,t)=>{e.material&&(Array.isArray(e.material)?e.material:[e.material]).forEach(t),e.userData?.textMaterial&&t(e.userData.textMaterial)};function r(e,t,n=!1){let r=n||t<1;e.transparent!==r&&(e.needsUpdate=!0),e.opacity=t,e.transparent=r,e.depthWrite=!r}function i(r){let i=/* @__PURE__ */ new Map;r.traverse(e=>{e!==r&&t.has(e)&&(t.get(e).frozen=!0),n(e,e=>{i.has(e)||(i.set(e,{color:e.color?.clone(),opacity:e.opacity??1,transparent:!!e.transparent}),e.userData||={},e.userData.vpInCompound=!0)})});let a={records:i,color:new e.Color(1,1,1),opacity:1};return t.set(r,a),a}function a(n,a){let o=t.get(n)||i(n);if(!o.frozen){a.color&&o.color.setRGB(...a.color),a.opacity!==void 0&&(o.opacity=a.opacity);for(let[t,n]of o.records){n.color&&t.color&&(t.color.copy(n.color).multiply(o.color),t.emissiveIntensity>0&&t.emissive&&t.emissive.copy(t.color)),r(t,n.opacity*o.opacity,n.transparent);let i=t.userData?.vpVertexOverrides;a.shininess!==void 0&&(i&&(i.shininess.value=a.shininess),`roughness`in t&&(t.roughness=Math.max(.05,1-a.shininess))),a.emissive!==void 0&&(i&&(i.emissive.value=+!!a.emissive),t.emissive&&t.emissive.copy(a.emissive?t.color:new e.Color(0,0,0)),`emissiveIntensity`in t&&(t.emissiveIntensity=a.emissive?.8:0),t.needsUpdate=!0)}}}return{init:i,apply:a,setOpacity:r}}var gr=0,_r=/* @__PURE__ */ new Map,vr=[],yr=[];function br(e,t={},n){let r=n||`obj_${gr++}`;return _r.set(r,{id:r,type:e,props:{...t},history:[],createdAt:performance.now()}),r}function xr(e,t,n=performance.now()){let r=_r.get(e);r&&(Object.assign(r.props,t),t.pos&&(r.history.push({t:n,pos:[...t.pos],vel:t.vel?[...t.vel]:void 0}),r.history.length>1e4&&(r.history=r.history.slice(-5e3))))}function Sr(e,t,n=`sine`){vr.push({name:e.toUpperCase(),duration:t,type:n,t:performance.now()})}function Cr(e,t){yr.push({kind:e,name:String(t??``).toLowerCase(),t:performance.now()})}function wr(){_r.clear(),vr=[],yr=[],gr=0}var Tr={sphere:{radius:1},box:{size:[1,1,1],axis:[1,0,0],up:[0,1,0]},cylinder:{radius:1,axis:[1,0,0]},arrow:{axis:[1,0,0],shaftwidth:.1},cone:{radius:1,axis:[1,0,0]},ring:{radius:1,thickness:.1},pyramid:{size:[1,1,1],axis:[1,0,0]},ellipsoid:{size:[1,1,1]},helix:{radius:1,axis:[1,0,0],length:1,coils:5,thickness:.05},local_light:{intensity:1},distant_light:{direction:[0,-1,0],intensity:1}};function Er(e){let t=Tr[e]||{};return Object.fromEntries(Object.entries(t).map(([e,t])=>[e,Array.isArray(t)?[...t]:t]))}function R(e,t=0){let n=Number(e);return Number.isFinite(n)?n:t}function z(e,t=[0,0,0]){return Array.isArray(e)?[R(e[0],t[0]??0),R(e[1],t[1]??0),R(e[2],t[2]??0)]:[...t]}function Dr(e,t=Tr.box.size){let n=Array.isArray(e.size)?e.size:t,r=[R(n?.[0],Tr.box.size[0]),R(n?.[1],Tr.box.size[1]),R(n?.[2],Tr.box.size[2])];return e.length!==void 0&&(r[0]=R(e.length,r[0])),e.height!==void 0&&(r[1]=R(e.height,r[1])),e.width!==void 0&&(r[2]=R(e.width,r[2])),r}var Or=[`radius`,`size`,`axis`,`up`,`length`,`height`,`width`,`thickness`,`shaftwidth`,`intensity`,`direction`,`emissive`,`texture`,`text`,`points`];function kr(e){let t={pos:e.pos||[0,0,0],color:e.color||[1,1,1],visible:e.visible!==!1,opacity:e.opacity??1,...Er(e.type)};e.type===`box`&&(t.size=Dr(e,t.size));for(let n of Or)(e.type!==`box`||n!==`size`)&&e[n]!==void 0&&(t[n]=e[n]);return t}function Ar(e,t,n){return e+(t-e)*n}function jr(e,t){if(t=Math.max(0,Math.min(1,t)),t<=e[0][0])return[e[0][1],e[0][2],e[0][3]];if(t>=e[e.length-1][0])return[e[e.length-1][1],e[e.length-1][2],e[e.length-1][3]];for(let n=0;n<e.length-1;n++)if(t>=e[n][0]&&t<=e[n+1][0]){let r=(t-e[n][0])/(e[n+1][0]-e[n][0]);return[Ar(e[n][1],e[n+1][1],r),Ar(e[n][2],e[n+1][2],r),Ar(e[n][3],e[n+1][3],r)]}return[e[0][1],e[0][2],e[0][3]]}var Mr=[[0,.267,.004,.329],[.25,.282,.14,.458],[.5,.127,.566,.551],[.75,.544,.773,.247],[1,.993,.906,.144]];function Nr(e){return jr(Mr,e)}var Pr=[[0,.05,.03,.53],[.25,.494,.012,.658],[.5,.798,.28,.47],[.75,.973,.585,.253],[1,.94,.975,.131]];function Fr(e){return jr(Pr,e)}var Ir=[[0,1,0,0],[.167,1,.5,0],[.333,1,1,0],[.5,0,1,0],[.667,0,1,1],[.833,0,0,1],[1,.6,0,1]];function Lr(e){return jr(Ir,e)}var Rr=[[0,.23,.3,.75],[.5,.97,.97,.97],[1,.71,.015,.15]];function zr(e){return jr(Rr,e)}var Br=[[0,0,.07,.28],[.33,0,.27,.53],[.67,0,.69,.76],[1,.32,.87,.46]];function Vr(e){return jr(Br,e)}var Hr={viridis:Nr,plasma:Fr,rainbow:Lr,coolwarm:zr,ocean:Vr};function Ur(e){return Hr[e]||Hr.rainbow}function Wr(e){let t=[];e.traverse(e=>{e.userData?.isChart&&t.push(e)}),t.forEach(t=>{e.remove(t),t.geometry&&t.geometry.dispose(),t.material&&(Array.isArray(t.material)?t.material.forEach(e=>e.dispose()):t.material.dispose())})}function Gr(e){return e.userData.isChart=!0,e}function Kr(t,n){let r=t.points||[];if(r.length===0)return;let i=t.size??.08,a=t.opacity??.9,o=Ur(t.colormap||`rainbow`),s=1/0,c=-1/0;for(let e of r)e[2]<s&&(s=e[2]),e[2]>c&&(c=e[2]);let l=c-s||1,u=new e.SphereGeometry(i,16,12),d=new e.MeshStandardMaterial({roughness:.3,metalness:.15,transparent:a<1,opacity:a,emissive:new e.Color(.05,.05,.1),emissiveIntensity:.4}),f=new e.InstancedMesh(u,d,r.length),p=new e.Object3D,m=new e.Color;for(let e=0;e<r.length;e++){let[n,i,a]=r[e];if(p.position.set(n,i,a),p.updateMatrix(),f.setMatrixAt(e,p.matrix),t.colors&&t.colors[e]){let n=t.colors[e];m.setRGB(n[0],n[1],n[2])}else{let[e,t,n]=o((a-s)/l);m.setRGB(e,t,n)}f.setColorAt(e,m)}f.instanceMatrix.needsUpdate=!0,f.instanceColor&&(f.instanceColor.needsUpdate=!0),Gr(f),n.add(f)}function qr(t,n){let r=t.z_data||[];if(r.length===0)return;let i=r.length,a=r[0].length,o=t.x_range||[-5,5],s=t.y_range||[-5,5],c=t.opacity??.85,l=Ur(t.colormap||`viridis`),u=t.wireframe!==!1,d=1/0,f=-1/0;for(let e=0;e<i;e++)for(let t=0;t<a;t++){let n=r[e][t];n<d&&(d=n),n>f&&(f=n)}let p=f-d||1,m=o[1]-o[0],h=s[1]-s[0],g=new e.PlaneGeometry(m,h,a-1,i-1),_=g.attributes.position,v=_.count,y=new Float32Array(v*3);for(let e=0;e<i;e++)for(let t=0;t<a;t++){let n=e*a+t,i=r[e][t];_.setZ(n,i);let[o,s,c]=l((i-d)/p);y[n*3]=o,y[n*3+1]=s,y[n*3+2]=c}g.setAttribute(`color`,new e.Float32BufferAttribute(y,3)),g.computeVertexNormals();let b=new e.MeshStandardMaterial({vertexColors:!0,side:e.DoubleSide,roughness:.35,metalness:.1,transparent:c<1,opacity:c,emissive:new e.Color(.02,.02,.05),emissiveIntensity:.3}),x=new e.Mesh(g,b);if(x.rotation.x=-Math.PI/2,x.position.set((o[0]+o[1])/2,0,(s[0]+s[1])/2),Gr(x),n.add(x),u){let t=new e.MeshBasicMaterial({color:1118498,wireframe:!0,transparent:!0,opacity:.12}),r=new e.Mesh(g.clone(),t);r.rotation.x=-Math.PI/2,r.position.copy(x.position),Gr(r),n.add(r)}}function Jr(t,n){let r=t.points||[];if(r.length<2)return;let i=t.color||[0,.8,1],a=t.width??.03,o=r.map(t=>new e.Vector3(t[0],t[1],t[2])),s=new e.CatmullRomCurve3(o,!1,`centripetal`),c=Math.max(r.length*8,64),l=new e.TubeGeometry(s,c,a,8,!1),u=new e.Color(i[0],i[1],i[2]),d=new e.MeshStandardMaterial({color:u,roughness:.25,metalness:.2,emissive:u.clone().multiplyScalar(.35),emissiveIntensity:.6}),f=new e.Mesh(l,d);Gr(f),n.add(f)}function Yr(t,n){let r=t.values||[];if(r.length===0)return;let i=t.bar_width??.6,a=Ur(t.colormap||`plasma`),o=1/0,s=-1/0;for(let e of r)e<o&&(o=e),e>s&&(s=e);let c=s-o||1,l=i*1.4;for(let s=0;s<r.length;s++){let u=r[s],d=new e.BoxGeometry(i,Math.abs(u),i),f,p,m;if(t.colors&&t.colors[s])[f,p,m]=t.colors[s];else{let e=(u-o)/c;[f,p,m]=a(e)}let h=new e.Color(f,p,m),g=new e.MeshStandardMaterial({color:h,roughness:.3,metalness:.15,emissive:h.clone().multiplyScalar(.2),emissiveIntensity:.4}),_=new e.Mesh(d,g),v=(s-(r.length-1)/2)*l;_.position.set(v,Math.abs(u)/2,0),Gr(_),n.add(_)}}function Xr(t,n){let r=new e.GridHelper(10,20,4473958,3355477);r.material.opacity=.15,r.material.transparent=!0,Gr(r),n.add(r);for(let t of[{dir:[1,0,0],color:[.9,.2,.2]},{dir:[0,1,0],color:[.2,.9,.2]},{dir:[0,0,1],color:[.2,.2,.9]}]){let r=[new e.Vector3(0,0,0),new e.Vector3(t.dir[0]*5,t.dir[1]*5,t.dir[2]*5)],i=new e.BufferGeometry().setFromPoints(r),a=new e.LineBasicMaterial({color:new e.Color(t.color[0],t.color[1],t.color[2]),linewidth:1,transparent:!0,opacity:.6}),o=new e.Line(i,a);Gr(o),n.add(o)}}function Zr(e,t){switch(Wr(t),e.chart_type){case`scatter3d`:Kr(e,t);break;case`surface3d`:qr(e,t);break;case`line3d`:Jr(e,t);break;case`bar3d`:Yr(e,t);break;default:console.warn(`[ChartSystem] 알 수 없는 차트 타입: ${e.chart_type}`);return}e.show_axes!==!1&&Xr(e,t)}function Qr(e){return`rgb(${e.map(e=>Math.round(Math.min(1,Math.max(0,Number(e)||0))*255)).join(`, `)})`}function $r(e,t,n){let r=null,i=/* @__PURE__ */ new Map,a=/* @__PURE__ */ new Map;function o(e=`scene`){if(r=i.get(e)||null,r?.isConnected||(r=document.querySelector(`[data-vpylab-widgets][data-canvas-id="${e}"]`),r))return r;r=document.createElement(`div`),r.setAttribute(`data-vpylab-widgets`,``),r.dataset.canvasId=e,i.set(e,r),r.className=`vp-widget-panel`;let t=document.querySelector(`[data-vpylab-canvas-id="${e}"]`)||document.querySelector(`[data-vpylab-viewport]`)||document.body,n=t&&t.nodeType===1?getComputedStyle(t):null;return n&&n.position===`static`&&t!==document.body&&(t.style.position=`relative`),t.appendChild(r),r}function s(){for(let[e,t]of i)t.childElementCount===0&&(t.remove(),i.delete(e));r=null}function c(n){let r=o(n.canvas_id),i=document.createElement(`div`);i.dataset.widgetId=n.id,i.dataset.widgetKind=n.kind,i.style.cssText=`display:flex;align-items:center;gap:8px;`;let s=null;switch(n.kind){case`slider`:{if(n.text){let e=document.createElement(`label`);e.htmlFor=`vp_slider_`+n.id,e.textContent=String(n.text),e.className=`vp-slider-label`,i.appendChild(e)}let r=document.createElement(`span`);r.dataset.widgetValue=`true`,r.textContent=String(n.value??n.min??0),s=document.createElement(`input`),s.type=`range`,s.id=`vp_slider_`+n.id,s.min=String(n.min??0),s.max=String(n.max??1),s.step=String(n.step??.01),s.value=String(n.value??n.min??0),s.style.flex=`1`,n.length&&(s.style.width=`${n.length}px`),s.addEventListener(`input`,()=>{let i=parseFloat(s.value);r.textContent=s.value,a.get(n.id).value=i,t(n.id,i),e({name:`widget`,widget:n.id,value:i})}),i.appendChild(s),i.appendChild(r);break}case`button`:s=document.createElement(`button`),s.type=`button`,s.textContent=String(n.text??`Button`),Array.isArray(n.color)&&(s.style.color=Qr(n.color)),Array.isArray(n.background)&&(s.style.background=Qr(n.background)),s.addEventListener(`click`,()=>{e({name:`widget`,widget:n.id})}),i.appendChild(s);break;case`checkbox`:{let r=`vp_cb_${n.id}`;s=document.createElement(`input`),s.type=`checkbox`,s.id=r,s.checked=!!n.checked;let o=document.createElement(`label`);o.htmlFor=r,o.textContent=String(n.text??``),s.addEventListener(`change`,()=>{let r=s.checked;a.get(n.id).value=r,t(n.id,r),e({name:`widget`,widget:n.id,value:r})}),i.appendChild(s),i.appendChild(o);break}case`radio`:{let r=`vp_rd_${n.id}`;s=document.createElement(`input`),s.type=`radio`,s.id=r,s.name=String(n.name??`radio_group`),s.checked=!!n.checked;let o=document.createElement(`label`);o.htmlFor=r,o.textContent=String(n.text??``),s.addEventListener(`change`,()=>{if(s.checked){let r=n.radio_value??n.text;a.get(n.id).value=r,t(n.id,r);for(let[e,r]of a)e!==n.id&&r.kind===`radio`&&r.input?.name===s.name&&r.value!=null&&(r.value=null,t(e,null));e({name:`widget`,widget:n.id,value:r})}}),i.appendChild(s),i.appendChild(o);break}case`menu`:s=document.createElement(`select`);for(let e of n.choices||[]){let t=document.createElement(`option`);t.value=String(e),t.textContent=String(e),e===n.selected&&(t.selected=!0),s.appendChild(t)}s.addEventListener(`change`,()=>{let r=s.value;a.get(n.id).value=r,t(n.id,r),e({name:`widget`,widget:n.id,value:r})}),i.appendChild(s);break;case`winput`:{let r=document.createElement(`label`);r.htmlFor=`vp_input_`+n.id,r.textContent=String(n.prompt??``),r.className=`vp-input-label`,s=document.createElement(`input`),s.id=r.htmlFor;let o=n.input_type===`datetime-local`;s.type=o?`datetime-local`:n.input_type===`string`?`text`:`number`;let c=()=>{let r=s.value;if(s.type===`number`){let e=parseFloat(r);r=Number.isFinite(e)?e:null}a.get(n.id).value=r,t(n.id,r),e({name:`widget`,widget:n.id,value:r})};s.addEventListener(`change`,c),s.addEventListener(`keydown`,e=>{e.key===`Enter`&&!o&&c()}),i.appendChild(r),i.appendChild(s);break}default:console.warn(`[Widgets] 알 수 없는 위젯 종류: ${n.kind}`);return}s&&n.disabled&&(s.disabled=!0),n.visible===!1&&(i.style.display=`none`),r.appendChild(i),a.set(n.id,{canvasId:n.canvas_id||`scene`,el:i,input:s,kind:n.kind,value:n.value})}function l(e){if(e.kind===`file`)return u(e);let t=o(e.canvas_id),r=document.createElement(`div`);r.dataset.widgetId=e.id,r.dataset.vpylabInput=``,r.style.cssText=`display:flex;flex-direction:column;gap:6px;`;let i=document.createElement(`span`),s=document.documentElement.lang.startsWith(`en`)?`Submit`:`입력`;i.textContent=String(e.prompt??``)||s,i.style.whiteSpace=`pre-wrap`;let c=document.createElement(`div`);c.style.cssText=`display:flex;align-items:center;gap:6px;`;let l=document.createElement(`input`);l.type=`text`,l.setAttribute(`aria-label`,String(e.prompt??``)||s);let d=document.createElement(`button`);d.type=`button`,d.textContent=s;let f=!1,p=()=>{f||(f=!0,l.disabled=!0,d.disabled=!0,n(e.id,l.value))};d.addEventListener(`click`,p),l.addEventListener(`keydown`,e=>{e.key===`Enter`&&p()}),c.appendChild(l),c.appendChild(d),r.appendChild(i),r.appendChild(c),t.appendChild(r),a.set(e.id,{canvasId:e.canvas_id||`scene`,el:r,input:l,kind:`input`,value:null}),l.focus()}function u(e){let t=o(e.canvas_id),r=document.createElement(`div`);r.dataset.widgetId=e.id,r.dataset.vpylabInput=``,r.style.cssText=`display:flex;align-items:center;gap:6px;`;let i=document.createElement(`input`);i.type=`file`,i.setAttribute(`aria-label`,document.documentElement.lang.startsWith(`en`)?`Choose a file`:`파일 고르기`),i.addEventListener(`change`,()=>{let t=i.files?.[0];if(!t)return;i.disabled=!0;let r=new FileReader;r.onload=()=>n(e.id,JSON.stringify({name:t.name,text:String(r.result??``),size:t.size,type:t.type,date:t.lastModified?new Date(t.lastModified).toString():``})),r.onerror=()=>n(e.id,JSON.stringify({name:t.name,text:``,size:t.size,type:t.type,date:``})),r.readAsText(t)}),r.appendChild(i),t.appendChild(r),a.set(e.id,{canvasId:e.canvas_id||`scene`,el:r,input:i,kind:`input`,value:null})}function d(t){let n=o(t.canvas_id),r=document.createElement(`div`);r.dataset.widgetId=t.id,r.dataset.vpylabPause=``,r.textContent=String(t.text??``)||(document.documentElement.lang.startsWith(`en`)?`Click the 3D view to continue`:`▶ 3D 화면을 클릭하면 계속합니다`),r.style.cssText=`font-weight:600;white-space:pre-wrap;cursor:pointer;`,r.addEventListener(`click`,()=>e({name:`click`,pos:[0,0,0],pick:null})),n.appendChild(r),a.set(t.id,{canvasId:t.canvas_id||`scene`,el:r,input:null,kind:`notice`,value:null})}function f(e){let t=a.get(e.id);if(t){if(e.value!==void 0&&t.input){if(t.kind===`slider`){t.input.value=String(e.value);let n=t.el.querySelector(`[data-widget-value]`);n&&(n.textContent=String(e.value))}else t.kind===`checkbox`?t.input.checked=!!e.value:(t.kind===`menu`||t.kind===`winput`)&&(t.input.value=String(e.value));t.value=e.value}if(e.text!==void 0&&t.kind===`button`)t.input.textContent=String(e.text);else if(e.text!==void 0&&[`checkbox`,`radio`,`slider`].includes(t.kind)){let n=t.el.querySelector(`label`);!n&&t.kind===`slider`&&(n=document.createElement(`label`),n.htmlFor=`vp_slider_`+e.id,n.className=`vp-slider-label`,t.el.insertBefore(n,t.el.firstChild)),n&&(n.textContent=String(e.text))}if(t.kind===`slider`&&t.input){for(let n of[`min`,`max`,`step`])e[n]!==void 0&&(t.input[n]=String(e[n]));e.length!==void 0&&(t.input.style.width=`${e.length}px`)}e.checked!==void 0&&t.kind===`radio`&&t.input&&(t.input.checked=!!e.checked),t.kind===`button`&&t.input&&(`color`in e&&(t.input.style.color=Array.isArray(e.color)?Qr(e.color):``),`background`in e&&(t.input.style.background=Array.isArray(e.background)?Qr(e.background):``)),e.disabled!==void 0&&t.input&&(t.input.disabled=!!e.disabled),e.visible!==void 0&&(t.el.style.display=e.visible?`flex`:`none`)}}function p(e){let t=a.get(e.id);t&&(t.el.remove(),a.delete(e.id),s())}function m(e){for(let[t,r]of a)e&&r.canvasId!==e||(r.kind===`input`&&r.input&&!r.input.disabled&&n(t,null),r.el.remove(),a.delete(t));s()}return{createWidget:c,createInputPrompt:l,createPauseNotice:d,updateWidget:f,deleteWidget:p,clearWidgets:m}}var{createWidget:ei,createInputPrompt:ti,createPauseNotice:ni,updateWidget:ri,deleteWidget:ii,clearWidgets:ai}=$r(Xn,Zn,Qn),oi=/* @__PURE__ */ new Map,si=/* @__PURE__ */ new Map,ci=null,li=/* @__PURE__ */ new Map;function ui(e=`scene`){if(ci=li.get(e)||null,ci?.isConnected||(ci=document.querySelector(`[data-vpylab-graphs][data-canvas-id="${e}"]`),ci))return ci;ci=document.createElement(`div`),ci.setAttribute(`data-vpylab-graphs`,``),ci.dataset.canvasId=e,li.set(e,ci),ci.style.cssText=`position:absolute;left:8px;bottom:8px;z-index:10;display:flex;flex-direction:column;gap:8px;pointer-events:none`;let t=document.querySelector(`[data-vpylab-canvas-id="${e}"]`)||document.querySelector(`[data-vpylab-viewport]`)||document.body,n=t.nodeType===1?getComputedStyle(t):null;return n&&n.position===`static`&&t!==document.body&&(t.style.position=`relative`),t.appendChild(ci),ci}function di(){for(let[e,t]of li)t.childElementCount===0&&(t.remove(),li.delete(e));ci=null}function fi(e){let t=ui(e.canvas_id),n=document.createElement(`div`);n.style.cssText=`background:rgba(255,255,255,0.95);border-radius:8px;padding:8px 10px;box-shadow:0 2px 8px rgba(0,0,0,0.15);pointer-events:auto;font:12px/1.3 "DM Sans", "Noto Sans KR", sans-serif;color:#222`;let r=document.createElement(`div`);r.textContent=String(e.title||``),r.style.cssText=`font-weight:600;margin-bottom:4px;`,r.hidden=!e.title,n.appendChild(r);let i=document.createElement(`canvas`),a=Math.min(window.devicePixelRatio||1,2),o=e.width??480,s=e.height??320;i.width=o*a,i.height=s*a,i.style.width=`${o}px`,i.style.height=`${s}px`;let c=i.getContext(`2d`);c.scale(a,a),n.appendChild(i);let l=document.createElement(`div`);l.style.cssText=`display:flex;justify-content:space-between;color:#666;margin-top:2px;`;let u=document.createElement(`span`),d=document.createElement(`span`);l.appendChild(u),l.appendChild(d),n.appendChild(l),(e.align===`left`||e.align===`right`)&&(n.style.alignSelf=e.align===`left`?`flex-start`:`flex-end`),t.appendChild(n);let f={canvasId:e.canvas_id||`scene`,wrap:n,canvas:i,ctx:c,titleEl:r,xEl:u,yEl:d,axisEl:l,opts:{width:o,height:s,...e},series:/* @__PURE__ */ new Map};oi.set(e.id,f),pi(f)}function pi(e){let{opts:t}=e;e.titleEl.textContent=String(t.title||``),e.titleEl.hidden=!t.title,e.xEl.textContent=t.xtitle?`x: ${t.xtitle}`:``,e.yEl.textContent=t.ytitle?`y: ${t.ytitle}`:``,e.axisEl.hidden=!t.xtitle&&!t.ytitle;let n=t.foreground;Array.isArray(n)&&(e.wrap.style.color=hi(n))}function mi(e){let t=oi.get(e.id);if(t){for(let n of[`title`,`xtitle`,`ytitle`,`xmin`,`xmax`,`ymin`,`ymax`,`logx`,`logy`,`scroll`,`foreground`,`background`])n in e&&(t.opts[n]=e[n]);pi(t),wi(t)}}function hi(e,t=1){let[n,r,i]=e.map(e=>Math.round(e*255));return t===1?`rgb(${n}, ${r}, ${i})`:`rgba(${n}, ${r}, ${i}, ${t})`}function gi(e){let t=oi.get(e.id);if(t){for(let e of t.series.keys())si.delete(e);t.wrap.remove(),oi.delete(e.id),di()}}function _i(e){let t=oi.get(e.graph_id);t&&(t.series.set(e.id,{id:e.id,kind:e.kind,color:e.color||[.2,.5,.9],width:e.width??1.5,size:e.size??4,label:e.label||``,legend:e.legend??!!e.label,visible:e.visible!==!1,markers:!!e.markers,marker_color:e.marker_color||null,dot:!!e.dot,dot_color:e.dot_color||null,dot_radius:e.dot_radius??null,interval:e.interval??-1,delta:e.delta??1,counter:0,points:[]}),si.set(e.id,e.graph_id))}function vi(e){let t=si.get(e.id);if(!t)return;let n=oi.get(t);n&&(n.series.delete(e.id),wi(n)),si.delete(e.id)}function yi(e){let t=si.get(e.id);if(!t)return;let n=oi.get(t);if(!n)return;let r=n.series.get(e.id);r&&(r.points=[],wi(n))}function bi(e){let t=oi.get(si.get(e.id)),n=t?.series.get(e.id);if(n){for(let t of[`color`,`width`,`size`,`visible`,`label`,`legend`,`markers`,`marker_color`,`dot`,`dot_color`,`dot_radius`,`interval`,`delta`])e[t]!==void 0&&(n[t]=e[t]);wi(t)}}function xi(e){let t=si.get(e.id);if(!t)return;let n=oi.get(t);if(!n)return;let r=n.series.get(e.id);if(r){for(let t of e.points||[])r.counter+=1,r.interval===0||r.interval>0&&r.counter%r.interval!==0||r.points.push([t[0],t[1]]);wi(n)}}function Si(e,t,n=5){let r=t-e;if(!(r>0)||!Number.isFinite(r))return[e];let i=r/n,a=10**Math.floor(Math.log10(i)),o=[1,2,5,10].map(e=>e*a).find(e=>e>=i)||a*10,s=[];for(let n=Math.ceil(e/o)*o;n<=t+o*1e-9;n+=o)s.push(Math.abs(n)<o*1e-9?0:n);return s}function Ci(e){let t=Math.abs(e);return t!==0&&(t>=1e4||t<.001)?e.toExponential(1):String(Number(e.toPrecision(6)))}function wi(e){let{ctx:t,opts:n,series:r}=e,i=n.width,a=n.height,o=Array.isArray(n.foreground)?hi(n.foreground):`#666`,s=Array.isArray(n.foreground)?hi(n.foreground):`#888`;t.clearRect(0,0,i,a),t.fillStyle=Array.isArray(n.background)?hi(n.background):`#fafafa`,t.fillRect(0,0,i,a),t.strokeStyle=`#ccc`,t.lineWidth=1,t.strokeRect(.5,.5,i-1,a-1);let c=e=>(!n.logx||e[0]>0)&&(!n.logy||e[1]>0),l=[];for(let e of r.values())e.visible&&(l=l.concat(e.points.filter(c)));if(l.length===0)return;let u=n.xmin,d=n.xmax,f=n.ymin,p=n.ymax,m=Math.max(...l.map(e=>e[0]));if(n.scroll&&Number.isFinite(u)&&Number.isFinite(d)&&d>u&&m>d){let e=d-u;d=m,u=m-e}u??=Math.min(...l.map(e=>e[0])),d??=m,f??=Math.min(...l.map(e=>e[1])),p??=Math.max(...l.map(e=>e[1]));for(let e of r.values())e.visible&&e.points.length&&(e.kind===`vbars`&&n.ymin==null&&!n.logy&&(f=Math.min(f,0),p=Math.max(p,0)),e.kind===`hbars`&&n.xmin==null&&!n.logx&&(u=Math.min(u,0),d=Math.max(d,0)));let h=n.logx?Math.log10:e=>e,g=n.logy?Math.log10:e=>e,[_,v,y,b]=[h(u),h(d),g(f),g(p)];_===v&&(--_,v+=1),y===b&&(--y,b+=1);let x=i-42.5,S=a-34*1.1,C=34/3,w=e=>34+(h(e)-_)/(v-_)*x,T=e=>C+S-(g(e)-y)/(b-y)*S;t.font=`10px "DM Sans", sans-serif`,t.fillStyle=o;let E=n.logx?Si(_,v).map(e=>10**e):Si(_,v),D=n.logy?Si(y,b).map(e=>10**e):Si(y,b);t.strokeStyle=`rgba(128,128,128,0.18)`,t.beginPath();for(let e of E){let n=w(e);t.moveTo(n,C),t.lineTo(n,C+S)}for(let e of D){let n=T(e);t.moveTo(34,n),t.lineTo(34+x,n)}t.stroke(),t.textAlign=`right`,t.textBaseline=`middle`;for(let e of D)t.fillText(Ci(e),30,T(e));t.textAlign=`center`,t.textBaseline=`top`;for(let e of E)t.fillText(Ci(e),w(e),C+S+3);t.strokeStyle=s,t.lineWidth=1,t.beginPath(),t.moveTo(34,C),t.lineTo(34,C+S),t.lineTo(34+x,C+S),t.stroke(),t.save(),t.beginPath(),t.rect(34,C,x,S),t.clip();let O=x/(v-_),k=S/(b-y);for(let e of r.values()){let r=e.points.filter(c);if(!e.visible||r.length===0)continue;let i=hi(e.color);if(t.strokeStyle=i,t.fillStyle=i,e.kind===`curve`){if(t.lineWidth=e.width,t.beginPath(),r.forEach(([e,n],r)=>r?t.lineTo(w(e),T(n)):t.moveTo(w(e),T(n))),t.stroke(),e.markers){t.fillStyle=Array.isArray(e.marker_color)?hi(e.marker_color):i;for(let[n,i]of r)t.beginPath(),t.arc(w(n),T(i),Math.max(1,e.size/2),0,Math.PI*2),t.fill()}if(e.dot){let[n,a]=r[r.length-1];t.fillStyle=Array.isArray(e.dot_color)?hi(e.dot_color):i,t.beginPath(),t.arc(w(n),T(a),e.dot_radius??Math.max(3,e.width*2),0,Math.PI*2),t.fill()}}else if(e.kind===`dots`){let n=e.size/2;for(let[e,i]of r)t.beginPath(),t.arc(w(e),T(i),n,0,Math.PI*2),t.fill()}else if(e.kind===`vbars`){let i=T(n.logy?10**y:Math.max(0,f)),a=Math.max(1,n.logx?x/Math.max(r.length,1)*.7:e.delta*O);for(let[e,n]of r){let r=w(e),o=T(n);t.fillRect(r-a/2,Math.min(o,i),a,Math.abs(o-i))}}else if(e.kind===`hbars`){let i=w(n.logx?10**_:Math.max(0,u)),a=Math.max(1,n.logy?S/Math.max(r.length,1)*.7:e.delta*k);for(let[e,n]of r){let r=w(e),o=T(n);t.fillRect(Math.min(r,i),o-a/2,Math.abs(r-i),a)}}}t.restore();let ee=[...r.values()].filter(e=>e.visible&&e.legend&&e.label);if(ee.length){t.font=`11px "DM Sans", "Noto Sans KR", sans-serif`;let e=Math.max(...ee.map(e=>t.measureText(String(e.label)).width))+26,n=ee.length*15+6,r=34+x-e-4;t.fillStyle=`rgba(255,255,255,0.85)`,t.fillRect(r,15.333333333333334,e,n),t.strokeStyle=`#bbb`,t.strokeRect(r+.5,15.833333333333334,e,n),t.textAlign=`left`,t.textBaseline=`middle`,ee.forEach((e,n)=>{let i=25.333333333333336+n*15;t.fillStyle=hi(e.color),t.fillRect(r+6,i-4,12,8),t.fillStyle=`#333`,t.fillText(String(e.label),r+22,i)})}}function Ti(e){for(let[t,n]of oi)e&&n.canvasId!==e||gi({id:t});di()}var Ei=1e-9;function Di(e){let t=(e||[]).filter(e=>Array.isArray(e)&&e.length>=2).map(e=>[Number(e[0])||0,Number(e[1])||0]);for(;t.length>1;){let e=t[0],n=t[t.length-1];if(Math.abs(e[0]-n[0])<Ei&&Math.abs(e[1]-n[1])<Ei)t.pop();else break}return t}function Oi(e){let t=[0],n=0;for(let r=0;r<e.length;r++){let i=e[r],a=e[(r+1)%e.length];n+=Math.hypot(a[0]-i[0],a[1]-i[1]),t.push(n)}return t.map(e=>n>0?e/n:0)}function ki(t,n,r){let i=t.length,a=[];for(let o=0;o<i;o++){let s=n?t[(o-1+i)%i]:t[Math.max(o-1,0)],c=n?t[(o+1)%i]:t[Math.min(o+1,i-1)],l=new e.Vector3().subVectors(t[o],s),u=new e.Vector3().subVectors(c,t[o]);l.lengthSq()<Ei&&l.copy(u),u.lengthSq()<Ei&&u.copy(l),l.lengthSq()<Ei&&l.set(1,0,0),u.lengthSq()<Ei&&u.set(1,0,0),l.normalize(),u.normalize();let d=new e.Vector3().addVectors(l,u),f=1,p=new e.Vector3().subVectors(u,l);d.lengthSq()<1e-12?(d.copy(u),f=1,p.set(0,0,0)):(f=1/Math.max(.2,d.length()/2),d.normalize(),p.lengthSq()>1e-12&&p.normalize());let m=r.clone().addScaledVector(d,-r.dot(d));if(m.lengthSq()<1e-6){let t=Math.abs(d.z)<.9?new e.Vector3(0,0,1):new e.Vector3(1,0,0);m=t.addScaledVector(d,-t.dot(d))}m.normalize();let h=new e.Vector3().crossVectors(d,m).normalize();a.push({t:d,up:m,right:h,miter:f,miterDir:p})}return a}function Ai(t,n,r={}){let i=(t||[]).filter(e=>Array.isArray(e)&&e.length>=2).map(t=>new e.Vector3(Number(t[0])||0,Number(t[1])||0,Number(t[2])||0)),a=i.length>2&&i[0].distanceTo(i[i.length-1])<1e-9;if(a&&i.pop(),i.length<2)return null;let o=i.length,s=r.center?new e.Vector3(...r.center):new e.Vector3;for(let e of i)e.sub(s);let c=new e.Vector3(...r.up||[0,1,0]);c.lengthSq()<Ei&&c.set(0,1,0),c.normalize();let l=ki(i,a,c),u=e=>{let t=Number(e);return e==null||!Number.isFinite(t)?1:t},d=e=>{let t=r.scale;return u(Array.isArray(t)?t[Math.min(e,t.length-1)]:t)},f=Array.isArray(r.color)?r.color:[1,1,1],p=e=>{let t=r.colors;return Array.isArray(t)&&t.length>0&&t[Math.min(e,t.length-1)]||f},m=Array.isArray(r.colors)&&r.colors.length>0||Array.isArray(r.startFaceColor)||Array.isArray(r.endFaceColor),h=[],g=[],_=[],v=(e,t,n)=>Array.isArray(e)&&e.length?u(e[Math.min(t,e.length-1)]):n,y=(t,n,a)=>{let o=l[t],s=d(t),c=n*v(r.xscale,t,s),u=a*v(r.yscale,t,s),f=Array.isArray(r.twist)&&Number(r.twist[Math.min(t,r.twist.length-1)])||0;if(f){let e=Math.cos(f),t=Math.sin(f);[c,u]=[c*e-u*t,c*t+u*e]}let p=new e.Vector3().addScaledVector(o.right,c).addScaledVector(o.up,u);return o.miter!==1&&o.miterDir.lengthSq()>0&&p.addScaledVector(o.miterDir,p.dot(o.miterDir)*(o.miter-1)),p.add(i[t])},b=(e,t,n,r)=>{h.push(e.x,e.y,e.z),g.push(t,n),_.push(r[0],r[1],r[2])},x=a?o:o-1,S=(n||[]).map(e=>(e||[]).map(Di).filter(e=>e.length>=3)),C=S.reduce((e,t)=>e+t.reduce((e,t)=>e+t.length,0),0),w=x*C*6+(a?0:C*6),T=r.maxVertices??3e6;if(w>T){let e=/* @__PURE__ */ Error(`extrusion이 너무 큽니다: 정점 약 ${w.toLocaleString()}개 (상한 ${T.toLocaleString()}개). path 점 수나 shape의 np를 줄이세요.`);throw e.code=`EXTRUSION_TOO_LARGE`,e}for(let t of S){for(let e of t){let t=e.length,n=Oi(e);for(let r=0;r<x;r++){let i=(r+1)%o,a=r/Math.max(1,x),s=(r+1)/Math.max(1,x),c=p(r),l=p(i);for(let o=0;o<t;o++){let u=(o+1)%t,d=y(r,e[o][0],e[o][1]),f=y(r,e[u][0],e[u][1]),p=y(i,e[u][0],e[u][1]),m=y(i,e[o][0],e[o][1]),h=n[o],g=n[o+1];b(d,h,a,c),b(f,g,a,c),b(p,g,s,l),b(d,h,a,c),b(p,g,s,l),b(m,h,s,l)}}}if(!a&&t.length>0){let n=t[0].map(([t,n])=>new e.Vector2(t,n)),i=t.slice(1).map(t=>t.map(([t,n])=>new e.Vector2(t,n))),a=[];try{a=e.ShapeUtils.triangulateShape(n,i)}catch{a=[]}let s=[...n,...i.flat()],c=s.map(e=>e.x),l=s.map(e=>e.y),u=Math.min(...c),d=Math.max(...c),f=Math.min(...l),m=Math.max(...l),h=e=>[d>u?(e.x-u)/(d-u):0,m>f?(e.y-f)/(m-f):0],g=(e,t,n)=>{let r=Array.isArray(t)?t:p(e);for(let t of a){let i=n?[t[0],t[2],t[1]]:t;for(let t of i){let n=s[t],[i,a]=h(n);b(y(e,n.x,n.y),i,a,r)}}};r.showStartFace!==!1&&g(0,r.startFaceColor,!0),r.showEndFace!==!1&&g(o-1,r.endFaceColor,!1)}}if(h.length===0)return null;let E=new e.BufferGeometry;return E.setAttribute(`position`,new e.Float32BufferAttribute(h,3)),E.setAttribute(`uv`,new e.Float32BufferAttribute(g,2)),m&&E.setAttribute(`color`,new e.Float32BufferAttribute(_,3)),E.computeVertexNormals(),E.computeBoundingSphere(),{geometry:E,vertexColored:m}}function ji(t,n){let r=t===`quad`?[0,1,2,0,2,3]:[0,1,2],i={position:[],normal:[],color:[],uv:[],vpOpacity:[],vpShininess:[],vpEmissive:[]};for(let e of r){let t=n[e];i.position.push(...t.pos),i.normal.push(...t.normal||[0,0,1]),i.color.push(...t.color||[1,1,1]),i.uv.push(...(t.texpos||[0,0]).slice(0,2)),i.vpOpacity.push(t.opacity??1),i.vpShininess.push(t.shininess??.6),i.vpEmissive.push(+!!t.emissive)}let a=new e.BufferGeometry;for(let[t,n]of Object.entries(i))a.setAttribute(t,new e.Float32BufferAttribute(n,t===`uv`?2:t.startsWith(`vp`)?1:3));return a.computeBoundingSphere(),a}function Mi(t,n){t.userData?.vpInCompound||t.color.setRGB(1,1,1),t.vertexColors=!0,t.side=e.DoubleSide;let r=t.opacity<1||n.some(e=>(e.opacity??1)<1);t.transparent!==r&&(t.needsUpdate=!0),t.transparent=r,t.depthWrite=!r,t.userData||={};let i=t.userData.vpVertexOverrides||={shininess:{value:-1},emissive:{value:-1}};t.onBeforeCompile=e=>{e.uniforms||={},e.uniforms.vpShininessOverride=i.shininess,e.uniforms.vpEmissiveOverride=i.emissive;let t=`varying float vVpOpacity;
varying float vVpShininess;
varying float vVpEmissive;
`;e.vertexShader=`attribute float vpOpacity;
attribute float vpShininess;
attribute float vpEmissive;
`+t+e.vertexShader,e.vertexShader=e.vertexShader.replace(`#include <begin_vertex>`,`#include <begin_vertex>
vVpOpacity = vpOpacity; vVpShininess = vpShininess; vVpEmissive = vpEmissive;`),e.fragmentShader=`uniform float vpShininessOverride;
uniform float vpEmissiveOverride;
`+t+e.fragmentShader,e.fragmentShader=e.fragmentShader.replace(`#include <color_fragment>`,`#include <color_fragment>
diffuseColor.a *= vVpOpacity;`),e.fragmentShader=e.fragmentShader.replace(`#include <roughnessmap_fragment>`,`#include <roughnessmap_fragment>
roughnessFactor = max(0.05, 1.0 - clamp(vpShininessOverride >= 0.0 ? vpShininessOverride : vVpShininess, 0.0, 1.0));`),e.fragmentShader=e.fragmentShader.replace(`#include <opaque_fragment>`,`outgoingLight = mix(outgoingLight, diffuseColor.rgb, clamp(vpEmissiveOverride >= 0.0 ? vpEmissiveOverride : vVpEmissive, 0.0, 1.0));
#include <opaque_fragment>`)},t.customProgramCacheKey=()=>`vpylab-mesh-vertices-v2`,t.needsUpdate=!0}function B({size:t,coils:n=5,thickness:r=.05,ccw:i=!0}){let a=Math.max(-256,Math.min(256,Number(n))),o=new e.Curve;return o.getPoint=(n,r=new e.Vector3)=>{let o=n*a*Math.PI*2*(i?1:-1);return r.set(n*t[0],t[1]/2*Math.cos(o),t[2]/2*Math.sin(o))},new e.TubeGeometry(o,Math.max(64,Math.ceil(Math.abs(a)*32)),Math.max(1e-5,r/2),8,!1)}var V=/* @__PURE__ */ u({ascender:()=>Fi,boundingBox:()=>Ri,cssFontStyle:()=>Li,cssFontWeight:()=>Pi,default:()=>Wi,descender:()=>Vi,familyName:()=>Hi,glyphs:()=>Ni,lineHeight:()=>Ui,original_font_information:()=>Bi,resolution:()=>zi,underlinePosition:()=>Ii,underlineThickness:()=>50}),Ni,Pi,Fi,Ii,Li,Ri,zi,Bi,Vi,Hi,Ui,Wi,Gi=c((()=>{Ni=/*#__PURE__*/ JSON.parse(`{"ο":{"x_min":0,"x_max":712,"ha":815,"o":"m 356 -25 q 96 88 192 -25 q 0 368 0 201 q 92 642 0 533 q 356 761 192 761 q 617 644 517 761 q 712 368 712 533 q 619 91 712 201 q 356 -25 520 -25 m 356 85 q 527 175 465 85 q 583 369 583 255 q 528 562 583 484 q 356 651 466 651 q 189 560 250 651 q 135 369 135 481 q 187 177 135 257 q 356 85 250 85 "},"S":{"x_min":0,"x_max":788,"ha":890,"o":"m 788 291 q 662 54 788 144 q 397 -26 550 -26 q 116 68 226 -26 q 0 337 0 168 l 131 337 q 200 152 131 220 q 384 85 269 85 q 557 129 479 85 q 650 270 650 183 q 490 429 650 379 q 194 513 341 470 q 33 739 33 584 q 142 964 33 881 q 388 1041 242 1041 q 644 957 543 1041 q 756 716 756 867 l 625 716 q 561 874 625 816 q 395 933 497 933 q 243 891 309 933 q 164 759 164 841 q 325 609 164 656 q 625 526 475 568 q 788 291 788 454 "},"¦":{"x_min":343,"x_max":449,"ha":792,"o":"m 449 462 l 343 462 l 343 986 l 449 986 l 449 462 m 449 -242 l 343 -242 l 343 280 l 449 280 l 449 -242 "},"/":{"x_min":183.25,"x_max":608.328125,"ha":792,"o":"m 608 1041 l 266 -129 l 183 -129 l 520 1041 l 608 1041 "},"Τ":{"x_min":-0.4375,"x_max":777.453125,"ha":839,"o":"m 777 893 l 458 893 l 458 0 l 319 0 l 319 892 l 0 892 l 0 1013 l 777 1013 l 777 893 "},"y":{"x_min":0,"x_max":684.78125,"ha":771,"o":"m 684 738 l 388 -83 q 311 -216 356 -167 q 173 -279 252 -279 q 97 -266 133 -279 l 97 -149 q 132 -155 109 -151 q 168 -160 155 -160 q 240 -114 213 -160 q 274 -26 248 -98 l 0 738 l 137 737 l 341 139 l 548 737 l 684 738 "},"Π":{"x_min":0,"x_max":803,"ha":917,"o":"m 803 0 l 667 0 l 667 886 l 140 886 l 140 0 l 0 0 l 0 1012 l 803 1012 l 803 0 "},"ΐ":{"x_min":-111,"x_max":339,"ha":361,"o":"m 339 800 l 229 800 l 229 925 l 339 925 l 339 800 m -1 800 l -111 800 l -111 925 l -1 925 l -1 800 m 284 3 q 233 -10 258 -5 q 182 -15 207 -15 q 85 26 119 -15 q 42 200 42 79 l 42 737 l 167 737 l 168 215 q 172 141 168 157 q 226 101 183 101 q 248 103 239 101 q 284 112 257 104 l 284 3 m 302 1040 l 113 819 l 30 819 l 165 1040 l 302 1040 "},"g":{"x_min":0,"x_max":686,"ha":838,"o":"m 686 34 q 586 -213 686 -121 q 331 -306 487 -306 q 131 -252 216 -306 q 31 -84 31 -190 l 155 -84 q 228 -174 166 -138 q 345 -207 284 -207 q 514 -109 454 -207 q 564 89 564 -27 q 461 6 521 36 q 335 -23 401 -23 q 88 100 184 -23 q 0 370 0 215 q 87 634 0 522 q 330 758 183 758 q 457 728 398 758 q 564 644 515 699 l 564 737 l 686 737 l 686 34 m 582 367 q 529 560 582 481 q 358 652 468 652 q 189 561 250 652 q 135 369 135 482 q 189 176 135 255 q 361 85 251 85 q 529 176 468 85 q 582 367 582 255 "},"²":{"x_min":0,"x_max":442,"ha":539,"o":"m 442 383 l 0 383 q 91 566 0 492 q 260 668 176 617 q 354 798 354 727 q 315 875 354 845 q 227 905 277 905 q 136 869 173 905 q 99 761 99 833 l 14 761 q 82 922 14 864 q 232 974 141 974 q 379 926 316 974 q 442 797 442 878 q 351 635 442 704 q 183 539 321 611 q 92 455 92 491 l 442 455 l 442 383 "},"–":{"x_min":0,"x_max":705.5625,"ha":803,"o":"m 705 334 l 0 334 l 0 410 l 705 410 l 705 334 "},"Κ":{"x_min":0,"x_max":819.5625,"ha":893,"o":"m 819 0 l 650 0 l 294 509 l 139 356 l 139 0 l 0 0 l 0 1013 l 139 1013 l 139 526 l 626 1013 l 809 1013 l 395 600 l 819 0 "},"ƒ":{"x_min":-46.265625,"x_max":392,"ha":513,"o":"m 392 651 l 259 651 l 79 -279 l -46 -278 l 134 651 l 14 651 l 14 751 l 135 751 q 151 948 135 900 q 304 1041 185 1041 q 334 1040 319 1041 q 392 1034 348 1039 l 392 922 q 337 931 360 931 q 271 883 287 931 q 260 793 260 853 l 260 751 l 392 751 l 392 651 "},"e":{"x_min":0,"x_max":714,"ha":813,"o":"m 714 326 l 140 326 q 200 157 140 227 q 359 87 260 87 q 488 130 431 87 q 561 245 545 174 l 697 245 q 577 48 670 123 q 358 -26 484 -26 q 97 85 195 -26 q 0 363 0 197 q 94 642 0 529 q 358 765 195 765 q 626 627 529 765 q 714 326 714 503 m 576 429 q 507 583 564 522 q 355 650 445 650 q 206 583 266 650 q 140 429 152 522 l 576 429 "},"ό":{"x_min":0,"x_max":712,"ha":815,"o":"m 356 -25 q 94 91 194 -25 q 0 368 0 202 q 92 642 0 533 q 356 761 192 761 q 617 644 517 761 q 712 368 712 533 q 619 91 712 201 q 356 -25 520 -25 m 356 85 q 527 175 465 85 q 583 369 583 255 q 528 562 583 484 q 356 651 466 651 q 189 560 250 651 q 135 369 135 481 q 187 177 135 257 q 356 85 250 85 m 576 1040 l 387 819 l 303 819 l 438 1040 l 576 1040 "},"J":{"x_min":0,"x_max":588,"ha":699,"o":"m 588 279 q 287 -26 588 -26 q 58 73 126 -26 q 0 327 0 158 l 133 327 q 160 172 133 227 q 288 96 198 96 q 426 171 391 96 q 449 336 449 219 l 449 1013 l 588 1013 l 588 279 "},"»":{"x_min":-1,"x_max":503,"ha":601,"o":"m 503 302 l 280 136 l 281 256 l 429 373 l 281 486 l 280 608 l 503 440 l 503 302 m 221 302 l 0 136 l 0 255 l 145 372 l 0 486 l -1 608 l 221 440 l 221 302 "},"©":{"x_min":-3,"x_max":1008,"ha":1106,"o":"m 502 -7 q 123 151 263 -7 q -3 501 -3 294 q 123 851 -3 706 q 502 1011 263 1011 q 881 851 739 1011 q 1008 501 1008 708 q 883 151 1008 292 q 502 -7 744 -7 m 502 60 q 830 197 709 60 q 940 501 940 322 q 831 805 940 681 q 502 944 709 944 q 174 805 296 944 q 65 501 65 680 q 173 197 65 320 q 502 60 294 60 m 741 394 q 661 246 731 302 q 496 190 591 190 q 294 285 369 190 q 228 497 228 370 q 295 714 228 625 q 499 813 370 813 q 656 762 588 813 q 733 625 724 711 l 634 625 q 589 704 629 673 q 498 735 550 735 q 377 666 421 735 q 334 504 334 597 q 374 340 334 408 q 490 272 415 272 q 589 304 549 272 q 638 394 628 337 l 741 394 "},"ώ":{"x_min":0,"x_max":922,"ha":1030,"o":"m 687 1040 l 498 819 l 415 819 l 549 1040 l 687 1040 m 922 339 q 856 97 922 203 q 650 -26 780 -26 q 538 9 587 -26 q 461 103 489 44 q 387 12 436 46 q 277 -22 339 -22 q 69 97 147 -22 q 0 338 0 202 q 45 551 0 444 q 161 737 84 643 l 302 737 q 175 552 219 647 q 124 336 124 446 q 155 179 124 248 q 275 88 197 88 q 375 163 341 88 q 400 294 400 219 l 400 572 l 524 572 l 524 294 q 561 135 524 192 q 643 88 591 88 q 762 182 719 88 q 797 341 797 257 q 745 555 797 450 q 619 737 705 637 l 760 737 q 874 551 835 640 q 922 339 922 444 "},"^":{"x_min":193.0625,"x_max":598.609375,"ha":792,"o":"m 598 772 l 515 772 l 395 931 l 277 772 l 193 772 l 326 1013 l 462 1013 l 598 772 "},"«":{"x_min":0,"x_max":507.203125,"ha":604,"o":"m 506 136 l 284 302 l 284 440 l 506 608 l 507 485 l 360 371 l 506 255 l 506 136 m 222 136 l 0 302 l 0 440 l 222 608 l 221 486 l 73 373 l 222 256 l 222 136 "},"D":{"x_min":0,"x_max":828,"ha":935,"o":"m 389 1013 q 714 867 593 1013 q 828 521 828 729 q 712 161 828 309 q 382 0 587 0 l 0 0 l 0 1013 l 389 1013 m 376 124 q 607 247 523 124 q 681 510 681 355 q 607 771 681 662 q 376 896 522 896 l 139 896 l 139 124 l 376 124 "},"∙":{"x_min":0,"x_max":142,"ha":239,"o":"m 142 585 l 0 585 l 0 738 l 142 738 l 142 585 "},"ÿ":{"x_min":0,"x_max":47,"ha":125,"o":"m 47 3 q 37 -7 47 -7 q 28 0 30 -7 q 39 -4 32 -4 q 45 3 45 -1 l 37 0 q 28 9 28 0 q 39 19 28 19 l 47 16 l 47 19 l 47 3 m 37 1 q 44 8 44 1 q 37 16 44 16 q 30 8 30 16 q 37 1 30 1 m 26 1 l 23 22 l 14 0 l 3 22 l 3 3 l 0 25 l 13 1 l 22 25 l 26 1 "},"w":{"x_min":0,"x_max":1009.71875,"ha":1100,"o":"m 1009 738 l 783 0 l 658 0 l 501 567 l 345 0 l 222 0 l 0 738 l 130 738 l 284 174 l 432 737 l 576 738 l 721 173 l 881 737 l 1009 738 "},"$":{"x_min":0,"x_max":700,"ha":793,"o":"m 664 717 l 542 717 q 490 825 531 785 q 381 872 450 865 l 381 551 q 620 446 540 522 q 700 241 700 370 q 618 45 700 116 q 381 -25 536 -25 l 381 -152 l 307 -152 l 307 -25 q 81 62 162 -25 q 0 297 0 149 l 124 297 q 169 146 124 204 q 307 81 215 89 l 307 441 q 80 536 148 469 q 13 725 13 603 q 96 910 13 839 q 307 982 180 982 l 307 1077 l 381 1077 l 381 982 q 574 917 494 982 q 664 717 664 845 m 307 565 l 307 872 q 187 831 233 872 q 142 724 142 791 q 180 618 142 656 q 307 565 218 580 m 381 76 q 562 237 562 96 q 517 361 562 313 q 381 423 472 409 l 381 76 "},"\\\\":{"x_min":-0.015625,"x_max":425.0625,"ha":522,"o":"m 425 -129 l 337 -129 l 0 1041 l 83 1041 l 425 -129 "},"µ":{"x_min":0,"x_max":697.21875,"ha":747,"o":"m 697 -4 q 629 -14 658 -14 q 498 97 513 -14 q 422 9 470 41 q 313 -23 374 -23 q 207 4 258 -23 q 119 81 156 32 l 119 -278 l 0 -278 l 0 738 l 124 738 l 124 343 q 165 173 124 246 q 308 83 216 83 q 452 178 402 83 q 493 359 493 255 l 493 738 l 617 738 l 617 214 q 623 136 617 160 q 673 92 637 92 q 697 96 684 92 l 697 -4 "},"Ι":{"x_min":42,"x_max":181,"ha":297,"o":"m 181 0 l 42 0 l 42 1013 l 181 1013 l 181 0 "},"Ύ":{"x_min":0,"x_max":1144.5,"ha":1214,"o":"m 1144 1012 l 807 416 l 807 0 l 667 0 l 667 416 l 325 1012 l 465 1012 l 736 533 l 1004 1012 l 1144 1012 m 277 1040 l 83 799 l 0 799 l 140 1040 l 277 1040 "},"’":{"x_min":0,"x_max":139,"ha":236,"o":"m 139 851 q 102 737 139 784 q 0 669 65 690 l 0 734 q 59 787 42 741 q 72 873 72 821 l 0 873 l 0 1013 l 139 1013 l 139 851 "},"Ν":{"x_min":0,"x_max":801,"ha":915,"o":"m 801 0 l 651 0 l 131 822 l 131 0 l 0 0 l 0 1013 l 151 1013 l 670 191 l 670 1013 l 801 1013 l 801 0 "},"-":{"x_min":8.71875,"x_max":350.390625,"ha":478,"o":"m 350 317 l 8 317 l 8 428 l 350 428 l 350 317 "},"Q":{"x_min":0,"x_max":968,"ha":1072,"o":"m 954 5 l 887 -79 l 744 35 q 622 -11 687 2 q 483 -26 556 -26 q 127 130 262 -26 q 0 504 0 279 q 127 880 0 728 q 484 1041 262 1041 q 841 884 708 1041 q 968 507 968 735 q 933 293 968 398 q 832 104 899 188 l 954 5 m 723 191 q 802 330 777 248 q 828 499 828 412 q 744 790 828 673 q 483 922 650 922 q 228 791 322 922 q 142 505 142 673 q 227 221 142 337 q 487 91 323 91 q 632 123 566 91 l 520 215 l 587 301 l 723 191 "},"ς":{"x_min":1,"x_max":676.28125,"ha":740,"o":"m 676 460 l 551 460 q 498 595 542 546 q 365 651 448 651 q 199 578 263 651 q 136 401 136 505 q 266 178 136 241 q 508 106 387 142 q 640 -50 640 62 q 625 -158 640 -105 q 583 -278 611 -211 l 465 -278 q 498 -182 490 -211 q 515 -80 515 -126 q 381 12 515 -15 q 134 91 197 51 q 1 388 1 179 q 100 651 1 542 q 354 761 199 761 q 587 680 498 761 q 676 460 676 599 "},"M":{"x_min":0,"x_max":954,"ha":1067,"o":"m 954 0 l 819 0 l 819 869 l 537 0 l 405 0 l 128 866 l 128 0 l 0 0 l 0 1013 l 200 1013 l 472 160 l 757 1013 l 954 1013 l 954 0 "},"Ψ":{"x_min":0,"x_max":1006,"ha":1094,"o":"m 1006 678 q 914 319 1006 429 q 571 200 814 200 l 571 0 l 433 0 l 433 200 q 92 319 194 200 q 0 678 0 429 l 0 1013 l 139 1013 l 139 679 q 191 417 139 492 q 433 326 255 326 l 433 1013 l 571 1013 l 571 326 l 580 326 q 813 423 747 326 q 868 679 868 502 l 868 1013 l 1006 1013 l 1006 678 "},"C":{"x_min":0,"x_max":886,"ha":944,"o":"m 886 379 q 760 87 886 201 q 455 -26 634 -26 q 112 136 236 -26 q 0 509 0 283 q 118 882 0 737 q 469 1041 245 1041 q 748 955 630 1041 q 879 708 879 859 l 745 708 q 649 862 724 805 q 473 920 573 920 q 219 791 312 920 q 136 509 136 675 q 217 229 136 344 q 470 99 311 99 q 672 179 591 99 q 753 379 753 259 l 886 379 "},"!":{"x_min":0,"x_max":138,"ha":236,"o":"m 138 684 q 116 409 138 629 q 105 244 105 299 l 33 244 q 16 465 33 313 q 0 684 0 616 l 0 1013 l 138 1013 l 138 684 m 138 0 l 0 0 l 0 151 l 138 151 l 138 0 "},"{":{"x_min":0,"x_max":480.5625,"ha":578,"o":"m 480 -286 q 237 -213 303 -286 q 187 -45 187 -159 q 194 48 187 -15 q 201 141 201 112 q 164 264 201 225 q 0 314 118 314 l 0 417 q 164 471 119 417 q 201 605 201 514 q 199 665 201 644 q 193 772 193 769 q 241 941 193 887 q 480 1015 308 1015 l 480 915 q 336 866 375 915 q 306 742 306 828 q 310 662 306 717 q 314 577 314 606 q 288 452 314 500 q 176 365 256 391 q 289 275 257 337 q 314 143 314 226 q 313 84 314 107 q 310 -11 310 -5 q 339 -131 310 -94 q 480 -182 377 -182 l 480 -286 "},"X":{"x_min":-0.015625,"x_max":854.15625,"ha":940,"o":"m 854 0 l 683 0 l 423 409 l 166 0 l 0 0 l 347 519 l 18 1013 l 186 1013 l 428 637 l 675 1013 l 836 1013 l 504 520 l 854 0 "},"#":{"x_min":0,"x_max":963.890625,"ha":1061,"o":"m 963 690 l 927 590 l 719 590 l 655 410 l 876 410 l 840 310 l 618 310 l 508 -3 l 393 -2 l 506 309 l 329 310 l 215 -2 l 102 -3 l 212 310 l 0 310 l 36 410 l 248 409 l 312 590 l 86 590 l 120 690 l 347 690 l 459 1006 l 573 1006 l 462 690 l 640 690 l 751 1006 l 865 1006 l 754 690 l 963 690 m 606 590 l 425 590 l 362 410 l 543 410 l 606 590 "},"ι":{"x_min":42,"x_max":284,"ha":361,"o":"m 284 3 q 233 -10 258 -5 q 182 -15 207 -15 q 85 26 119 -15 q 42 200 42 79 l 42 738 l 167 738 l 168 215 q 172 141 168 157 q 226 101 183 101 q 248 103 239 101 q 284 112 257 104 l 284 3 "},"Ά":{"x_min":0,"x_max":906.953125,"ha":982,"o":"m 283 1040 l 88 799 l 5 799 l 145 1040 l 283 1040 m 906 0 l 756 0 l 650 303 l 251 303 l 143 0 l 0 0 l 376 1012 l 529 1012 l 906 0 m 609 421 l 452 866 l 293 421 l 609 421 "},")":{"x_min":0,"x_max":318,"ha":415,"o":"m 318 365 q 257 25 318 191 q 87 -290 197 -141 l 0 -290 q 140 21 93 -128 q 193 360 193 189 q 141 704 193 537 q 0 1024 97 850 l 87 1024 q 257 706 197 871 q 318 365 318 542 "},"ε":{"x_min":0,"x_max":634.71875,"ha":714,"o":"m 634 234 q 527 38 634 110 q 300 -25 433 -25 q 98 29 183 -25 q 0 204 0 93 q 37 314 0 265 q 128 390 67 353 q 56 460 82 419 q 26 555 26 505 q 114 712 26 654 q 295 763 191 763 q 499 700 416 763 q 589 515 589 631 l 478 515 q 419 618 464 580 q 307 657 374 657 q 207 630 253 657 q 151 547 151 598 q 238 445 151 469 q 389 434 280 434 l 389 331 l 349 331 q 206 315 255 331 q 125 210 125 287 q 183 107 125 145 q 302 76 233 76 q 436 117 379 76 q 509 234 493 159 l 634 234 "},"Δ":{"x_min":0,"x_max":952.78125,"ha":1028,"o":"m 952 0 l 0 0 l 400 1013 l 551 1013 l 952 0 m 762 124 l 476 867 l 187 124 l 762 124 "},"}":{"x_min":0,"x_max":481,"ha":578,"o":"m 481 314 q 318 262 364 314 q 282 136 282 222 q 284 65 282 97 q 293 -58 293 -48 q 241 -217 293 -166 q 0 -286 174 -286 l 0 -182 q 143 -130 105 -182 q 171 -2 171 -93 q 168 81 171 22 q 165 144 165 140 q 188 275 165 229 q 306 365 220 339 q 191 455 224 391 q 165 588 165 505 q 168 681 165 624 q 171 742 171 737 q 141 865 171 827 q 0 915 102 915 l 0 1015 q 243 942 176 1015 q 293 773 293 888 q 287 675 293 741 q 282 590 282 608 q 318 466 282 505 q 481 417 364 417 l 481 314 "},"‰":{"x_min":-3,"x_max":1672,"ha":1821,"o":"m 846 0 q 664 76 732 0 q 603 244 603 145 q 662 412 603 344 q 846 489 729 489 q 1027 412 959 489 q 1089 244 1089 343 q 1029 76 1089 144 q 846 0 962 0 m 845 103 q 945 143 910 103 q 981 243 981 184 q 947 340 981 301 q 845 385 910 385 q 745 342 782 385 q 709 243 709 300 q 742 147 709 186 q 845 103 781 103 m 888 986 l 284 -25 l 199 -25 l 803 986 l 888 986 m 241 468 q 58 545 126 468 q -3 715 -3 615 q 56 881 -3 813 q 238 958 124 958 q 421 881 353 958 q 483 712 483 813 q 423 544 483 612 q 241 468 356 468 m 241 855 q 137 811 175 855 q 100 710 100 768 q 136 612 100 653 q 240 572 172 572 q 344 614 306 572 q 382 713 382 656 q 347 810 382 771 q 241 855 308 855 m 1428 0 q 1246 76 1314 0 q 1185 244 1185 145 q 1244 412 1185 344 q 1428 489 1311 489 q 1610 412 1542 489 q 1672 244 1672 343 q 1612 76 1672 144 q 1428 0 1545 0 m 1427 103 q 1528 143 1492 103 q 1564 243 1564 184 q 1530 340 1564 301 q 1427 385 1492 385 q 1327 342 1364 385 q 1291 243 1291 300 q 1324 147 1291 186 q 1427 103 1363 103 "},"a":{"x_min":0,"x_max":698.609375,"ha":794,"o":"m 698 0 q 661 -12 679 -7 q 615 -17 643 -17 q 536 12 564 -17 q 500 96 508 41 q 384 6 456 37 q 236 -25 312 -25 q 65 31 130 -25 q 0 194 0 88 q 118 390 0 334 q 328 435 180 420 q 488 483 476 451 q 495 523 495 504 q 442 619 495 584 q 325 654 389 654 q 209 617 257 654 q 152 513 161 580 l 33 513 q 123 705 33 633 q 332 772 207 772 q 528 712 448 772 q 617 531 617 645 l 617 163 q 624 108 617 126 q 664 90 632 90 l 698 94 l 698 0 m 491 262 l 491 372 q 272 329 350 347 q 128 201 128 294 q 166 113 128 144 q 264 83 205 83 q 414 130 346 83 q 491 262 491 183 "},"—":{"x_min":0,"x_max":941.671875,"ha":1039,"o":"m 941 334 l 0 334 l 0 410 l 941 410 l 941 334 "},"=":{"x_min":8.71875,"x_max":780.953125,"ha":792,"o":"m 780 510 l 8 510 l 8 606 l 780 606 l 780 510 m 780 235 l 8 235 l 8 332 l 780 332 l 780 235 "},"N":{"x_min":0,"x_max":801,"ha":914,"o":"m 801 0 l 651 0 l 131 823 l 131 0 l 0 0 l 0 1013 l 151 1013 l 670 193 l 670 1013 l 801 1013 l 801 0 "},"ρ":{"x_min":0,"x_max":712,"ha":797,"o":"m 712 369 q 620 94 712 207 q 362 -26 521 -26 q 230 2 292 -26 q 119 83 167 30 l 119 -278 l 0 -278 l 0 362 q 91 643 0 531 q 355 764 190 764 q 617 647 517 764 q 712 369 712 536 m 583 366 q 530 559 583 480 q 359 651 469 651 q 190 562 252 651 q 135 370 135 483 q 189 176 135 257 q 359 85 250 85 q 528 175 466 85 q 583 366 583 254 "},"2":{"x_min":59,"x_max":731,"ha":792,"o":"m 731 0 l 59 0 q 197 314 59 188 q 457 487 199 315 q 598 691 598 580 q 543 819 598 772 q 411 867 488 867 q 272 811 328 867 q 209 630 209 747 l 81 630 q 182 901 81 805 q 408 986 271 986 q 629 909 536 986 q 731 694 731 826 q 613 449 731 541 q 378 316 495 383 q 201 122 235 234 l 731 122 l 731 0 "},"¯":{"x_min":0,"x_max":941.671875,"ha":938,"o":"m 941 1033 l 0 1033 l 0 1109 l 941 1109 l 941 1033 "},"Z":{"x_min":0,"x_max":779,"ha":849,"o":"m 779 0 l 0 0 l 0 113 l 621 896 l 40 896 l 40 1013 l 779 1013 l 778 887 l 171 124 l 779 124 l 779 0 "},"u":{"x_min":0,"x_max":617,"ha":729,"o":"m 617 0 l 499 0 l 499 110 q 391 10 460 45 q 246 -25 322 -25 q 61 58 127 -25 q 0 258 0 136 l 0 738 l 125 738 l 125 284 q 156 148 125 202 q 273 82 197 82 q 433 165 369 82 q 493 340 493 243 l 493 738 l 617 738 l 617 0 "},"k":{"x_min":0,"x_max":612.484375,"ha":697,"o":"m 612 738 l 338 465 l 608 0 l 469 0 l 251 382 l 121 251 l 121 0 l 0 0 l 0 1013 l 121 1013 l 121 402 l 456 738 l 612 738 "},"Η":{"x_min":0,"x_max":803,"ha":917,"o":"m 803 0 l 667 0 l 667 475 l 140 475 l 140 0 l 0 0 l 0 1013 l 140 1013 l 140 599 l 667 599 l 667 1013 l 803 1013 l 803 0 "},"Α":{"x_min":0,"x_max":906.953125,"ha":985,"o":"m 906 0 l 756 0 l 650 303 l 251 303 l 143 0 l 0 0 l 376 1013 l 529 1013 l 906 0 m 609 421 l 452 866 l 293 421 l 609 421 "},"s":{"x_min":0,"x_max":604,"ha":697,"o":"m 604 217 q 501 36 604 104 q 292 -23 411 -23 q 86 43 166 -23 q 0 238 0 114 l 121 237 q 175 122 121 164 q 300 85 223 85 q 415 112 363 85 q 479 207 479 147 q 361 309 479 276 q 140 372 141 370 q 21 544 21 426 q 111 708 21 647 q 298 761 190 761 q 492 705 413 761 q 583 531 583 643 l 462 531 q 412 625 462 594 q 298 657 363 657 q 199 636 242 657 q 143 558 143 608 q 262 454 143 486 q 484 394 479 397 q 604 217 604 341 "},"B":{"x_min":0,"x_max":778,"ha":876,"o":"m 580 546 q 724 469 670 535 q 778 311 778 403 q 673 83 778 171 q 432 0 575 0 l 0 0 l 0 1013 l 411 1013 q 629 957 541 1013 q 732 768 732 892 q 691 633 732 693 q 580 546 650 572 m 393 899 l 139 899 l 139 588 l 379 588 q 521 624 462 588 q 592 744 592 667 q 531 859 592 819 q 393 899 471 899 m 419 124 q 566 169 504 124 q 635 303 635 219 q 559 436 635 389 q 402 477 494 477 l 139 477 l 139 124 l 419 124 "},"…":{"x_min":0,"x_max":614,"ha":708,"o":"m 142 0 l 0 0 l 0 151 l 142 151 l 142 0 m 378 0 l 236 0 l 236 151 l 378 151 l 378 0 m 614 0 l 472 0 l 472 151 l 614 151 l 614 0 "},"?":{"x_min":0,"x_max":607,"ha":704,"o":"m 607 777 q 543 599 607 674 q 422 474 482 537 q 357 272 357 391 l 236 272 q 297 487 236 395 q 411 619 298 490 q 474 762 474 691 q 422 885 474 838 q 301 933 371 933 q 179 880 228 933 q 124 706 124 819 l 0 706 q 94 963 0 872 q 302 1044 177 1044 q 511 973 423 1044 q 607 777 607 895 m 370 0 l 230 0 l 230 151 l 370 151 l 370 0 "},"H":{"x_min":0,"x_max":803,"ha":915,"o":"m 803 0 l 667 0 l 667 475 l 140 475 l 140 0 l 0 0 l 0 1013 l 140 1013 l 140 599 l 667 599 l 667 1013 l 803 1013 l 803 0 "},"ν":{"x_min":0,"x_max":675,"ha":761,"o":"m 675 738 l 404 0 l 272 0 l 0 738 l 133 738 l 340 147 l 541 738 l 675 738 "},"c":{"x_min":1,"x_max":701.390625,"ha":775,"o":"m 701 264 q 584 53 681 133 q 353 -26 487 -26 q 91 91 188 -26 q 1 370 1 201 q 92 645 1 537 q 353 761 190 761 q 572 688 479 761 q 690 493 666 615 l 556 493 q 487 606 545 562 q 356 650 428 650 q 186 563 246 650 q 134 372 134 487 q 188 179 134 258 q 359 88 250 88 q 492 136 437 88 q 566 264 548 185 l 701 264 "},"¶":{"x_min":0,"x_max":566.671875,"ha":678,"o":"m 21 892 l 52 892 l 98 761 l 145 892 l 176 892 l 178 741 l 157 741 l 157 867 l 108 741 l 88 741 l 40 871 l 40 741 l 21 741 l 21 892 m 308 854 l 308 731 q 252 691 308 691 q 227 691 240 691 q 207 696 213 695 l 207 712 l 253 706 q 288 733 288 706 l 288 763 q 244 741 279 741 q 193 797 193 741 q 261 860 193 860 q 287 860 273 860 q 308 854 302 855 m 288 842 l 263 843 q 213 796 213 843 q 248 756 213 756 q 288 796 288 756 l 288 842 m 566 988 l 502 988 l 502 -1 l 439 -1 l 439 988 l 317 988 l 317 -1 l 252 -1 l 252 602 q 81 653 155 602 q 0 805 0 711 q 101 989 0 918 q 309 1053 194 1053 l 566 1053 l 566 988 "},"β":{"x_min":0,"x_max":660,"ha":745,"o":"m 471 550 q 610 450 561 522 q 660 280 660 378 q 578 64 660 151 q 367 -22 497 -22 q 239 5 299 -22 q 126 82 178 32 l 126 -278 l 0 -278 l 0 593 q 54 903 0 801 q 318 1042 127 1042 q 519 964 436 1042 q 603 771 603 887 q 567 644 603 701 q 471 550 532 586 m 337 79 q 476 138 418 79 q 535 279 535 198 q 427 437 535 386 q 226 477 344 477 l 226 583 q 398 620 329 583 q 486 762 486 668 q 435 884 486 833 q 312 935 384 935 q 169 861 219 935 q 126 698 126 797 l 126 362 q 170 169 126 242 q 337 79 224 79 "},"Μ":{"x_min":0,"x_max":954,"ha":1068,"o":"m 954 0 l 819 0 l 819 868 l 537 0 l 405 0 l 128 865 l 128 0 l 0 0 l 0 1013 l 199 1013 l 472 158 l 758 1013 l 954 1013 l 954 0 "},"Ό":{"x_min":0.109375,"x_max":1120,"ha":1217,"o":"m 1120 505 q 994 132 1120 282 q 642 -29 861 -29 q 290 130 422 -29 q 167 505 167 280 q 294 883 167 730 q 650 1046 430 1046 q 999 882 868 1046 q 1120 505 1120 730 m 977 504 q 896 784 977 669 q 644 915 804 915 q 391 785 484 915 q 307 504 307 669 q 391 224 307 339 q 644 95 486 95 q 894 224 803 95 q 977 504 977 339 m 277 1040 l 83 799 l 0 799 l 140 1040 l 277 1040 "},"Ή":{"x_min":0,"x_max":1158,"ha":1275,"o":"m 1158 0 l 1022 0 l 1022 475 l 496 475 l 496 0 l 356 0 l 356 1012 l 496 1012 l 496 599 l 1022 599 l 1022 1012 l 1158 1012 l 1158 0 m 277 1040 l 83 799 l 0 799 l 140 1040 l 277 1040 "},"•":{"x_min":0,"x_max":663.890625,"ha":775,"o":"m 663 529 q 566 293 663 391 q 331 196 469 196 q 97 294 194 196 q 0 529 0 393 q 96 763 0 665 q 331 861 193 861 q 566 763 469 861 q 663 529 663 665 "},"¥":{"x_min":0.1875,"x_max":819.546875,"ha":886,"o":"m 563 561 l 697 561 l 696 487 l 520 487 l 482 416 l 482 380 l 697 380 l 695 308 l 482 308 l 482 0 l 342 0 l 342 308 l 125 308 l 125 380 l 342 380 l 342 417 l 303 487 l 125 487 l 125 561 l 258 561 l 0 1013 l 140 1013 l 411 533 l 679 1013 l 819 1013 l 563 561 "},"(":{"x_min":0,"x_max":318.0625,"ha":415,"o":"m 318 -290 l 230 -290 q 61 23 122 -142 q 0 365 0 190 q 62 712 0 540 q 230 1024 119 869 l 318 1024 q 175 705 219 853 q 125 360 125 542 q 176 22 125 187 q 318 -290 223 -127 "},"U":{"x_min":0,"x_max":796,"ha":904,"o":"m 796 393 q 681 93 796 212 q 386 -25 566 -25 q 101 95 208 -25 q 0 393 0 211 l 0 1013 l 138 1013 l 138 391 q 204 191 138 270 q 394 107 276 107 q 586 191 512 107 q 656 391 656 270 l 656 1013 l 796 1013 l 796 393 "},"γ":{"x_min":0.5,"x_max":744.953125,"ha":822,"o":"m 744 737 l 463 54 l 463 -278 l 338 -278 l 338 54 l 154 495 q 104 597 124 569 q 13 651 67 651 l 0 651 l 0 751 l 39 753 q 168 711 121 753 q 242 594 207 676 l 403 208 l 617 737 l 744 737 "},"α":{"x_min":0,"x_max":765.5625,"ha":809,"o":"m 765 -4 q 698 -14 726 -14 q 564 97 586 -14 q 466 7 525 40 q 337 -26 407 -26 q 88 98 186 -26 q 0 369 0 212 q 88 637 0 525 q 337 760 184 760 q 465 728 407 760 q 563 637 524 696 l 563 739 l 685 739 l 685 222 q 693 141 685 168 q 748 94 708 94 q 765 96 760 94 l 765 -4 m 584 371 q 531 562 584 485 q 360 653 470 653 q 192 566 254 653 q 135 379 135 489 q 186 181 135 261 q 358 84 247 84 q 528 176 465 84 q 584 371 584 260 "},"F":{"x_min":0,"x_max":683.328125,"ha":717,"o":"m 683 888 l 140 888 l 140 583 l 613 583 l 613 458 l 140 458 l 140 0 l 0 0 l 0 1013 l 683 1013 l 683 888 "},"­":{"x_min":0,"x_max":705.5625,"ha":803,"o":"m 705 334 l 0 334 l 0 410 l 705 410 l 705 334 "},":":{"x_min":0,"x_max":142,"ha":239,"o":"m 142 585 l 0 585 l 0 738 l 142 738 l 142 585 m 142 0 l 0 0 l 0 151 l 142 151 l 142 0 "},"Χ":{"x_min":0,"x_max":854.171875,"ha":935,"o":"m 854 0 l 683 0 l 423 409 l 166 0 l 0 0 l 347 519 l 18 1013 l 186 1013 l 427 637 l 675 1013 l 836 1013 l 504 521 l 854 0 "},"*":{"x_min":116,"x_max":674,"ha":792,"o":"m 674 768 l 475 713 l 610 544 l 517 477 l 394 652 l 272 478 l 178 544 l 314 713 l 116 766 l 153 876 l 341 812 l 342 1013 l 446 1013 l 446 811 l 635 874 l 674 768 "},"†":{"x_min":0,"x_max":777,"ha":835,"o":"m 458 804 l 777 804 l 777 683 l 458 683 l 458 0 l 319 0 l 319 681 l 0 683 l 0 804 l 319 804 l 319 1015 l 458 1013 l 458 804 "},"°":{"x_min":0,"x_max":347,"ha":444,"o":"m 173 802 q 43 856 91 802 q 0 977 0 905 q 45 1101 0 1049 q 173 1153 90 1153 q 303 1098 255 1153 q 347 977 347 1049 q 303 856 347 905 q 173 802 256 802 m 173 884 q 238 910 214 884 q 262 973 262 937 q 239 1038 262 1012 q 173 1064 217 1064 q 108 1037 132 1064 q 85 973 85 1010 q 108 910 85 937 q 173 884 132 884 "},"V":{"x_min":0,"x_max":862.71875,"ha":940,"o":"m 862 1013 l 505 0 l 361 0 l 0 1013 l 143 1013 l 434 165 l 718 1012 l 862 1013 "},"Ξ":{"x_min":0,"x_max":734.71875,"ha":763,"o":"m 723 889 l 9 889 l 9 1013 l 723 1013 l 723 889 m 673 463 l 61 463 l 61 589 l 673 589 l 673 463 m 734 0 l 0 0 l 0 124 l 734 124 l 734 0 "},"\xA0":{"x_min":0,"x_max":0,"ha":853},"Ϋ":{"x_min":0.328125,"x_max":819.515625,"ha":889,"o":"m 588 1046 l 460 1046 l 460 1189 l 588 1189 l 588 1046 m 360 1046 l 232 1046 l 232 1189 l 360 1189 l 360 1046 m 819 1012 l 482 416 l 482 0 l 342 0 l 342 416 l 0 1012 l 140 1012 l 411 533 l 679 1012 l 819 1012 "},"0":{"x_min":73,"x_max":715,"ha":792,"o":"m 394 -29 q 153 129 242 -29 q 73 479 73 272 q 152 829 73 687 q 394 989 241 989 q 634 829 545 989 q 715 479 715 684 q 635 129 715 270 q 394 -29 546 -29 m 394 89 q 546 211 489 89 q 598 479 598 322 q 548 748 598 640 q 394 871 491 871 q 241 748 298 871 q 190 479 190 637 q 239 211 190 319 q 394 89 296 89 "},"”":{"x_min":0,"x_max":347,"ha":454,"o":"m 139 851 q 102 737 139 784 q 0 669 65 690 l 0 734 q 59 787 42 741 q 72 873 72 821 l 0 873 l 0 1013 l 139 1013 l 139 851 m 347 851 q 310 737 347 784 q 208 669 273 690 l 208 734 q 267 787 250 741 q 280 873 280 821 l 208 873 l 208 1013 l 347 1013 l 347 851 "},"@":{"x_min":0,"x_max":1260,"ha":1357,"o":"m 1098 -45 q 877 -160 1001 -117 q 633 -203 752 -203 q 155 -29 327 -203 q 0 360 0 127 q 176 802 0 616 q 687 1008 372 1008 q 1123 854 969 1008 q 1260 517 1260 718 q 1155 216 1260 341 q 868 82 1044 82 q 772 106 801 82 q 737 202 737 135 q 647 113 700 144 q 527 82 594 82 q 367 147 420 82 q 314 312 314 212 q 401 565 314 452 q 639 690 498 690 q 810 588 760 690 l 849 668 l 938 668 q 877 441 900 532 q 833 226 833 268 q 853 182 833 198 q 902 167 873 167 q 1088 272 1012 167 q 1159 512 1159 372 q 1051 793 1159 681 q 687 925 925 925 q 248 747 415 925 q 97 361 97 586 q 226 26 97 159 q 627 -122 370 -122 q 856 -87 737 -122 q 1061 8 976 -53 l 1098 -45 m 786 488 q 738 580 777 545 q 643 615 700 615 q 483 517 548 615 q 425 322 425 430 q 457 203 425 250 q 552 156 490 156 q 722 273 665 156 q 786 488 738 309 "},"Ί":{"x_min":0,"x_max":499,"ha":613,"o":"m 277 1040 l 83 799 l 0 799 l 140 1040 l 277 1040 m 499 0 l 360 0 l 360 1012 l 499 1012 l 499 0 "},"i":{"x_min":14,"x_max":136,"ha":275,"o":"m 136 873 l 14 873 l 14 1013 l 136 1013 l 136 873 m 136 0 l 14 0 l 14 737 l 136 737 l 136 0 "},"Β":{"x_min":0,"x_max":778,"ha":877,"o":"m 580 545 q 724 468 671 534 q 778 310 778 402 q 673 83 778 170 q 432 0 575 0 l 0 0 l 0 1013 l 411 1013 q 629 957 541 1013 q 732 768 732 891 q 691 632 732 692 q 580 545 650 571 m 393 899 l 139 899 l 139 587 l 379 587 q 521 623 462 587 q 592 744 592 666 q 531 859 592 819 q 393 899 471 899 m 419 124 q 566 169 504 124 q 635 302 635 219 q 559 435 635 388 q 402 476 494 476 l 139 476 l 139 124 l 419 124 "},"υ":{"x_min":0,"x_max":617,"ha":725,"o":"m 617 352 q 540 94 617 199 q 308 -24 455 -24 q 76 94 161 -24 q 0 352 0 199 l 0 739 l 126 739 l 126 355 q 169 185 126 257 q 312 98 220 98 q 451 185 402 98 q 492 355 492 257 l 492 739 l 617 739 l 617 352 "},"]":{"x_min":0,"x_max":275,"ha":372,"o":"m 275 -281 l 0 -281 l 0 -187 l 151 -187 l 151 920 l 0 920 l 0 1013 l 275 1013 l 275 -281 "},"m":{"x_min":0,"x_max":1019,"ha":1128,"o":"m 1019 0 l 897 0 l 897 454 q 860 591 897 536 q 739 660 816 660 q 613 586 659 660 q 573 436 573 522 l 573 0 l 447 0 l 447 455 q 412 591 447 535 q 294 657 372 657 q 165 586 213 657 q 122 437 122 521 l 122 0 l 0 0 l 0 738 l 117 738 l 117 640 q 202 730 150 697 q 316 763 254 763 q 437 730 381 763 q 525 642 494 697 q 621 731 559 700 q 753 763 682 763 q 943 694 867 763 q 1019 512 1019 625 l 1019 0 "},"χ":{"x_min":8.328125,"x_max":780.5625,"ha":815,"o":"m 780 -278 q 715 -294 747 -294 q 616 -257 663 -294 q 548 -175 576 -227 l 379 133 l 143 -277 l 9 -277 l 313 254 l 163 522 q 127 586 131 580 q 36 640 91 640 q 8 637 27 640 l 8 752 l 52 757 q 162 719 113 757 q 236 627 200 690 l 383 372 l 594 737 l 726 737 l 448 250 l 625 -69 q 670 -153 647 -110 q 743 -188 695 -188 q 780 -184 759 -188 l 780 -278 "},"8":{"x_min":55,"x_max":736,"ha":792,"o":"m 571 527 q 694 424 652 491 q 736 280 736 358 q 648 71 736 158 q 395 -26 551 -26 q 142 69 238 -26 q 55 279 55 157 q 96 425 55 359 q 220 527 138 491 q 120 615 153 562 q 88 726 88 668 q 171 904 88 827 q 395 986 261 986 q 618 905 529 986 q 702 727 702 830 q 670 616 702 667 q 571 527 638 565 m 394 565 q 519 610 475 565 q 563 717 563 655 q 521 823 563 781 q 392 872 474 872 q 265 824 312 872 q 224 720 224 783 q 265 613 224 656 q 394 565 312 565 m 395 91 q 545 150 488 91 q 597 280 597 204 q 546 408 597 355 q 395 465 492 465 q 244 408 299 465 q 194 280 194 356 q 244 150 194 203 q 395 91 299 91 "},"ί":{"x_min":42,"x_max":326.71875,"ha":361,"o":"m 284 3 q 233 -10 258 -5 q 182 -15 207 -15 q 85 26 119 -15 q 42 200 42 79 l 42 737 l 167 737 l 168 215 q 172 141 168 157 q 226 101 183 101 q 248 102 239 101 q 284 112 257 104 l 284 3 m 326 1040 l 137 819 l 54 819 l 189 1040 l 326 1040 "},"Ζ":{"x_min":0,"x_max":779.171875,"ha":850,"o":"m 779 0 l 0 0 l 0 113 l 620 896 l 40 896 l 40 1013 l 779 1013 l 779 887 l 170 124 l 779 124 l 779 0 "},"R":{"x_min":0,"x_max":781.953125,"ha":907,"o":"m 781 0 l 623 0 q 587 242 590 52 q 407 433 585 433 l 138 433 l 138 0 l 0 0 l 0 1013 l 396 1013 q 636 946 539 1013 q 749 731 749 868 q 711 597 749 659 q 608 502 674 534 q 718 370 696 474 q 729 207 722 352 q 781 26 736 62 l 781 0 m 373 551 q 533 594 465 551 q 614 731 614 645 q 532 859 614 815 q 373 896 465 896 l 138 896 l 138 551 l 373 551 "},"o":{"x_min":0,"x_max":713,"ha":821,"o":"m 357 -25 q 94 91 194 -25 q 0 368 0 202 q 93 642 0 533 q 357 761 193 761 q 618 644 518 761 q 713 368 713 533 q 619 91 713 201 q 357 -25 521 -25 m 357 85 q 528 175 465 85 q 584 369 584 255 q 529 562 584 484 q 357 651 467 651 q 189 560 250 651 q 135 369 135 481 q 187 177 135 257 q 357 85 250 85 "},"5":{"x_min":54.171875,"x_max":738,"ha":792,"o":"m 738 314 q 626 60 738 153 q 382 -23 526 -23 q 155 47 248 -23 q 54 256 54 125 l 183 256 q 259 132 204 174 q 382 91 314 91 q 533 149 471 91 q 602 314 602 213 q 538 469 602 411 q 386 528 475 528 q 284 506 332 528 q 197 439 237 484 l 81 439 l 159 958 l 684 958 l 684 840 l 254 840 l 214 579 q 306 627 258 612 q 407 643 354 643 q 636 552 540 643 q 738 314 738 457 "},"7":{"x_min":58.71875,"x_max":730.953125,"ha":792,"o":"m 730 839 q 469 448 560 641 q 335 0 378 255 l 192 0 q 328 441 235 252 q 593 830 421 630 l 58 830 l 58 958 l 730 958 l 730 839 "},"K":{"x_min":0,"x_max":819.46875,"ha":906,"o":"m 819 0 l 649 0 l 294 509 l 139 355 l 139 0 l 0 0 l 0 1013 l 139 1013 l 139 526 l 626 1013 l 809 1013 l 395 600 l 819 0 "},",":{"x_min":0,"x_max":142,"ha":239,"o":"m 142 -12 q 105 -132 142 -82 q 0 -205 68 -182 l 0 -138 q 57 -82 40 -124 q 70 0 70 -51 l 0 0 l 0 151 l 142 151 l 142 -12 "},"d":{"x_min":0,"x_max":683,"ha":796,"o":"m 683 0 l 564 0 l 564 93 q 456 6 516 38 q 327 -25 395 -25 q 87 100 181 -25 q 0 365 0 215 q 90 639 0 525 q 343 763 187 763 q 564 647 486 763 l 564 1013 l 683 1013 l 683 0 m 582 373 q 529 562 582 484 q 361 653 468 653 q 190 561 253 653 q 135 365 135 479 q 189 175 135 254 q 358 85 251 85 q 529 178 468 85 q 582 373 582 258 "},"¨":{"x_min":-109,"x_max":247,"ha":232,"o":"m 247 1046 l 119 1046 l 119 1189 l 247 1189 l 247 1046 m 19 1046 l -109 1046 l -109 1189 l 19 1189 l 19 1046 "},"E":{"x_min":0,"x_max":736.109375,"ha":789,"o":"m 736 0 l 0 0 l 0 1013 l 725 1013 l 725 889 l 139 889 l 139 585 l 677 585 l 677 467 l 139 467 l 139 125 l 736 125 l 736 0 "},"Y":{"x_min":0,"x_max":820,"ha":886,"o":"m 820 1013 l 482 416 l 482 0 l 342 0 l 342 416 l 0 1013 l 140 1013 l 411 534 l 679 1012 l 820 1013 "},"\\"":{"x_min":0,"x_max":299,"ha":396,"o":"m 299 606 l 203 606 l 203 988 l 299 988 l 299 606 m 96 606 l 0 606 l 0 988 l 96 988 l 96 606 "},"‹":{"x_min":17.984375,"x_max":773.609375,"ha":792,"o":"m 773 40 l 18 376 l 17 465 l 773 799 l 773 692 l 159 420 l 773 149 l 773 40 "},"„":{"x_min":0,"x_max":364,"ha":467,"o":"m 141 -12 q 104 -132 141 -82 q 0 -205 67 -182 l 0 -138 q 56 -82 40 -124 q 69 0 69 -51 l 0 0 l 0 151 l 141 151 l 141 -12 m 364 -12 q 327 -132 364 -82 q 222 -205 290 -182 l 222 -138 q 279 -82 262 -124 q 292 0 292 -51 l 222 0 l 222 151 l 364 151 l 364 -12 "},"δ":{"x_min":1,"x_max":710,"ha":810,"o":"m 710 360 q 616 87 710 196 q 356 -28 518 -28 q 99 82 197 -28 q 1 356 1 192 q 100 606 1 509 q 355 703 199 703 q 180 829 288 754 q 70 903 124 866 l 70 1012 l 643 1012 l 643 901 l 258 901 q 462 763 422 794 q 636 592 577 677 q 710 360 710 485 m 584 365 q 552 501 584 447 q 451 602 521 555 q 372 611 411 611 q 197 541 258 611 q 136 355 136 472 q 190 171 136 245 q 358 85 252 85 q 528 173 465 85 q 584 365 584 252 "},"έ":{"x_min":0,"x_max":634.71875,"ha":714,"o":"m 634 234 q 527 38 634 110 q 300 -25 433 -25 q 98 29 183 -25 q 0 204 0 93 q 37 313 0 265 q 128 390 67 352 q 56 459 82 419 q 26 555 26 505 q 114 712 26 654 q 295 763 191 763 q 499 700 416 763 q 589 515 589 631 l 478 515 q 419 618 464 580 q 307 657 374 657 q 207 630 253 657 q 151 547 151 598 q 238 445 151 469 q 389 434 280 434 l 389 331 l 349 331 q 206 315 255 331 q 125 210 125 287 q 183 107 125 145 q 302 76 233 76 q 436 117 379 76 q 509 234 493 159 l 634 234 m 520 1040 l 331 819 l 248 819 l 383 1040 l 520 1040 "},"ω":{"x_min":0,"x_max":922,"ha":1031,"o":"m 922 339 q 856 97 922 203 q 650 -26 780 -26 q 538 9 587 -26 q 461 103 489 44 q 387 12 436 46 q 277 -22 339 -22 q 69 97 147 -22 q 0 339 0 203 q 45 551 0 444 q 161 738 84 643 l 302 738 q 175 553 219 647 q 124 336 124 446 q 155 179 124 249 q 275 88 197 88 q 375 163 341 88 q 400 294 400 219 l 400 572 l 524 572 l 524 294 q 561 135 524 192 q 643 88 591 88 q 762 182 719 88 q 797 342 797 257 q 745 556 797 450 q 619 738 705 638 l 760 738 q 874 551 835 640 q 922 339 922 444 "},"´":{"x_min":0,"x_max":96,"ha":251,"o":"m 96 606 l 0 606 l 0 988 l 96 988 l 96 606 "},"±":{"x_min":11,"x_max":781,"ha":792,"o":"m 781 490 l 446 490 l 446 255 l 349 255 l 349 490 l 11 490 l 11 586 l 349 586 l 349 819 l 446 819 l 446 586 l 781 586 l 781 490 m 781 21 l 11 21 l 11 115 l 781 115 l 781 21 "},"|":{"x_min":343,"x_max":449,"ha":792,"o":"m 449 462 l 343 462 l 343 986 l 449 986 l 449 462 m 449 -242 l 343 -242 l 343 280 l 449 280 l 449 -242 "},"ϋ":{"x_min":0,"x_max":617,"ha":725,"o":"m 482 800 l 372 800 l 372 925 l 482 925 l 482 800 m 239 800 l 129 800 l 129 925 l 239 925 l 239 800 m 617 352 q 540 93 617 199 q 308 -24 455 -24 q 76 93 161 -24 q 0 352 0 199 l 0 738 l 126 738 l 126 354 q 169 185 126 257 q 312 98 220 98 q 451 185 402 98 q 492 354 492 257 l 492 738 l 617 738 l 617 352 "},"§":{"x_min":0,"x_max":593,"ha":690,"o":"m 593 425 q 554 312 593 369 q 467 233 516 254 q 537 83 537 172 q 459 -74 537 -12 q 288 -133 387 -133 q 115 -69 184 -133 q 47 96 47 -6 l 166 96 q 199 7 166 40 q 288 -26 232 -26 q 371 -5 332 -26 q 420 60 420 21 q 311 201 420 139 q 108 309 210 255 q 0 490 0 383 q 33 602 0 551 q 124 687 66 654 q 75 743 93 712 q 58 812 58 773 q 133 984 58 920 q 300 1043 201 1043 q 458 987 394 1043 q 529 814 529 925 l 411 814 q 370 908 404 877 q 289 939 336 939 q 213 911 246 939 q 180 841 180 883 q 286 720 180 779 q 484 612 480 615 q 593 425 593 534 m 467 409 q 355 544 467 473 q 196 630 228 612 q 146 587 162 609 q 124 525 124 558 q 239 387 124 462 q 398 298 369 315 q 448 345 429 316 q 467 409 467 375 "},"b":{"x_min":0,"x_max":685,"ha":783,"o":"m 685 372 q 597 99 685 213 q 347 -25 501 -25 q 219 5 277 -25 q 121 93 161 36 l 121 0 l 0 0 l 0 1013 l 121 1013 l 121 634 q 214 723 157 692 q 341 754 272 754 q 591 637 493 754 q 685 372 685 526 m 554 356 q 499 550 554 470 q 328 644 437 644 q 162 556 223 644 q 108 369 108 478 q 160 176 108 256 q 330 83 221 83 q 498 169 435 83 q 554 356 554 245 "},"q":{"x_min":0,"x_max":683,"ha":876,"o":"m 683 -278 l 564 -278 l 564 97 q 474 8 533 39 q 345 -23 415 -23 q 91 93 188 -23 q 0 364 0 203 q 87 635 0 522 q 337 760 184 760 q 466 727 408 760 q 564 637 523 695 l 564 737 l 683 737 l 683 -278 m 582 375 q 527 564 582 488 q 358 652 466 652 q 190 565 253 652 q 135 377 135 488 q 189 179 135 261 q 361 84 251 84 q 530 179 469 84 q 582 375 582 260 "},"Ω":{"x_min":-0.171875,"x_max":969.5625,"ha":1068,"o":"m 969 0 l 555 0 l 555 123 q 744 308 675 194 q 814 558 814 423 q 726 812 814 709 q 484 922 633 922 q 244 820 334 922 q 154 567 154 719 q 223 316 154 433 q 412 123 292 199 l 412 0 l 0 0 l 0 124 l 217 124 q 68 327 122 210 q 15 572 15 444 q 144 911 15 781 q 484 1041 274 1041 q 822 909 691 1041 q 953 569 953 777 q 899 326 953 443 q 750 124 846 210 l 969 124 l 969 0 "},"ύ":{"x_min":0,"x_max":617,"ha":725,"o":"m 617 352 q 540 93 617 199 q 308 -24 455 -24 q 76 93 161 -24 q 0 352 0 199 l 0 738 l 126 738 l 126 354 q 169 185 126 257 q 312 98 220 98 q 451 185 402 98 q 492 354 492 257 l 492 738 l 617 738 l 617 352 m 535 1040 l 346 819 l 262 819 l 397 1040 l 535 1040 "},"z":{"x_min":-0.015625,"x_max":613.890625,"ha":697,"o":"m 613 0 l 0 0 l 0 100 l 433 630 l 20 630 l 20 738 l 594 738 l 593 636 l 163 110 l 613 110 l 613 0 "},"™":{"x_min":0,"x_max":894,"ha":1000,"o":"m 389 951 l 229 951 l 229 503 l 160 503 l 160 951 l 0 951 l 0 1011 l 389 1011 l 389 951 m 894 503 l 827 503 l 827 939 l 685 503 l 620 503 l 481 937 l 481 503 l 417 503 l 417 1011 l 517 1011 l 653 580 l 796 1010 l 894 1011 l 894 503 "},"ή":{"x_min":0.78125,"x_max":697,"ha":810,"o":"m 697 -278 l 572 -278 l 572 454 q 540 587 572 536 q 425 650 501 650 q 271 579 337 650 q 206 420 206 509 l 206 0 l 81 0 l 81 489 q 73 588 81 562 q 0 644 56 644 l 0 741 q 68 755 38 755 q 158 721 124 755 q 200 630 193 687 q 297 726 234 692 q 434 761 359 761 q 620 692 544 761 q 697 516 697 624 l 697 -278 m 479 1040 l 290 819 l 207 819 l 341 1040 l 479 1040 "},"Θ":{"x_min":0,"x_max":960,"ha":1056,"o":"m 960 507 q 833 129 960 280 q 476 -32 698 -32 q 123 129 255 -32 q 0 507 0 280 q 123 883 0 732 q 476 1045 255 1045 q 832 883 696 1045 q 960 507 960 732 m 817 500 q 733 789 817 669 q 476 924 639 924 q 223 792 317 924 q 142 507 142 675 q 222 222 142 339 q 476 89 315 89 q 730 218 636 89 q 817 500 817 334 m 716 449 l 243 449 l 243 571 l 716 571 l 716 449 "},"®":{"x_min":-3,"x_max":1008,"ha":1106,"o":"m 503 532 q 614 562 566 532 q 672 658 672 598 q 614 747 672 716 q 503 772 569 772 l 338 772 l 338 532 l 503 532 m 502 -7 q 123 151 263 -7 q -3 501 -3 294 q 123 851 -3 706 q 502 1011 263 1011 q 881 851 739 1011 q 1008 501 1008 708 q 883 151 1008 292 q 502 -7 744 -7 m 502 60 q 830 197 709 60 q 940 501 940 322 q 831 805 940 681 q 502 944 709 944 q 174 805 296 944 q 65 501 65 680 q 173 197 65 320 q 502 60 294 60 m 788 146 l 678 146 q 653 316 655 183 q 527 449 652 449 l 338 449 l 338 146 l 241 146 l 241 854 l 518 854 q 688 808 621 854 q 766 658 766 755 q 739 563 766 607 q 668 497 713 519 q 751 331 747 472 q 788 164 756 190 l 788 146 "},"~":{"x_min":0,"x_max":833,"ha":931,"o":"m 833 958 q 778 753 833 831 q 594 665 716 665 q 402 761 502 665 q 240 857 302 857 q 131 795 166 857 q 104 665 104 745 l 0 665 q 54 867 0 789 q 237 958 116 958 q 429 861 331 958 q 594 765 527 765 q 704 827 670 765 q 729 958 729 874 l 833 958 "},"Ε":{"x_min":0,"x_max":736.21875,"ha":778,"o":"m 736 0 l 0 0 l 0 1013 l 725 1013 l 725 889 l 139 889 l 139 585 l 677 585 l 677 467 l 139 467 l 139 125 l 736 125 l 736 0 "},"³":{"x_min":0,"x_max":450,"ha":547,"o":"m 450 552 q 379 413 450 464 q 220 366 313 366 q 69 414 130 366 q 0 567 0 470 l 85 567 q 126 470 85 504 q 225 437 168 437 q 320 467 280 437 q 360 552 360 498 q 318 632 360 608 q 213 657 276 657 q 195 657 203 657 q 176 657 181 657 l 176 722 q 279 733 249 722 q 334 815 334 752 q 300 881 334 856 q 220 907 267 907 q 133 875 169 907 q 97 781 97 844 l 15 781 q 78 926 15 875 q 220 972 135 972 q 364 930 303 972 q 426 817 426 888 q 344 697 426 733 q 421 642 392 681 q 450 552 450 603 "},"[":{"x_min":0,"x_max":273.609375,"ha":371,"o":"m 273 -281 l 0 -281 l 0 1013 l 273 1013 l 273 920 l 124 920 l 124 -187 l 273 -187 l 273 -281 "},"L":{"x_min":0,"x_max":645.828125,"ha":696,"o":"m 645 0 l 0 0 l 0 1013 l 140 1013 l 140 126 l 645 126 l 645 0 "},"σ":{"x_min":0,"x_max":803.390625,"ha":894,"o":"m 803 628 l 633 628 q 713 368 713 512 q 618 93 713 204 q 357 -25 518 -25 q 94 91 194 -25 q 0 368 0 201 q 94 644 0 533 q 356 761 194 761 q 481 750 398 761 q 608 739 564 739 l 803 739 l 803 628 m 360 85 q 529 180 467 85 q 584 374 584 262 q 527 566 584 490 q 352 651 463 651 q 187 559 247 651 q 135 368 135 478 q 189 175 135 254 q 360 85 251 85 "},"ζ":{"x_min":0,"x_max":573,"ha":642,"o":"m 573 -40 q 553 -162 573 -97 q 510 -278 543 -193 l 400 -278 q 441 -187 428 -219 q 462 -90 462 -132 q 378 -14 462 -14 q 108 45 197 -14 q 0 290 0 117 q 108 631 0 462 q 353 901 194 767 l 55 901 l 55 1012 l 561 1012 l 561 924 q 261 669 382 831 q 128 301 128 489 q 243 117 128 149 q 458 98 350 108 q 573 -40 573 80 "},"θ":{"x_min":0,"x_max":674,"ha":778,"o":"m 674 496 q 601 160 674 304 q 336 -26 508 -26 q 73 153 165 -26 q 0 485 0 296 q 72 840 0 683 q 343 1045 166 1045 q 605 844 516 1045 q 674 496 674 692 m 546 579 q 498 798 546 691 q 336 935 437 935 q 178 798 237 935 q 126 579 137 701 l 546 579 m 546 475 l 126 475 q 170 233 126 348 q 338 80 230 80 q 504 233 447 80 q 546 475 546 346 "},"Ο":{"x_min":0,"x_max":958,"ha":1054,"o":"m 485 1042 q 834 883 703 1042 q 958 511 958 735 q 834 136 958 287 q 481 -26 701 -26 q 126 130 261 -26 q 0 504 0 279 q 127 880 0 729 q 485 1042 263 1042 m 480 98 q 731 225 638 98 q 815 504 815 340 q 733 783 815 670 q 480 913 640 913 q 226 785 321 913 q 142 504 142 671 q 226 224 142 339 q 480 98 319 98 "},"Γ":{"x_min":0,"x_max":705.28125,"ha":749,"o":"m 705 886 l 140 886 l 140 0 l 0 0 l 0 1012 l 705 1012 l 705 886 "}," ":{"x_min":0,"x_max":0,"ha":375},"%":{"x_min":-3,"x_max":1089,"ha":1186,"o":"m 845 0 q 663 76 731 0 q 602 244 602 145 q 661 412 602 344 q 845 489 728 489 q 1027 412 959 489 q 1089 244 1089 343 q 1029 76 1089 144 q 845 0 962 0 m 844 103 q 945 143 909 103 q 981 243 981 184 q 947 340 981 301 q 844 385 909 385 q 744 342 781 385 q 708 243 708 300 q 741 147 708 186 q 844 103 780 103 m 888 986 l 284 -25 l 199 -25 l 803 986 l 888 986 m 241 468 q 58 545 126 468 q -3 715 -3 615 q 56 881 -3 813 q 238 958 124 958 q 421 881 353 958 q 483 712 483 813 q 423 544 483 612 q 241 468 356 468 m 241 855 q 137 811 175 855 q 100 710 100 768 q 136 612 100 653 q 240 572 172 572 q 344 614 306 572 q 382 713 382 656 q 347 810 382 771 q 241 855 308 855 "},"P":{"x_min":0,"x_max":726,"ha":806,"o":"m 424 1013 q 640 931 555 1013 q 726 719 726 850 q 637 506 726 587 q 413 426 548 426 l 140 426 l 140 0 l 0 0 l 0 1013 l 424 1013 m 379 889 l 140 889 l 140 548 l 372 548 q 522 589 459 548 q 593 720 593 637 q 528 845 593 801 q 379 889 463 889 "},"Έ":{"x_min":0,"x_max":1078.21875,"ha":1118,"o":"m 1078 0 l 342 0 l 342 1013 l 1067 1013 l 1067 889 l 481 889 l 481 585 l 1019 585 l 1019 467 l 481 467 l 481 125 l 1078 125 l 1078 0 m 277 1040 l 83 799 l 0 799 l 140 1040 l 277 1040 "},"Ώ":{"x_min":0.125,"x_max":1136.546875,"ha":1235,"o":"m 1136 0 l 722 0 l 722 123 q 911 309 842 194 q 981 558 981 423 q 893 813 981 710 q 651 923 800 923 q 411 821 501 923 q 321 568 321 720 q 390 316 321 433 q 579 123 459 200 l 579 0 l 166 0 l 166 124 l 384 124 q 235 327 289 210 q 182 572 182 444 q 311 912 182 782 q 651 1042 441 1042 q 989 910 858 1042 q 1120 569 1120 778 q 1066 326 1120 443 q 917 124 1013 210 l 1136 124 l 1136 0 m 277 1040 l 83 800 l 0 800 l 140 1041 l 277 1040 "},"_":{"x_min":0,"x_max":705.5625,"ha":803,"o":"m 705 -334 l 0 -334 l 0 -234 l 705 -234 l 705 -334 "},"Ϊ":{"x_min":-110,"x_max":246,"ha":275,"o":"m 246 1046 l 118 1046 l 118 1189 l 246 1189 l 246 1046 m 18 1046 l -110 1046 l -110 1189 l 18 1189 l 18 1046 m 136 0 l 0 0 l 0 1012 l 136 1012 l 136 0 "},"+":{"x_min":23,"x_max":768,"ha":792,"o":"m 768 372 l 444 372 l 444 0 l 347 0 l 347 372 l 23 372 l 23 468 l 347 468 l 347 840 l 444 840 l 444 468 l 768 468 l 768 372 "},"½":{"x_min":0,"x_max":1050,"ha":1149,"o":"m 1050 0 l 625 0 q 712 178 625 108 q 878 277 722 187 q 967 385 967 328 q 932 456 967 429 q 850 484 897 484 q 759 450 798 484 q 721 352 721 416 l 640 352 q 706 502 640 448 q 851 551 766 551 q 987 509 931 551 q 1050 385 1050 462 q 976 251 1050 301 q 829 179 902 215 q 717 68 740 133 l 1050 68 l 1050 0 m 834 985 l 215 -28 l 130 -28 l 750 984 l 834 985 m 224 422 l 142 422 l 142 811 l 0 811 l 0 867 q 104 889 62 867 q 164 973 157 916 l 224 973 l 224 422 "},"Ρ":{"x_min":0,"x_max":720,"ha":783,"o":"m 424 1013 q 637 933 554 1013 q 720 723 720 853 q 633 508 720 591 q 413 426 546 426 l 140 426 l 140 0 l 0 0 l 0 1013 l 424 1013 m 378 889 l 140 889 l 140 548 l 371 548 q 521 589 458 548 q 592 720 592 637 q 527 845 592 801 q 378 889 463 889 "},"'":{"x_min":0,"x_max":139,"ha":236,"o":"m 139 851 q 102 737 139 784 q 0 669 65 690 l 0 734 q 59 787 42 741 q 72 873 72 821 l 0 873 l 0 1013 l 139 1013 l 139 851 "},"ª":{"x_min":0,"x_max":350,"ha":397,"o":"m 350 625 q 307 616 328 616 q 266 631 281 616 q 247 673 251 645 q 190 628 225 644 q 116 613 156 613 q 32 641 64 613 q 0 722 0 669 q 72 826 0 800 q 247 866 159 846 l 247 887 q 220 934 247 916 q 162 953 194 953 q 104 934 129 953 q 76 882 80 915 l 16 882 q 60 976 16 941 q 166 1011 104 1011 q 266 979 224 1011 q 308 891 308 948 l 308 706 q 311 679 308 688 q 331 670 315 670 l 350 672 l 350 625 m 247 757 l 247 811 q 136 790 175 798 q 64 726 64 773 q 83 682 64 697 q 132 667 103 667 q 207 690 174 667 q 247 757 247 718 "},"΅":{"x_min":0,"x_max":450,"ha":553,"o":"m 450 800 l 340 800 l 340 925 l 450 925 l 450 800 m 406 1040 l 212 800 l 129 800 l 269 1040 l 406 1040 m 110 800 l 0 800 l 0 925 l 110 925 l 110 800 "},"T":{"x_min":0,"x_max":777,"ha":835,"o":"m 777 894 l 458 894 l 458 0 l 319 0 l 319 894 l 0 894 l 0 1013 l 777 1013 l 777 894 "},"Φ":{"x_min":0,"x_max":915,"ha":997,"o":"m 527 0 l 389 0 l 389 122 q 110 231 220 122 q 0 509 0 340 q 110 785 0 677 q 389 893 220 893 l 389 1013 l 527 1013 l 527 893 q 804 786 693 893 q 915 509 915 679 q 805 231 915 341 q 527 122 696 122 l 527 0 m 527 226 q 712 310 641 226 q 779 507 779 389 q 712 705 779 627 q 527 787 641 787 l 527 226 m 389 226 l 389 787 q 205 698 275 775 q 136 505 136 620 q 206 308 136 391 q 389 226 276 226 "},"⁋":{"x_min":0,"x_max":0,"ha":694},"j":{"x_min":-77.78125,"x_max":167,"ha":349,"o":"m 167 871 l 42 871 l 42 1013 l 167 1013 l 167 871 m 167 -80 q 121 -231 167 -184 q -26 -278 76 -278 l -77 -278 l -77 -164 l -41 -164 q 26 -143 11 -164 q 42 -65 42 -122 l 42 737 l 167 737 l 167 -80 "},"Σ":{"x_min":0,"x_max":756.953125,"ha":819,"o":"m 756 0 l 0 0 l 0 107 l 395 523 l 22 904 l 22 1013 l 745 1013 l 745 889 l 209 889 l 566 523 l 187 125 l 756 125 l 756 0 "},"1":{"x_min":215.671875,"x_max":574,"ha":792,"o":"m 574 0 l 442 0 l 442 697 l 215 697 l 215 796 q 386 833 330 796 q 475 986 447 875 l 574 986 l 574 0 "},"›":{"x_min":18.0625,"x_max":774,"ha":792,"o":"m 774 376 l 18 40 l 18 149 l 631 421 l 18 692 l 18 799 l 774 465 l 774 376 "},"<":{"x_min":17.984375,"x_max":773.609375,"ha":792,"o":"m 773 40 l 18 376 l 17 465 l 773 799 l 773 692 l 159 420 l 773 149 l 773 40 "},"£":{"x_min":0,"x_max":704.484375,"ha":801,"o":"m 704 41 q 623 -10 664 5 q 543 -26 583 -26 q 359 15 501 -26 q 243 36 288 36 q 158 23 197 36 q 73 -21 119 10 l 6 76 q 125 195 90 150 q 175 331 175 262 q 147 443 175 383 l 0 443 l 0 512 l 108 512 q 43 734 43 623 q 120 929 43 854 q 358 1010 204 1010 q 579 936 487 1010 q 678 729 678 857 l 678 684 l 552 684 q 504 838 552 780 q 362 896 457 896 q 216 852 263 896 q 176 747 176 815 q 199 627 176 697 q 248 512 217 574 l 468 512 l 468 443 l 279 443 q 297 356 297 398 q 230 194 297 279 q 153 107 211 170 q 227 133 190 125 q 293 142 264 142 q 410 119 339 142 q 516 96 482 96 q 579 105 550 96 q 648 142 608 115 l 704 41 "},"t":{"x_min":0,"x_max":367,"ha":458,"o":"m 367 0 q 312 -5 339 -2 q 262 -8 284 -8 q 145 28 183 -8 q 108 143 108 64 l 108 638 l 0 638 l 0 738 l 108 738 l 108 944 l 232 944 l 232 738 l 367 738 l 367 638 l 232 638 l 232 185 q 248 121 232 140 q 307 102 264 102 q 345 104 330 102 q 367 107 360 107 l 367 0 "},"¬":{"x_min":0,"x_max":706,"ha":803,"o":"m 706 411 l 706 158 l 630 158 l 630 335 l 0 335 l 0 411 l 706 411 "},"λ":{"x_min":0,"x_max":750,"ha":803,"o":"m 750 -7 q 679 -15 716 -15 q 538 59 591 -15 q 466 214 512 97 l 336 551 l 126 0 l 0 0 l 270 705 q 223 837 247 770 q 116 899 190 899 q 90 898 100 899 l 90 1004 q 152 1011 125 1011 q 298 938 244 1011 q 373 783 326 901 l 605 192 q 649 115 629 136 q 716 95 669 95 l 736 95 q 750 97 745 97 l 750 -7 "},"W":{"x_min":0,"x_max":1263.890625,"ha":1351,"o":"m 1263 1013 l 995 0 l 859 0 l 627 837 l 405 0 l 265 0 l 0 1013 l 136 1013 l 342 202 l 556 1013 l 701 1013 l 921 207 l 1133 1012 l 1263 1013 "},">":{"x_min":18.0625,"x_max":774,"ha":792,"o":"m 774 376 l 18 40 l 18 149 l 631 421 l 18 692 l 18 799 l 774 465 l 774 376 "},"v":{"x_min":0,"x_max":675.15625,"ha":761,"o":"m 675 738 l 404 0 l 272 0 l 0 738 l 133 737 l 340 147 l 541 737 l 675 738 "},"τ":{"x_min":0.28125,"x_max":644.5,"ha":703,"o":"m 644 628 l 382 628 l 382 179 q 388 120 382 137 q 436 91 401 91 q 474 94 447 91 q 504 97 501 97 l 504 0 q 454 -9 482 -5 q 401 -14 426 -14 q 278 67 308 -14 q 260 233 260 118 l 260 628 l 0 628 l 0 739 l 644 739 l 644 628 "},"ξ":{"x_min":0,"x_max":624.9375,"ha":699,"o":"m 624 -37 q 608 -153 624 -96 q 563 -278 593 -211 l 454 -278 q 491 -183 486 -200 q 511 -83 511 -126 q 484 -23 511 -44 q 370 1 452 1 q 323 0 354 1 q 283 -1 293 -1 q 84 76 169 -1 q 0 266 0 154 q 56 431 0 358 q 197 538 108 498 q 94 613 134 562 q 54 730 54 665 q 77 823 54 780 q 143 901 101 867 l 27 901 l 27 1012 l 576 1012 l 576 901 l 380 901 q 244 863 303 901 q 178 745 178 820 q 312 600 178 636 q 532 582 380 582 l 532 479 q 276 455 361 479 q 118 281 118 410 q 165 173 118 217 q 274 120 208 133 q 494 101 384 110 q 624 -37 624 76 "},"&":{"x_min":-3,"x_max":894.25,"ha":992,"o":"m 894 0 l 725 0 l 624 123 q 471 0 553 40 q 306 -41 390 -41 q 168 -7 231 -41 q 62 92 105 26 q 14 187 31 139 q -3 276 -3 235 q 55 433 -3 358 q 248 581 114 508 q 170 689 196 640 q 137 817 137 751 q 214 985 137 922 q 384 1041 284 1041 q 548 988 483 1041 q 622 824 622 928 q 563 666 622 739 q 431 556 516 608 l 621 326 q 649 407 639 361 q 663 493 653 426 l 781 493 q 703 229 781 352 l 894 0 m 504 818 q 468 908 504 877 q 384 940 433 940 q 293 907 331 940 q 255 818 255 875 q 289 714 255 767 q 363 628 313 678 q 477 729 446 682 q 504 818 504 771 m 556 209 l 314 499 q 179 395 223 449 q 135 283 135 341 q 146 222 135 253 q 183 158 158 192 q 333 80 241 80 q 556 209 448 80 "},"Λ":{"x_min":0,"x_max":862.5,"ha":942,"o":"m 862 0 l 719 0 l 426 847 l 143 0 l 0 0 l 356 1013 l 501 1013 l 862 0 "},"I":{"x_min":41,"x_max":180,"ha":293,"o":"m 180 0 l 41 0 l 41 1013 l 180 1013 l 180 0 "},"G":{"x_min":0,"x_max":921,"ha":1011,"o":"m 921 0 l 832 0 l 801 136 q 655 15 741 58 q 470 -28 568 -28 q 126 133 259 -28 q 0 499 0 284 q 125 881 0 731 q 486 1043 259 1043 q 763 957 647 1043 q 905 709 890 864 l 772 709 q 668 866 747 807 q 486 926 589 926 q 228 795 322 926 q 142 507 142 677 q 228 224 142 342 q 483 94 323 94 q 712 195 625 94 q 796 435 796 291 l 477 435 l 477 549 l 921 549 l 921 0 "},"ΰ":{"x_min":0,"x_max":617,"ha":725,"o":"m 524 800 l 414 800 l 414 925 l 524 925 l 524 800 m 183 800 l 73 800 l 73 925 l 183 925 l 183 800 m 617 352 q 540 93 617 199 q 308 -24 455 -24 q 76 93 161 -24 q 0 352 0 199 l 0 738 l 126 738 l 126 354 q 169 185 126 257 q 312 98 220 98 q 451 185 402 98 q 492 354 492 257 l 492 738 l 617 738 l 617 352 m 489 1040 l 300 819 l 216 819 l 351 1040 l 489 1040 "},"\`":{"x_min":0,"x_max":138.890625,"ha":236,"o":"m 138 699 l 0 699 l 0 861 q 36 974 0 929 q 138 1041 72 1020 l 138 977 q 82 931 95 969 q 69 839 69 893 l 138 839 l 138 699 "},"·":{"x_min":0,"x_max":142,"ha":239,"o":"m 142 585 l 0 585 l 0 738 l 142 738 l 142 585 "},"Υ":{"x_min":0.328125,"x_max":819.515625,"ha":889,"o":"m 819 1013 l 482 416 l 482 0 l 342 0 l 342 416 l 0 1013 l 140 1013 l 411 533 l 679 1013 l 819 1013 "},"r":{"x_min":0,"x_max":355.5625,"ha":432,"o":"m 355 621 l 343 621 q 179 569 236 621 q 122 411 122 518 l 122 0 l 0 0 l 0 737 l 117 737 l 117 604 q 204 719 146 686 q 355 753 262 753 l 355 621 "},"x":{"x_min":0,"x_max":675,"ha":764,"o":"m 675 0 l 525 0 l 331 286 l 144 0 l 0 0 l 256 379 l 12 738 l 157 737 l 336 473 l 516 738 l 661 738 l 412 380 l 675 0 "},"μ":{"x_min":0,"x_max":696.609375,"ha":747,"o":"m 696 -4 q 628 -14 657 -14 q 498 97 513 -14 q 422 8 470 41 q 313 -24 374 -24 q 207 3 258 -24 q 120 80 157 31 l 120 -278 l 0 -278 l 0 738 l 124 738 l 124 343 q 165 172 124 246 q 308 82 216 82 q 451 177 402 82 q 492 358 492 254 l 492 738 l 616 738 l 616 214 q 623 136 616 160 q 673 92 636 92 q 696 95 684 92 l 696 -4 "},"h":{"x_min":0,"x_max":615,"ha":724,"o":"m 615 472 l 615 0 l 490 0 l 490 454 q 456 590 490 535 q 338 654 416 654 q 186 588 251 654 q 122 436 122 522 l 122 0 l 0 0 l 0 1013 l 122 1013 l 122 633 q 218 727 149 694 q 362 760 287 760 q 552 676 484 760 q 615 472 615 600 "},".":{"x_min":0,"x_max":142,"ha":239,"o":"m 142 0 l 0 0 l 0 151 l 142 151 l 142 0 "},"φ":{"x_min":-2,"x_max":878,"ha":974,"o":"m 496 -279 l 378 -279 l 378 -17 q 101 88 204 -17 q -2 367 -2 194 q 68 626 -2 510 q 283 758 151 758 l 283 646 q 167 537 209 626 q 133 373 133 462 q 192 177 133 254 q 378 93 259 93 l 378 758 q 445 764 426 763 q 476 765 464 765 q 765 659 653 765 q 878 377 878 553 q 771 96 878 209 q 496 -17 665 -17 l 496 -279 m 496 93 l 514 93 q 687 183 623 93 q 746 380 746 265 q 691 569 746 491 q 522 658 629 658 l 496 656 l 496 93 "},";":{"x_min":0,"x_max":142,"ha":239,"o":"m 142 585 l 0 585 l 0 738 l 142 738 l 142 585 m 142 -12 q 105 -132 142 -82 q 0 -206 68 -182 l 0 -138 q 58 -82 43 -123 q 68 0 68 -56 l 0 0 l 0 151 l 142 151 l 142 -12 "},"f":{"x_min":0,"x_max":378,"ha":472,"o":"m 378 638 l 246 638 l 246 0 l 121 0 l 121 638 l 0 638 l 0 738 l 121 738 q 137 935 121 887 q 290 1028 171 1028 q 320 1027 305 1028 q 378 1021 334 1026 l 378 908 q 323 918 346 918 q 257 870 273 918 q 246 780 246 840 l 246 738 l 378 738 l 378 638 "},"“":{"x_min":1,"x_max":348.21875,"ha":454,"o":"m 140 670 l 1 670 l 1 830 q 37 943 1 897 q 140 1011 74 990 l 140 947 q 82 900 97 940 q 68 810 68 861 l 140 810 l 140 670 m 348 670 l 209 670 l 209 830 q 245 943 209 897 q 348 1011 282 990 l 348 947 q 290 900 305 940 q 276 810 276 861 l 348 810 l 348 670 "},"A":{"x_min":0.03125,"x_max":906.953125,"ha":1008,"o":"m 906 0 l 756 0 l 648 303 l 251 303 l 142 0 l 0 0 l 376 1013 l 529 1013 l 906 0 m 610 421 l 452 867 l 293 421 l 610 421 "},"6":{"x_min":53,"x_max":739,"ha":792,"o":"m 739 312 q 633 62 739 162 q 400 -31 534 -31 q 162 78 257 -31 q 53 439 53 206 q 178 859 53 712 q 441 986 284 986 q 643 912 559 986 q 732 713 732 833 l 601 713 q 544 830 594 786 q 426 875 494 875 q 268 793 331 875 q 193 517 193 697 q 301 597 240 570 q 427 624 362 624 q 643 540 552 624 q 739 312 739 451 m 603 298 q 540 461 603 400 q 404 516 484 516 q 268 461 323 516 q 207 300 207 401 q 269 137 207 198 q 405 83 325 83 q 541 137 486 83 q 603 298 603 197 "},"‘":{"x_min":1,"x_max":139.890625,"ha":236,"o":"m 139 670 l 1 670 l 1 830 q 37 943 1 897 q 139 1011 74 990 l 139 947 q 82 900 97 940 q 68 810 68 861 l 139 810 l 139 670 "},"ϊ":{"x_min":-70,"x_max":283,"ha":361,"o":"m 283 800 l 173 800 l 173 925 l 283 925 l 283 800 m 40 800 l -70 800 l -70 925 l 40 925 l 40 800 m 283 3 q 232 -10 257 -5 q 181 -15 206 -15 q 84 26 118 -15 q 41 200 41 79 l 41 737 l 166 737 l 167 215 q 171 141 167 157 q 225 101 182 101 q 247 103 238 101 q 283 112 256 104 l 283 3 "},"π":{"x_min":-0.21875,"x_max":773.21875,"ha":857,"o":"m 773 -7 l 707 -11 q 575 40 607 -11 q 552 174 552 77 l 552 226 l 552 626 l 222 626 l 222 0 l 97 0 l 97 626 l 0 626 l 0 737 l 773 737 l 773 626 l 676 626 l 676 171 q 695 103 676 117 q 773 90 714 90 l 773 -7 "},"ά":{"x_min":0,"x_max":765.5625,"ha":809,"o":"m 765 -4 q 698 -14 726 -14 q 564 97 586 -14 q 466 7 525 40 q 337 -26 407 -26 q 88 98 186 -26 q 0 369 0 212 q 88 637 0 525 q 337 760 184 760 q 465 727 407 760 q 563 637 524 695 l 563 738 l 685 738 l 685 222 q 693 141 685 168 q 748 94 708 94 q 765 95 760 94 l 765 -4 m 584 371 q 531 562 584 485 q 360 653 470 653 q 192 566 254 653 q 135 379 135 489 q 186 181 135 261 q 358 84 247 84 q 528 176 465 84 q 584 371 584 260 m 604 1040 l 415 819 l 332 819 l 466 1040 l 604 1040 "},"O":{"x_min":0,"x_max":958,"ha":1057,"o":"m 485 1041 q 834 882 702 1041 q 958 512 958 734 q 834 136 958 287 q 481 -26 702 -26 q 126 130 261 -26 q 0 504 0 279 q 127 880 0 728 q 485 1041 263 1041 m 480 98 q 731 225 638 98 q 815 504 815 340 q 733 783 815 669 q 480 912 640 912 q 226 784 321 912 q 142 504 142 670 q 226 224 142 339 q 480 98 319 98 "},"n":{"x_min":0,"x_max":615,"ha":724,"o":"m 615 463 l 615 0 l 490 0 l 490 454 q 453 592 490 537 q 331 656 410 656 q 178 585 240 656 q 117 421 117 514 l 117 0 l 0 0 l 0 738 l 117 738 l 117 630 q 218 728 150 693 q 359 764 286 764 q 552 675 484 764 q 615 463 615 593 "},"3":{"x_min":54,"x_max":737,"ha":792,"o":"m 737 284 q 635 55 737 141 q 399 -25 541 -25 q 156 52 248 -25 q 54 308 54 140 l 185 308 q 245 147 185 202 q 395 96 302 96 q 539 140 484 96 q 602 280 602 190 q 510 429 602 390 q 324 454 451 454 l 324 565 q 487 584 441 565 q 565 719 565 617 q 515 835 565 791 q 395 879 466 879 q 255 824 307 879 q 203 661 203 769 l 78 661 q 166 909 78 822 q 387 992 250 992 q 603 921 513 992 q 701 723 701 844 q 669 607 701 656 q 578 524 637 558 q 696 434 655 499 q 737 284 737 369 "},"9":{"x_min":53,"x_max":739,"ha":792,"o":"m 739 524 q 619 94 739 241 q 362 -32 516 -32 q 150 47 242 -32 q 59 244 59 126 l 191 244 q 246 129 191 176 q 373 82 301 82 q 526 161 466 82 q 597 440 597 255 q 363 334 501 334 q 130 432 216 334 q 53 650 53 521 q 134 880 53 786 q 383 986 226 986 q 659 841 566 986 q 739 524 739 719 m 388 449 q 535 514 480 449 q 585 658 585 573 q 535 805 585 744 q 388 873 480 873 q 242 809 294 873 q 191 658 191 745 q 239 514 191 572 q 388 449 292 449 "},"l":{"x_min":41,"x_max":166,"ha":279,"o":"m 166 0 l 41 0 l 41 1013 l 166 1013 l 166 0 "},"¤":{"x_min":40.09375,"x_max":728.796875,"ha":825,"o":"m 728 304 l 649 224 l 512 363 q 383 331 458 331 q 256 363 310 331 l 119 224 l 40 304 l 177 441 q 150 553 150 493 q 184 673 150 621 l 40 818 l 119 898 l 267 749 q 321 766 291 759 q 384 773 351 773 q 447 766 417 773 q 501 749 477 759 l 649 898 l 728 818 l 585 675 q 612 618 604 648 q 621 553 621 587 q 591 441 621 491 l 728 304 m 384 682 q 280 643 318 682 q 243 551 243 604 q 279 461 243 499 q 383 423 316 423 q 487 461 449 423 q 525 553 525 500 q 490 641 525 605 q 384 682 451 682 "},"κ":{"x_min":0,"x_max":632.328125,"ha":679,"o":"m 632 0 l 482 0 l 225 384 l 124 288 l 124 0 l 0 0 l 0 738 l 124 738 l 124 446 l 433 738 l 596 738 l 312 466 l 632 0 "},"4":{"x_min":48,"x_max":742.453125,"ha":792,"o":"m 742 243 l 602 243 l 602 0 l 476 0 l 476 243 l 48 243 l 48 368 l 476 958 l 602 958 l 602 354 l 742 354 l 742 243 m 476 354 l 476 792 l 162 354 l 476 354 "},"p":{"x_min":0,"x_max":685,"ha":786,"o":"m 685 364 q 598 96 685 205 q 350 -23 504 -23 q 121 89 205 -23 l 121 -278 l 0 -278 l 0 738 l 121 738 l 121 633 q 220 726 159 691 q 351 761 280 761 q 598 636 504 761 q 685 364 685 522 m 557 371 q 501 560 557 481 q 330 651 437 651 q 162 559 223 651 q 108 366 108 479 q 162 177 108 254 q 333 87 224 87 q 502 178 441 87 q 557 371 557 258 "},"‡":{"x_min":0,"x_max":777,"ha":835,"o":"m 458 238 l 458 0 l 319 0 l 319 238 l 0 238 l 0 360 l 319 360 l 319 681 l 0 683 l 0 804 l 319 804 l 319 1015 l 458 1013 l 458 804 l 777 804 l 777 683 l 458 683 l 458 360 l 777 360 l 777 238 l 458 238 "},"ψ":{"x_min":0,"x_max":808,"ha":907,"o":"m 465 -278 l 341 -278 l 341 -15 q 87 102 180 -15 q 0 378 0 210 l 0 739 l 133 739 l 133 379 q 182 195 133 275 q 341 98 242 98 l 341 922 l 465 922 l 465 98 q 623 195 563 98 q 675 382 675 278 l 675 742 l 808 742 l 808 381 q 720 104 808 213 q 466 -13 627 -13 l 465 -278 "},"η":{"x_min":0.78125,"x_max":697,"ha":810,"o":"m 697 -278 l 572 -278 l 572 454 q 540 587 572 536 q 425 650 501 650 q 271 579 337 650 q 206 420 206 509 l 206 0 l 81 0 l 81 489 q 73 588 81 562 q 0 644 56 644 l 0 741 q 68 755 38 755 q 158 720 124 755 q 200 630 193 686 q 297 726 234 692 q 434 761 359 761 q 620 692 544 761 q 697 516 697 624 l 697 -278 "}}`),Pi=`normal`,Fi=1189,Ii=-100,Li=`normal`,Ri={yMin:-334,xMin:-111,yMax:1189,xMax:1672},zi=1e3,Bi={postscript_name:`Helvetiker-Regular`,version_string:`Version 1.00 2004 initial release`,vendor_url:`http://www.magenta.gr/`,full_font_name:`Helvetiker`,font_family_name:`Helvetiker`,copyright:`Copyright (c) Μagenta ltd, 2004`,description:``,trademark:``,designer:``,designer_url:``,unique_font_identifier:`Μagenta ltd:Helvetiker:22-10-104`,license_url:`http://www.ellak.gr/fonts/MgOpen/license.html`,license_description:`Copyright (c) 2004 by MAGENTA Ltd. All Rights Reserved.\r
\r
Permission is hereby granted, free of charge, to any person obtaining a copy of the fonts accompanying this license ("Fonts") and associated documentation files (the "Font Software"), to reproduce and distribute the Font Software, including without limitation the rights to use, copy, merge, publish, distribute, and/or sell copies of the Font Software, and to permit persons to whom the Font Software is furnished to do so, subject to the following conditions: \r
\r
The above copyright and this permission notice shall be included in all copies of one or more of the Font Software typefaces.\r
\r
The Font Software may be modified, altered, or added to, and in particular the designs of glyphs or characters in the Fonts may be modified and additional glyphs or characters may be added to the Fonts, only if the fonts are renamed to names not containing the word "MgOpen", or if the modifications are accepted for inclusion in the Font Software itself by the each appointed Administrator.\r
\r
This License becomes null and void to the extent applicable to Fonts or Font Software that has been modified and is distributed under the "MgOpen" name.\r
\r
The Font Software may be sold as part of a larger software package but no copy of one or more of the Font Software typefaces may be sold by itself. \r
\r
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL MAGENTA OR PERSONS OR BODIES IN CHARGE OF ADMINISTRATION AND MAINTENANCE OF THE FONT SOFTWARE BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM OTHER DEALINGS IN THE FONT SOFTWARE.`,manufacturer_name:`Μagenta ltd`,font_sub_family_name:`Regular`},Vi=-334,Hi=`Helvetiker`,Ui=1522,Wi={glyphs:Ni,cssFontWeight:Pi,ascender:Fi,underlinePosition:Ii,cssFontStyle:Li,boundingBox:Ri,resolution:zi,original_font_information:Bi,descender:Vi,familyName:Hi,lineHeight:Ui,underlineThickness:50}})),Ki=null,qi=/* @__PURE__ */ new Set;function Ji(){return Ki||=Promise.all([import(`three/addons/loaders/FontLoader.js`),import(`three/addons/geometries/TextGeometry.js`),Promise.resolve().then(()=>(Gi(),V))]).then(([{Font:e},{TextGeometry:t},n])=>({font:new e(n.default??n),TextGeometry:t})).catch(e=>{throw Ki=null,e}),Ki}function Yi(e,t){let n=e?.data?.glyphs||{};for(let e of String(t))if(e!==`
`&&e!==`\r`&&e!==` `&&!n[e])return!0;return!1}function Xi(e,t={}){let n=e.height===void 0?t.height??1:Number(e.height)||1;return{text:e.text===void 0?t.text??``:String(e.text),height:n,depth:e.depth===void 0?t.depth??.2*n:Number(e.depth)||0,align:e.align===void 0?t.align??`left`:String(e.align),billboard:e.billboard===void 0?t.billboard??!1:!!e.billboard,latin:e.latin===void 0?t.latin??!0:!!e.latin,length:e.length===void 0?t.length??null:e.length===null?null:Number(e.length),color:e.color||t.color||[1,1,1],opacity:e.opacity===void 0?t.opacity??1:Number(e.opacity),startFaceColor:e.start_face_color??t.startFaceColor??null,endFaceColor:e.end_face_color??t.endFaceColor??null}}function Zi(e){for(let t of[...e.children]){e.remove(t),t.geometry?.dispose?.();let n=Array.isArray(t.material)?t.material:[t.material];for(let t of n)t&&t!==e.userData.textMaterial&&(t.map?.dispose?.(),t.dispose?.())}}function Qi(e){let t=e.userData.textSpec,n=e.userData.createLabel;if(Zi(e),typeof n==`function`){let r=n({text:t.text,height:Math.max(12,Math.round(t.height*32)),color:t.color,opacity:t.opacity});e.add(r)}e.userData.textFallback=!0,e.userData.textWidth=0}function $i(e,t){t?qi.add(e):qi.delete(e)}function ea(e,t){if(e&&qi.size!==0)for(let n of qi){let r=n;for(;r.parent;)r=r.parent;t&&r!==t||n.quaternion.copy(e.quaternion)}}function ta(e){qi.delete(e)}function na(t){let n=t.userData.textSpec,r=t.userData.textMaterial;$i(t,n.billboard);let i=t.userData.textGeneration=(t.userData.textGeneration||0)+1;if(!n.latin)return Qi(t),t.userData.textReady=Promise.resolve(),t.userData.textReady;let a=Ji().then(({font:n,TextGeometry:a})=>{if(t.userData.textGeneration!==i)return;let o=t.userData.textSpec;if(!o.latin||Yi(n,o.text)){Qi(t);return}Zi(t),t.userData.textFallback=!1;let s=new a(o.text,{font:n,size:o.height,depth:Math.max(0,o.depth),curveSegments:6,bevelEnabled:!1});s.computeBoundingBox();let c=s.boundingBox,l=c.max.x-c.min.x,u=-c.min.x;o.align===`center`?u-=l/2:o.align===`right`&&(u-=l),s.translate(u,0,-Math.max(0,o.depth)),s.computeBoundingSphere();let d=r;if(Array.isArray(o.startFaceColor)||Array.isArray(o.endFaceColor)){let t=o.startFaceColor||o.endFaceColor,n=r.clone();n.color=new e.Color(t[0],t[1],t[2]),`emissive`in n&&n.emissiveIntensity>0&&(n.emissive=n.color.clone()),d=[n,r]}let f=new e.Mesh(s,d);f.userData={isText3DMesh:!0},o.length&&l>0&&(f.scale.x=o.length/l),t.add(f),t.userData.textWidth=l}).catch(e=>{console.warn(`[text] 입체 글자 글꼴을 불러오지 못해 2D 라벨로 표시합니다:`,e?.message||e),t.userData.textGeneration===i&&Qi(t)});return t.userData.textReady=a,a}function ra(e){let t=e.userData.textSpec,n=e.userData.textWidth;for(let r of e.children)r.userData?.isText3DMesh&&(r.scale.x=t.length&&n>0?t.length/n:1)}function ia(e,t){let n=e.userData.textSpec;n&&(t.color&&(n.color=t.color),t.opacity!==void 0&&(n.opacity=Number(t.opacity)),e.userData.textFallback&&(t.color||t.opacity!==void 0)&&Qi(e))}var H=mr(e),aa=hr(e);pt((e,t,n)=>Sr(e,t,n)),ht((e,t)=>Cr(e,t));function oa(e,t){ea(e,t);let n=t?._vpCanvasId||`scene`;for(let e of[`redraw`,`draw_complete`])la(e,n)&&Xn({canvas_id:n,name:e})}var sa=/* @__PURE__ */ new Set,ca=(e,t=`scene`)=>t===`scene`?e:`${t}:${e}`;function la(e,t=`scene`){return sa.has(ca(e,t))}var ua=!1;function da(){return ua}function fa(e,t,n){n._vpCanvasId=t,e._canvasScenes||=/* @__PURE__ */ new Map([[`scene`,e]]),e._canvasScenes.set(t,n);let r=e._canvasPending?.get(t)||[];e._canvasPending?.delete(t),ho(r,e)}var pa=/* @__PURE__ */ new Map,ma=/* @__PURE__ */ new Map,ha=/* @__PURE__ */ new Map,ga=/* @__PURE__ */ new Set([`sphere`,`box`,`pyramid`,`ellipsoid`,`compound`,`extrusion`,`text`,`curve`,`points`,`helix`]),_a={roughness:.4,metalness:.1},va=Math.PI/(1-_a.metalness);function ya(e,t){let n=e?.material;n&&(Array.isArray(n)?n:[n]).forEach(t)}function ba(e,t,n){if(!t)return;let r=pa.get(t);r&&r.userData?.vpType===`group`&&(n.remove(e),r.add(e))}function xa(e,t){if(typeof document>`u`||typeof URL?.createObjectURL!=`function`)return;let n=URL.createObjectURL(t),r=document.createElement(`a`);r.href=n,r.download=e,r.style.display=`none`,document.body.appendChild(r),r.click(),r.remove(),setTimeout(()=>URL.revokeObjectURL(n),1e4)}function Sa(e,t){let n=e?.getAttribute?.(`color`);if(n){for(let e=0;e<n.count;e++)n.setXYZ(e,t[0],t[1],t[2]);n.needsUpdate=!0}}var Ca={geometry:null};function wa(){return Ca.geometry||(Ca.geometry=new e.CylinderGeometry(1,1,1,12,1,!0),Ca.sphere=new e.SphereGeometry(1,12,8)),Ca}function Ta(e,t){let n=e.radii?.[t];return n>0?n:R(e.radius,0)}function Ea(e){return e.kind!==`points`&&(R(e.radius,0)>0||(e.radii||[]).some(e=>e>0))}function Da(t,n){let{geometry:r,sphere:i}=wa(),a=t.line.material,o=new e.MeshStandardMaterial({color:16777215,transparent:(a?.opacity??1)<1,opacity:a?.opacity??1,roughness:.4}),s=new e.InstancedMesh(r,o,Math.max(1,n)),c=new e.InstancedMesh(i,o,Math.max(1,n));for(let e of[s,c])e.frustumCulled=!1,e.count=0,e.userData.vpTubePart=!0;let l=new e.Group;return l.add(s,c),l.userData.vpTrail=!!t.line.userData?.vpTrail,{group:l,segments:s,joints:c,material:o,capacity:n}}function Oa(t){let n=t.line;if(!Ea(t)){t.tube&&=(n.remove(t.tube.group),t.tube.material.dispose(),null),n.material&&(n.material.visible=!0);return}let r=Math.floor(t.positions.length/3);(!t.tube||t.tube.capacity<r)&&(t.tube&&(n.remove(t.tube.group),t.tube.material.dispose()),t.tube=Da(t,Math.max(64,2**Math.ceil(Math.log2(Math.max(1,r))))),n.add(t.tube.group)),n.material&&(n.material.visible=!1);let{segments:i,joints:a}=t.tube,o=t.positions,s=t.colors,c=t.baseColor||[1,1,1],l=new e.Color,u=new e.Matrix4,d=new e.Quaternion,f=new e.Vector3(0,1,0),p=new e.Vector3,m=new e.Vector3,h=new e.Vector3,g=new e.Vector3,_=e=>s&&s.length>=3*(e+1)?l.setRGB(s[3*e],s[3*e+1],s[3*e+2]):l.setRGB(...c);for(let e=0;e<r;e++){let n=Ta(t,e);if(p.set(o[3*e],o[3*e+1],o[3*e+2]),u.compose(p,d.identity(),g.set(n,n,n)),a.setMatrixAt(e,u),a.setColorAt(e,_(e)),e+1<r){m.set(o[3*e+3],o[3*e+4],o[3*e+5]),h.subVectors(m,p);let r=h.length(),a=(n+Ta(t,e+1))/2;d.setFromUnitVectors(f,r>0?h.normalize():f),u.compose(p.clone().add(m).multiplyScalar(.5),d,g.set(a,r,a)),i.setMatrixAt(e,u),i.setColorAt(e,_(e))}}a.count=r,i.count=Math.max(0,r-1);for(let e of[i,a])e.instanceMatrix.needsUpdate=!0,e.instanceColor&&(e.instanceColor.needsUpdate=!0)}function ka(t){let n=t.line.geometry;n.setAttribute(`position`,new e.Float32BufferAttribute(t.positions,3)),n.setAttribute(`color`,new e.Float32BufferAttribute(t.colors,3)),n.computeBoundingSphere(),Oa(t)}function Aa(e){let t=(e||[]).filter(e=>Array.isArray(e)&&e.length>=2);if(t.length===0)return[0,0,0];let n=[1/0,1/0,1/0],r=[-1/0,-1/0,-1/0];for(let e of t)for(let t=0;t<3;t++){let i=Number(e[t])||0;i<n[t]&&(n[t]=i),i>r[t]&&(r[t]=i)}return[0,1,2].map(e=>(n[e]+r[e])/2)}function ja(e){let t=e=>{ur(e),e.geometry?.dispose?.(),ya(e,e=>{e.map?.dispose?.(),e.dispose?.()})};t(e),(e.isGroup||e.children?.length)&&e.traverse?.(n=>{n!==e&&t(n)}),e.userData?.vpType===`text`&&(ta(e),e.userData.textMaterial?.dispose?.())}function Ma(t,n,r){let i=z(n,Tr.box.axis),a=z(r,Tr.box.up),o=new e.Vector3(...i);!o.lengthSq||o.lengthSq()<1e-12?o.set(1,0,0):o.normalize();let s=new e.Vector3(...a);(!s.lengthSq||s.lengthSq()<1e-12)&&s.set(0,1,0),s.addScaledVector(o,-s.dot(o)),s.lengthSq()<1e-12&&(Math.abs(o.y)<.9?s.set(0,1,0):s.set(0,0,1),s.addScaledVector(o,-s.dot(o))),s.normalize();let c=new e.Vector3().crossVectors(o,s).normalize();s.crossVectors(c,o).normalize();let l=new e.Matrix4().makeBasis(o,s,c);t.quaternion.setFromRotationMatrix(l)}function Na(e,t={}){let n=R(t.shaftwidth,0),r=R(t.headwidth,0),i=R(t.headlength,0),a=n||e*.1,o=r||a*2,s=i||a*3,c=e=>{n||(a*=e),r||(o*=e),i||(s*=e)};return e>0&&a<e*.02&&c(e*.02/a),e>0&&s>e*.5&&c(e*.5/s),{sw:a,hw:o,hl:s}}function Pa(t,n){let r=t.userData.arrowSpec||{},[i,a]=t.children;if(t.userData.arrowLen=n,r.style!==`glowscript`){let t=n||1,o=R(r.shaftwidth,0)||.1;i?.geometry&&(i.geometry.dispose(),i.geometry=new e.CylinderGeometry(o/2,o/2,t*.8,8).rotateZ(-Math.PI/2).translate(t*.4,0,0)),a?.geometry&&(a.geometry.dispose(),a.geometry=new e.ConeGeometry(o*1.5,t*.2,8).rotateZ(-Math.PI/2).translate(t*.9,0,0)),i.visible=a.visible=!0;return}let{sw:o,hw:s,hl:c}=Na(n,r),l=Math.max(n-c,0);i?.geometry&&(i.geometry.dispose(),i.geometry=r.round?new e.CylinderGeometry(o/2,o/2,l,16).rotateZ(-Math.PI/2).translate(l/2,0,0):new e.BoxGeometry(l,o,o).translate(l/2,0,0)),a?.geometry&&(a.geometry.dispose(),a.geometry=r.round?new e.ConeGeometry(s/2,c,16).rotateZ(-Math.PI/2).translate(l+c/2,0,0):H.pyramid([c,s,s]).translate(l,0,0)),i.visible=a.visible=n>0}function Fa(e,t){let n=Array.isArray(e.shape_size)?e.shape_size:null;return{axialAxis:z(t,[1,0,0]),axialUp:z(e.up,[0,1,0]),crossRatio:n&&n[1]>0?n[2]/n[1]:1}}function Ia(t){let n=t.userData,r=z(n.axialAxis,[1,0,0]),i=R(n.crossRatio,1)||1;if(Math.abs(i-1)<1e-9){t.scale.set(1,1,1),t.quaternion.setFromUnitVectors(new e.Vector3(0,1,0),new e.Vector3(...r).normalize());return}Ma(t,r,n.axialUp);let a=new e.Matrix4().makeRotationFromQuaternion(t.quaternion),o=new e.Vector3,s=new e.Vector3,c=new e.Vector3;a.extractBasis(o,s,c),t.quaternion.setFromRotationMatrix(new e.Matrix4().makeBasis(s,o,c.negate())),t.scale.set(1,1,i)}function La(e,t){!Array.isArray(t)||!(t[1]>0)?(e.scale.set(1,1,1),e.userData.sphereShape=null):(e.userData.sphereShape=[...t],e.userData.boxAxis=z(e.userData.boxAxis,[1,0,0]),e.userData.boxUp=z(e.userData.boxUp,[0,1,0]),Ma(e,e.userData.boxAxis,e.userData.boxUp),e.scale.set(t[0]/t[1],1,t[2]/t[1]))}function Ra(e,t){let n=e.userData.helixSpec;n.size[0]=t,e.geometry.dispose(),e.geometry=B(n)}function za(t){return new e.Color(t[0],t[1],t[2])}function Ba(t){return typeof t?.clone==`function`?t.clone():new e.Color(t?.r??0,t?.g??0,t?.b??0)}var Va=/* @__PURE__ */ new Set([`sun`,`moon`,`jupiter`,`saturn`]);function Ha(e){return/^(?:preset:)?earth(?:_dark)?$/.test(e)||Se(e)}function Ua(e){return e&&typeof e==`object`?e.file??null:e}function Wa(e){return!e||typeof e!=`string`?null:e.startsWith(`bump:`)?Ce(`preset:${{rock:`granite`,wood_old:`wood`}[e.slice(5)]||e.slice(5)}`):Ce(e)}function Ga(e,t){if(!e||!t||typeof t!=`object`)return;let n=Math.round(Number(t.turn)||0);if(e.map&&(t.flipx||t.flipy||n)){let r=e.map.clone();r.center.set(.5,.5),r.repeat.set(t.flipx?-1:1,t.flipy?-1:1),r.rotation=n*Math.PI/2,r.needsUpdate=!0,e.map=r}t.bumpmap&&`bumpMap`in e&&(e.bumpMap=Wa(t.bumpmap),e.bumpScale=.05),e.needsUpdate=!0}function Ka(e,t){let n=t&&typeof t==`object`?t.place:null;if(!n)return e;let r=new Set(Array.isArray(n)?n:[n]),i=r.has(`ends`)||r.has(`all`),a=i||r.has(`right`),o=i||r.has(`left`),s=r.has(`sides`)||r.has(`all`),c=e.clone();return c.map=null,c.bumpMap=null,[a,o,s,s,s,s].map(t=>t?e:c)}function qa(e,t,n){if(!e||!(`roughness`in e))return;let r=String(t||``).replace(`preset:`,``),i=Va.has(r);e.metalness=_a.metalness,e.bumpMap=r===`moon`?n:null,e.bumpScale=r===`moon`?.018:0;let a=e.emissiveIntensity>0&&Ha(t);e.emissiveMap=i||a?n:null,e.needsUpdate=!0}function Ja(t,n){t&&`emissive`in t&&(t.emissive=n?Ba(t.color):new e.Color(0,0,0),t.emissiveIntensity=n?.8:0,Ha(t.userData?.textureSpec)&&(t.emissiveMap=n?t.map:null),t.needsUpdate=!0)}function Ya(e,t){e&&(e.color=t,`emissiveIntensity`in e&&e.emissiveIntensity>0&&(e.emissive=Ba(t)))}function Xa(t,n,r){let i=this.userData,a=t.getSize(i.labelViewport),o=Math.abs(r.projectionMatrix.elements[5]);if(!(a.y>0)||!(o>0))return;let s=2/(a.y*o);if(this.scale.set(i.labelPixelWidth*s,i.labelPixelHeight*s,1),i.labelSpec?.pixel_pos&&Array.isArray(i.pixelPos)&&a.x>0){let t=new e.Vector3(2*i.pixelPos[0]/a.x-1,2*i.pixelPos[1]/a.y-1,.5).unproject(r);this.parent?.worldToLocal&&this.parent.worldToLocal(t),this.position.copy(t)}this.updateMatrixWorld()}var Za=[`text`,`height`,`color`,`background`,`border`,`opacity`,`box`,`line`,`linecolor`,`linewidth`,`font`,`align`,`xoffset`,`yoffset`,`space`,`pixel_pos`,`glow`];function Qa(e){let t=String(e||`sans`);return t===`sans`?`Arial, "Noto Sans KR", sans-serif`:t===`serif`?`Georgia, "Noto Serif KR", serif`:t===`monospace`?`"JetBrains Mono", monospace`:`"${t.replace(/"/g,``)}", "Noto Sans KR", sans-serif`}function $a(e,t=1){let[n,r,i]=e;return`rgba(${Math.round(n*255)}, ${Math.round(r*255)}, ${Math.round(i*255)}, ${t})`}function eo(e){let t=e?.background;return t&&typeof t.r==`number`?[t.r,t.g,t.b]:[0,0,0]}function to(e){return .299*e[0]+.587*e[1]+.114*e[2]>.5?[0,0,0]:[1,1,1]}function no(e){return!!e.glow||!Array.isArray(e.color)}function ro(e,t){return JSON.stringify(Za.map(t=>e[t]))+(no(e)?eo(t).join(`,`):``)}function io(e,t,n){let r=String(e.text??``).split(/\r\n|\r|\n/),i=Math.max(1,R(e.height,15)),a=R(e.border,5),o=R(e.xoffset,0),s=R(e.yoffset,0),c=e.align||`center`,l=Array.isArray(e.background)?e.background:t,u=Array.isArray(e.color)?e.color:to(l),d=Array.isArray(e.linecolor)?e.linecolor:u,f=Math.max(0,R(e.linewidth,1)),p=`${i}px ${Qa(e.font)}`,m=document.createElement(`canvas`).getContext(`2d`);m.font=p;let h=Math.max(1,...r.map(e=>m.measureText(e||` `).width)),g=1.3*i,_=i+(r.length-1)*g,v=.4*i,y,b;o||s?Math.abs(s)>Math.abs(o)?(y=o-h/2,b=s>0?-s-_-a+v:-s+a+v):(b=-s-_/2+v,y=o>0?o+a:o-h-a):(b=0,y=c===`right`?-h:c===`left`?0:-h/2);let x={x:y-a,y:b-v-a,w:h+2*a,h:_+2*a},S=(o||s)&&e.line!==!1,C=f+1,w=Math.min(x.x,S?Math.min(0,o):x.x)-C,T=Math.min(x.y,S?Math.min(0,-s):x.y)-C,E=Math.max(x.x+x.w,S?Math.max(0,o):x.x+x.w)+C,D=Math.max(x.y+x.h,S?Math.max(0,-s):x.y+x.h)+C,O=document.createElement(`canvas`);O.width=Math.max(2,Math.ceil((E-w)*n)),O.height=Math.max(2,Math.ceil((D-T)*n));let k=O.getContext(`2d`);if(k.scale(n,n),k.translate(-w,-T),k.fillStyle=$a(l,Math.min(1,Math.max(0,R(e.opacity,.66)))),k.fillRect(x.x,x.y,x.w,x.h),k.lineWidth=f,k.strokeStyle=$a(d),S){let t=R(e.space,0),n=Math.hypot(o,s)||1;k.beginPath(),k.moveTo(t>0?o/n*t:0,t>0?-s/n*t:0),k.lineTo(o,-s),k.stroke()}e.box!==!1&&f>0&&k.strokeRect(x.x,x.y,x.w,x.h),k.font=p,k.textBaseline=`middle`,k.fillStyle=$a(u),k.textAlign=c===`right`?`right`:c===`left`?`left`:`center`;let ee=c===`right`?y+h:c===`left`?y:y+h/2;return r.forEach((e,t)=>k.fillText(e,ee,b+t*g)),{canvas:O,center:[(0-w)/(E-w),1-(0-T)/(D-T)],pixelWidth:E-w,pixelHeight:D-T,textRgb:u}}function ao(t,n){let r,i=[.5,.5],a,o,s=String(t.text??``),c=t.glow?Math.max(1,R(t.height,15)):Math.max(12,R(t.height,16));if(t.glow){let e=io(t,eo(n),2);({canvas:r,center:i}=e),a=e.pixelWidth,o=e.pixelHeight}else{let e=s.split(/\r\n|\r|\n/),i=c,l=Math.ceil(i*1.3)*2,u=`${i*2}px "DM Sans", "Noto Sans KR", sans-serif`,d=document.createElement(`canvas`).getContext(`2d`);d.font=u;let f=0;for(let t of e)f=Math.max(f,d.measureText(t||` `).width);r=document.createElement(`canvas`),r.width=Math.max(Math.ceil(f)+16,32),r.height=Math.max(l*e.length+16,32);let p=r.getContext(`2d`);t.background&&(p.fillStyle=$a(t.background,.85),p.fillRect(0,0,r.width,r.height)),t.border>0&&(p.strokeStyle=`#888`,p.lineWidth=t.border,p.strokeRect(0,0,r.width,r.height));let m=Array.isArray(t.background)?t.background:eo(n);p.fillStyle=$a(Array.isArray(t.color)?t.color:to(m)),p.font=u,p.textBaseline=`middle`,p.textAlign=`center`,e.forEach((e,t)=>p.fillText(e,r.width/2,8+l*(t+.5))),a=r.width/2,o=r.height/2}let l=new e.CanvasTexture(r);l.minFilter=e.LinearFilter,l.magFilter=e.LinearFilter,l.colorSpace=e.SRGBColorSpace;let u=new e.SpriteMaterial({map:l,transparent:!0,opacity:t.glow?1:t.opacity??1,depthTest:!1,depthWrite:!1,sizeAttenuation:!1}),d=new e.Sprite(u);return d.center?.set&&d.center.set(i[0],i[1]),d.userData={isLabel:!0,text:s,fontPx:c,color:t.color||null,labelSpec:{...t},pixelPos:t.pixel_pos&&Array.isArray(t.pos)?[...t.pos]:null,background:t.background,border:t.border,labelPixelWidth:a,labelPixelHeight:o,labelViewport:new e.Vector2},d.userData.labelKey=ro(t,n),d.onBeforeRender=Xa,d.frustumCulled=!1,d}var oo=Za;function so(e,t,n){let r={...e.userData.labelSpec||{}};for(let e of oo)t[e]!==void 0&&(r[e]=t[e]);Array.isArray(e.userData.pixelPos)&&(r.pos=e.userData.pixelPos);let i=ro(r,n);if(i===e.userData.labelKey)return;let a=ao(r,n);a.userData.labelKey=i,e.material?.map&&e.material.map.dispose(),e.material&&e.material.dispose(),e.material=a.material,e.center?.copy&&a.center&&e.center.copy(a.center),e.scale.copy(a.scale),e.userData={...e.userData,...a.userData}}function co(e){e?.traverse?.(t=>{let n=t.userData?.labelSpec;t.isSprite&&n&&no(n)&&so(t,{},e)})}function lo(t,n){let r,i,a,o=za(t.color||[1,1,1]),s=Ua(t.texture),c=xe(s,n._renderer);switch(i=new e.MeshStandardMaterial({color:o,map:c||null,emissive:t.emissive?Ba(o):new e.Color(0,0,0),emissiveIntensity:t.emissive?.8:0,..._a,...t.shininess===void 0?{}:{roughness:Math.max(.05,1-t.shininess)},transparent:t.opacity<1,opacity:t.opacity??1}),c&&(qa(i,s,c),i.userData=i.userData||{},i.userData.textureSpec=s,n._renderer,Ga(i,t.texture)),t.type){case`sphere`:{let o=c?64:32;r=new e.SphereGeometry(t.radius??Tr.sphere.radius,o,o/2),a=new e.Mesh(r,i),a.userData.vpType=`sphere`,(t.axis||t.up)&&(a.userData.boxAxis=z(t.axis,[1,0,0]),a.userData.boxUp=z(t.up,[0,1,0]),Ma(a,a.userData.boxAxis,a.userData.boxUp)),t.shape_size&&La(a,t.shape_size),lr(n,a),pr(a);break}case`box`:{let n=Dr(t);r=new e.BoxGeometry(n[0],n[1],n[2]),a=new e.Mesh(r,c?Ka(i,t.texture):i),a.userData={...a.userData||{},vpType:`box`,boxSize:n,boxAxis:z(t.axis,Tr.box.axis),boxUp:z(t.up,Tr.box.up)},Ma(a,a.userData.boxAxis,a.userData.boxUp);break}case`cylinder`:{let n=t.radius??Tr.cylinder.radius,o=t.axis||Tr.cylinder.axis,s=Math.sqrt(o[0]**2+o[1]**2+o[2]**2)||1;r=H.cylinder(n,s),a=new e.Mesh(r,i),a.userData={...a.userData||{},vpType:`cylinder`,...Fa(t,o)},Ia(a);break}case`arrow`:{let n=t.axis||Tr.arrow.axis,r=Math.hypot(n[0],n[1],n[2]),o=new e.Group;o.add(new e.Mesh(new e.BufferGeometry,i)),o.add(new e.Mesh(new e.BufferGeometry,i)),o.userData={...o.userData||{},vpType:`arrow`,arrowSpec:{shaftwidth:t.shaftwidth,headwidth:t.headwidth,headlength:t.headlength,round:!!t.round,style:t.style},boxAxis:z(n,[1,0,0]),boxUp:z(t.up,[0,1,0])},Pa(o,r),Ma(o,o.userData.boxAxis,o.userData.boxUp),a=o;break}case`cone`:{let n=t.radius??Tr.cone.radius,o=t.axis||Tr.cone.axis,s=Math.sqrt(o[0]**2+o[1]**2+o[2]**2)||1;r=H.cone(n,s),a=new e.Mesh(r,i),a.userData={...a.userData||{},vpType:`cone`,...Fa(t,o)},Ia(a);break}case`ring`:{let n=t.radius??Tr.ring.radius,o=t.thickness??Tr.ring.thickness;r=new e.TorusGeometry(n,o,16,48),a=new e.Mesh(r,i),a.userData={vpType:`ring`},a.quaternion.setFromUnitVectors(new e.Vector3(0,0,1),new e.Vector3(...z(t.axis,[1,0,0])).normalize());break}case`pyramid`:{let n=Dr(t,Tr.pyramid.size);r=H.pyramid(n),a=new e.Mesh(r,i),a.userData={vpType:`pyramid`,boxSize:n,boxAxis:z(t.axis,[1,0,0]),boxUp:z(t.up,[0,1,0])},Ma(a,a.userData.boxAxis,a.userData.boxUp);break}case`ellipsoid`:{let n=t.size||Tr.ellipsoid.size;r=new e.SphereGeometry(.5,32,16),a=new e.Mesh(r,i),a.scale.set(n[0],n[1],n[2]),a.userData={vpType:`ellipsoid`,boxAxis:z(t.axis,[1,0,0]),boxUp:z(t.up,[0,1,0])},Ma(a,a.userData.boxAxis,a.userData.boxUp);break}case`helix`:{let n={size:t.size||[t.length??1,2*(t.radius??1),2*(t.radius??1)],coils:t.coils??5,thickness:t.thickness??(t.radius??1)/20,ccw:t.ccw!==!1};a=new e.Mesh(B(n),i),a.userData={vpType:`helix`,helixSpec:n,boxAxis:t.axis||[1,0,0],boxUp:t.up||[0,1,0]},Ma(a,a.userData.boxAxis,a.userData.boxUp);break}case`label`:i.dispose(),a=ao(t,n);break;case`curve`:case`points`:{i.dispose();let n=t.points||[],r=t.color||[1,1,1],o=n.flat(),s=Array.isArray(t.colors)&&t.colors.length===n.length?t.colors.flat():n.flatMap(()=>r),c=new e.BufferGeometry;if(c.setAttribute(`position`,new e.Float32BufferAttribute(o,3)),c.setAttribute(`color`,new e.Float32BufferAttribute(s,3)),t.type===`curve`){let n=new e.LineBasicMaterial({vertexColors:!0,transparent:t.opacity<1,opacity:t.opacity??1});a=new e.Line(c,n)}else{let n=Array.isArray(t.radii)?t.radii.filter(e=>e>0):[],r=n.length?n.reduce((e,t)=>e+t,0)/n.length:t.radius||0,i=t.size_units===`world`,o=!i&&r>0,s=typeof window<`u`?Math.min(window.devicePixelRatio||1,2):1,l=new e.PointsMaterial({vertexColors:!0,size:i?Math.max(2*(r||.02),.001):o?2*r*s:(t.size??5)*.02,sizeAttenuation:!o,transparent:t.opacity<1,opacity:t.opacity??1}),u=t.shape===`plume`;if(u||t.shape===`mist`){l.transparent=!0,l.depthWrite=!1,l.blending=e.AdditiveBlending;let n={value:t.flow_time??0};u&&(l.userData.flowTime=n),l.customProgramCacheKey=()=>u?`plume-v1`:`mist-v1`,l.onBeforeCompile=e=>{u&&(e.uniforms.flowTime=n,e.vertexShader=`uniform float flowTime;
                varying float particleFade;
                float seed(uint n) {
                  n = (n ^ (n >> 16u)) * 0x7feb352du;
                  n = (n ^ (n >> 15u)) * 0x846ca68bu;
                  return float(n ^ (n >> 16u)) / 4294967296.0;
                }
              `+e.vertexShader.replace(`#include <begin_vertex>`,`
                uint id = uint(gl_VertexID);
                float variation = seed(id + 19u);
                float age = fract(seed(id + 571u) + flowTime / mix(2.6, 6.8, variation));
                vec3 transformed = position * vec3(age, age * age, age);
                // 방출구에 작은 폭을 주고 꼬리 끝으로 갈수록 가닥을 느슨하게 벌립니다.
                float phase = seed(id + 41u) * 6.2831853;
                transformed.yz += .035 * vec2(cos(phase), sin(phase)) * (1.0 - age);
                transformed.z += .04 * age * sin(8.0 * age + phase);
                particleFade = smoothstep(0., .09, age) * (1. - smoothstep(.55, 1., age));
              `).replace(`gl_PointSize = size;`,`gl_PointSize = size * mix(.55, 1.65, variation);`),e.fragmentShader=`varying float particleFade;
`+e.fragmentShader),e.fragmentShader=e.fragmentShader.replace(`#include <alphatest_fragment>`,`
              vec2 offset = gl_PointCoord * 2.0 - 1.0;
              float radiusSquared = dot(offset, offset);
              diffuseColor.a *= ${u?`particleFade`:`1.0`};
              diffuseColor.a *= exp(-3.6 * radiusSquared) * (1.0 - smoothstep(0.55, 1.0, radiusSquared));
              #include <alphatest_fragment>
            `)}}a=new e.Points(c,l),u&&(a.frustumCulled=!1)}a.userData={vpType:t.type,boxAxis:z(t.axis,[1,0,0]),boxUp:z(t.up,[0,1,0])},Ma(a,a.userData.boxAxis,a.userData.boxUp),Array.isArray(t.origin)&&a.position.set(t.origin[0],t.origin[1],t.origin[2]);let l={line:a,positions:o.slice(),colors:s.slice(),kind:t.type,baseColor:r,radius:R(t.radius,0),radii:Array.isArray(t.radii)?t.radii.slice():[]};ha.set(t.id,l),t.type===`curve`&&Oa(l);break}case`group`:i.dispose(),a=new e.Group,a.userData={vpType:`group`};break;case`text`:{let n=new e.Group;n.userData={vpType:`text`,textSpec:Xi(t),textMaterial:i,createLabel:ao,boxAxis:z(t.axis,[1,0,0]),boxUp:z(t.up,[0,1,0])},Ma(n,n.userData.boxAxis,n.userData.boxUp),na(n),a=n;break}case`triangle`:case`quad`:{let n=t.vertices||[];Mi(i,n),a=new e.Mesh(ji(t.type,n),i),a.userData={vpType:t.type};break}case`extrusion`:{let n=t.path||[],o=t.shape||[];o.length>0&&Array.isArray(o[0])&&o[0].length>=2&&typeof o[0][0]==`number`?o=[[o]]:o.length>0&&Array.isArray(o[0])&&Array.isArray(o[0][0])&&typeof o[0][0][0]==`number`&&(o=[o]);let s=null;try{s=Ai(n,o,{scale:t.scale,xscale:t.xscale,yscale:t.yscale,twist:t.twist,colors:t.colors,color:t.color,up:[0,1,0],showStartFace:t.show_start_face,showEndFace:t.show_end_face,startFaceColor:t.start_face_color,endFaceColor:t.end_face_color,center:Aa(n)})}catch(e){console.error(`[extrusion] ${e?.message||e}`),i.dispose();return}s?(r=s.geometry,i.side=e.DoubleSide,s.vertexColored&&(i.vertexColors=!0,i.color=new e.Color(1,1,1),i.needsUpdate=!0)):r=new e.BoxGeometry(1,1,1),a=new e.Mesh(r,i),a.userData={vpType:`extrusion`,vertexColored:!!s?.vertexColored,boxAxis:z(t.axis,[1,0,0]),boxUp:z(t.up,[0,1,0])},Ma(a,a.userData.boxAxis,a.userData.boxUp),t.pos||a.position.set(...Aa(n));break}case`local_light`:{let r=t.distance_falloff===!1,i=new e.PointLight(za(t.color||[1,1,1]),(t.intensity??1)*(r?va:1),r?0:50,r?0:2);t.pos&&i.position.set(t.pos[0],t.pos[1],t.pos[2]),n.add(i),pa.set(t.id,i),br(`local_light`,kr(t),t.id);return}case`distant_light`:{let r=new e.DirectionalLight(za(t.color||[1,1,1]),t.intensity??1),i=t.direction||[0,-1,0];r.position.set(-i[0]*10,-i[1]*10,-i[2]*10),r.target.position.set(0,0,0),n.add(r),n.add(r.target),pa.set(t.id,r),br(`distant_light`,kr({...t,direction:i}),t.id);return}default:console.warn(`[Bridge] 알 수 없는 객체 타입: ${t.type}`);return}t.pos&&a.position.set(t.pos[0],t.pos[1],t.pos[2]),a.visible=t.visible!==!1,a.userData=a.userData||{},a.userData.vpId=t.id,n.add(a),a.userData={...a.userData||{},vpCanvasId:n._vpCanvasId||`scene`},pa.set(t.id,a),ba(a,t.group,n),t.make_trail&&U(t,n),br(t.type,kr(t),t.id)}function U(t,n){let r=t.trail_color?za(t.trail_color):za(t.color||[1,1,1]),i=new e.BufferGeometry,a=[];t.pos&&a.push(t.pos[0],t.pos[1],t.pos[2]),i.setAttribute(`position`,new e.Float32BufferAttribute(a,3));let o=t.trail_type===`points`,s;if(o){let n=R(t.trail_radius,0),a=new e.PointsMaterial({color:r,size:n>0?2*n:.08,sizeAttenuation:!0});s=new e.Points(i,a)}else{let t=new e.LineBasicMaterial({color:r});s=new e.Line(i,t)}s.userData.vpTrail=!0,n.add(s),ma.set(t.id,{line:s,positions:a,maxPoints:t.retain>0?t.retain:1e4,type:o?`points`:`curve`,kind:o?`points`:`trail`,radius:o?0:R(t.trail_radius,0),baseColor:[r.r,r.g,r.b],interval:Math.max(1,Math.floor(R(t.interval,1))||1),pps:Math.max(0,R(t.pps,0)),counter:0,lastTime:-1/0})}function W(t){let n=ma.get(t.id);if(n&&(n.counter=(n.counter||0)+1,!(n.interval>1&&n.counter%n.interval!==0))){if(n.pps>0){let e=typeof performance<`u`?performance.now():Date.now();if(e-n.lastTime<1e3/n.pps)return;n.lastTime=e}n.positions.push(t.pos[0],t.pos[1],t.pos[2]),n.positions.length>n.maxPoints*3&&n.positions.splice(0,3),n.line.geometry.setAttribute(`position`,new e.Float32BufferAttribute(n.positions,3)),n.line.geometry.computeBoundingSphere(),n.type===`curve`&&n.radius>0&&Oa(n)}}function uo(t,n){let r=pa.get(t.id);if(!r)return;let i={};t.flow_time!==void 0&&r.material?.userData.flowTime&&(r.material.userData.flowTime.value=t.flow_time),t.pos&&Array.isArray(r.userData?.pixelPos)&&(r.userData.pixelPos=[...t.pos]),t.pos&&(r.position.set(t.pos[0],t.pos[1],t.pos[2]),i.pos=t.pos),Array.isArray(t.origin)&&r.position.set(t.origin[0],t.origin[1],t.origin[2]),Array.isArray(t.scale)&&r.userData?.vpType===`compound`&&(r.scale.set(R(t.scale[0],1),R(t.scale[1],1),R(t.scale[2],1)),i.size=t.scale);let a=!!r.userData?.labelSpec?.glow;if(t.color&&!a){let e=ha.get(t.id);if(r.isLight)r.color=za(t.color);else if(e){e.baseColor=t.color;for(let n=0;n<e.colors.length;n+=3)e.colors[n]=t.color[0],e.colors[n+1]=t.color[1],e.colors[n+2]=t.color[2];ka(e)}else r.userData?.vertexColored?Sa(r.geometry,t.color):r.userData?.vpType===`compound`?aa.apply(r,{color:t.color}):r.isGroup?r.traverse(e=>{ya(e,e=>Ya(e,za(t.color)))}):r.material&&!r.isSprite&&Ya(r.material,za(t.color));i.color=t.color}if(t.size!==void 0&&r.isPoints&&r.material&&(r.material.size=R(t.size,5)*.02,r.material.needsUpdate=!0),t.intensity!==void 0&&r.isLight){let e=r.isPointLight&&r.decay===0;r.intensity=t.intensity*(e?va:1),i.intensity=t.intensity}if(t.direction!==void 0&&r.isDirectionalLight&&(r.position.set(-t.direction[0]*10,-t.direction[1]*10,-t.direction[2]*10),i.direction=t.direction),t.visible!==void 0&&(r.visible=t.visible,i.visible=t.visible),t.opacity!==void 0&&!a){if(r.userData?.vpType===`compound`)aa.apply(r,{opacity:t.opacity});else if(r.isGroup)r.traverse(e=>ya(e,e=>aa.setOpacity(e,t.opacity)));else if(r.material){let e=r.geometry?.getAttribute?.(`vpOpacity`),n=e&&Array.from(e.array).some(e=>e<1);ya(r,e=>aa.setOpacity(e,t.opacity,!!n))}i.opacity=t.opacity}if(t.shininess!==void 0&&(r.userData?.vpType===`compound`?aa.apply(r,{shininess:t.shininess}):ya(r,e=>{`roughness`in e&&(e.roughness=Math.max(.05,1-t.shininess))}),i.shininess=t.shininess),t.texture!==void 0){let e=Ua(t.texture),a=xe(e,n._renderer),o=r=>{r&&(r.map=a||null,qa(r,e,r.map),r.userData=r.userData||{},r.userData.textureSpec=e||null,n._renderer,Ga(r,t.texture),r.needsUpdate=!0)};r.isGroup?r.traverse(e=>ya(e,o)):o(r.material),i.texture=t.texture||null}t.emissive!==void 0&&!r.isLight&&(r.userData?.vpType===`compound`?aa.apply(r,{emissive:t.emissive}):r.isGroup?r.traverse(e=>{ya(e,e=>Ja(e,t.emissive))}):r.material&&Ja(r.material,t.emissive),i.emissive=t.emissive);let o=t.radius===void 0?null:ha.get(t.id);if(o&&(o.radius=R(t.radius,0),Oa(o)),t.radius!==void 0&&r.geometry&&!o){i.radius=t.radius;let n;if(r.geometry.type===`SphereGeometry`){let i=r.material?.map?64:32;n=new e.SphereGeometry(t.radius,i,i/2)}else if(r.geometry.type===`ConeGeometry`&&r.userData?.vpType!==`pyramid`){let e=r.geometry.parameters?.height||1;n=H.cone(t.radius,e)}else if(r.geometry.type===`CylinderGeometry`){let e=r.geometry.parameters?.height||1;n=H.cylinder(t.radius,e)}else if(r.geometry.type===`TorusGeometry`){let i=r.geometry.parameters?.tube||.1;n=new e.TorusGeometry(t.radius,i,16,48)}n&&(r.geometry.dispose(),r.geometry=n)}if(r.geometry?.type===`SphereGeometry`&&(t.radius!==void 0||t.texture!==void 0||t.emissive!==void 0)&&pr(r),r.userData?.vpType===`helix`&&[`size`,`radius`,`coils`,`thickness`,`ccw`,`axis`].some(e=>t[e]!==void 0)){let e=r.userData.helixSpec;t.size?e.size=[...t.size]:t.radius!==void 0&&(e.size=[e.size[0],2*t.radius,2*t.radius]),t.coils!==void 0&&(e.coils=t.coils),t.thickness!==void 0&&(e.thickness=t.thickness),t.ccw!==void 0&&(e.ccw=t.ccw),Ra(r,t.axis?Math.hypot(...t.axis):e.size[0])}let s=r.userData?.vpType===`box`||r.geometry?.type===`BoxGeometry`;if((t.size!==void 0||s&&(t.length!==void 0||t.height!==void 0||t.width!==void 0))&&r.geometry){let n=s?Dr(t,r.userData?.boxSize||Tr.box.size):t.size;if(i.size=n,r.userData?.vpType===`pyramid`)r.geometry.dispose(),r.geometry=H.pyramid(n),r.userData.boxSize=n;else if(r.geometry.type===`BoxGeometry`){let t=new e.BoxGeometry(n[0],n[1],n[2]);r.geometry.dispose(),r.geometry=t,r.userData=r.userData||{},r.userData.boxSize=n}else r.geometry.type===`SphereGeometry`&&r.scale.set(n[0],n[1],n[2])}if(r.isSprite&&oo.some(e=>t[e]!==void 0)&&(t.text!==void 0&&(i.text=t.text),so(r,t,n)),t.thickness!==void 0&&(i.thickness=t.thickness),t.thickness!==void 0&&r.geometry?.type===`TorusGeometry`){let n=r.geometry.parameters?.radius||1,i=new e.TorusGeometry(n,t.thickness,16,48);r.geometry.dispose(),r.geometry=i}if(r.userData?.vpType===`text`){let e=r.userData.textMaterial;e&&(t.color&&Ya(e,za(t.color)),t.opacity!==void 0&&(e.opacity=t.opacity,e.transparent=t.opacity<1),t.emissive!==void 0&&Ja(e,t.emissive)),ia(r,t);let n=[`text`,`height`,`depth`,`align`,`billboard`,`latin`,`start_face_color`,`end_face_color`].some(e=>t[e]!==void 0);t.text!==void 0&&(i.text=t.text),(n||t.length!==void 0)&&(r.userData.textSpec=Xi(t,r.userData.textSpec),n?na(r):ra(r))}if((s||ga.has(r.userData?.vpType))&&(t.axis!==void 0||t.up!==void 0))r.userData=r.userData||{},r.userData.boxAxis=z(t.axis||r.userData.boxAxis,Tr.box.axis),r.userData.boxUp=z(t.up||r.userData.boxUp,Tr.box.up),Ma(r,r.userData.boxAxis,r.userData.boxUp),t.axis!==void 0&&(i.axis=t.axis),t.up!==void 0&&(i.up=t.up);else if(t.axis!==void 0){let n=z(t.axis,[1,0,0]),a=Math.hypot(...n)||1,o=new e.Vector3(...n).normalize(),s=r.userData?.vpType;if(s===`cylinder`&&r.geometry){let e=r.geometry.parameters?.radiusTop??1;r.geometry.dispose(),r.geometry=H.cylinder(e,a),r.userData.axialAxis=n,Ia(r)}else if(s===`cone`&&r.geometry){let e=r.geometry.parameters?.radius??1;r.geometry.dispose(),r.geometry=H.cone(e,a),r.userData.axialAxis=n,Ia(r)}else s===`ring`?r.quaternion.setFromUnitVectors(new e.Vector3(0,0,1),o):s===`arrow`?(r.userData.boxAxis=n,Pa(r,Math.hypot(...n)),Ma(r,r.userData.boxAxis,r.userData.boxUp)):s===`helix`?(Ra(r,a),r.quaternion.setFromUnitVectors(new e.Vector3(1,0,0),o)):r.quaternion.setFromUnitVectors(new e.Vector3(0,1,0),o);i.axis=t.axis}if(r.userData?.vpType===`arrow`&&[`shaftwidth`,`headwidth`,`headlength`,`style`].some(e=>t[e]!==void 0)){for(let e of[`shaftwidth`,`headwidth`,`headlength`,`style`])t[e]!==void 0&&(r.userData.arrowSpec[e]=t[e],i[e]=t[e]);Pa(r,r.userData.arrowLen??1)}r.userData?.vpType===`arrow`&&t.up!==void 0&&t.axis===void 0&&(r.userData.boxUp=z(t.up,[0,1,0]),Ma(r,r.userData.boxAxis,r.userData.boxUp),i.up=t.up);let c=r.userData?.vpType;if((c===`cylinder`||c===`cone`)&&(`shape_size`in t||t.up!==void 0)){if(`shape_size`in t){let e=Array.isArray(t.shape_size)?t.shape_size:null;r.userData.crossRatio=e&&e[1]>0?e[2]/e[1]:1,i.size=e}t.up!==void 0&&(r.userData.axialUp=z(t.up,[0,1,0]),i.up=t.up),Ia(r)}c===`sphere`&&`shape_size`in t&&La(r,t.shape_size),Object.keys(i).length>0&&xr(t.id,i)}function fo(e,t){e.traverse(e=>{e.isAmbientLight&&e.userData?.vpDefaultLight&&(e.color=za(t),e.intensity=1)})}function po(e,t){let n=new Set(t.map(String));e.traverse(e=>{e.isLight&&!e.isAmbientLight&&e.userData?.vpDefaultLight&&(e.visible=!1)});for(let[t,r]of pa)r.isLight&&!r.isAmbientLight&&(r.userData?.vpCanvasId||`scene`)===(e._vpCanvasId||`scene`)&&(r.visible=n.has(String(t)))}function mo(t){t.traverse(t=>{t.isLight&&t.userData?.vpDefaultLight&&(t.visible=!0,t.isAmbientLight&&t.userData.vpDefaultColor!==void 0&&(t.color=new e.Color(t.userData.vpDefaultColor),t.intensity=t.userData.vpDefaultIntensity??.6))})}function ho(t,n){let r=n;r._canvasScenes||=/* @__PURE__ */ new Map,r._canvasScenes.set(`scene`,r),r._canvasPending||=/* @__PURE__ */ new Map;for(let i of t){let t=or(i),a=t.canvas_id||`scene`;if(t.action===`canvas_create`)r._canvasHost?.create(t);else if(n=r._canvasScenes.get(a),!n){let e=r._canvasPending.get(a)||[];e.push(t),r._canvasPending.set(a,e)}else if(t.action===`canvas_resize`)r._canvasHost?.resize(t);else if(t.action===`canvas_move`){let e=pa.get(t.id);if(e){let t=e.parent;n.add(e),(e.userData.vpType===`sphere`||e.geometry?.type===`SphereGeometry`)&&lr(n,e),e.userData.vpCanvasId=a,t?._requestRender?.(),n._requestRender?.()}}else switch(n._requestRender?.(),t.action){case`create`:a===`scene`&&r._canvasHost?.showDefault?.(),lo(t,n);break;case`update`:uo(t,n);break;case`mesh_vertices`:{let e=pa.get(t.id);e&&[`triangle`,`quad`].includes(e.userData?.vpType)&&(e.geometry.dispose(),e.geometry=ji(e.userData.vpType,t.vertices),Mi(e.material,t.vertices));break}case`scene`:if(t.property===`mouse_plane`)ua=t.value===`screen`;else if(t.property===`background`&&t.value)n.background=za(t.value),co(n);else if(t.property===`range`&&n._cameraSystem)n._cameraSystem.setExplicitRange(Number(t.value));else if(t.property===`center`&&n._cameraSystem){let e=t.value;n._cameraSystem.setExplicitCenter(e[0],e[1],e[2])}else if(t.property===`autoscale`&&n._cameraSystem)n._cameraSystem.setAutoscale(!!t.value);else if(t.property===`forward`&&n._cameraSystem&&Array.isArray(t.value))n._cameraSystem.setForward(t.value[0],t.value[1],t.value[2]);else if(t.property===`up`&&n._cameraSystem&&Array.isArray(t.value))n._cameraSystem.setUp(t.value[0],t.value[1],t.value[2]);else if(t.property===`fov`&&n._cameraSystem)n._cameraSystem.setFov(Number(t.value));else if(t.property===`camera_pos`&&n._cameraSystem&&Array.isArray(t.value))n._cameraSystem.setCameraPos(t.value[0],t.value[1],t.value[2]);else if(t.property===`camera_axis`&&n._cameraSystem&&Array.isArray(t.value))n._cameraSystem.setCameraAxis(t.value[0],t.value[1],t.value[2]);else if(t.property===`camera_follow`&&n._cameraSystem)n._cameraSystem.followObject(t.value&&pa.get(t.value)||null);else if(t.property===`ambient`&&Array.isArray(t.value))fo(n,t.value);else if(t.property===`lights`)po(n,Array.isArray(t.value)?t.value:[]);else if([`title`,`caption`,`append_title`,`append_caption`].includes(t.property)){let e=n._overlay,r=String(t.value??``);e&&(t.property===`title`?e.setTitle(r):t.property===`caption`?e.setCaption(r):t.property===`append_title`?e.appendTitle(r):e.appendCaption(r))}else if([`userzoom`,`userspin`,`userpan`].includes(t.property)&&n._cameraSystem?.controls){let e={userzoom:`enableZoom`,userspin:`enableRotate`,userpan:`enablePan`}[t.property];n._cameraSystem.controls[e]=!!t.value}else t.property===`visible`?n.visible=t.value!==!1:t.property===`delete`&&(go(n,{markRegistry:!0}),ai(a),Ti(a),n._overlay?.clear?.(),a!==`scene`&&(r._canvasScenes.delete(a),r._canvasHost?.remove?.(a)));t.camera_revision!==void 0&&n._cameraSystem&&(n._cameraRevision=t.camera_revision);break;case`wtext_create`:case`wtext_update`:n._overlay?.setWidgetText?.(t.id,String(t.text??``),t.anchor);break;case`wtext_delete`:n._overlay?.removeWidgetText?.(t.id);break;case`trail_update`:W(t);break;case`trail_clear`:{let n=ma.get(t.id);n&&(n.positions.length=0,n.line.geometry.setAttribute(`position`,new e.Float32BufferAttribute([],3)),n.line.geometry.computeBoundingSphere(),n.tube&&Oa(n));break}case`trail_attach`:if(!ma.has(t.id)&&pa.has(t.id))U({id:t.id,pos:t.pos||[0,0,0],color:[1,1,1],trail_color:t.trail_color,trail_type:t.trail_type,interval:t.interval,pps:t.pps,trail_radius:t.trail_radius,retain:t.retain},n);else{let e=ma.get(t.id);e&&(t.retain&&(e.maxPoints=t.retain),t.trail_color&&e.line.material&&(e.line.material.color=za(t.trail_color)))}break;case`curve_append`:{let e=ha.get(t.id);if(e){let n=Array.isArray(t.points)?t.points:t.pos?[t.pos]:[],r=Array.isArray(t.colors)&&t.colors.length===n.length?t.colors:n.map(()=>e.baseColor);for(let t of n)e.positions.push(t[0],t[1],t[2]);for(let t of r)e.colors.push(t[0],t[1],t[2]);e.radii&&e.radii.push(...Array.isArray(t.radii)&&t.radii.length===n.length?t.radii:n.map(()=>0)),ka(e)}break}case`curve_set`:{let e=ha.get(t.id);if(e){let n=Array.isArray(t.points)?t.points:[],r=Array.isArray(t.colors)&&t.colors.length===n.length?t.colors:n.map(()=>e.baseColor);e.positions=n.flat(),e.colors=r.flat(),e.radii=Array.isArray(t.radii)&&t.radii.length===n.length?t.radii.slice():n.map(()=>0),ka(e)}break}case`curve_clear`:{let e=ha.get(t.id);e&&(e.positions.length=0,e.colors.length=0,e.radii&&(e.radii.length=0),ka(e));break}case`compound`:{let r=new e.Group,i=Array.isArray(t.center)?t.center:[0,0,0];for(let e of t.sub_ids){let t=pa.get(e);t&&(n.remove(t),t.position.set(t.position.x-i[0],t.position.y-i[1],t.position.z-i[2]),r.add(t))}if(t.pos?r.position.set(t.pos[0],t.pos[1],t.pos[2]):r.position.set(i[0],i[1],i[2]),r.userData={vpType:`compound`,vpId:t.id,vpCanvasId:a,boxAxis:z(t.axis,[1,0,0]),boxUp:z(t.up,[0,1,0])},Ma(r,r.userData.boxAxis,r.userData.boxUp),aa.init(r),aa.apply(r,t),t.texture){let e=Ua(t.texture),n=Ce(e);r.traverse(r=>ya(r,r=>{r.map=n||null,qa(r,e,r.map),r.userData||={},r.userData.textureSpec=e,Ga(r,t.texture),r.needsUpdate=!0}))}r.visible=t.visible!==!1,n.add(r),pa.set(t.id,r),ba(r,t.group,n),t.make_trail&&U(t,n),br(`compound`,kr(t),t.id);break}case`sound`:try{sn(t)}catch{}break;case`chart`:Zr(t,n);break;case`widget_create`:try{ei(t)}catch(e){console.warn(`[widget create]`,e)}break;case`widget_update`:try{ri(t)}catch(e){console.warn(`[widget update]`,e)}break;case`widget_delete`:try{ii(t)}catch(e){console.warn(`[widget delete]`,e)}break;case`input_request`:try{ti(t)}catch(e){console.warn(`[input request]`,e)}break;case`pause_notice`:try{ni(t)}catch(e){console.warn(`[pause notice]`,e)}break;case`graph_create`:try{fi(t)}catch(e){console.warn(`[graph create]`,e)}break;case`graph_update`:try{mi(t)}catch(e){console.warn(`[graph update]`,e)}break;case`graph_delete`:try{gi(t)}catch(e){console.warn(`[graph delete]`,e)}break;case`graph_series_create`:try{_i(t)}catch(e){console.warn(`[series create]`,e)}break;case`graph_series_delete`:try{vi(t)}catch(e){console.warn(`[series delete]`,e)}break;case`graph_series_clear`:try{yi(t)}catch(e){console.warn(`[series clear]`,e)}break;case`graph_series_update`:try{bi(t)}catch(e){console.warn(`[series update]`,e)}break;case`graph_series_plot`:try{xi(t)}catch(e){console.warn(`[series plot]`,e)}break;case`scene_bind`:for(let e of t.events||[])sa.add(ca(e,a));if(t.waiting&&(t.events||[]).includes(`textures`)){let e=r._canvasEpoch;_e().then(()=>{r._canvasEpoch===e&&Xn({name:`textures`,canvas_id:a})})}break;case`scene_unbind`:for(let e of t.events||[])sa.delete(ca(e,a));break;case`download`:xa(String(t.filename||`download.txt`),new Blob([String(t.data??``)],{type:`text/plain`}));break;case`capture`:{let e=n._renderer,r=n._cameraSystem?.camera;e&&r&&(ea(r,n),e.render(n,r),e.domElement.toBlob(e=>{e&&xa(String(t.filename||`capture.png`),e)},`image/png`));break}default:console.warn(`[Bridge] 알 수 없는 액션: ${t.action}`)}}}function go(e,{markRegistry:t=!1,all:n=!1}={}){for(let[r,i]of pa)(n||(i.userData?.vpCanvasId||`scene`)===(e._vpCanvasId||`scene`))&&(i.parent?i.parent.remove(i):e.remove(i),pa.delete(r),i.isDirectionalLight&&i.target&&i.target.parent?.remove(i.target),ja(i),t&&xr(r,{visible:!1}));for(let[t,r]of ma)(n||r.line.parent===e)&&(r.line.parent?.remove(r.line),ma.delete(t),r.line.geometry.dispose(),r.line.material.dispose());for(let e of ha.keys())pa.has(e)||ha.delete(e)}function _o(e){e._requestRender?.(),go(e,{all:!0}),e._canvasScenes?.clear(),e._canvasPending?.clear(),e._canvasEpoch=(e._canvasEpoch||0)+1,e._canvasHost?.reset?.(),e.visible=!0,e._cameraRevision=0,e._themeBackground?.clone&&(e.background=e._themeBackground.clone()),ua=!1,ai(),Ti(),sa.clear(),Wr(e),mo(e),e._overlay?.clear?.(),wr()}function vo(e,{canvasId:t,locate:n,isEventBound:r,postEvent:i,postMouseState:a,canFit:o=()=>!0,nativeZoomEnabled:s=()=>!0,fit:c=()=>{}}){let l=null,u=`mouse`,d={pos:null,pick:null},f=e=>e.isPrimary!==!1,p=e=>r(e,t),m=()=>!s()&&p(`zoom`),h=/* @__PURE__ */ new Map,g=!1,_=0,v=()=>{let[e,t]=h.values();return Math.hypot(e.x-t.x,e.y-t.y)},y=n=>{if(!m())return;n.preventDefault();let r=n.deltaMode===1?16:n.deltaMode===2?e.clientHeight:1;i({canvas_id:t,name:`zoom`,value:-n.deltaY*r/180})},b=(e,n)=>i({canvas_id:t,name:e,...n}),x=e=>{let r={...n(e),clientX:e.clientX,clientY:e.clientY,shift:!!e.shiftKey,ctrl:!!e.ctrlKey,alt:!!e.altKey};return r.pos&&a(r.pos,r.pick,t),r},S=t=>{try{e.hasPointerCapture?.(t.pointerId)&&e.releasePointerCapture(t.pointerId)}catch{}},C=t=>{if(u=t.pointerType||`mouse`,t.pointerType===`touch`&&m()&&(h.set(t.pointerId,{x:t.clientX,y:t.clientY}),h.size===2&&(_=v(),g=!0,l!==null&&p(`mouseup`)&&b(`mouseup`,d),l=null),g)||!f(t))return;l=t.pointerId,p(`mousedown`)&&p(`mouseup`)&&e.setPointerCapture?.(t.pointerId),e.focus?.({preventScroll:!0});let n=x(t);d=n,p(`mousedown`)&&b(`mousedown`,n)},w=e=>{if(h.delete(e.pointerId),h.size===0&&(g=!1),!f(e)||e.pointerId!==l)return;l=null;let t=x(e);p(`mouseup`)&&b(`mouseup`,t),p(`click`)&&b(`click`,t)},T=e=>{h.delete(e.pointerId),h.size===0&&(g=!1),e.pointerId===l&&(l=null,S(e),p(`mouseup`)&&b(`mouseup`,d))},E=e=>{if(h.has(e.pointerId)){if(h.set(e.pointerId,{x:e.clientX,y:e.clientY}),g&&h.size===2&&m()){let e=v();_>0&&e>0&&i({canvas_id:t,name:`zoom`,value:Math.log2(e/_)}),_=e}if(g)return}if(!f(e))return;let n=x(e);e.pointerId===l&&(d=n.pos?n:{...d,clientX:n.clientX,clientY:n.clientY}),p(`mousemove`)&&b(`mousemove`,n)},D=e=>{f(e)&&p(`mouseenter`)&&b(`mouseenter`,x(e))},O=e=>{f(e)&&p(`mouseleave`)&&b(`mouseleave`,x(e))},k=!1,ee=typeof ResizeObserver==`function`?new ResizeObserver(()=>{k?p(`resize`)&&i({canvas_id:t,name:`resize`}):k=!0}):null;ee?.observe(e);let te=e=>{(e.pointerType||u)!==`touch`&&o()&&c()};return e.addEventListener(`wheel`,y,{passive:!1}),e.addEventListener(`pointerdown`,C),e.addEventListener(`pointerup`,w),e.addEventListener(`pointercancel`,T),e.addEventListener(`pointermove`,E),e.addEventListener(`dblclick`,te),e.addEventListener(`pointerenter`,D),e.addEventListener(`pointerleave`,O),()=>{ee?.disconnect(),e.removeEventListener(`pointerenter`,D),e.removeEventListener(`pointerleave`,O),e.removeEventListener(`wheel`,y),e.removeEventListener(`pointerdown`,C),e.removeEventListener(`pointerup`,w),e.removeEventListener(`pointercancel`,T),e.removeEventListener(`pointermove`,E),e.removeEventListener(`dblclick`,te)}}function yo(e=typeof document<`u`?document:void 0){return e?!!(e.fullscreenEnabled||e.webkitFullscreenEnabled):!1}function bo(e){let t=e.requestFullscreen||e.webkitRequestFullscreen;return t?t.call(e):Promise.reject(/* @__PURE__ */ Error(`fullscreen unsupported`))}function xo(e){let t=e.exitFullscreen||e.webkitExitFullscreen;return t?t.call(e):Promise.resolve()}function So(e){return e.fullscreenElement||e.webkitFullscreenElement||null}function Co(e,{doc:t=typeof document<`u`?document:void 0}={}){let n=yo(t),[r,i]=(0,C.useState)(!1),[a,o]=(0,C.useState)(!1);(0,C.useEffect)(()=>{if(!t||!n)return;let r=()=>i(!!e.current&&So(t)===e.current);return t.addEventListener(`fullscreenchange`,r),t.addEventListener(`webkitfullscreenchange`,r),()=>{t.removeEventListener(`fullscreenchange`,r),t.removeEventListener(`webkitfullscreenchange`,r)}},[t,e,n]),(0,C.useEffect)(()=>{if(!a||!t)return;let e=e=>{e.key===`Escape`&&o(!1)};return t.addEventListener(`keydown`,e),()=>t.removeEventListener(`keydown`,e)},[a,t]);let s=(0,C.useCallback)(async()=>{if(a)o(!1);else{if(t&&So(t))try{await xo(t)}catch{}i(!1)}},[t,a]),c=(0,C.useCallback)(async()=>{let t=e.current;if(t){if(r||a)await s();else{if(n)try{await bo(t),i(!0);return}catch{}o(!0)}}},[e,r,a,n,s]);return{active:r||a,pseudo:a,supported:n,toggle:c,exit:s}}var wo={"creative-light":16317180,"deep-dark":988970,"ocean-breeze":15792639,"sunset-glow":16776181,"forest-night":465423,"lavender-dream":16446975,"midnight-purple":1247263,"rose-garden":16773618,"cyber-neon":657935};function To({sceneRef:n,onSceneReady:r,initialCameraPosition:i,controls:a,tutorialPrompt:o,canvasId:s=`scene`}){let c=(0,C.useRef)(null),l=(0,C.useRef)(null),u=(0,C.useRef)(null),d=Co(u),{t:f,locale:p}=pn(),[m,h]=(0,C.useState)(!1),g=(0,C.useId)(),_=(0,C.useRef)(null),v=(0,C.useRef)(null),y=(0,C.useRef)(null),b=(0,C.useRef)(null),x=(0,C.useRef)(null),S=(0,C.useRef)(null),w=(0,C.useRef)(null),T=(0,C.useRef)(null),E=(0,C.useRef)(null),[D,O]=(0,C.useState)([]),[k,ee]=(0,C.useState)(!1),[te,ne]=(0,C.useState)(!1),[re,ie]=(0,C.useState)(!1),[ae,A]=(0,C.useState)(!1),j=(0,C.useRef)(i),oe=M(e=>e.theme),se=(0,C.useRef)({canvasId:s,onSceneReady:r,sceneRef:n,theme:oe,continuousFit:re});(0,C.useEffect)(()=>{let{canvasId:n,onSceneReady:r,sceneRef:i,theme:a,continuousFit:o}=se.current,s=c.current;if(!s)return;let u=s.clientWidth,d=s.clientHeight,f=new e.Scene;f._vpCanvasId=n,n===`scene`&&(f._canvasHost={create:e=>O(t=>t.some(t=>t.id===e.canvas_id)?t:[...t,{id:e.canvas_id,epoch:f._canvasEpoch||0}]),resize:e=>O(t=>t.map(t=>t.id===e.canvas_id?{...t,...e.width?{width:e.width}:{},...e.height?{height:e.height}:{}}:t)),reset:()=>{O([]),ee(!1)},showDefault:()=>ee(!0),remove:e=>O(t=>t.filter(t=>t.id!==e))}),f.background=new e.Color(wo[a]||16251130),f._themeBackground=f.background.clone();let p=new e.PerspectiveCamera(60,u/d||1,.1,1e3),m=j.current;Array.isArray(m)&&m.length===3&&m.every(Number.isFinite)?p.position.set(...m):p.position.set(0,0,8),p.lookAt(0,0,0),v.current=p;let h;try{h=new e.WebGLRenderer({antialias:window.devicePixelRatio<=1,alpha:!1,preserveDrawingBuffer:!0})}catch(e){console.warn(`[VPyLab] WebGL을 시작하지 못했습니다.`,e),queueMicrotask(()=>A(!0));return}h.setSize(u,d),h.setPixelRatio(Math.min(window.devicePixelRatio||1,2)),s.appendChild(h.domElement),_.current=h;let g=new t(p,h.domElement);g.enableDamping=!0,g.dampingFactor=.08,g.minDistance=1,g.maxDistance=100,y.current=g;let C=new pe(p,g,f,{continuousFit:o});b.current=C,f._cameraSystem=C;let D=new e.Raycaster,k=new e.Vector2,te=new e.Plane(new e.Vector3(0,0,1),0),ne=new e.Plane,re=new e.Vector3,ie=new e.Vector3;function ae(e){let t=h.domElement.getBoundingClientRect();k.x=(e.clientX-t.left)/t.width*2-1,k.y=-((e.clientY-t.top)/t.height)*2+1,D.setFromCamera(k,p);let n=[];f.traverseVisible(e=>{if(!e.geometry&&!e.isSprite)return;let t=e;for(;t&&!t.userData.vpId;)t=t.parent;t&&n.push(e)});let r=D.intersectObjects(n,!1),i=null,a=null;if(r.length>0){let e=r[0].object;for(;e&&!e.userData?.vpId;)e=e.parent;i=e?.userData?.vpId||null}return da()?(p.getWorldDirection(re),ne.setFromNormalAndCoplanarPoint(re,g.target),D.ray.intersectPlane(ne,ie)&&(a=[ie.x,ie.y,ie.z])):r.length>0?a=[r[0].point.x,r[0].point.y,r[0].point.z]:D.ray.intersectPlane(te,ie)&&(a=[ie.x,ie.y,ie.z]),{pos:a,pick:i}}let oe=vo(h.domElement,{canvasId:n,locate:ae,isEventBound:la,postEvent:Xn,postMouseState:$n,nativeZoomEnabled:()=>g.enableZoom,canFit:()=>g.enableZoom!==!1&&g.enableRotate!==!1&&g.enablePan!==!1,fit:()=>C.fitOnce()}),ce=/* @__PURE__ */ new Set,le=()=>er([...ce]);h.domElement.tabIndex=0;let ue=()=>!document.activeElement||document.activeElement===document.body||document.activeElement===h.domElement,M=e=>{!ue()||document.activeElement===document.body&&n!==`scene`||(ce.has(e.key)||(ce.add(e.key),le()),la(`keydown`,n)&&Xn({canvas_id:n,name:`keydown`,key:e.key}))},de=e=>{!ue()||document.activeElement===document.body&&n!==`scene`||(ce.delete(e.key)&&le(),la(`keyup`,n)&&Xn({canvas_id:n,name:`keyup`,key:e.key}))},fe=()=>{ce.size>0&&(ce.clear(),le())};window.addEventListener(`keydown`,M),window.addEventListener(`keyup`,de),window.addEventListener(`blur`,fe);let me=new e.AmbientLight(16777215,.6);me.userData.vpDefaultLight=`ambient`,me.userData.vpDefaultColor=16777215,me.userData.vpDefaultIntensity=.6,f.add(me);let he=new e.DirectionalLight(16777215,.8);he.position.set(5,10,7),he.userData.vpDefaultLight=`distant`,f.add(he);let ge={title:``,caption:``},_e=/* @__PURE__ */ new Map,ve=e=>e===`title`?T:E,ye=e=>{let t=ve(e).current;if(!t)return;t.replaceChildren(document.createTextNode(ge[e]));let n=!!ge[e];for(let r of _e.values())r.anchor===e&&(t.appendChild(r.span),n=!0);t.style.display=n?``:`none`};f._overlay={setTitle:e=>{ge.title=e,ye(`title`)},setCaption:e=>{ge.caption=e,ye(`caption`)},appendTitle:e=>{ge.title+=e,ye(`title`)},appendCaption:e=>{ge.caption+=e,ye(`caption`)},setWidgetText:(e,t,n)=>{let r=_e.get(e);r||(r={span:document.createElement(`span`),anchor:n===`title`?`title`:`caption`},_e.set(e,r)),r.span.textContent=String(t??``),ye(r.anchor)},removeWidgetText:e=>{let t=_e.get(e);t&&(_e.delete(e),ye(t.anchor))},clear:()=>{ge.title=``,ge.caption=``,_e.clear(),ye(`title`),ye(`caption`)}};let be=new e.GridHelper(20,20,4473924,2236962);be.material.opacity=.3,be.material.transparent=!0,be.visible=!1,f.add(be),S.current=be;let xe=new e.AxesHelper(3);xe.visible=!1,f.add(xe),w.current=xe,i&&(i.current=f,i.current._renderer=h,i.current._camera=p),l.current=f,f._renderer=h,f._camera=p;let Se=requestAnimationFrame(()=>r?.(f)),Ce=!0;f._requestRender=()=>{Ce=!0};let we=Te(),Ee=0,De=0;function Oe(e=performance.now()){if(x.current=requestAnimationFrame(Oe),C.update(),g.update(),C.updateClipPlanes(),we(e,p,Ce)&&(Ce=!1,oa(p,f),h.render(f,p)),++Ee%6==0){let e=C.getState();e.seq=++De,e.revision=f._cameraRevision||0,e.width=h.domElement.clientWidth,e.height=h.domElement.clientHeight,tr(e,n)}}Oe();let ke=new ResizeObserver(()=>{let e=s.clientWidth,t=s.clientHeight;e!==0&&t!==0&&(C.resize(e,t),h.setSize(e,t),Ce=!0)});return ke.observe(s),()=>{delete f._requestRender,ke.disconnect(),cancelAnimationFrame(x.current),cancelAnimationFrame(Se),oe(),window.removeEventListener(`keydown`,M),window.removeEventListener(`keyup`,de),window.removeEventListener(`blur`,fe),C.dispose(),g.dispose(),h.dispose(),h.forceContextLoss(),s.contains(h.domElement)&&s.removeChild(h.domElement)}},[]),(0,C.useEffect)(()=>{n?.current&&(n.current.background=new e.Color(wo[oe]||16251130),n.current._themeBackground=n.current.background.clone(),co(n.current),n.current._requestRender?.())},[oe,n]),(0,C.useEffect)(()=>{S.current&&(S.current.visible=te),w.current&&(w.current.visible=te),l.current?._requestRender?.()},[te]);let ce=(0,C.useRef)(re);(0,C.useEffect)(()=>{ce.current!==re&&(ce.current=re,b.current?.setContinuousFit(re))},[re]),(0,C.useEffect)(()=>{n&&b.current&&(n.current._cameraSystem=b.current)});let le={color:`var(--color-text-muted)`,backgroundColor:`color-mix(in srgb, var(--color-bg-secondary) 80%, transparent)`,border:`1px solid transparent`};return/* @__PURE__ */ (0,F.jsxs)(`div`,{ref:u,className:`w-full h-full relative`,style:{overflow:D.length?`auto`:void 0,touchAction:`none`,userSelect:`none`,WebkitUserSelect:`none`,WebkitTouchCallout:`none`,...d.active||s!==`scene`?{"--vpylab-title-top":`0.5rem`,"--vpylab-caption-bottom":d.active&&a?`3.75rem`:`0.5rem`}:{},...d.pseudo?{position:`fixed`,inset:0,zIndex:9999,width:`100vw`,height:`100vh`,backgroundColor:`var(--color-bg-primary)`}:{}},"data-single-canvas":D.length===0?`true`:void 0,"data-vpylab-viewport":``,"data-vpylab-canvas-id":s,"data-fullscreen":d.active?`true`:void 0,children:[/* @__PURE__ */ (0,F.jsxs)(`div`,{className:`vp-stage-frame relative w-full`,style:{height:D.length?k?320:0:`100%`,overflow:`hidden`},children:[/* @__PURE__ */ (0,F.jsx)(`div`,{ref:c,className:`w-full h-full`}),o&&!ae&&/* @__PURE__ */ (0,F.jsx)(`div`,{className:`absolute inset-0 flex items-center justify-center pointer-events-none`,children:o===`ready`?/* @__PURE__ */ (0,F.jsx)(`button`,{type:`button`,className:`btn-primary pointer-events-auto`,onClick:a.onRun,children:p===`ko`?`예제 실행하기`:`Run example`}):/* @__PURE__ */ (0,F.jsx)(`span`,{role:`status`,className:`text-sm`,children:p===`ko`?`예제를 실행할 준비 중…`:`Preparing the example…`})}),ae&&/* @__PURE__ */ (0,F.jsx)(`div`,{role:`status`,className:`absolute inset-0 flex items-center justify-center p-6 text-center`,style:{backgroundColor:`var(--color-bg-secondary)`},"data-vpylab-webgl-unavailable":``,children:/* @__PURE__ */ (0,F.jsxs)(`div`,{className:`max-w-sm`,children:[/* @__PURE__ */ (0,F.jsx)(`p`,{className:`text-sm font-semibold`,style:{color:`var(--color-text-primary)`},children:f(`viewport.webglUnavailable`)}),/* @__PURE__ */ (0,F.jsx)(`p`,{className:`mt-2 text-xs leading-relaxed`,style:{color:`var(--color-text-secondary)`},children:f(`viewport.webglUnavailableHelp`)})]})}),d.active&&a&&/* @__PURE__ */ (0,F.jsxs)(`div`,{className:`absolute bottom-3 left-1/2 -translate-x-1/2 flex gap-2`,"data-vpylab-fullscreen-controls":``,children:[a.isRunning?/* @__PURE__ */ (0,F.jsx)(`button`,{type:`button`,onClick:a.onStop,className:`toolbar-btn --stop`,children:f(`editor.stop`)}):/* @__PURE__ */ (0,F.jsx)(`button`,{type:`button`,onClick:a.onRun,disabled:a.isReady===!1,className:`toolbar-btn --run`,children:f(`editor.run`)}),/* @__PURE__ */ (0,F.jsxs)(`button`,{type:`button`,onClick:()=>{d.exit()},className:`toolbar-btn`,children:[f(`viewport.exitFullscreen`),` (Esc)`]})]}),/* @__PURE__ */ (0,F.jsx)(`div`,{ref:T,className:`absolute left-2 max-w-[70%] text-sm pointer-coarse:text-base font-semibold px-2 py-1 rounded whitespace-pre-wrap`,style:{display:`none`,top:`var(--vpylab-title-top, 0.5rem)`,color:`var(--color-text-primary)`,backgroundColor:`color-mix(in srgb, var(--color-bg-secondary) 80%, transparent)`},"data-vpylab-title":``}),/* @__PURE__ */ (0,F.jsx)(`div`,{ref:E,className:`absolute left-2 max-w-[90%] text-xs pointer-coarse:text-sm px-2 py-1 rounded whitespace-pre-wrap`,style:{display:`none`,bottom:`var(--vpylab-caption-bottom, 0.5rem)`,color:`var(--color-text-secondary)`,backgroundColor:`color-mix(in srgb, var(--color-bg-secondary) 80%, transparent)`},"data-vpylab-caption":``}),!ae&&/* @__PURE__ */ (0,F.jsxs)(`div`,{className:`vp-view-control absolute top-2 right-2 flex flex-col gap-1 items-end`,children:[/* @__PURE__ */ (0,F.jsxs)(`button`,{type:`button`,className:`vp-view-toggle`,"aria-expanded":m,"aria-controls":g,onClick:()=>h(e=>!e),children:[p===`en`?`View`:`보기`,` `,/* @__PURE__ */ (0,F.jsx)(`span`,{"aria-hidden":`true`,children:m?`▴`:`▾`})]}),/* @__PURE__ */ (0,F.jsxs)(`div`,{id:g,className:`vp-view-tools flex flex-col gap-1 items-end`,"data-open":m,children:[/* @__PURE__ */ (0,F.jsxs)(`button`,{type:`button`,onClick:()=>{d.toggle()},className:`text-xs px-2 py-0.5 rounded cursor-pointer`,style:d.active?{...le,color:`var(--color-accent)`,border:`1px solid var(--color-accent)`}:le,title:d.active?f(`viewport.exitFullscreen`):f(`viewport.fullscreen`),"aria-label":d.active?f(`viewport.exitFullscreen`):f(`viewport.fullscreen`),"aria-pressed":d.active,"data-vpylab-fullscreen-toggle":``,children:[d.active?`✕ `:`⛶ `,f(`viewport.fullscreen`)]}),/* @__PURE__ */ (0,F.jsx)(`button`,{type:`button`,onClick:()=>b.current?.fitOnce(),className:`text-xs px-2 py-0.5 rounded cursor-pointer`,style:le,title:f(`viewport.fitOnceTip`),"data-vpylab-fit-once":``,children:f(`viewport.fitOnce`)}),/* @__PURE__ */ (0,F.jsxs)(`label`,{className:`flex items-center gap-1.5 text-xs cursor-pointer select-none px-2 py-1 rounded`,style:{color:re?`var(--color-accent)`:`var(--color-text-muted)`,backgroundColor:`color-mix(in srgb, var(--color-bg-secondary) 80%, transparent)`,border:re?`1px solid var(--color-accent)`:`none`},title:f(`viewport.autoFitTip`),children:[/* @__PURE__ */ (0,F.jsx)(`input`,{type:`checkbox`,checked:re,onChange:e=>ie(e.target.checked),className:`accent-current`,"data-vpylab-auto-fit":``}),f(`viewport.autoFit`)]}),/* @__PURE__ */ (0,F.jsxs)(`label`,{className:`flex items-center gap-1.5 text-xs cursor-pointer select-none px-2 py-1 rounded`,style:{color:`var(--color-text-muted)`,backgroundColor:`color-mix(in srgb, var(--color-bg-secondary) 80%, transparent)`},children:[/* @__PURE__ */ (0,F.jsx)(`input`,{type:`checkbox`,checked:te,onChange:e=>ne(e.target.checked),className:`accent-current`}),f(`viewport.axes`)]})]})]})]}),s===`scene`&&/* @__PURE__ */ (0,F.jsx)(hn,{}),D.map(e=>/* @__PURE__ */ (0,F.jsx)(`div`,{className:`relative border-t`,style:{height:Math.max(180,Math.min(e.height||320,1e3)),width:e.width?Math.min(e.width,1600):`100%`,maxWidth:`100%`,borderColor:`var(--color-border)`},children:/* @__PURE__ */ (0,F.jsx)(To,{canvasId:e.id,onSceneReady:t=>fa(n?.current||l.current,e.id,t)})},`${e.id}-${e.epoch}`))]})}var Eo={},Do=e=>e.replace(/\s+/g,` `).trim(),Oo=e=>e.replace(/[.*+?^${}()|[\]\\]/g,`\\$&`),ko=Object.entries(Eo).filter(([e])=>/\{\d+\}/.test(e)).map(([e,t])=>{let n=[],r=e.split(/(\{\d+\})/g).map(e=>/^\{\d+\}$/.test(e)?(n.push(Number(e.slice(1,-1))),`([\\s\\S]*?)`):Oo(e));return{pattern:RegExp(`^`+r.join(``)+`$`),indices:n,value:t}});function Ao(e,t){if(e!==`en`||typeof t!=`string`)return t;let n=Do(t);if(Object.hasOwn(Eo,n))return Eo[n];for(let{pattern:e,indices:n,value:r}of ko){let i=e.exec(Do(t));if(!i)continue;let a=Object.fromEntries(n.map((e,t)=>[e,i[t+1]]));return r.replace(/\{(\d+)\}/g,(e,t)=>a[t]??e)}return t}var jo=/* @__PURE__ */ new Set(/* @__PURE__ */ `sphere.box.cylinder.arrow.cone.ring.helix.pyramid.ellipsoid.label.text.curve.points.compound.extrusion.vertex.triangle.quad.graph.gcurve.gdots.gvbars.ghbars.slider.button.checkbox.radio.menu.winput.local_light.distant_light`.split(`.`)),Mo={math:`import math`,random:`import random`,time:`import time`,np:`import numpy as np`,numpy:`import numpy`,pd:`import pandas as pd`,json:`import json`,sys:`import sys`},No=[`numpy`,`pandas`,`matplotlib`,`scipy`,`sympy`,`sklearn`],Po=[`math`,`random`,`time`,`json`,`statistics`,`itertools`,`collections`,`datetime`],Fo=[...No,...Po,`vpython`,`js`,`os`,`sys`,`re`,`csv`,`copy`,`functools`],Io=`빨강, 주황, 노랑, 초록, 파랑, 남색, 보라, 분홍, 하늘, 청록, 연두, 민트, 갈색, 금색, 은색, 회색, 흰색, 검정`,Lo=`red, orange, yellow, green, blue, navy, purple, pink, skyblue, cyan, lime, mint, brown, gold, silver, gray, white, black`,Ro={NameError:{ko:`이름을 찾을 수 없습니다`,en:`Name not found`},SyntaxError:{ko:`문법이 맞지 않습니다`,en:`Syntax problem`},IndentationError:{ko:`들여쓰기가 맞지 않습니다`,en:`Indentation problem`},TabError:{ko:`탭과 공백이 섞였습니다`,en:`Tabs mixed with spaces`},TypeError:{ko:`값의 종류가 맞지 않습니다`,en:`Type mismatch`},AttributeError:{ko:`그런 속성이 없습니다`,en:`Attribute not found`},ZeroDivisionError:{ko:`0으로 나누었습니다`,en:`Division by zero`},IndexError:{ko:`순서 번호가 범위를 벗어났습니다`,en:`Index out of range`},KeyError:{ko:`그런 이름(키)이 없습니다`,en:`Key not found`},ValueError:{ko:`값이 올바르지 않습니다`,en:`Invalid value`},ImportError:{ko:`가져올 수 없습니다`,en:`Import failed`},ModuleNotFoundError:{ko:`모듈을 찾을 수 없습니다`,en:`Module not found`},RecursionError:{ko:`함수가 자기 자신을 너무 많이 불렀습니다`,en:`Too much recursion`},UnboundLocalError:{ko:`함수 안에서 변수를 쓰기 전에 사용했습니다`,en:`Local variable used before assignment`},AssertionError:{ko:`assert 조건이 거짓입니다`,en:`Assertion failed`},OverflowError:{ko:`숫자가 너무 커졌습니다`,en:`Number too large`},FileNotFoundError:{ko:`파일을 찾을 수 없습니다`,en:`File not found`},StopIteration:{ko:`더 꺼낼 값이 없습니다`,en:`Nothing left to iterate`},MemoryError:{ko:`메모리가 부족합니다`,en:`Out of memory`},RuntimeError:{ko:`실행 중 오류가 났습니다`,en:`Runtime error`}},zo={NameError:{ko:e=>({explanation:`${e.name?`'${e.name}'이라는 `:``}변수나 함수를 파이썬이 알지 못합니다. 아직 만들지 않았거나, 철자나 대소문자가 다르거나, 만든 줄보다 먼저 사용했을 때 생깁니다.`,hint:`이 이름을 처음 만든 줄이 이 줄보다 위에 있는지, 철자가 같은지 확인합니다.`}),en:e=>({explanation:`Python does not know ${e.name?`'${e.name}'`:`this name`}. It is not created yet, spelled differently, or used before the line that creates it.`,hint:`Check that the line creating this name is above this line and spelled the same way.`})},SyntaxError:{ko:()=>({explanation:`이 줄을 파이썬 문법대로 읽을 수 없습니다. 괄호나 따옴표가 짝이 맞지 않거나, 쉼표나 콜론(:)이 빠졌거나, 영어가 아닌 기호가 섞였을 때 생깁니다.`,hint:`이 줄과 바로 위 줄의 괄호·따옴표·쉼표·콜론을 확인합니다.`}),en:()=>({explanation:`Python cannot read this line. Usually a bracket or quote is unbalanced, a comma or colon is missing, or a non-ASCII symbol slipped in.`,hint:`Check brackets, quotes, commas and colons on this line and the line above.`})},IndentationError:{ko:()=>({explanation:`들여쓰기 칸 수가 맞지 않습니다. 파이썬은 줄 앞의 공백으로 블록을 구분합니다.`,hint:`같은 블록의 줄은 공백 4칸씩 같은 깊이로 맞춥니다.`}),en:()=>({explanation:`The indentation does not line up. Python uses leading spaces to group lines into blocks.`,hint:`Indent every line of the same block by the same 4 spaces.`})},TabError:{ko:()=>({explanation:`들여쓰기에 탭과 공백이 섞여 있습니다. 파이썬은 둘을 다른 것으로 봅니다.`,hint:`줄 앞의 공백을 지우고 스페이스 4칸으로 다시 들여씁니다.`}),en:()=>({explanation:`Indentation mixes tabs and spaces. Python treats them differently.`,hint:`Delete the leading whitespace and re-indent with 4 spaces.`})},TypeError:{ko:e=>({explanation:`서로 맞지 않는 종류의 값을 함께 사용했습니다. 파이썬 메시지는 "${e.message}"입니다.`,hint:`이 줄에서 숫자·문자열·리스트·vector가 올바른 자리에 있는지 확인합니다.`}),en:e=>({explanation:`Values of incompatible types were used together. (${e.message})`,hint:`Check that numbers, strings, lists and vectors are in the right places on this line.`})},AttributeError:{ko:e=>({explanation:`값에 없는 속성이나 메서드를 사용했습니다. 파이썬 메시지는 "${e.message}"입니다.`,hint:`점(.) 뒤의 이름 철자와 점 앞 값의 종류를 확인합니다.`}),en:e=>({explanation:`The value has no such attribute or method. (${e.message})`,hint:`Check the spelling after the dot and the type of the value before it.`})},ZeroDivisionError:{ko:()=>({explanation:`어떤 수를 0으로 나누었습니다. 나누는 값(분모)이 0이 되는 순간이 있습니다.`,hint:`나누기 전에 분모가 0이 아닌지 if문으로 확인하거나, 분모의 초기값을 바꿉니다.`}),en:()=>({explanation:`A number was divided by zero. The divisor becomes 0 at some point.`,hint:`Check the divisor with an if statement before dividing, or change its starting value.`})},IndexError:{ko:()=>({explanation:`리스트나 문자열의 길이보다 큰 순서 번호를 사용했습니다. 순서 번호는 0부터 시작하고 마지막은 len(값) - 1입니다.`,hint:`순서 번호가 0 이상 len(값) - 1 이하인지 확인하고, 반복문이면 range(len(값))을 사용합니다.`}),en:()=>({explanation:`The index is larger than the list or string. Indexes start at 0 and the last one is len(value) - 1.`,hint:`Keep the index between 0 and len(value) - 1; in loops use range(len(value)).`})},KeyError:{ko:e=>({explanation:`딕셔너리에 ${e.key?`'${e.key}'라는 `:`그 `}키가 없습니다.`,hint:`키 철자를 확인하거나, 값.get(키, 기본값)으로 읽거나, "키 in 값"으로 먼저 확인합니다.`}),en:e=>({explanation:`The dictionary has no key ${e.key?`'${e.key}'`:`like that`}.`,hint:`Check the spelling, use value.get(key, default), or test "key in value" first.`})},ValueError:{ko:e=>({explanation:`값의 종류는 맞지만 내용이 올바르지 않습니다. 파이썬 메시지는 "${e.message}"입니다.`,hint:`함수에 넣은 값이 허용되는 범위와 형식인지 확인합니다.`}),en:e=>({explanation:`The type is right but the content is not acceptable. (${e.message})`,hint:`Check that the value passed is in the allowed range and format.`})},ImportError:{ko:e=>({explanation:`가져오기에 실패했습니다. 파이썬 메시지는 "${e.message}"입니다.`,hint:`import 뒤의 모듈 이름과 from ... import 뒤의 이름 철자를 확인합니다.`}),en:e=>({explanation:`The import failed. (${e.message})`,hint:`Check the module name after import and the names after from ... import.`})},RecursionError:{ko:()=>({explanation:`함수가 자기 자신을 끝없이 호출했습니다. 멈추는 조건이 없거나 그 조건에 도달하지 못합니다.`,hint:`함수 맨 앞에 "if 조건: return 값" 같은 종료 조건을 두고, 호출할 때마다 조건에 가까워지는지 확인합니다.`}),en:()=>({explanation:`A function kept calling itself. There is no base case, or it is never reached.`,hint:`Put a base case like "if condition: return value" at the top and make sure each call moves toward it.`})},UnboundLocalError:{ko:e=>({explanation:`함수 안에서 '${e.name||`변수`}'에 값을 넣는 줄이 있어서 파이썬이 이 변수를 함수 안의 지역 변수로 봅니다. 그런데 값을 넣기 전에 먼저 읽었습니다.`,hint:`함수 밖의 변수를 바꾸려면 함수 첫 줄에 "global ${e.name||`변수`}"를 적고, 아니면 함수 안에서 먼저 값을 만듭니다.`}),en:e=>({explanation:`'${e.name||`The variable`}' is assigned inside the function, so Python treats it as local, but it is read before any value is assigned.`,hint:`Add "global ${e.name||`name`}" as the first line of the function, or assign it inside the function first.`})},AssertionError:{ko:e=>({explanation:`assert 뒤의 조건이 거짓이었습니다.${e.message?` 메시지는 "${e.message}"입니다.`:``}`,hint:`조건에 들어가는 값을 print로 찍어 보고, 조건이나 계산을 고칩니다.`}),en:e=>({explanation:`The condition after assert was false.${e.message?` (${e.message})`:``}`,hint:`Print the values used in the condition and fix the condition or the calculation.`})},OverflowError:{ko:()=>({explanation:`계산 결과가 파이썬 실수가 표현할 수 있는 범위를 넘었습니다. 거듭제곱이나 반복 곱셈이 커졌을 때 생깁니다.`,hint:`값이 커지는 반복에 상한을 두거나, 지수와 곱하는 횟수를 줄입니다.`}),en:()=>({explanation:`The result is larger than a Python float can hold, usually from powers or repeated multiplication.`,hint:`Cap the growing value or reduce the exponent and the number of multiplications.`})},FileNotFoundError:{ko:()=>({explanation:`브라우저 안의 파이썬에는 컴퓨터의 파일이 없습니다. 그 경로의 파일을 찾을 수 없습니다.`,hint:`파일 대신 코드 안에 데이터를 리스트나 문자열로 직접 적습니다.`}),en:()=>({explanation:`Python in the browser cannot see files on your computer, so the path was not found.`,hint:`Put the data directly in the code as a list or string instead of reading a file.`})},StopIteration:{ko:()=>({explanation:`next()로 꺼낼 값이 더 없습니다.`,hint:`for문으로 반복하거나 next(값, 기본값)으로 기본값을 줍니다.`}),en:()=>({explanation:`next() has nothing left to return.`,hint:`Use a for loop or next(value, default).`})},MemoryError:{ko:()=>({explanation:`리스트나 객체를 너무 많이 만들어 브라우저 메모리가 부족합니다.`,hint:`반복문 안에서 만드는 객체와 리스트 항목 수를 줄입니다.`}),en:()=>({explanation:`Too many lists or objects were created and the browser ran out of memory.`,hint:`Create fewer objects inside loops.`})},default:{ko:e=>({explanation:`${e.type} 오류가 발생했습니다.${e.message?` 파이썬 메시지는 "${e.message}"입니다.`:``}`,hint:`오류 메시지의 낱말을 검색해 보거나, 이 줄의 값을 print로 확인합니다.`}),en:e=>({explanation:`A ${e.type} occurred.${e.message?` Message: ${e.message}`:``}`,hint:`Search the error message, or print the values used on this line.`})}},Bo={"(":`소괄호 (`,"[":`대괄호 [`,"{":`중괄호 {`},Vo={"(":`)`,"[":`]`,"{":`}`};function Ho(e){if(!e)return``;let t=e[0],n=e[e.length-1];return e.length>=2&&(t===`"`&&n===`"`||t===`'`&&n===`'`)?e.slice(1,-1):e}function Uo(e,t){let n=Array.from({length:e.length+1},(e,n)=>[n,...Array(t.length).fill(0)]);for(let e=1;e<=t.length;e++)n[0][e]=e;for(let r=1;r<=e.length;r++)for(let i=1;i<=t.length;i++)n[r][i]=Math.min(n[r-1][i]+1,n[r][i-1]+1,n[r-1][i-1]+(e[r-1]===t[i-1]?0:1));return n[e.length][t.length]}function Wo(e,t){let n=null,r=3;for(let i of t){let t=Uo(e.toLowerCase(),i.toLowerCase());t<r&&(n=i,r=t)}return n}function Go(e){return String(e||``).replace(/\.__init__$/,``).replace(/\(\)$/,``)}function Ko(e){if(!e)return!1;let t=e.replace(/#.*$/,``).trimEnd();return/^\s*(if|elif|else|while|for|def|class|try|except|finally|with)\b/.test(t)&&!t.endsWith(`:`)}var qo=[{type:`NameError`,pattern:/^name '(.+?)' is not defined\. Did you mean: '(.+?)'\?/,ko:e=>({explanation:`'${e[1]}'이라는 이름이 없습니다. 철자가 비슷한 '${e[2]}'를 쓰려던 것으로 보입니다.`,hint:`'${e[1]}'을 '${e[2]}'로 고칩니다.`}),en:e=>({explanation:`There is no name '${e[1]}'. It looks like you meant '${e[2]}'.`,hint:`Change '${e[1]}' to '${e[2]}'.`})},{type:`NameError`,pattern:/^name '(.+?)' is not defined/,when:e=>!!Mo[e[1]],ko:e=>({explanation:`'${e[1]}' 모듈을 아직 가져오지 않았습니다. 모듈은 import 문으로 가져온 뒤에 사용할 수 있습니다.`,hint:`코드 맨 위에 "${Mo[e[1]]}"를 추가합니다.`}),en:e=>({explanation:`The module '${e[1]}' has not been imported yet. Modules must be imported before use.`,hint:`Add "${Mo[e[1]]}" at the top of the code.`})},{type:`NameError`,pattern:/^name '(.+?)' is not defined/,when:(e,t)=>RegExp(`^\\s*print\\(\\s*${Jo(e[1])}\\s*\\)`).test(t.codeLine||``),ko:e=>({explanation:`'${e[1]}'이라는 변수가 없습니다. 글자 그대로 출력하거나 비교하려면 따옴표로 감싸 문자열로 만들어야 합니다.`,hint:`문자열이면 "${e[1]}"처럼 따옴표를 붙이고, 변수면 먼저 ${e[1]} = 값 으로 만듭니다.`}),en:e=>({explanation:`There is no variable '${e[1]}'. To use it as text, wrap it in quotes to make a string.`,hint:`Write "${e[1]}" with quotes for text, or create the variable first with ${e[1]} = value.`})},{type:`NameError`,pattern:/^name '(.+?)' is not defined/,ko:(e,t)=>({explanation:`'${e[1]}'이라는 변수나 함수를 파이썬이 알지 못합니다. 아직 만들지 않았거나, 철자나 대소문자가 다르거나, 만든 줄보다 먼저 사용했을 때 생깁니다.`,hint:`${t.line?`${t.line}번 줄보다 `:``}위쪽에 "${e[1]} = 값" 또는 "def ${e[1]}():"가 있는지, 철자가 같은지 확인합니다.`}),en:(e,t)=>({explanation:`Python does not know '${e[1]}'. It is not created yet, spelled differently, or used before the line that creates it.`,hint:`Check for "${e[1]} = value" or "def ${e[1]}():" above ${t.line?`line ${t.line}`:`this line`} with the same spelling.`})},{type:`SyntaxError`,pattern:/^'([([{])' was never closed/,ko:e=>({explanation:`${Bo[e[1]]} 를 열고 닫지 않았습니다. 닫는 ${Vo[e[1]]} 가 빠졌거나 줄이 끊겼습니다.`,hint:`이 줄 끝에 ${Vo[e[1]]} 를 추가하고, 여는 괄호와 닫는 괄호 수가 같은지 셉니다.`}),en:e=>({explanation:`A '${e[1]}' was opened but never closed. The matching '${Vo[e[1]]}' is missing.`,hint:`Add '${Vo[e[1]]}' at the end of this line and count opening and closing brackets.`})},{type:`SyntaxError`,pattern:/^unmatched '([)\]}])'/,ko:e=>({explanation:`닫는 ${e[1]} 는 있는데 짝이 되는 여는 괄호가 없습니다. 괄호를 하나 더 닫았습니다.`,hint:`이 줄에서 ${e[1]} 하나를 지우거나 앞쪽에 여는 괄호를 넣습니다.`}),en:e=>({explanation:`A closing '${e[1]}' has no matching opening bracket. One bracket too many was closed.`,hint:`Remove one '${e[1]}' on this line or add the opening bracket before it.`})},{type:`SyntaxError`,pattern:/^closing parenthesis '(.)' does not match opening parenthesis '(.)'/,ko:e=>({explanation:`여는 괄호 ${e[2]} 를 ${e[1]} 로 닫았습니다. 괄호는 같은 종류끼리 짝을 맞춰야 합니다.`,hint:`${e[1]} 를 ${Vo[e[2]]||`짝이 맞는 괄호`} 로 바꿉니다.`}),en:e=>({explanation:`'${e[2]}' was closed with '${e[1]}'. Brackets must be closed with the same kind.`,hint:`Change '${e[1]}' to '${Vo[e[2]]||`the matching bracket`}'.`})},{type:`SyntaxError`,pattern:/^unterminated (triple-quoted )?string literal/,ko:e=>({explanation:e[1]?`세 따옴표(""" 또는 ''')로 연 문자열을 닫지 않았습니다.`:`따옴표로 연 문자열을 같은 줄에서 닫지 않았습니다. 문자열은 여는 따옴표와 같은 따옴표로 끝나야 합니다.`,hint:e[1]?`문자열 끝에 같은 세 따옴표를 추가합니다.`:`문자열 끝에 같은 따옴표를 추가하고, 작은따옴표와 큰따옴표를 섞지 않았는지 확인합니다.`}),en:e=>({explanation:e[1]?`A triple-quoted string was opened but not closed.`:`A string was opened but not closed on the same line. A string must end with the same quote it started with.`,hint:e[1]?`Add the same triple quotes at the end of the string.`:`Add the matching quote at the end and do not mix single and double quotes.`})},{type:`SyntaxError`,pattern:/^invalid character '(.)' \(U\+([0-9A-F]{4})\)/,ko:e=>({title:`영어 기호가 아닌 글자가 섞였습니다`,explanation:`'${e[1]}' (U+${e[2]})는 파이썬이 쓰는 기호가 아닙니다. 워드나 메신저에서 복사하거나 한글 입력 상태에서 치면 따옴표·쉼표·괄호가 전각 문자로 바뀝니다.`,hint:`'${e[1]}'를 지우고 영문 입력 상태에서 ${Xo(e[1])} 다시 입력합니다.`}),en:e=>({title:`Non-ASCII symbol in code`,explanation:`'${e[1]}' (U+${e[2]}) is not a Python symbol. Copying from a word processor or chat often turns quotes, commas and brackets into fancy characters.`,hint:`Delete '${e[1]}' and retype ${Zo(e[1])} with a plain keyboard.`})},{type:`SyntaxError`,pattern:/^invalid non-printable character U\+([0-9A-F]{4})/,ko:e=>({explanation:`눈에 보이지 않는 글자(U+${e[1]})가 들어 있습니다. 웹이나 문서에서 복사할 때 따라오는 특수 공백입니다.`,hint:`이 줄을 지우고 직접 다시 입력합니다.`}),en:e=>({explanation:`An invisible character (U+${e[1]}) is in the code, usually pasted from a web page or document.`,hint:`Delete this line and retype it.`})},{type:`SyntaxError`,pattern:/^expected ':'/,ko:(e,t)=>({explanation:`${Yo(t.codeLine)?`${Yo(t.codeLine)} 문의 `:``}줄 끝에 콜론(:)이 빠졌습니다. if, for, while, def, class, else 같은 줄은 반드시 콜론으로 끝나야 합니다.`,hint:`이 줄 끝에 : 를 추가합니다.`}),en:(e,t)=>({explanation:`The colon (:) is missing at the end of ${Yo(t.codeLine)?`the ${Yo(t.codeLine)} line`:`this line`}. Lines starting with if, for, while, def, class or else must end with a colon.`,hint:`Add : at the end of this line.`})},{type:`SyntaxError`,pattern:/Maybe you meant '==' or ':=' instead of '='|cannot assign to (?:.+) here\. Maybe you meant '==' instead of '='/,ko:()=>({explanation:`비교하는 자리에 = 하나를 썼습니다. = 는 값을 넣는 기호이고, 같은지 비교할 때는 == 를 씁니다.`,hint:`if나 while 조건의 = 를 == 로 바꿉니다.`}),en:()=>({explanation:`A single = was used where a comparison belongs. = assigns a value; == compares two values.`,hint:`Change = to == in the if or while condition.`})},{type:`SyntaxError`,pattern:/^cannot assign to (literal|expression|function call|attribute here|operator)/,ko:e=>({explanation:`= 왼쪽에는 변수 이름만 올 수 있는데 ${e[1]===`literal`?`숫자나 문자열`:e[1]===`function call`?`함수 호출`:`계산식`}이 있습니다. 값을 넣을 변수가 왼쪽, 넣을 값이 오른쪽입니다.`,hint:`좌우를 바꾸거나, 비교하려던 것이면 = 를 == 로 바꿉니다.`}),en:e=>({explanation:`Only a variable name can be on the left of =, but there is ${e[1]===`literal`?`a number or string`:e[1]===`function call`?`a function call`:`an expression`}. The variable goes left, the value right.`,hint:`Swap the sides, or use == if you meant to compare.`})},{type:`SyntaxError`,pattern:/^Missing parentheses in call to 'print'/,ko:()=>({explanation:`print 뒤에 괄호가 없습니다. 파이썬 3에서는 print("내용")처럼 괄호 안에 넣어야 합니다.`,hint:`print 뒤의 내용을 괄호로 감쌉니다.`}),en:()=>({explanation:`print has no parentheses. In Python 3 you must write print("text").`,hint:`Wrap what follows print in parentheses.`})},{type:`SyntaxError`,pattern:/^invalid syntax\. Perhaps you forgot a comma\?/,ko:()=>({explanation:`값과 값 사이에 쉼표(,)가 빠진 것으로 보입니다. 함수 인자나 리스트 항목은 쉼표로 구분합니다.`,hint:`표시된 자리 앞뒤의 두 값 사이에 , 를 넣습니다.`}),en:()=>({explanation:`A comma seems to be missing between two values. Arguments and list items are separated by commas.`,hint:`Insert , between the two values near the marked spot.`})},{type:`SyntaxError`,pattern:/^invalid decimal literal/,ko:()=>({explanation:`숫자 바로 뒤에 글자가 붙어 있습니다. 3x 같은 표현은 파이썬에서 쓸 수 없고, 변수 이름은 숫자로 시작할 수 없습니다.`,hint:`곱셈이면 3 * x 처럼 * 를 넣고, 변수 이름이면 글자로 시작하게 바꿉니다.`}),en:()=>({explanation:`A letter follows a number directly. 3x is not valid, and names cannot start with a digit.`,hint:`Write 3 * x for multiplication, or start the name with a letter.`})},{type:`SyntaxError`,pattern:/^leading zeros in decimal integer literals/,ko:()=>({explanation:`정수는 0으로 시작할 수 없습니다. 007 같은 표기는 쓸 수 없습니다.`,hint:`앞의 0을 지웁니다.`}),en:()=>({explanation:`Integers cannot start with 0, so 007 is not allowed.`,hint:`Remove the leading zeros.`})},{type:`SyntaxError`,pattern:/^'(return|break|continue|yield|await)' outside (function|loop|async function)/,ko:e=>({explanation:`${e[1]}은 ${e[2]===`loop`?`for나 while 반복문`:`함수(def)`} 안에서만 쓸 수 있는데 바깥에 있습니다. 들여쓰기가 풀려서 밖으로 나갔을 수도 있습니다.`,hint:`${e[1]} 줄의 들여쓰기를 ${e[2]===`loop`?`반복문`:`함수`} 안쪽으로 맞추거나 이 줄을 지웁니다.`}),en:e=>({explanation:`${e[1]} only works inside ${e[2]===`loop`?`a for or while loop`:`a function`}, but it is outside one. Its indentation may have been lost.`,hint:`Indent the ${e[1]} line into the ${e[2]===`loop`?`loop`:`function`}, or remove it.`})},{type:`SyntaxError`,pattern:/^positional argument follows keyword argument/,ko:()=>({explanation:`이름을 붙인 인자(pos=...) 뒤에 이름 없는 인자가 왔습니다. 이름 없는 인자가 먼저, 이름 붙인 인자가 나중이어야 합니다.`,hint:`이름 없는 값을 앞으로 옮기거나 그 값에도 이름을 붙입니다.`}),en:()=>({explanation:`A plain argument came after a keyword argument (pos=...). Plain arguments must come first.`,hint:`Move the plain value first, or give it a keyword too.`})},{type:`SyntaxError`,pattern:/^expected 'except' or 'finally' block/,ko:()=>({explanation:`try 블록 뒤에 except나 finally가 없습니다. try는 혼자 쓸 수 없습니다.`,hint:`try 블록이 끝난 뒤 "except Exception as e:" 블록을 추가합니다.`}),en:()=>({explanation:`A try block has no except or finally after it. try cannot stand alone.`,hint:`Add an "except Exception as e:" block after the try block.`})},{type:`SyntaxError`,pattern:/^invalid syntax/,when:(e,t)=>Ko(t.codeLine),ko:(e,t)=>({explanation:`${Yo(t.codeLine)} 문의 줄 끝에 콜론(:)이 빠졌습니다.`,hint:`이 줄 끝에 : 를 추가합니다.`}),en:(e,t)=>({explanation:`The ${Yo(t.codeLine)} line is missing its colon (:).`,hint:`Add : at the end of this line.`})},{type:`SyntaxError`,pattern:/^invalid syntax/,when:(e,t)=>/^\s*(if|elif|while)\b[^=]*[^=!<>]=[^=]/.test(t.codeLine||``),ko:()=>({explanation:`조건문에서 = 하나를 썼습니다. = 는 값을 넣는 기호이고, 같은지 비교할 때는 == 를 씁니다.`,hint:`조건의 = 를 == 로 바꿉니다.`}),en:()=>({explanation:`A single = is used inside a condition. = assigns; == compares.`,hint:`Change = to == in the condition.`})},{type:`SyntaxError`,pattern:/^invalid syntax/,when:(e,t)=>/[“”‘’]/.test(t.codeLine||``),ko:()=>({title:`한글 따옴표가 섞였습니다`,explanation:`“ ” 나 ‘ ’ 같은 둥근 따옴표는 파이썬 따옴표가 아닙니다. 워드나 메신저에서 복사하면 생깁니다.`,hint:`둥근 따옴표를 지우고 영문 입력 상태에서 " 또는 ' 를 다시 입력합니다.`}),en:()=>({title:`Curly quotes in code`,explanation:`“ ” and ‘ ’ are not Python quotes. They appear when copying from a word processor or chat.`,hint:`Replace the curly quotes with plain " or '.`})},{type:`SyntaxError`,pattern:/^invalid syntax/,when:(e,t)=>/^\s*(elif|else|except|finally)\b/.test(t.codeLine||``),ko:(e,t)=>({explanation:`${Yo(t.codeLine)}가 짝이 되는 if나 try와 같은 들여쓰기 깊이에 있지 않거나, 그 사이에 다른 줄이 끼어 있습니다.`,hint:`${Yo(t.codeLine)} 줄의 들여쓰기를 짝이 되는 if(try) 줄과 같게 맞춥니다.`}),en:(e,t)=>({explanation:`${Yo(t.codeLine)} is not at the same indentation as its if or try, or another line sits between them.`,hint:`Align the ${Yo(t.codeLine)} line with its matching if (or try).`})},{type:`SyntaxError`,pattern:/^(invalid syntax|unexpected EOF while parsing)/,ko:()=>({explanation:`이 줄을 파이썬 문법대로 읽을 수 없습니다. 괄호나 따옴표가 짝이 맞지 않거나, 쉼표나 콜론(:)이 빠졌거나, 영어가 아닌 기호가 섞였을 때 생깁니다.`,hint:`표시된 위치 주변의 괄호·따옴표·쉼표·콜론을 확인하고, 바로 위 줄도 살펴봅니다.`}),en:()=>({explanation:`Python cannot read this line. Usually a bracket or quote is unbalanced, a comma or colon is missing, or a non-ASCII symbol slipped in.`,hint:`Check brackets, quotes, commas and colons near the marked spot, and look at the line above too.`})},{type:`IndentationError`,pattern:/^expected an indented block after '(.+?)' statement on line (\d+)/,ko:(e,t)=>({explanation:`${t.mapLine(Number(e[2]))??e[2]}번 줄의 ${e[1]} 문 다음 줄은 안쪽으로 들여 써야 하는데 들여쓰기가 없습니다.`,hint:`${e[1]} 문 아래 줄들을 공백 4칸 들여 씁니다. 아직 내용이 없으면 pass 를 한 줄 넣습니다.`}),en:(e,t)=>({explanation:`The line after the ${e[1]} statement on line ${t.mapLine(Number(e[2]))??e[2]} must be indented, but it is not.`,hint:`Indent the lines under the ${e[1]} statement by 4 spaces, or put pass there.`})},{type:`IndentationError`,pattern:/^expected an indented block/,ko:()=>({explanation:`콜론(:)으로 끝난 줄 다음에는 안쪽으로 들여 쓴 줄이 와야 하는데 없습니다.`,hint:`콜론 아래 줄들을 공백 4칸 들여 씁니다. 아직 내용이 없으면 pass 를 넣습니다.`}),en:()=>({explanation:`A line ending with : must be followed by an indented line, but there is none.`,hint:`Indent the lines under the colon by 4 spaces, or put pass there.`})},{type:`IndentationError`,pattern:/^unexpected indent/,ko:()=>({explanation:`들여쓰기가 필요 없는 줄이 안쪽으로 들어가 있습니다. 바로 위 줄이 콜론(:)으로 끝나지 않으면 들여 쓸 수 없습니다.`,hint:`이 줄 앞의 공백을 지워 위 줄과 같은 깊이로 맞춥니다.`}),en:()=>({explanation:`This line is indented but nothing asked for it. You can only indent after a line ending with :.`,hint:`Remove the leading spaces so this line lines up with the line above.`})},{type:`IndentationError`,pattern:/^unindent does not match any outer indentation level/,ko:()=>({explanation:`들여쓰기를 줄였는데 그 깊이가 위쪽 어느 블록과도 맞지 않습니다. 공백 칸 수가 하나 어긋났습니다.`,hint:`이 줄의 공백을 위쪽 블록 중 하나와 똑같은 칸 수(보통 0, 4, 8칸)로 맞춥니다.`}),en:()=>({explanation:`This line dedents to a depth that matches no enclosing block. The space count is off by a few.`,hint:`Make the leading spaces match one of the blocks above (usually 0, 4 or 8 spaces).`})},{type:`TabError`,pattern:/inconsistent use of tabs and spaces/,ko:()=>({explanation:`들여쓰기에 탭과 공백이 섞여 있습니다. 보기에는 같아도 파이썬은 다른 것으로 봅니다.`,hint:`이 줄과 주변 줄의 앞 공백을 모두 지우고 스페이스 4칸으로 다시 들여씁니다.`}),en:()=>({explanation:`The indentation mixes tabs and spaces. They look alike but Python treats them differently.`,hint:`Delete the leading whitespace on this and nearby lines and re-indent with 4 spaces.`})},{type:`TypeError`,pattern:/^object (.+?) can't be used in 'await' expression/,ko:e=>({title:`기다릴 수 없는 값입니다`,explanation:`${e[1]} 값을 기다리려(await) 했습니다. rate·sleep·input 같은 대기 함수 이름을 다른 값으로 덮어썼거나, 대기 함수가 아닌 것 앞에 await를 썼을 때 생깁니다.`,hint:`rate, sleep, input 을 변수 이름으로 쓰지 않았는지 확인하고, 직접 쓴 await 가 있으면 지웁니다.`}),en:e=>({title:`This value cannot be awaited`,explanation:`Tried to await a ${e[1]} value. This happens when a waiting function name (rate, sleep, input) was reassigned, or await was written before something that is not a waiting function.`,hint:`Do not reuse rate, sleep or input as variable names, and remove any await you wrote yourself.`})},{type:`TypeError`,pattern:/^'(coroutine|async_generator)' object is not (iterable|subscriptable|callable)|^unsupported operand type\(s\) for .*'coroutine'|^'<' not supported between instances of 'coroutine'|^__(str|repr|format)__ returned non-string \(type coroutine\)|^'coroutine' object cannot be interpreted as an integer/,ko:()=>({title:`대기 함수의 결과를 바로 썼습니다`,explanation:`rate()·sleep()·input()이나 그것을 부르는 함수는 기다린 뒤에 값이 나옵니다. 제너레이터식, lambda, yield가 있는 함수 안에서 대기 함수를 쓰거나, 그 결과를 바로 계산·순회하면 생깁니다.`,hint:`제너레이터식은 for 문이나 리스트 컴프리헨션으로, lambda 안의 rate()는 def 함수로 바꿉니다.`}),en:()=>({title:`Used a waiting function result directly`,explanation:`rate(), sleep(), input() and functions that call them produce a value only after waiting. This happens when a waiting function is used inside a generator expression, a lambda or a function with yield, or its result is used right away.`,hint:`Turn generator expressions into for loops or list comprehensions, and lambdas with rate() into def functions.`})},{type:`EOFError`,pattern:/입력이 취소되었습니다|EOF when reading a line/,ko:()=>({title:`input() 입력을 받지 못했습니다`,explanation:`input()이 띄운 입력창이 답을 받기 전에 닫혔거나 실행이 멈췄습니다.`,hint:`다시 실행하고 3D 화면 위 입력창에 값을 넣은 뒤 Enter 를 누릅니다.`}),en:()=>({title:`input() received no answer`,explanation:`The input box opened by input() was closed or the program stopped before an answer was entered.`,hint:`Run again and type a value in the input box above the 3D view, then press Enter.`})},{type:`TypeError`,pattern:/^unsupported operand type\(s\) for ([^:]+): '(vector)' and '(tuple|list)'|^unsupported operand type\(s\) for ([^:]+): '(tuple|list)' and '(vector)'/,ko:()=>({title:`vector 대신 튜플을 사용했습니다`,explanation:`(1, 2, 3) 같은 튜플은 vector와 계산할 수 없습니다. 위치·속도·색은 vector(1, 2, 3)으로 만들어야 더하기와 곱하기가 됩니다.`,hint:`괄호 앞에 vector를 붙여 vector(1, 2, 3) 형태로 바꿉니다.`}),en:()=>({title:`Tuple used instead of vector`,explanation:`A tuple like (1, 2, 3) cannot be combined with a vector. Positions, velocities and colors must be vector(1, 2, 3).`,hint:`Write vector(1, 2, 3) instead of (1, 2, 3).`})},{type:`TypeError`,pattern:/^unsupported operand type\(s\) for ([^:]+): '(str)' and '(int|float)'|^unsupported operand type\(s\) for ([^:]+): '(int|float)' and '(str)'|^can only concatenate str \(not "(int|float)"\) to str/,ko:()=>({explanation:`문자열과 숫자를 함께 계산했습니다. input()으로 받은 값은 문자열이라 숫자와 바로 더하거나 비교할 수 없습니다.`,hint:`숫자로 쓰려면 int(값) 또는 float(값)으로 바꾸고, 글자로 이어 붙이려면 str(숫자)로 바꿉니다.`}),en:()=>({explanation:`A string and a number were combined. Values from input() are strings and cannot be added to numbers directly.`,hint:`Convert with int(value) or float(value) for math, or str(number) to join text.`})},{type:`TypeError`,pattern:/^unsupported operand type\(s\) for ([^:]+): '(.+?)' and '(.+?)'/,ko:e=>({explanation:`${es(e[2])}과 ${es(e[3])} 사이에는 ${e[1]} 계산을 할 수 없습니다.${e[2]===`NoneType`||e[3]===`NoneType`?` None은 보통 값을 return하지 않은 함수의 결과입니다.`:``}`,hint:e[2]===`NoneType`||e[3]===`NoneType`?`그 값을 만든 함수에 return 이 있는지, 변수에 값이 들어갔는지 print로 확인합니다.`:`두 값을 print로 찍어 종류를 확인하고 같은 종류로 맞춥니다.`}),en:e=>({explanation:`You cannot use ${e[1]} between ${ts(e[2])} and ${ts(e[3])}.${e[2]===`NoneType`||e[3]===`NoneType`?` None usually comes from a function without return.`:``}`,hint:e[2]===`NoneType`||e[3]===`NoneType`?`Check that the function returns a value and the variable was assigned.`:`Print both values to see their types and make them match.`})},{type:`TypeError`,pattern:/^can't multiply sequence by non-int of type '(.+?)'/,ko:()=>({title:`vector 대신 튜플·리스트를 사용했습니다`,explanation:`튜플이나 리스트에 소수를 곱할 수 없습니다. 위치나 속도처럼 수를 곱해야 하는 값은 vector로 만들어야 합니다.`,hint:`(1, 2, 3)을 vector(1, 2, 3)으로 바꿉니다.`}),en:()=>({title:`Tuple or list used instead of vector`,explanation:`A tuple or list cannot be multiplied by a decimal. Values you scale, like position or velocity, must be vectors.`,hint:`Change (1, 2, 3) to vector(1, 2, 3).`})},{type:`TypeError`,pattern:/^'(.+?)' object is not callable/,ko:e=>({explanation:e[1]===`module`?`모듈 이름 뒤에 바로 괄호를 붙였습니다. 모듈 안의 함수는 모듈.함수() 형태로 부릅니다.`:`${es(e[1])}은 함수가 아닌데 뒤에 괄호 ()를 붙였습니다. 함수와 같은 이름의 변수를 만들어 함수를 덮어썼을 때 자주 생깁니다.`,hint:e[1]===`module`?`예: random() 대신 random.random() 처럼 모듈.함수() 로 씁니다.`:`괄호 앞 이름이 변수인지 함수인지 확인하고, 함수 이름(list, sphere, print 등)을 변수 이름으로 쓰지 않습니다.`}),en:e=>({explanation:e[1]===`module`?`Parentheses were put right after a module name. Call functions as module.function().`:`${ts(e[1])} is not a function, but () was added after it. This often happens after a variable overwrote a function name.`,hint:e[1]===`module`?`Write random.random() instead of random().`:`Check whether the name before () is a variable or a function, and avoid variable names like list, sphere or print.`})},{type:`TypeError`,pattern:/^'vector' object is not subscriptable/,ko:()=>({explanation:`vector의 성분은 v[0]처럼 번호로 꺼낼 수 없습니다.`,hint:`v.x, v.y, v.z 처럼 점 뒤에 성분 이름을 씁니다.`}),en:()=>({explanation:`Vector components cannot be read with v[0].`,hint:`Use v.x, v.y and v.z.`})},{type:`TypeError`,pattern:/^'(.+?)' object is not subscriptable/,ko:e=>({explanation:`${es(e[1])}에는 [번호]로 항목을 꺼낼 수 없습니다.${e[1]===`NoneType`?` None은 보통 값을 return하지 않은 함수의 결과입니다.`:e[1]===`int`||e[1]===`float`?` 숫자를 리스트처럼 다뤘습니다.`:``}`,hint:e[1]===`NoneType`?`그 값을 만든 함수에 return 이 있는지 확인합니다.`:`대괄호 앞의 값이 리스트·문자열·딕셔너리인지 print로 확인합니다.`}),en:e=>({explanation:`${ts(e[1])} does not support [index].${e[1]===`NoneType`?` None usually comes from a function without return.`:``}`,hint:e[1]===`NoneType`?`Check that the function returns a value.`:`Print the value before the brackets to confirm it is a list, string or dict.`})},{type:`TypeError`,pattern:/^'(.+?)' object is not iterable/,ko:e=>({explanation:`${es(e[1])}은 for 문으로 하나씩 꺼낼 수 없습니다.${e[1]===`int`?` 숫자만큼 반복하려면 range()가 필요합니다.`:``}`,hint:e[1]===`int`?`for i in 10: 을 for i in range(10): 으로 바꿉니다.`:`for 뒤의 값이 리스트·문자열·range인지 확인합니다.`}),en:e=>({explanation:`${ts(e[1])} cannot be looped over with for.${e[1]===`int`?` To repeat N times, use range().`:``}`,hint:e[1]===`int`?`Change for i in 10: to for i in range(10):.`:`Make sure the value after for is a list, string or range.`})},{type:`TypeError`,pattern:/^(\S+?)\(\) takes (\d+) positional arguments? but (\d+) (?:was|were) given/,when:e=>jo.has(Go(e[1])),ko:e=>({title:`VPython 객체는 이름 붙인 인자가 필요합니다`,explanation:`${Go(e[1])}()에 값을 순서대로 넣었습니다. VPython 객체는 어떤 값인지 이름을 붙여야 합니다.`,hint:`${Go(e[1])}(pos=vector(0, 0, 0), radius=1, color=color.red) 처럼 이름=값 형태로 씁니다.`}),en:e=>({title:`VPython objects need keyword arguments`,explanation:`${Go(e[1])}() received positional values. VPython objects need each value named.`,hint:`Write ${Go(e[1])}(pos=vector(0, 0, 0), radius=1, color=color.red).`})},{type:`TypeError`,pattern:/^(\S+?)\(\) takes (\d+) positional arguments? but (\d+) (?:was|were) given/,ko:e=>({explanation:`${Go(e[1])}()는 값을 ${e[2]}개 받는데 ${e[3]}개를 넣었습니다.`,hint:`${Go(e[1])}()의 def 줄에 적힌 매개변수 수에 맞게 값을 줄입니다.`}),en:e=>({explanation:`${Go(e[1])}() takes ${e[2]} value(s) but received ${e[3]}.`,hint:`Match the number of values to the parameters in the def line of ${Go(e[1])}().`})},{type:`TypeError`,pattern:/^(\S+?)\(\) missing (\d+) required positional arguments?: (.+)/,ko:e=>({explanation:`${Go(e[1])}()를 부를 때 꼭 필요한 값 ${e[3]}을(를) 넣지 않았습니다.`,hint:`${Go(e[1])}(${e[3].replace(/'/g,``).replace(/ and /g,`, `)}) 처럼 빠진 값을 괄호 안에 넣습니다.`}),en:e=>({explanation:`${Go(e[1])}() was called without required value(s) ${e[3]}.`,hint:`Pass the missing value(s): ${Go(e[1])}(${e[3].replace(/'/g,``).replace(/ and /g,`, `)}).`})},{type:`TypeError`,pattern:/^(\S+?)\(\) got an unexpected keyword argument '(.+?)'/,ko:e=>({explanation:`${Go(e[1])}()에는 '${e[2]}'라는 옵션이 없습니다. 옵션 이름의 철자가 다르거나 다른 객체의 옵션을 썼을 때 생깁니다.${jo.has(Go(e[1]))?` 자주 쓰는 옵션은 pos, radius, size, axis, color, opacity, length입니다.`:``}`,hint:`'${e[2]}'의 철자를 확인하고 있는 옵션 이름으로 고칩니다.`}),en:e=>({explanation:`${Go(e[1])}() has no option named '${e[2]}'. The name may be misspelled or belong to another object.${jo.has(Go(e[1]))?` Common options are pos, radius, size, axis, color, opacity and length.`:``}`,hint:`Check the spelling of '${e[2]}' and use an existing option name.`})},{type:`TypeError`,pattern:/^(\S+?)\(\) got multiple values for argument '(.+?)'/,ko:e=>({explanation:`${Go(e[1])}()에 '${e[2]}' 값을 두 번 넣었습니다. 순서로 한 번, 이름으로 한 번 들어갔습니다.`,hint:`둘 중 하나만 남기고 '${e[2]}' 값을 한 번만 넣습니다.`}),en:e=>({explanation:`${Go(e[1])}() received '${e[2]}' twice, once by position and once by name.`,hint:`Pass '${e[2]}' only once.`})},{type:`TypeError`,pattern:/^'(.+?)' not supported between instances of '(.+?)' and '(.+?)'/,ko:e=>({explanation:`${es(e[2])}과 ${es(e[3])}은 ${e[1]} 로 비교할 수 없습니다.${e[2]===`str`||e[3]===`str`?` input()으로 받은 값은 문자열입니다.`:``}`,hint:e[2]===`str`||e[3]===`str`?`비교하기 전에 int(값) 또는 float(값)으로 숫자로 바꿉니다.`:`두 값을 print로 확인해 같은 종류로 맞춥니다.`}),en:e=>({explanation:`${ts(e[2])} and ${ts(e[3])} cannot be compared with ${e[1]}.${e[2]===`str`||e[3]===`str`?` input() returns a string.`:``}`,hint:e[2]===`str`||e[3]===`str`?`Convert with int(value) or float(value) before comparing.`:`Print both values and make their types match.`})},{type:`TypeError`,pattern:/^(int|float)\(\) argument must be a string(?:, a bytes-like object)? or a (?:real )?number, not '(.+?)'/,ko:e=>({explanation:`${e[1]}()에는 문자열이나 숫자만 넣을 수 있는데 ${es(e[2])}을 넣었습니다.${e[2]===`NoneType`?` None은 보통 값을 return하지 않은 함수의 결과입니다.`:``}`,hint:`${e[1]}() 안의 값을 print로 확인합니다.`}),en:e=>({explanation:`${e[1]}() accepts a string or number, but received ${ts(e[2])}.`,hint:`Print the value inside ${e[1]}().`})},{type:`TypeError`,pattern:/^object of type '(.+?)' has no len\(\)/,ko:e=>({explanation:`len()은 리스트·문자열처럼 길이가 있는 값에만 쓸 수 있는데 ${es(e[1])}을 넣었습니다.`,hint:`len() 안의 값이 리스트나 문자열인지 확인합니다.`}),en:e=>({explanation:`len() works on lists and strings, but received ${ts(e[1])}.`,hint:`Check that the value inside len() is a list or string.`})},{type:`TypeError`,pattern:/^'(.+?)' object does not support item assignment/,ko:e=>({explanation:`${es(e[1])}은 값[번호] = 새 값 으로 바꿀 수 없습니다.${e[1]===`str`?` 문자열은 한 번 만들면 바뀌지 않습니다.`:e[1]===`tuple`?` 튜플은 바뀌지 않는 값입니다.`:``}`,hint:e[1]===`str`?`새 문자열을 만들어 변수에 다시 넣거나 list(문자열)로 바꾼 뒤 수정합니다.`:`리스트로 바꾸어 수정합니다.`}),en:e=>({explanation:`${ts(e[1])} cannot be changed with value[index] = new.`,hint:e[1]===`str`?`Build a new string, or convert with list(text) first.`:`Convert it to a list before changing items.`})},{type:`TypeError`,pattern:/^unhashable type: '(.+?)'/,ko:e=>({explanation:`${es(e[1])}은 딕셔너리의 키나 집합의 항목으로 쓸 수 없습니다.`,hint:`키로 쓰려면 튜플이나 문자열로 바꿉니다.`}),en:e=>({explanation:`${ts(e[1])} cannot be a dictionary key or set item.`,hint:`Use a tuple or string as the key instead.`})},{type:`TypeError`,pattern:/^bad operand type for unary (.): '(.+?)'/,ko:e=>({explanation:`${es(e[2])} 앞에 ${e[1]} 를 붙일 수 없습니다. 숫자가 아닌 값에 부호를 붙였습니다.`,hint:`값을 print로 확인하고 숫자로 바꿉니다.`}),en:e=>({explanation:`${e[1]} cannot be applied to ${ts(e[2])}.`,hint:`Print the value and convert it to a number.`})},{type:`AttributeError`,pattern:/^'(tuple|list)' object has no attribute '([xyz])'/,ko:()=>({title:`vector 대신 튜플·리스트를 사용했습니다`,explanation:`(1, 2, 3) 같은 튜플에는 .x .y .z 성분이 없습니다. 위치·속도·색은 vector(1, 2, 3)으로 만들어야 성분을 읽고 계산할 수 있습니다.`,hint:`값을 만든 줄에서 (1, 2, 3)을 vector(1, 2, 3)으로 바꿉니다.`}),en:()=>({title:`Tuple or list used instead of vector`,explanation:`A tuple like (1, 2, 3) has no .x .y .z. Positions, velocities and colors must be vector(1, 2, 3).`,hint:`Change (1, 2, 3) to vector(1, 2, 3) where the value is created.`})},{type:`AttributeError`,pattern:/^'_ColorPalette' object has no attribute '(.+?)'/,ko:e=>({title:`색 이름이 없습니다`,explanation:`color.${e[1]} 이라는 색은 없습니다. 쓸 수 있는 영어 이름은 ${Lo}입니다.`,hint:`color.${Wo(e[1],Lo.split(`, `))||`red`} 처럼 있는 이름으로 바꾸거나 vector(r, g, b)로 직접 만듭니다. 각 값은 0에서 1 사이입니다.`}),en:e=>({title:`Unknown color name`,explanation:`There is no color.${e[1]}. Available names: ${Lo}.`,hint:`Use color.${Wo(e[1],Lo.split(`, `))||`red`} or build one with vector(r, g, b) (each 0 to 1).`})},{type:`AttributeError`,pattern:/^'NoneType' object has no attribute '(.+?)'/,ko:e=>({explanation:`값이 None인 변수에 .${e[1]} 을 썼습니다. None은 값을 return하지 않은 함수의 결과이거나, 리스트의 append·sort처럼 결과를 돌려주지 않는 메서드를 변수에 넣었을 때 생깁니다.`,hint:`점 앞의 변수를 print로 확인하고, 그 값을 만든 함수에 return 을 넣습니다.`}),en:e=>({explanation:`.${e[1]} was used on a variable that is None. None comes from a function without return, or from assigning the result of append or sort.`,hint:`Print the variable before the dot and add return to the function that made it.`})},{type:`AttributeError`,pattern:/^module '(.+?)' has no attribute '(.+?)'(?:\. Did you mean: '(.+?)'\?)?/,ko:e=>({explanation:`${e[1]} 모듈에는 ${e[2]} 라는 함수가 없습니다.${e[3]?` '${e[3]}'를 쓰려던 것으로 보입니다.`:``}`,hint:e[3]?`${e[1]}.${e[2]} 를 ${e[1]}.${e[3]} 으로 고칩니다.`:`${e[1]} 모듈의 함수 이름(예: random.randint, math.sqrt)을 확인합니다.`}),en:e=>({explanation:`Module ${e[1]} has no function ${e[2]}.${e[3]?` You probably meant '${e[3]}'.`:``}`,hint:e[3]?`Change ${e[1]}.${e[2]} to ${e[1]}.${e[3]}.`:`Check the function names in ${e[1]} (for example random.randint, math.sqrt).`})},{type:`AttributeError`,pattern:/^'(.+?)' object has no attribute '(.+?)'\. Did you mean: '(.+?)'\?/,ko:e=>({explanation:`${es(e[1])}에는 ${e[2]} 가 없습니다. 철자가 비슷한 '${e[3]}'를 쓰려던 것으로 보입니다.`,hint:`.${e[2]} 를 .${e[3]} 으로 고칩니다.`}),en:e=>({explanation:`${ts(e[1])} has no attribute ${e[2]}. You probably meant '${e[3]}'.`,hint:`Change .${e[2]} to .${e[3]}.`})},{type:`AttributeError`,pattern:/^'(.+?)' object has no attribute '(.+?)'/,when:e=>jo.has(e[1]),ko:e=>({explanation:`${e[1]} 객체에는 아직 ${e[2]} 라는 속성이 없습니다. 기본 속성(pos, radius, size, axis, color, opacity)이 아니면 먼저 값을 넣어 주어야 읽을 수 있습니다.`,hint:`철자를 확인하고, 직접 만든 속성이면 객체.${e[2]} = 값 을 먼저 씁니다.`}),en:e=>({explanation:`The ${e[1]} object has no attribute ${e[2]} yet. Besides built-in ones (pos, radius, size, axis, color, opacity) you must assign it before reading it.`,hint:`Check the spelling, or assign object.${e[2]} = value first.`})},{type:`AttributeError`,pattern:/^'(.+?)' object has no attribute '(.+?)'/,ko:e=>({explanation:`${es(e[1])}에는 ${e[2]} 라는 속성이나 메서드가 없습니다. 점 앞 값의 종류가 생각과 다르거나 이름 철자가 다릅니다.`,hint:`점 앞의 값을 print로 확인하고, 그 종류에 있는 메서드 이름으로 고칩니다.`}),en:e=>({explanation:`${ts(e[1])} has no attribute or method ${e[2]}. The value before the dot may not be what you expect, or the name is misspelled.`,hint:`Print the value before the dot and use a method that its type has.`})},{type:`ZeroDivisionError`,pattern:/division by zero|modulo by zero/,ko:(e,t)=>({explanation:`${t.codeLine?`이 줄의 ${/%/.test(t.codeLine)&&!/[/]/.test(t.codeLine)?`나머지 연산`:`나누기`}에서 `:``}나누는 값(분모)이 0입니다. 변수가 0으로 시작했거나 계산 중에 0이 되었습니다.`,hint:`나누기 전에 "if 분모 != 0:" 으로 확인하거나, 분모가 되는 변수의 초기값을 0이 아닌 값으로 바꿉니다.`}),en:()=>({explanation:`The divisor is 0 on this line. The variable started at 0 or became 0 during the calculation.`,hint:`Guard with "if divisor != 0:" before dividing, or give the divisor a non-zero starting value.`})},{type:`IndexError`,pattern:/^(list|string|tuple|range object) index out of range/,ko:e=>({explanation:`${es(e[1].replace(` object`,``))}의 길이보다 큰 순서 번호를 썼습니다. 순서 번호는 0부터 시작하고 마지막은 len(값) - 1입니다. 빈 리스트의 [0]도 이 오류입니다.`,hint:`번호가 0 이상 len(값) - 1 이하인지 확인하고, 반복문이면 range(len(값))을 씁니다.`}),en:e=>({explanation:`The index is beyond the end of the ${e[1].replace(` object`,``)}. Indexes start at 0 and end at len(value) - 1. [0] on an empty list also fails.`,hint:`Keep the index between 0 and len(value) - 1; in loops use range(len(value)).`})},{type:`IndexError`,pattern:/^pop from empty list/,ko:()=>({explanation:`빈 리스트에서 pop()으로 값을 꺼내려 했습니다.`,hint:`pop() 전에 "if len(리스트) > 0:" 으로 비어 있지 않은지 확인합니다.`}),en:()=>({explanation:`pop() was called on an empty list.`,hint:`Check "if len(items) > 0:" before pop().`})},{type:`IndexError`,pattern:/^list assignment index out of range/,ko:()=>({explanation:`리스트에 없는 번호 자리에 값을 넣으려 했습니다. 리스트는 [번호] = 값 으로 길이를 늘릴 수 없습니다.`,hint:`리스트 끝에 추가하려면 리스트.append(값)을 씁니다.`}),en:()=>({explanation:`You assigned to an index that does not exist yet. A list cannot grow with [index] = value.`,hint:`Use items.append(value) to add at the end.`})},{type:`KeyError`,pattern:/^'(.+?)' 색상을 찾을 수 없습니다/,ko:e=>({title:`색 이름이 없습니다`,explanation:`'${e[1]}'이라는 색은 팔레트에 없습니다. 쓸 수 있는 한글 이름: ${Io}. 영어로는 color.red 처럼 씁니다.`,hint:`색상['${Wo(e[1],Io.split(`, `))||`빨강`}'] 처럼 있는 이름으로 바꾸거나 vector(r, g, b)로 직접 만듭니다. 각 값은 0에서 1 사이입니다.`}),en:e=>({title:`Unknown color name`,explanation:`'${e[1]}' is not in the palette. Korean names: ${Io}. English: color.red and so on (${Lo}).`,hint:`Use one of the listed names, or build a color with vector(r, g, b) (each 0 to 1).`})},{type:`KeyError`,pattern:/^'(.+?)' 이름을 찾을 수 없습니다\. 사용 가능: \[(.*)\]/,ko:e=>({explanation:`'${e[1]}'이라는 항목이 없습니다. 쓸 수 있는 이름: ${e[2].replace(/'/g,``)}.`,hint:`목록에 있는 이름으로 바꿉니다.`}),en:e=>({explanation:`There is no item named '${e[1]}'. Available names: ${e[2].replace(/'/g,``)}.`,hint:`Use one of the listed names.`})},{type:`KeyError`,pattern:/^(.+)$/s,ko:e=>({explanation:`딕셔너리에 '${Ho(e[1])}'라는 키가 없습니다. 키 철자나 대소문자가 다르거나, 아직 넣지 않은 키입니다.`,hint:`키 철자를 확인하거나, 값.get(키, 기본값)으로 읽거나, "키 in 값"으로 먼저 확인합니다.`}),en:e=>({explanation:`The dictionary has no key '${Ho(e[1])}'. The spelling or case differs, or the key was never added.`,hint:`Check the spelling, use value.get(key, default), or test "key in value" first.`})},{type:`ValueError`,pattern:/^invalid literal for int\(\) with base 10: '(.*)'/,ko:e=>({explanation:`int()는 '${e[1]}'을 정수로 바꿀 수 없습니다. ${/^\s*-?\d+\.\d+\s*$/.test(e[1])?`소수점이 있는 값은 int()로 바로 바꿀 수 없습니다.`:e[1].trim()===``?`빈 값(아무것도 입력하지 않음)입니다.`:`숫자가 아닌 글자나 공백이 들어 있습니다.`}`,hint:/^\s*-?\d+\.\d+\s*$/.test(e[1])?`int() 대신 float()을 쓰거나 int(float(값))으로 바꿉니다.`:`입력값이 숫자인지 확인하고, 아니면 값.strip()이나 값.isdigit()으로 거릅니다.`}),en:e=>({explanation:`int() cannot convert '${e[1]}' to an integer. ${/^\s*-?\d+\.\d+\s*$/.test(e[1])?`A value with a decimal point needs float().`:e[1].trim()===``?`The value is empty.`:`It contains non-digit characters or spaces.`}`,hint:/^\s*-?\d+\.\d+\s*$/.test(e[1])?`Use float() or int(float(value)).`:`Check the input is numeric, or filter with value.strip() or value.isdigit().`})},{type:`ValueError`,pattern:/^could not convert string to float: '(.*)'/,ko:e=>({explanation:`float()는 '${e[1]}'을 숫자로 바꿀 수 없습니다. 숫자가 아닌 글자, 쉼표, 단위가 섞여 있거나 빈 값입니다.`,hint:`숫자만 남기고 쉼표·단위를 지우거나 입력값을 확인합니다.`}),en:e=>({explanation:`float() cannot convert '${e[1]}'. It contains letters, commas or units, or it is empty.`,hint:`Keep only digits and a decimal point, or check the input.`})},{type:`ValueError`,pattern:/^math domain error/,ko:()=>({explanation:`수학 함수에 허용되지 않는 값을 넣었습니다. 음수의 제곱근(sqrt), 0이나 음수의 로그(log), 범위 밖의 asin·acos가 대표적입니다.`,hint:`함수에 넣는 값을 print로 확인하고, 음수이면 abs()를 쓰거나 조건을 붙입니다.`}),en:()=>({explanation:`A math function received a value outside its domain, such as sqrt of a negative, log of 0, or asin beyond 1.`,hint:`Print the value passed in; use abs() or a condition if it can be negative.`})},{type:`ValueError`,pattern:/^not enough values to unpack \(expected (\d+), got (\d+)\)|^too many values to unpack \(expected (\d+)(?:, got (\d+))?\)/,ko:e=>({explanation:`변수 ${e[1]||e[3]}개에 나누어 넣으려 했는데 값은 ${e[2]||(e[4]?e[4]:`그보다 많이`)}개입니다. 왼쪽 변수 수와 오른쪽 값 수가 같아야 합니다.`,hint:`왼쪽 변수 수를 오른쪽 값 수에 맞추거나, 값 전체를 변수 하나에 넣습니다.`}),en:e=>({explanation:`You tried to unpack into ${e[1]||e[3]} variables but there are ${e[2]||(e[4]?e[4]:`more`)} values. Both sides must match.`,hint:`Match the number of variables to the number of values, or assign the whole value to one variable.`})},{type:`ValueError`,pattern:/^(.+) is not in list|^list\.remove\(x\): x not in list/,ko:e=>({explanation:`${e[1]?`${e[1]} 은(는) `:`그 값은 `}리스트에 없습니다. index()나 remove()는 없는 값을 찾으면 오류를 냅니다.`,hint:`"값 in 리스트" 로 먼저 확인한 뒤 index()나 remove()를 씁니다.`}),en:e=>({explanation:`${e[1]?`${e[1]} is`:`The value is`} not in the list. index() and remove() fail on missing values.`,hint:`Test "value in items" before calling index() or remove().`})},{type:`ValueError`,pattern:/^substring not found/,ko:()=>({explanation:`문자열 안에 찾는 글자가 없습니다. index()는 없는 글자를 찾으면 오류를 냅니다.`,hint:`오류 대신 -1을 돌려주는 find()를 쓰거나 "글자 in 문자열"로 먼저 확인합니다.`}),en:()=>({explanation:`The substring is not in the string. index() fails when nothing is found.`,hint:`Use find(), which returns -1, or test "part in text" first.`})},{type:`ValueError`,pattern:/^음 이름을 확인해주세요: (.+)/,ko:e=>({title:`음 이름이 올바르지 않습니다`,explanation:`'${e[1]}'은 음 이름이 아닙니다. 음 이름은 C4, D4, E4 처럼 영어 음이름(C D E F G A B)과 옥타브 숫자로 씁니다. 반음은 C#4, Bb3 처럼 씁니다.`,hint:`play_note('C4') 처럼 음이름 + 옥타브 형식으로 고칩니다.`}),en:e=>({title:`Invalid note name`,explanation:`'${e[1]}' is not a note name. Use a letter (C D E F G A B) plus octave, like C4 or D4; sharps and flats are C#4 or Bb3.`,hint:`Write play_note('C4') with a letter and octave.`})},{type:`ValueError`,pattern:/^range\(\) arg 3 must not be zero/,ko:()=>({explanation:`range()의 세 번째 값(간격)이 0입니다. 간격이 0이면 반복이 끝나지 않으므로 허용되지 않습니다.`,hint:`간격을 1이나 -1처럼 0이 아닌 값으로 바꿉니다.`}),en:()=>({explanation:`The step of range() is 0, which would never finish.`,hint:`Use a non-zero step like 1 or -1.`})},{type:`ModuleNotFoundError`,pattern:/^No module named '(.+?)'/,ko:e=>{let t=e[1].split(`.`)[0],n=Wo(t,Fo);return n&&n!==t?{explanation:`'${t}'이라는 모듈은 없습니다. '${n}'를 쓰려던 것으로 보입니다.`,hint:`import ${t} 을 import ${n} 로 고칩니다.`}:No.includes(t)?{explanation:`'${t}' 패키지를 설치하지 못했습니다. 패키지는 실행할 때 인터넷에서 내려받으므로 네트워크가 막혀 있으면 실패합니다.`,hint:`네트워크 연결을 확인한 뒤 다시 실행합니다.`}:{explanation:`'${t}' 모듈은 브라우저 안의 파이썬에서 쓸 수 없습니다. VPyLab은 import한 패키지를 실행할 때 설치해 보지만, 이 이름은 설치하지 못했습니다(브라우저에서 못 쓰는 패키지이거나, 설치 이름이 다르거나, 철자가 틀림). 표준 라이브러리(${Po.join(`, `)} 등)와 ${No.join(`, `)}는 쓸 수 있습니다.`,hint:`출력 창의 설치 안내(⚠️)를 확인합니다. 필요 없는 import ${t} 줄은 지우고, 3D·소리·그래프는 VPyLab의 내장 함수(sphere, play_note, graph 등)를 사용합니다.`}},en:e=>{let t=e[1].split(`.`)[0],n=Wo(t,Fo);return n&&n!==t?{explanation:`There is no module '${t}'. You probably meant '${n}'.`,hint:`Change import ${t} to import ${n}.`}:No.includes(t)?{explanation:`The package '${t}' could not be installed. Packages are downloaded when you run, so a blocked network makes this fail.`,hint:`Check the network connection and run again.`}:{explanation:`'${t}' is not available in the browser Python. VPyLab tries to install imported packages when you run, but this name could not be installed (not usable in the browser, a different install name, or a typo). Available: the standard library (${Po.join(`, `)} ...) and ${No.join(`, `)}.`,hint:`Check the install notice (⚠️) in the output. Remove import ${t} if you do not need it; use VPyLab's built-in functions (sphere, play_note, graph ...) for 3D, sound and graphs.`}}},{type:`ImportError`,pattern:/^cannot import name '(.+?)' from '(.+?)'(?:.*Did you mean: '(.+?)'\?)?/s,ko:e=>({explanation:`${e[2]} 모듈에는 '${e[1]}'이라는 이름이 없습니다.${e[3]?` '${e[3]}'를 쓰려던 것으로 보입니다.`:``}`,hint:e[3]?`import 뒤의 ${e[1]} 을 ${e[3]} 으로 고칩니다.`:`${e[2]} 모듈에 있는 이름인지 철자를 확인합니다.`}),en:e=>({explanation:`Module ${e[2]} has no name '${e[1]}'.${e[3]?` You probably meant '${e[3]}'.`:``}`,hint:e[3]?`Change ${e[1]} to ${e[3]} after import.`:`Check the spelling against the names in ${e[2]}.`})},{type:`RecursionError`,pattern:/maximum recursion depth exceeded/,ko:()=>({explanation:`함수가 자기 자신을 끝없이 호출했습니다. 멈추는 조건(기저 조건)이 없거나 그 조건에 도달하지 못합니다.`,hint:`함수 맨 앞에 "if 조건: return 값" 같은 종료 조건을 두고, 호출할 때마다 인자가 그 조건에 가까워지는지 확인합니다.`}),en:()=>({explanation:`A function kept calling itself without end. There is no base case, or it is never reached.`,hint:`Put a base case like "if condition: return value" at the top and make each call move toward it.`})},{type:`UnboundLocalError`,pattern:/^cannot access local variable '(.+?)' where it is not associated with a value|^local variable '(.+?)' referenced before assignment/,ko:e=>{let t=e[1]||e[2];return{explanation:`함수 안에서 '${t}'에 값을 넣는 줄이 있어서 파이썬이 이 변수를 함수 안의 지역 변수로 봅니다. 그런데 값을 넣기 전에 먼저 읽었습니다. 함수 밖의 변수를 함수 안에서 바꿀 때 자주 생깁니다.`,hint:`함수 밖의 변수를 바꾸려면 함수 첫 줄에 "global ${t}"을 적고, 아니면 함수 안에서 ${t} = 값 을 먼저 씁니다.`}},en:e=>{let t=e[1]||e[2];return{explanation:`'${t}' is assigned somewhere inside the function, so Python treats it as local, but it is read before any value is assigned. This often happens when changing an outer variable inside a function.`,hint:`Add "global ${t}" as the first line of the function, or assign ${t} = value inside the function first.`}}}];function Jo(e){return e.replace(/[.*+?^${}()|[\]\\]/g,`\\$&`)}function Yo(e){let t=(e||``).match(/^\s*(if|elif|else|while|for|def|class|try|except|finally|with)\b/);return t?t[1]:``}function Xo(e){return`“”„`.includes(e)?`큰따옴표(")를`:`‘’‚`.includes(e)?`작은따옴표(')를`:`，、`.includes(e)?`쉼표(,)를`:`（）`.includes(e)?`괄호를`:`：`.includes(e)?`콜론(:)을`:`－—–`.includes(e)?`빼기 기호(-)를`:`같은 기호를`}function Zo(e){return`“”„`.includes(e)?`a plain double quote (")`:`‘’‚`.includes(e)?`a plain single quote (')`:`，、`.includes(e)?`a plain comma (,)`:`（）`.includes(e)?`plain parentheses`:`：`.includes(e)?`a plain colon (:)`:`－—–`.includes(e)?`a plain minus (-)`:`the plain symbol`}var Qo={str:`문자열`,int:`정수`,float:`실수`,list:`리스트`,tuple:`튜플`,dict:`딕셔너리`,set:`집합`,NoneType:`None`,bool:`참/거짓 값`,vector:`vector`,function:`함수`,module:`모듈`,range:`range`,string:`문자열`},$o={str:`a string`,int:`an integer`,float:`a decimal number`,list:`a list`,tuple:`a tuple`,dict:`a dictionary`,set:`a set`,NoneType:`None`,bool:`a boolean`,vector:`a vector`,function:`a function`,module:`a module`,range:`a range`,string:`a string`};function es(e){return Qo[e]||`${e} 값`}function ts(e){return $o[e]||`a ${e} value`}function ns(e,t=`ko`){let n=t===`en`?`en`:`ko`,r=String(e?.type||`Error`),i=String(e?.message??``).trim();r===`KeyError`&&(i=Ho(i));let a=Number.isInteger(e?.line)?e.line:null,o={line:a,codeLine:typeof e?.codeLine==`string`?e.codeLine:``,column:e?.column??null,mapLine:typeof e?.mapLine==`function`?e.mapLine:e=>e},s=Ro[r]?.[n]||(n===`ko`?`${r} 오류가 발생했습니다`:`${r} occurred`);for(let e of qo){if(e.type!==r)continue;let t=i.match(e.pattern);if(!t||e.when&&!e.when(t,o))continue;let c=e[n](t,o);return{title:c.title||s,explanation:c.explanation,hint:c.hint,line:a}}let c=(zo[r]||zo.default)[n],l=i.match(/'(.+?)'/),u=c({type:r,message:i,name:l?.[1],key:r===`KeyError`?i:void 0});return{title:s,explanation:u.explanation,hint:u.hint,line:a}}var rs=1e4,is=750;function as(e){let t=/\b(while|for)\b/.test(e),n=/(?<![\w.가-힣])(rate|sleep|waitfor|pause|input|악기|음표|play_note_and_wait|화음)\s*\(/.test(e);return t&&!n?`실행 시간 초과 (10초 무응답). 반복문 안에 rate()를 넣어주세요.`:t&&n?`실행 시간 초과 (10초 무응답). rate()가 반복문 안에 있는지, rate() 없이 도는 반복문이나 아주 긴 계산이 없는지 확인하세요.`:`실행 시간 초과 (10초 무응답). 끝나지 않는 재귀 호출이나 아주 긴 계산이 없는지 확인하세요.`}function os(e,t,n=`ko`){let r=e.detail||{},i=String(t||``).split(`
`),a=e=>Number.isInteger(e)?e:null,o=a(r.line),s=Number.isInteger(o)&&i[o-1]!==void 0?i[o-1]:r.sourceLine??null,c=Array.isArray(r.frames)?r.frames.map(e=>({line:a(e.line),name:e.name})):[],l=r.type||String(e.error||``).split(`:`)[0]||`Error`,u=r.message??String(e.error||``).replace(/^[^:]*:\s?/,``),d=ns({type:l,message:u,line:o,codeLine:s,column:r.column??null,mapLine:a},n);return{message:String(e.error||``),raw:e.raw||``,type:l,pyMessage:u,line:o,column:r.column??null,codeLine:s,frames:c,explanation:d}}function ss({onOutput:e,onError:t,onBatch:n,onReady:r,onDone:i,locale:a=`ko`}={}){let[o,s]=(0,C.useState)(ir),[c,l]=(0,C.useState)(ir()===`ready`?100:0),[u,d]=(0,C.useState)(``),f=(0,C.useRef)({onOutput:e,onError:t,onBatch:n,onReady:r,onDone:i,locale:a}),p=(0,C.useRef)({activity:null,stop:null}),m=(0,C.useRef)(0),h=(0,C.useRef)(!1),g=(0,C.useRef)(``),_=(0,C.useRef)(null),v=(0,C.useRef)(!1);(0,C.useEffect)(()=>{f.current={onOutput:e,onError:t,onBatch:n,onReady:r,onDone:i,locale:a}});let y=(0,C.useCallback)(()=>{clearTimeout(p.current.activity),clearTimeout(p.current.stop),p.current={activity:null,stop:null}},[]),b=(0,C.useCallback)(()=>{clearTimeout(p.current.activity),p.current.activity=setTimeout(()=>{_.current?.(),f.current.onError?.(Ao(f.current.locale,as(g.current)))},rs)},[]),x=(0,C.useCallback)(e=>{let{type:t,...n}=e;if(n.runId!=null&&n.runId!==m.current)return;let r=f.current;switch([`batch`,`stdout`,`stderr`].includes(t)&&ir()===`running`&&b(),t){case`status`:n.status===`idle`&&(y(),m.current=0,h.current=!1),s(n.status);break;case`progress`:l(n.percent),d(n.message);break;case`ready`:l(100),r.onReady?.();break;case`stdout`:r.onOutput?.(n.system?Ao(r.locale,n.text):n.text);break;case`stderr`:r.onOutput?.(n.text,`error`);break;case`warning`:r.onOutput?.(`⚠️ ${n.text}`,`warning`);break;case`batch`:n.commands?.length&&r.onBatch?.(n.commands);break;case`event_start`:b();break;case`event_done`:{y();let e=h.current||n.stopped;h.current=!1,e&&r.onDone?.({stopped:!0});break}case`error`:y(),h.current=!1,n.detail?r.onError?.(n.error,os(n,g.current,r.locale)):r.onError?.(Ao(r.locale,n.error));break;case`done`:{y();let e=h.current;h.current=!1,r.onDone?.({stopped:e});break}}},[b,y]);(0,C.useEffect)(()=>{v.current=!0;let e=rr({onMessage:x});return()=>{v.current=!1,y(),e()}},[x,y]);let S=(0,C.useCallback)(()=>ir()===`ready`?(s(`ready`),l(100),f.current.onReady?.(),Promise.resolve()):(l(0),d(`Python 실행 환경을 준비합니다.`),qn().catch(()=>{})),[]),w=(0,C.useCallback)(()=>{Yn()&&(y(),h.current=!0,p.current.stop=setTimeout(()=>{m.current=0,h.current=!1,nr(),v.current&&(f.current.onDone?.({stopped:!0}),l(0),d(`실행을 종료했습니다. Python 엔진을 다시 준비합니다.`),qn().catch(()=>{}))},is))},[y]);(0,C.useEffect)(()=>{_.current=w},[w]);let T=(0,C.useCallback)(e=>{if(!v.current||ir()!==`ready`)return null;y(),h.current=!1,g.current=e;let t=Jn(e);return t&&(m.current=t,b()),t},[b,y]);return{status:o,progress:c,progressMessage:Ao(a,u),initWorker:S,runCode:T,stopExecution:w,isLoading:o===`loading`,isReady:o===`ready`,isRunning:o===`running`,isStopping:o===`stopping`}}function cs(e,t){let n=t?.explanation;if(!n)return String(e||`오류가 났습니다.`);let r=[];return Number.isInteger(n.line)?r.push(`${n.line}번 줄 · ${n.title}`):r.push(n.title),t.codeLine&&Number.isInteger(n.line)&&r.push(`  ${t.codeLine.trim()}`),n.explanation&&r.push(n.explanation),n.hint&&r.push(`고칠 점: ${n.hint}`),r.push(`(${t.type}: ${t.pyMessage})`),r.join(`
`)}function ls({config:e}){let t=(0,C.useRef)(null),n=(0,C.useRef)(null),r=(0,C.useRef)(!1),i=(0,C.useRef)(null),a=(0,C.useRef)(0),[o,s]=(0,C.useState)([]),[c,l]=(0,C.useState)(!1),[u,d]=(0,C.useState)(!1),f=(0,C.useSyncExternalStore)(it,rt,rt),p=(0,C.useCallback)((e,t=`log`)=>{let n=++a.current;s(r=>[...r.slice(-499),{id:n,kind:t,text:String(e??``)}])},[]),{initWorker:m,runCode:h,stopExecution:g,isReady:_,isRunning:v,isLoading:y,progress:b,progressMessage:x}=ss({onOutput:p,onError:(e,t)=>{p(cs(e,t),`error`),dt()},onBatch:(0,C.useCallback)(e=>{t.current&&ho(e,t.current)},[]),onDone:({stopped:e}={})=>{e&&dt()},onReady:()=>{r.current&&(r.current=!1,i.current?.())},locale:`ko`});(0,C.useEffect)(()=>{m()},[m]),(0,C.useEffect)(()=>{let e=/* @__PURE__ */ new Set;return globalThis.__VPYLAB_TEXTURE_FAILED__=t=>{!e.has(t)&&/^https?:/i.test(String(t))&&(e.add(t),p(`⚠️ 그림을 불러오지 못했습니다: ${t}\n   그 사이트가 다른 페이지에서 그림을 쓰는 것을 허용하지 않거나(CORS) 주소가 바뀌었습니다. 다른 그림 주소(https)를 쓰거나 VPyLab 편집기에서 확인하세요. / This image host does not allow use on other sites.`,`warning`))},()=>{delete globalThis.__VPYLAB_TEXTURE_FAILED__}},[p]);let S=(0,C.useCallback)(()=>{dt(),t.current&&_o(t.current),wr(),t.current?._cameraSystem?.onCodeStart?.(),s([]),d(!0),h(String(e.code??``))},[e.code,h]);(0,C.useEffect)(()=>{i.current=S},[S]);let w=()=>{l(!0),Ct().catch(()=>{}),_?S():r.current=!0},T=()=>{r.current=!1,g(),dt(),an()};(0,C.useEffect)(()=>{let e=n.current;e&&(e.scrollTop=e.scrollHeight)},[o]);let E=v||f.playing,D=y?`Python 엔진 로딩 중... ${b?`${b}%`:``} ${x||``}`.trim():``;return/* @__PURE__ */ (0,F.jsxs)(`div`,{className:`vpylab-standalone`,"data-vpylab-standalone":``,children:[/* @__PURE__ */ (0,F.jsx)(`div`,{className:`vpylab-standalone-stage`,children:/* @__PURE__ */ (0,F.jsx)(To,{sceneRef:t,onSceneReady:()=>{},controls:{onRun:S,onStop:T,isRunning:E,isReady:_}})}),!c&&/* @__PURE__ */ (0,F.jsxs)(`div`,{className:`vpylab-standalone-start`,children:[/* @__PURE__ */ (0,F.jsxs)(`button`,{type:`button`,id:`vpylab-start`,onClick:w,"aria-label":`클릭하여 시작 / Start`,children:[/* @__PURE__ */ (0,F.jsx)(`span`,{className:`vpylab-standalone-start-icon`,"aria-hidden":`true`,children:`▶`}),/* @__PURE__ */ (0,F.jsx)(`span`,{children:`클릭하여 시작 / Start`})]}),D&&/* @__PURE__ */ (0,F.jsx)(`div`,{className:`vpylab-standalone-loading-text`,children:D})]}),/* @__PURE__ */ (0,F.jsxs)(`div`,{id:`loading`,className:c&&!_&&!u?``:`done`,"aria-hidden":!c||_,children:[/* @__PURE__ */ (0,F.jsx)(`div`,{children:D||`Python 엔진 로딩 중...`}),/* @__PURE__ */ (0,F.jsx)(`div`,{className:`bar`,children:/* @__PURE__ */ (0,F.jsx)(`div`,{className:`fill`,id:`progress`,style:{width:`${b||0}%`}})})]}),c&&(E?/* @__PURE__ */ (0,F.jsx)(`button`,{id:`stop-playback`,type:`button`,className:`vpylab-standalone-action`,onClick:T,children:`정지 / Stop`}):/* @__PURE__ */ (0,F.jsx)(`button`,{id:`run-again`,type:`button`,className:`vpylab-standalone-action`,onClick:S,disabled:!_,children:u?`다시 실행 / Run again`:`실행 / Run`})),/* @__PURE__ */ (0,F.jsx)(`div`,{id:`console`,ref:n,className:o.length?`visible`:``,role:`log`,"aria-live":`polite`,children:o.map(e=>/* @__PURE__ */ (0,F.jsx)(`div`,{className:`line --${e.kind}`,children:e.text},e.id))})]})}var us=null;globalThis.__VPYLAB_CREATE_WORKER__=()=>(us??=URL.createObjectURL(new Blob([m],{type:`text/javascript`})),new Worker(us,{type:`classic`}));var ds=globalThis.__VPYLAB_STANDALONE__||{},fs=document.getElementById(`vpylab-root`);fs&&(0,w.createRoot)(fs).render(/* @__PURE__ */ (0,F.jsx)(ls,{config:ds}));