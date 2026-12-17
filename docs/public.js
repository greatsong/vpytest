// 공개판의 네트워크 요청은 정적 자료 읽기만 허용합니다.
const room = { student: false, desk: false, ticket: null, received: false };
let libraryData;
function setupRoom() {
  const guide = $('deskLink');
  guide.href = 'https://greatsong.github.io/vpytest-guide/students.html';
  guide.textContent = '학생 문제집 ↗';
  guide.hidden = false;
  const book = guide.href;
  room.onExercise = (q, draw, plan) => {
    guide.href = q ? book + '#' + q.id : book;
    guide.textContent = q ? '이 문제 보기 ↗' : '학생 문제집 ↗';
    guide.title = q ? q.id + ' ' + q.name + ' · 학생 문제집' : '학생 문제집';
    const url = new URL(location.href);
    if (q && !draw && !plan) {
      url.searchParams.set('q', q.id);
      url.hash = '';
    } else {
      url.searchParams.delete('q');
    }
    if (url.href !== location.href) history.replaceState(null, '', url);
  };
}
async function openPublicBank() {
  const response = await fetch('./bank.json?v=4');
  if (!response.ok) throw Error('문제집');
  libraryData = await response.json();
  return {
    bank: libraryData.bank,
    projects: libraryData.projects,
    levels: libraryData.levels,
    player: '*',
  };
}
let parser,
  nextJob = 0;
const pending = new Map();
function resetParser() {
  parser?.terminate();
  parser = null;
  for (const job of pending.values()) {
    clearTimeout(job.timer);
    job.reject(Error('분석 중단'));
  }
  pending.clear();
}
async function post(path, body) {
  if (path === 'teacher') {
    const q = libraryData.plans[body.id];
    if (!q) throw Error('문항');
    return structuredClone(q);
  }
  if (path !== 'analyze' || typeof body.source !== 'string' || body.source.length > 18000)
    throw Error('지원하지 않는 요청');
  const cached = libraryData.scenes[body.source];
  if (cached && Object.hasOwn(libraryData.scenes, body.source)) return structuredClone(cached);
  if (!parser) {
    parser = new Worker('./analysis-worker.js');
    parser.onerror = resetParser;
    parser.onmessage = (e) => {
      const { id, value } = e.data;
      const job = pending.get(id);
      if (!job) return;
      pending.delete(id);
      clearTimeout(job.timer);
      if (value) job.resolve(value);
      else job.reject(Error('코드 분석'));
    };
  }
  const id = ++nextJob;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, timer: setTimeout(resetParser, 45000) });
    parser.postMessage({ id, source: body.source });
  });
}
