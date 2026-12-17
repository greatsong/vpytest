'use strict';
const $ = (id) => document.getElementById(id);
function el(tag, text, cl) {
  const x = document.createElement(tag);
  x.textContent = text ?? '';
  if (cl) x.className = cl;
  return x;
}
function show(id, value) {
  $(id).hidden = !value;
}
const msg = (s) => ($('msg').textContent = s);
function pop(title, text) {
  show('export', false);
  $('popTitle').textContent = title;
  $('content').textContent = text;
  $('popup').showModal();
}
let source = '',
  owner = '',
  phase = 0,
  items = [],
  item = null,
  selected = 0,
  turns = [],
  runs = [],
  change = '',
  choice = '',
  prompt = '',
  overrides = [],
  version = 0;
let request = 0,
  target = '',
  targetTask = '',
  observed = false;
let engine = '',
  frameEl,
  ready = false,
  loadId = 0,
  voice = false,
  lock = false,
  method = '',
  clipURL,
  rec,
  goal = '',
  sample = 0;
const stamp = () => new Date().toISOString();
const split = (s) => s.split('\n');
const lineAt = (n) => split(source)[n - 1] || '';
const changed = () =>
  split(source)
    .map((s, i) => (item && i + 1 === item.n ? change : s))
    .join('\n');
const latest = () => runs.at(-1)?.code ?? source;
const displayed = () => [source, changed(), latest(), target][version];
function record() {
  const lines = [
    'VPyTest   |   ' + $('title').textContent,
    '연습 방식  ' + $('mode').value + '   ·   ' + owner,
    '문답 시작 시 원본',
    source,
    '탐구할 부분  ' +
      (room.desk
        ? session.q.id + ' · ' + levels[session.level - 1]
        : $('topic').selectedOptions[0]?.text || '자유 탐구'),
  ];
  if (examples[sample]?.path) lines.push('출처  vpylab/vpylab @ b18662e / ' + examples[sample].path);
  for (const [i, t] of turns.flatMap((t) => (t.second ? [t, t.second] : [t])).entries()) {
    lines.push(
      '\n' + (i + 1) + '. ' + t.label + '   ' + t.at,
      '질문  ' + t.q,
      '질문 방식  ' + t.method,
      ...t.changes.map((s) => '이전 질문  ' + s),
    );
    if (t.line) lines.push('선택한 원본 ' + t.line + '줄  ' + lineAt(t.line));
    if (t.run) lines.push('직접 수정 ' + t.run + '회차에 대한 설명');
    if (t.boardTask) lines.push('화이트보드 과제　' + t.boardTask);
    if (t.inPerson) lines.push('응답 방식　' + (t.board ? '화이트보드와 구술' : '현장 구술'));
    if (t.proof) lines.push('검증 기록  ' + t.proof);
    if (t.choice) lines.push('예측 선택  ' + t.choice, '실험 코드  ' + t.after);
    lines.push('답변  ' + t.a + (t.spoken ? '  (음성 입력 후 확인)' : ''));
  }
  for (const [i, t] of runs.entries())
    lines.push(
      '\n직접 수정 ' + (i + 1) + '   ' + t.at,
      '실행 전 생각  ' + (t.hyp || '기록 없음'),
      '실행 상태  ' + t.state,
      t.code,
    );
  if (phase === 5 && target)
    lines.push(
      '\n목표에 사용한 예시 풀이 · 다른 풀이도 가능합니다.',
      ...split(target).flatMap((s, i) => (s !== lineAt(i + 1) ? [i + 1 + '줄  ' + s] : [])),
    );
  lines.push(
    '\n교사 확인 항목',
    '□ 코드 줄과 장면의 관계를 설명했는가?',
    '□ 실행 전 예측에 구체적인 근거가 있었는가?',
    '□ 예상과 관찰이 달랐을 때 원인을 찾았는가?',
    '□ 새로운 조건을 직접 구현하고 검증했는가?',
    '다른 풀이도 실제 결과와 설명으로 판단합니다. 실행 버튼을 누른 기록만으로 성공 여부를 판단하지 않습니다.',
  );
  lines.push(summaryText());
  return lines.join('\n');
}
function confirmLoss() {
  return (
    !lock &&
    (!(turns.length || runs.length || $('answer').value || ($('editor').value !== latest() && phase === 4)) ||
      confirm('현재 문답과 수정 기록을 지우고 새로 시작할까요?'))
  );
}
function download() {
  if (!confirm('원본 코드, 수정 이력과 답변이 파일에 포함됩니다. 이름과 개인정보를 확인하셨나요?')) return;
  const a = el('a');
  a.href = URL.createObjectURL(new Blob([record()], { type: 'text/plain;charset=utf-8' }));
  a.download = 'VPyTest-' + Date.now() + '.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function openEngine() {
  show('halt', true);
  ready = false;
  $('stage').replaceChildren();
  frameEl = el('iframe');
  frameEl.title = 'VPyLab 3D 실행 결과';
  frameEl.sandbox = 'allow-scripts';
  frameEl.src = './stage.html?v=2';
  $('stage').append(frameEl);
  if (sample === 0 && version === 0) {
    const preview = el('img');
    preview.alt = '기본 행성 예제의 실행 화면 미리보기';
    preview.src = './planet.png';
    preview.onerror = () => preview.remove();
    $('stage').append(preview, el('span', '미리보기 · 실행 준비 중', 'label'));
  }
  $('status').textContent = '준비 중';
  const local = frameEl;
  setTimeout(() => {
    if (local === frameEl && !ready)
      $('notice').textContent = '실행기가 응답하지 않습니다. ↻ 버튼으로 다시 열어 주세요.';
  }, 9000);
}
let sourceScene;
async function run() {
  if (!frameEl) {
    openEngine();
    return;
  }
  if (!ready) return;
  show('halt', true);
  delete session.snapshots[version];
  showMeasure();
  if (sample !== 0 || version !== 0) clearPreview();
  const code = displayed();
  if (version === 1) observed = false;
  const sound = /\b(?:sound|play\w*|beep|tone|music|piano)\s*\(|(?:소리|음표)\s*\(/i.test(code);
  $('status').textContent = sound ? '눌러서 재생' : '준비 중';
  $('notice').textContent = sound ? '소리는 장면 안의 실행 버튼을 눌러 시작합니다.' : '';
  if (sound) clearPreview();
  const ticket = ++request,
    local = frameEl;
  let scene = code === source ? sourceScene : null;
  // 교실망에서 학생이 직접 편집한 소스는 빠른 실행 때문에 추가로 전송하지 않는다.
  if (code !== source && !sound && (!room.student || version !== 2)) {
    try {
      scene = (await post('analyze', { source: code })).scene;
    } catch {
      /* 기존 실행기 사용 */
    }
  }
  if (ticket !== request || local !== frameEl || !ready) return;
  frameEl.contentWindow.postMessage(
    { code, scene, guarded: guard.active, auto: !sound, request: ticket },
    engine,
  );
}
function clearPreview() {
  for (const x of $('stage').querySelectorAll('img,.label')) x.remove();
}
addEventListener('message', (e) => {
  if (e.origin !== 'null' || e.source !== frameEl?.contentWindow) return;
  const v = e.data?.event;
  if (v === 'ready') {
    ready = true;
    run();
    return;
  }
  if (e.data.request !== request) return;
  if (v === 'clipboard') return guard.blocked('실행 화면 복사·붙여넣기');
  if (v === 'trace') {
    snapshot(e.data.trace);
    if (e.data.trace.objects?.length)
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (request === e.data.request) clearPreview();
        }),
      );
    return;
  }
  if (v === 'halt') {
    stopFrame(e.data.detail);
    return;
  }
  if (v === 'start') $('status').textContent = '실행 중';
  if (v === 'play' || v === 'error') {
    const error = v === 'error';
    if (error) clearPreview();
    else if ($('stage').querySelector('img'))
      setTimeout(() => {
        if (request === e.data.request) clearPreview();
      }, 130);
    if (version === 1) observed = true;
    $('status').textContent = error ? '오류 확인' : '실행 화면';
    if (version === 2 && runs.length)
      runs.at(-1).state = error
        ? '실행 오류 표시  ' + (e.data.detail || '')
        : '화면 실행 요청 · 결과 직접 확인';
    if (error)
      $('notice').textContent =
        '실행 창에서 오류 메시지를 확인하세요. 원인을 예상하고 코드를 다시 고쳐 보세요.';
  }
});
function tint(line, box) {
  const re =
    /(#.*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:from|import|for|in|if|else|def|True|False|while|return)\b|\b(?:color\.\w+|\w+(?=\())|\b\d+(?:\.\d+)?\b)/g;
  let pos = 0;
  for (const match of line.matchAll(re)) {
    box.append(document.createTextNode(line.slice(pos, match.index)));
    const s = match[0];
    box.append(
      el(
        'span',
        s,
        /^[#'"]/.test(s)
          ? 'note'
          : /^\d/.test(s)
            ? 'num'
            : /^(color\.|.*(?=\())/.test(s) || line[match.index + s.length] === '('
              ? 'fn'
              : 'kw',
      ),
    );
    pos = match.index + s.length;
  }
  box.append(document.createTextNode(line.slice(pos)));
}
function evidence() {
  $('evidence').textContent = selected
    ? '근거로 고른 원본 ' + selected + '줄 · ' + lineAt(selected).trim()
    : '';
  $('code')
    .querySelectorAll('.line')
    .forEach((b, i) => {
      b.classList.toggle('active', version === 0 && selected === i + 1);
      b.setAttribute('aria-pressed', String(version === 0 && selected === i + 1));
    });
}
function draw() {
  for (const b of $('versions').children) {
    const j = +b.dataset.version;
    b.classList.toggle('on', j === version);
    b.hidden =
      j === 1 ? phase < 3 || !item : j === 3 ? phase < 4 || !target : j === 2 && !runs.length && phase < 4;
  }
  show('copy', !guard.active);
  const edit = phase === 4 && version === 2;
  show('edit', edit);
  show('code', !edit);
  $('codeTitle').textContent = [
    '원본 코드',
    '실험 코드',
    '내가 고친 코드',
    phase === 5 ? '목표를 만든 예시 코드' : '목표 장면',
  ][version];
  $('marker').textContent = edit
    ? '고친 뒤 실행해 보세요.'
    : version
      ? '변경한 부분을 확인하세요.'
      : '줄을 눌러 근거를 표시하세요.';
  if (phase === 4 && version === 3 && target && !goal)
    $('detail').textContent = '지금은 목표 장면입니다. 내 수정에서 코드로 구현하고 실행해 보세요.';
  if (edit) {
    if (!goal && !session.probe)
      $('detail').textContent =
        session.q && !session.plan
          ? session.q.practiceChallenge
          : session.q?.level === 1
            ? session.q.challenge
            : '수정한 부분이 목표에 어떤 영향을 주었나요? 다른 입력에서도 확인하세요.';
    return;
  }
  if (version === 3 && phase !== 5) {
    $('marker').textContent = '제출한 뒤 예시 코드를 볼 수 있어요.';
    show('copy', false);
    $('code').replaceChildren(
      el('div', '장면의 차이를 찾아보세요. 위의 ‘내 수정’을 누르면 편집하던 코드로 돌아갑니다.', 'covered'),
    );
    return;
  }
  const list = el('div', '', 'lines');
  split(displayed()).forEach((s, i) => {
    const b = el('button', '', 'line');
    b.append(el('i', i + 1));
    const part = el('span');
    tint(s, part);
    b.append(part);
    if (version !== 0 && lineAt(i + 1) !== s) b.classList.add('change');
    b.onclick = () => {
      if (version !== 0 || lock || phase > 4) return;
      selected = selected === i + 1 ? 0 : i + 1;
      evidence();
    };
    list.append(b);
  });
  $('code').replaceChildren(list);
  evidence();
}
function swap(v) {
  version = v;
  draw();
  run();
}
function promptFor(text, kind = '기본 질문') {
  prompt = text;
  method = kind;
  $('question').textContent = text;
  $('origin').textContent = kind;
}
// For a pasted project, keep the goal tied to the line the learner just explained.
// Avoid generating arbitrary code, and only use the verified literal replacement.
function literalStart(before) {
  let idx = before.indexOf(item.old);
  while (idx >= 0) {
    if (before.slice(0, idx) + item.new + before.slice(idx + item.old.length) === item.after) return idx;
    idx = before.indexOf(item.old, idx + 1);
  }
  return -1;
}
function importedChallenge() {
  if (sample !== -1 || !item || item.manual) return;
  const before = lineAt(item.n),
    old = Number(item.old);
  const left = literalStart(before);
  let value;
  if (left < 0) return;
  if (item.kind === '크기' && old > 0.001) value = old * 0.65;
  if (item.kind === '위치' && Math.abs(old) > 0.01) value = old / 2;
  if (item.kind === '소리' && item.concept === '주파수' && old >= 160 && old <= 1600)
    value = Math.round(old * 0.75);
  if (item.kind === '색깔')
    value = ['color.magenta', 'color.white', 'color.green'].find((x) => x !== item.old && x !== item.new);
  if (value === undefined) return;
  if (typeof value === 'number') value = String(+value.toFixed(5));
  const line = before.slice(0, left) + value + before.slice(left + item.old.length);
  if (line === change || line === before) return;
  target = split(source)
    .map((s, i) => (i === item.n - 1 ? line : s))
    .join('\n');
  targetTask =
    '원본에서 ' + item.kind + ' 부분만 바꿔 목표 결과에 가깝게 만들어 보세요. 무엇을 기준으로 비교했나요?';
}
function initExperiment() {
  choice = '';
  $('choices').replaceChildren();
  $('detail').textContent = '';
  const options = (session.plan && !session.plan.usePreset ? null : session.q?.options) ||
    {
      색깔: ['색이 달라짐', '그대로', '다른 변화'],
      크기: ['커짐', '작아짐', '그대로'],
      소리:
        item?.concept === '지속 시간' ? ['길어짐', '짧아짐', '같은 길이'] : ['높아짐', '낮아짐', '같은 높이'],
      '운동 속도': ['빨라짐', '느려짐', '그대로'],
      위치: ['양의 방향', '음의 방향', '같은 위치'],
      운동: ['방향이 바뀜', '이동 거리만 바뀜', '변화 없음'],
    }[item?.kind] || ['달라짐', '그대로'];
  for (const opt of [...options, '직접 설명']) {
    const b = el('button', opt);
    b.onclick = () => {
      choice = opt;
      for (const x of $('choices').children) x.classList.toggle('selected', x === b);
    };
    $('choices').append(b);
  }
  const numeric =
    item &&
    Number.isFinite(Number(item.new)) &&
    Number.isFinite(Number(item.old)) &&
    Number(item.new) !== Number(item.old);
  show('slider', numeric);
  show('slideLabel', numeric);
  function setChange(value) {
    change = item ? item.after : '';
    if (numeric) {
      const before = lineAt(item.n);
      const idx = literalStart(before);
      if (idx < 0) return;
      change = before.slice(0, idx) + value + before.slice(idx + item.old.length);
      $('slideLabel').textContent = '실험값  ' + item.old + ' → ' + value;
    }
    $('detail').textContent = item
      ? item.n + '줄 · 원본\n' + lineAt(item.n).trim() + '\n\n바꿀 내용\n' + change.trim()
      : '바꾸려는 줄과 값을 답변에 직접 적어 주세요.';
    choice = '';
    $('inPerson').checked = false;
    for (const b of $('choices').children) b.classList.remove('selected');
  }
  if (numeric) {
    const old = Number(item.old),
      next = Number(item.new),
      slider = $('slider');
    slider.min = String(Math.min(old, next));
    slider.max = String(Math.max(old, next));
    slider.step = String(
      session.q?.level === 3
        ? 1
        : item.concept === 'rate' || item.concept === '주파수'
          ? 1
          : Math.max(0.00001, Math.abs(next - old) / 10),
    );
    slider.value = String(next);
    slider.oninput = () => setChange(Number(Number(slider.value).toFixed(6)));
  }
  setChange(item?.new);
  show('manualLine', !!item?.manual);
  if (item?.manual) {
    $('detail').textContent =
      item.n + '줄을 아래에서 직접 바꾸고 예측하세요. 들여쓰기도 그대로 유지해 주세요.';
    $('manualLine').value = change = lineAt(item.n);
    $('manualLine').oninput = () => {
      change = $('manualLine').value.replace(/[\r\n]/g, '');
      choice = '';
      for (const b of $('choices').children) b.classList.remove('selected');
    };
  }
}
function releaseAudio() {
  if (clipURL) URL.revokeObjectURL(clipURL);
  clipURL = null;
  $('audio').removeAttribute('src');
  show('audio', false);
}
function render() {
  $('steps').replaceChildren(...labels.map((x, i) => el('i', '', i <= phase ? 'on' : '')));
  $('phase').textContent = phase < 5 ? phase + 1 + ' / 5　' + labels[phase] : '문답 마침';
  show('topicBox', phase === 0 && items.length > 0);
  show('teacher', $('mode').selectedIndex === 1 && phase < 5);
  $('teacher').open = false;
  $('custom').value = '';
  overrides = [];
  show('experiment', phase === 2);
  show('answerArea', phase < 5);
  show('after', phase === 5);
  show('send', phase < 5);
  show('extra', phase === 4);
  $('send').textContent =
    [
      '내 설명 보내기　→',
      '예측으로 이동　→',
      '예측을 기록하고 확인　→',
      '직접 고치기　→',
      '설명과 코드 제출',
    ][phase] || '완료';
  $('detail').textContent = '';
  $('answer').value = '';
  $('count').textContent = '';
  releaseAudio();
  msg('');

  if (phase === 0) {
    promptFor(opening(), owner);
    $('detail').textContent =
      session.q?.level === 1
        ? '답을 찾은 줄을 누르세요. 한 단어로 답해도 좋아요.'
        : '장면에서 확인한 것과 그렇게 생각한 이유를 말해 주세요. 원본에서 근거로 삼은 줄을 누르세요.';
  } else if (phase === 1) {
    promptFor(follow(item, turns[0]));
    $('detail').textContent = '처음 설명　' + turns[0].a;
  } else if (phase === 2) {
    if (!item) item = { manual: true, n: turns[0].line, kind: '실행 결과', after: '' };
    promptFor(
      item
        ? '이 한 곳을 바꾸면 ' + item.kind + '에 어떤 차이가 생길까요?'
        : '코드 한 곳을 정해 값을 바꾸면 어떤 결과가 나올까요?',
    );
    initExperiment();
    msg(
      session.q?.level === 1
        ? '예상한 결과를 하나 고르세요. 짧은 말을 덧붙여도 좋아요.'
        : '방향과 변화의 정도를 예상하고 근거를 적으세요. 제출한 예측은 고정됩니다.',
    );
  } else if (phase === 3) {
    promptFor('예상과 실제로 확인한 결과는 어디가 같거나 달랐나요?');
    const t = turns.at(-1);
    $('detail').textContent =
      '내 예측 · ' +
      t.choice +
      (t.a === t.choice ? '' : '\n' + t.a) +
      '\n\n' +
      (item
        ? '원본과 실험을 번갈아 보며 근거를 찾아보세요.'
        : '코드 변경을 직접 실행한 후 차이를 설명해 주세요.');
  } else if (phase === 4) {
    promptFor(
      goal || targetTask || item?.goal || '원하는 결과를 먼저 정하고 직접 코드를 수정해 보세요.',
      goal ? '교사 과제' : '새로운 조건',
    );
    $('detail').textContent =
      (target && !goal
        ? '‘목표’를 누르면 결과가 먼저 보입니다. ‘내 수정’으로 돌아와 코드를 고치세요. 같은 결과를 만드는 방법은 여러 가지입니다.'
        : '') ||
      '직접 고친 코드를 실행하고, 어떤 부분을 왜 바꾸었는지 설명하세요. 예상과 다르면 다시 고쳐도 됩니다.';
  } else {
    promptFor('어떤 생각이 달라졌나요?', '교사 확인용');
    $('detail').textContent =
      '처음 설명\n' +
      turns[0].a +
      '\n\n실행 전 예측\n' +
      turns[2].a +
      '\n\n결과를 본 뒤\n' +
      turns[3].a +
      '\n\n직접 수정 · ' +
      runs.length +
      '회 실행 요청\n' +
      turns.at(-1).a;
  }
  show('mic', canDictate());
  show('speak', !!window.speechSynthesis?.getVoices().some((v) => v.lang.startsWith('ko') && v.localService));
  $('mode').disabled = phase !== 0 || !!session.q || !!session.plan;
  $('answer').placeholder =
    phase === 4 ? '어디를 바꾸었고, 어떻게 확인했나요?' : '생각을 내 말로 설명해 보세요.';
  show('proofBox', phase === 4 && session.q?.level >= 4);
  $('proof').value = '';
  studioPhase();
  setupFieldResponse();
  draw();
  evidence();
}
async function start(code, who, name, idx = -1, assignment = null) {
  const id = ++loadId;
  const analysis = await post('analyze', { source: code });
  if (id !== loadId) return;
  turns = [];
  runs = [];
  phase = 0;
  version = 0;
  goal = '';
  selected = 0;
  change = '';
  choice = '';
  owner = who;
  source = code;
  sourceScene = analysis.scene;
  items = analysis.items;
  sample = idx;
  observed = false;
  const challenge = challenges[idx];
  target = challenge && source.includes(challenge[0]) ? source.replace(challenge[0], challenge[1]) : '';
  targetTask = target ? challenge[2] : '';
  $('samples').value = String(idx);
  $('title').textContent = name;
  $('hint').textContent = analysis.error
    ? '문법을 확인할 곳 · ' + analysis.error + '줄 부근. 실행 창의 오류를 보고 원인을 찾아보세요.'
    : '장면을 읽고, 예측하고, 내 코드로 확인해 보세요.';
  refreshTopics();
  const focusIndex = items.findIndex(
    (a) => a.kind === examples[idx]?.focus && (!examples[idx]?.last || a.n === 5),
  );
  $('topic').selectedIndex = Math.max(0, focusIndex);
  item = items[$('topic').selectedIndex];
  $('hyp').value = '';
  $('notice').textContent = '';
  sessionStart(assignment);
  render();
  window.scrollTo(0, 0);
  if (!frameEl || assignment?.plan) openEngine();
  else run();
}
function busy(flag) {
  lock = flag;
  for (const key of [
    'send',
    'replan',
    'mode',
    'samples',
    'paste',
    'topic',
    'restart',
    'another',
    'override',
    'try',
    'extra',
    'mic',
    'bankBtn',
    'oral',
    'reviewBtn',
    'nextLevel',
    'reflect',
  ])
    $(key).disabled = flag;
  $('answer').disabled = flag;
  $('mode').disabled = flag || phase !== 0 || !!session?.q || !!session?.plan;
}
function setupFieldResponse() {
  const hasBoard = !!session.q && phase === 2;
  $('inPerson').checked = false;
  show('spokenOption', !!session.q && phase < 5);
  show('drawPrediction', hasBoard);
  show('choices', true);
  if (phase === 3 && turns[2]?.board) {
    const observation = prompt;
    promptFor(
      '그림과 실행 결과를 나란히 보세요. 맞은 곳과 고칠 곳을 짚고, 그 차이를 만든 줄을 말해 보세요.',
      '화이트보드 · 실행 후 설명',
    );
    $('detail').textContent += '\n처음 그린 내용은 지우지 말고 다른 색으로 고쳐 보세요.\n' + observation;
  }
  if (!hasBoard) return;
  const input = $('useBoard');
  input.checked = !!session.plan?.board;
  input.disabled = input.checked;
  const base = prompt,
    focusText = $('skillFocus').textContent,
    placeholder = $('answer').placeholder;
  const update = () => {
    const draw = input.checked;
    $('inPerson').checked = false;
    show('choices', !draw);
    $('skillFocus').textContent = draw ? '바꾸는 줄과 그림을 번갈아 짚어 보세요.' : focusText;
    show('boardTask', draw);
    choice = '';
    for (const b of $('choices').children) b.classList.remove('selected');
    $('boardTask').textContent =
      (!session.plan || session.plan.usePreset ? session.q.board : '') ||
      '결과의 모양이나 시간 순서를 그리고 근거가 되는 줄에서 그림까지 화살표로 이으세요.';
    $('answer').placeholder = draw ? '내가 그린 결과와 근거가 되는 줄을 적거나 말하세요.' : placeholder;
    promptFor(
      draw ? '아래 한 줄을 바꾸면 어떤 결과가 나올까요? 실행하기 전에 화이트보드에 그려 보세요.' : base,
      draw ? '화이트보드 · 예측' : '기본 질문',
    );
    msg(
      draw
        ? '그림을 짚어 설명한 뒤 예측을 제출하세요. 필요한 사진은 교사가 별도로 남깁니다.'
        : '보기에서 예측을 선택하세요.',
    );
  };
  input.onchange = update;
  if (input.checked) update();
}
async function send(extra = false) {
  const board = !!session.q && phase === 2 && $('useBoard').checked;
  const inPerson = !!session.q && $('inPerson').checked;
  if (board) choice = '화이트보드 예측';
  const a =
    $('answer').value.trim() ||
    (inPerson ? (board ? '실물 화이트보드에 그리고 말로 설명함' : '현장에서 말로 설명함') : '') ||
    (!board && session.q?.level === 1 && phase === 2 && choice !== '직접 설명' ? choice : '');
  if (lock || guard.paused || $('drawReveal').open) return;
  if (phase === 0 && session.plan?.selection?.draw && session.plan.selection.sound) primeSound();
  if (phase === 0 && $('status').textContent === '눌러서 재생')
    return msg('장면을 눌러 소리와 함께 실행하세요.');
  if (!a && board) return msg('그림의 근거를 적거나, 직접 설명한 뒤 확인란을 선택하세요.');
  if (!a)
    return msg(
      session.q?.level === 1
        ? phase === 2
          ? '예측을 하나 골라 주세요.'
          : '한 단어나 짧은 말도 좋아요.'
        : '생각을 한 문장으로 적거나 말로 답해 주세요.',
    );
  if (phase === 0 && ['정지됨'].includes($('status').textContent)) return msg('장면을 다시 실행해 주세요.');
  if (phase === 0 && (!selected || !lineAt(selected).trim()))
    return msg('근거로 생각한 원본 코드 한 줄을 눌러 주세요.');
  if (phase === 2 && !session.q && !session.plan && item?.manual && !valid(changed()))
    return msg('실험 코드를 18,000자 이내로 조정하세요.');
  if (phase === 2 && item?.manual && /[\r\n]/.test($('manualLine').value))
    return msg('한 줄만 입력해 주세요.');
  if (
    phase === 2 &&
    (!choice ||
      (item && lineAt(item.n) === change) ||
      (!$('slider').hidden && Number($('slider').value) === Number(item.old)))
  )
    return msg('원본과 다른 값을 정하고 예측 선택지를 눌러 주세요.');
  if (phase === 3 && !observed)
    return msg('실험 탭을 눌러 결과를 먼저 확인하세요. 소리는 장면을 눌러 시작합니다.');
  if (phase === 4 && $('status').textContent === '정지됨') return msg('수정한 코드를 다시 실행해 주세요.');
  if (phase === 4 && version !== 2) return msg('위의 내 수정을 눌러 코드를 고치고 실행하세요.');
  if (phase === 4 && ['준비 중', '실행 중'].includes($('status').textContent))
    return msg('실행 결과를 확인한 다음 제출하세요.');
  if (
    phase === 4 &&
    turns.at(-1)?.run &&
    (turns.at(-1).run === runs.length || runs[turns.at(-1).run - 1].code === latest())
  )
    return msg('새 조건에 맞게 다시 수정하고 실행해 주세요.');
  if (phase === 4 && (!runs.length || latest() !== $('editor').value || latest() === source))
    return msg('원본을 직접 바꾸고 수정한 코드를 실행해 주세요.');

  if (phase === 4 && $('status').textContent === '눌러서 재생')
    return msg('수정한 장면에서 실행 버튼을 눌러 소리를 확인하세요.');
  const t = {
    at: stamp(),
    label: labels[phase],
    a,
    q: prompt,
    line: selected,
    method,
    changes: overrides.slice(),
    spoken: !!clipURL,
    board,
    inPerson,
    fieldOnly: inPerson && !$('answer').value.trim(),
  };
  if (phase === 2) {
    Object.assign(t, { choice, after: change, line: item.n });
    if (board) t.boardTask = $('boardTask').textContent;
    eventLog('예측 고정', item.n + '줄 ' + change + ' · ' + choice);
  }
  if (phase === 3) t.measurement = measureText(session.snapshots[0], session.snapshots[1]);
  if (phase === 4 && session.probe) {
    session.probes.push({ ...session.probe, a });
    session.probe = null;
  }
  if (phase === 4) {
    t.run = runs.length;
    if (!$('proofBox').hidden && $('proof').value.trim()) t.proof = $('proof').value.trim();
  }
  if (phase === 1 && session.plan?.second) {
    if (turns.length === 1) {
      t.label += ' · 근거';
      turns.push(t);
      selected = 0;
      render();
      if (matchMedia('(max-width:760px)').matches) document.querySelector('.dialog').scrollIntoView();
      return;
    }
    t.label += ' · 적용';
    turns[1].second = t;
  } else turns.push(t);
  selected = 0;
  if (extra) {
    goal = session.q
      ? '방금 수정한 코드로 확인하세요. ' + session.q.verify
      : '같은 결과를 다른 코드로 구현하거나 조건을 하나 더 바꾸어 보세요.';
    render();
    msg(
      session.q
        ? '새 입력으로 바꾸고 실행한 뒤 결과와 근거를 적으세요.'
        : '새로운 조건을 정하고 코드를 한 번 더 바꿔 보세요.',
    );
    return;
  }
  phase++;
  if (phase === 4) {
    if (!session.plan && !session.q) importedChallenge();
    $('editor').value = source;
    version = target ? 3 : 2;
  }
  if (phase === 3 && item) version = 1;
  if (phase === 5) {
    version = 2;
    if (room.student && session.draw && session.plan) {
      guard.end();
      await submitWork();
      return;
    }
  }
  render();
  if (phase === 3 || phase === 4) run();
  if (matchMedia('(max-width:760px)').matches)
    document
      .querySelector(phase === 3 || phase === 4 ? '.lab' : '.dialog')
      .scrollIntoView({ block: 'start' });
  if (phase === 5 && session.draw && oralMode()) report();
}

function valid(code) {
  return code.trim().length > 0 && code.length <= 18000 && split(code).length <= 500;
}
function begin(...args) {
  busy(true);
  return start(...args)
    .catch((e) => {
      console.error(e.name);
      msg('코드를 읽지 못했습니다. 코드 길이와 실행기 연결을 확인하세요.');
    })
    .finally(() => busy(false));
}
function pick(i) {
  const x = examples[i];
  return begin(x.code, x.path ? 'VPyLab 공개 프로젝트' : '교사 예제', x.name, i);
}
$('samples').onchange = () => {
  if (confirmLoss()) pick(+$('samples').value);
  else $('samples').value = sample;
};
function refreshTopics() {
  const i = $('topic').selectedIndex;
  $('topic').replaceChildren(
    ...items.map(
      (a, n) =>
        new Option(a.kind + ' · ' + a.concept + ($('mode').selectedIndex ? '' : ' (' + a.n + '줄)'), n),
    ),
  );
  if (items.length) $('topic').add(new Option('직접 선택 · 근거 줄 바꾸기', items.length));
  if (i >= 0 && i <= items.length) $('topic').selectedIndex = i;
}
$('mode').onchange = () => {
  if (session.q || session.plan) return;
  sessionSetup();
  refreshTopics();
  show('teacher', oralMode());
  promptFor(opening(), owner);
  studioPhase();
};
$('topic').onchange = () => {
  item = items[$('topic').selectedIndex];
  overrides.push(prompt);
  promptFor(first(item, owner), owner);
};
$('paste').onclick = () => {
  $('file').value = '';
  $('inputMsg').textContent = '';
  $('inputBox').showModal();
};
$('file').onchange = async () => {
  const file = $('file').files[0];
  if (!file) return;
  $('inputMsg').textContent = '';
  $('input').value = '';
  try {
    if (file.size > 16000000) throw Error();
    let code = await file.text();
    if (/\.html?$/i.test(file.name)) {
      const match = code.match(/const code = decodeURIComponent\(escape\(atob\('([A-Za-z0-9+/=]+)'\)\)\);/);
      if (!match || match[1].length > 96000) throw Error();
      code = new TextDecoder('utf-8', { fatal: true }).decode(
        Uint8Array.from(atob(match[1]), (c) => c.charCodeAt(0)),
      );
    }
    code = code.replace(/\r\n?/g, '\n');
    if (!valid(code)) throw Error();
    $('input').value = code;
  } catch {
    $('inputMsg').textContent = '파일을 확인해 주세요. 코드만 복사해도 됩니다. 최대 18,000자, 500줄입니다.';
  }
};
$('current').onclick = () => {
  $('input').value = source;
  $('inputMsg').textContent = '';
};
$('blank').onclick = () => {
  $('input').value = '';
  $('input').focus();
};
$('entry').onsubmit = (e) => {
  e.preventDefault();
  const code = $('input').value;
  if (!valid(code)) return ($('inputMsg').textContent = '코드를 18,000자, 500줄 이내로 입력하세요.');
  if (!confirmLoss()) return;
  $('inputBox').close();
  begin(code, $('owner').value, $('owner').value + ' 작품');
  $('input').value = '';
};
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();
$('restart').onclick = $('another').onclick = () => {
  if (session.q) {
    $('bankBtn').click();
    return;
  }
  if (confirmLoss()) begin(source, owner, $('title').textContent, sample);
};
$('logBtn').onclick = () => {
  pop('문답 기록', record());
  show('export', true);
};
$('save').onclick = $('export').onclick = download;
for (const b of $('versions').children) b.onclick = () => swap(+b.dataset.version);
$('copy').onclick = async () => {
  if (guard.active) return;
  const text = phase === 4 && version === 2 ? $('editor').value : displayed();
  try {
    await navigator.clipboard.writeText(text);
    $('copy').textContent = '복사됨';
    setTimeout(() => ($('copy').textContent = '복사'), 1300);
  } catch {
    pop('복사할 코드', text);
  }
};
$('resetView').onclick = openEngine;
$('send').onclick = () => send();
$('extra').onclick = () => send(true);
$('override').onclick = () => {
  if (session.plan && (phase === 1 || (room.student && session.draw))) return;
  const s = $('custom').value.trim();
  if (!s) return msg('교사가 바꿀 질문을 입력하세요.');
  overrides.push(prompt);
  promptFor(s, '교사 질문');
  $('teacher').open = false;
  $('custom').value = '';
  msg('');
};
$('restore').onclick = () => {
  if ($('editor').value !== source && confirm('편집 중인 코드를 원본으로 바꿀까요?')) {
    $('editor').value = source;
    $('editor').oninput();
  }
};
$('editor').oninput = () => {
  $('marker').textContent =
    $('editor').value === latest() ? '실행한 코드와 같습니다.' : '편집 중 · 아직 실행 전';
};
$('try').onclick = () => {
  const code = $('editor').value;
  if (!valid(code)) return msg('코드를 18,000자, 500줄 이내로 입력하세요.');
  runs.push({ code, hyp: $('hyp').value.trim(), at: stamp(), state: '실행 요청' });
  $('hyp').value = '';
  msg('');
  swap(2);
  $('marker').textContent = '직접 수정 ' + runs.length + '회차';
  const prior = runs.at(-2)?.code || source;
  const info = el('details');
  info.append(el('summary', '시도 ' + runs.length + ' · 변경한 코드 보기'), el('pre', diffs(prior, code)));
  $('attempts').prepend(info);
  show('attempts', true);
};
function korean() {
  return window.speechSynthesis?.getVoices().find((v) => v.localService && v.lang.startsWith('ko'));
}
if (window.speechSynthesis) speechSynthesis.onvoiceschanged = () => show('speak', !!korean());
$('speak').onclick = () => {
  const v = korean();
  if (!v) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(prompt);
  u.voice = v;
  u.lang = v.lang;
  speechSynthesis.speak(u);
};
function canDictate() {
  return !!(
    voice &&
    oralMode() &&
    session.draw &&
    session.plan?.approved &&
    session.plan.allowVoice &&
    phase < 5 &&
    room.ticket
  );
}
$('mic').onclick = async () => {
  if (!canDictate()) return;
  if (rec?.state === 'recording') {
    rec.stop();
    return;
  }
  busy(true);
  let stream, timer;
  const finish = () => {
    clearTimeout(timer);
    stream?.getTracks().forEach((x) => x.stop());
    rec = null;
    $('mic').textContent = '● 말로 답하기';
    $('mic').classList.remove('recording');
    busy(false);
  };
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    rec = new MediaRecorder(stream);
    const chunks = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.onstop = async () => {
      clearTimeout(timer);
      stream.getTracks().forEach((x) => x.stop());
      $('mic').disabled = true;
      msg('현재 브라우저에서 음성을 글로 옮기고 있어요.');
      try {
        const audio = new Blob(chunks, { type: rec.mimeType });
        releaseAudio();
        clipURL = URL.createObjectURL(audio);
        $('audio').src = clipURL;
        show('audio', true);
        const t = (await post('voice', audio)).text;
        if (!t) throw Error();
        $('answer').value = ($('answer').value + ' ' + t).trim().slice(0, 1200);
        msg('받아쓴 글을 확인하고 필요하면 고친 뒤 보내세요.');
        $('answer').oninput();
      } catch {
        msg('음성을 글로 옮기지 못했습니다. 들으면서 직접 적어 주세요.');
      } finally {
        finish();
      }
    };
    rec.start();
    $('mic').disabled = false;
    $('mic').classList.add('recording');
    $('mic').textContent = '■ 녹음 끝내기';
    msg('최대 60초 동안 녹음합니다. 답변을 보내면 녹음은 지워집니다.');
    timer = setTimeout(() => {
      if (rec?.state === 'recording') rec.stop();
    }, 60000);
  } catch {
    finish();
    msg('마이크 권한을 확인하거나 글로 답해 주세요.');
  }
};
$('answer').oninput = () => ($('count').textContent = $('answer').value.length + ' / 1200');
$('info').onclick = () =>
  pop(
    'VPyTest · VPyLab 사고력 평가',
    '공개 문제 50에서 레벨을 정하고 교사가 추첨하세요. 연습 뒤 교사가 조건과 목표를 확인하고 구술합니다. 교사 추첨으로 시작한 구술만 점수에 반영합니다. 다음 학생으로 넘어가기 전 기록을 내려받으세요.\n\n작품은 VPyLab에서 만들고 여기로 가져옵니다. 이곳에서 고쳐도 원작은 그대로입니다.\n\n① 원본의 근거가 되는 줄을 누르고 장면을 설명하세요.\n② 교사 추첨 구술에서는 원본의 근거와 새 조건에 대한 적용을 한 질문씩 답합니다. 자유 연습에서는 질문 하나로 시작합니다.\n③ 바꿀 값을 정하고 결과를 예측하세요.\n④ 원본과 실험을 오가며 설명을 보완하세요.\n⑤ 직접 코드를 바꾸고 다시 실행하세요. 오류가 나면 원인과 해결 방법을 기록하세요.\n\n교사가 조건과 질문을 직접 정합니다. 웹 공개판은 한 기기에서 진행합니다. 교실 제출과 AI 제안은 교사용 로컬 실행판에서 이용하세요. 자동 채점은 하지 않습니다. 질문 후보가 실제 작품에 맞는지 확인해 주세요.\n\n교사가 함께 사용하는 연습용입니다. 문제와 구술 후보가 공개되어 있습니다. 공개 예제나 가상 자료만 사용하세요. 선택한 코드와 답변은 현재 브라우저에서 처리합니다. 새로 고침하면 이력이 사라집니다. 필요한 기록은 먼저 내려받으세요.',
  );
async function boot() {
  const config = await openPublicBank();
  room.student = false;
  setupRoom();
  engine = config.player;
  setupStudio(config);
  if (room.desk) return startDesk();
  voice = config.voice && !!navigator.mediaDevices?.getUserMedia && !!window.MediaRecorder;
  examples.push(...config.projects);
  const custom = new Option('가져온 작품', -1);
  custom.disabled = true;
  $('samples').add(custom);
  for (const [i, x] of examples.entries())
    $('samples').add(new Option((x.path ? 'VPyLab · ' : '') + x.name, i));
  const requested = !room.student && new URLSearchParams(location.search).get('q');
  const exercise = requested && bank.find((q) => q.id === requested.toUpperCase());
  if (exercise) {
    chosenLevel = exercise.level;
    return begin(exercise.code, '공개 문제', exercise.name, -1, { q: exercise, draw: false, policy });
  }
  await pick(0);
  if (room.student || requested || location.hash === '#bank') $('bankBtn').click();
  if (requested) $('drawInfo').textContent = '해당 번호가 없습니다. 아래에서 문제를 다시 골라 주세요.';
}
boot().catch(() => msg('실행기를 열지 못했습니다. 연결을 확인한 뒤 페이지를 새로고침하세요.'));
