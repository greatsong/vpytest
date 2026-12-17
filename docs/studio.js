'use strict';
// The oral round owns its answers, execution snapshots and marks. Starting
// another round always creates a new object and a fresh frame for oral work.
const oralMode = () => $('mode').selectedIndex === 1;
const criteria = [
  ['순서에 따라 값이 바뀌는 과정을 설명', '식이나 대입 순서를 바꿔 원하는 장면 구현'],
  ['경계값을 포함해 실행될 분기를 설명', '조건식과 분기를 작성해 새 규칙 구현'],
  ['반복별 변수와 조건의 결과를 추적', '반복문 안에 조건을 작성하고 다른 횟수로 검증'],
  ['호출별 인수와 반환값의 관계를 설명', '직접 함수를 정의하고 다른 인수로 호출'],
  ['리스트의 중간 상태와 비교·탐색 과정을 설명', '리스트·반복·조건을 함께 사용해 정렬이나 탐색 구현'],
];
let bank = [],
  levels = [],
  chosenLevel = 1,
  policy = 0,
  portfolio = [],
  planJob = null,
  planData = null;
const totalOf = (records) => [0, 1].map((i) => Math.max(0, ...records.map((r) => r.levels[i])));
const oralGoals = [
  ['radius=0.33', 'radius=0.61', '고리와 행성은 유지하고 달만 목표 크기로 만드세요. 무엇과 비교했나요?'],
  ['step = 0.05', 'step = -0.04', '출발점과 반복 횟수를 그대로 두고 목표 방향과 도착 위치를 재현하세요.'],
  [
    'sound(660, 0.45)',
    'sound(880, 0.45)',
    '첫 음과 두 음의 길이는 유지하고 두 번째 음만 목표처럼 바꿔 보세요.',
  ],
  [
    'color=color.green',
    'color=color.blue',
    '신호등 세 개의 위치와 밝기를 유지하면서 목표의 색을 재현하세요.',
  ],
  [
    'pos=vec(-2,0,0)',
    'pos=vec(-2,1.8,0)',
    '하늘색 상자와 바닥은 그대로 두고 다른 상자의 높이를 목표에 맞추세요.',
  ],
  [
    'velocity = vector(2.7, 3.5, 0)',
    'velocity = vector(4.8, 3.5, 0)',
    '출발점과 벽은 유지하고 처음 닿는 벽을 목표처럼 바꾸세요. 소리도 확인하세요.',
  ],
  [
    'pos=vector(0, 0.5, -5)',
    'pos=vector(5, 0.5, -5)',
    '출구를 유지하고 공을 목표 위치로 옮기세요. 어느 축을 바꿨나요?',
  ],
];
const descriptions = [
  [
    '크기',
    '행성과 고리, 달의 크기를 비교해 보세요.',
    '행성의 크기를 정하는 부분은 어디인가요? 고리의 크기와 어떻게 구별했나요?',
  ],
  [
    '운동',
    '한 번에 가는 거리와 반복 횟수를 살펴보세요.',
    '구슬은 어느 쪽으로 얼마나 이동하나요? 움직임을 만드는 식을 찾아보세요.',
  ],
  [
    '소리',
    '두 공이 빛나는 순서와 각 음을 연결해 보세요.',
    '두 소리 중 어떤 음이 더 높게 들리나요? 코드에서 근거를 찾아보세요.',
  ],
  [
    '색깔',
    '세 불빛에서 색과 밝기를 구분해 보세요.',
    '왼쪽 불빛의 색은 어디에서 정해지나요? 가운데 불빛과 비교해 보세요.',
  ],
  [
    '위치',
    '좌표의 한 성분을 바꾸어 두 상자를 옮겨 보세요.',
    '하늘색 상자가 바닥의 어느 쪽에 있나요? 위치를 결정하는 좌표를 설명해 주세요.',
  ],
  [
    '운동과 소리',
    '공이 닿는 첫 벽과 그때 들리는 소리를 관찰하세요.',
    '공이 처음 움직이는 방향은 어떤 값들로 정해지나요? 어느 벽에 먼저 닿나요?',
  ],
  [
    '위치',
    '모형 속 두 출구와 공의 위치를 살펴보세요.',
    '공의 출발 위치와 두 출구의 위치는 코드에서 어떻게 구분하나요?',
  ],
];
let session;
function newSession() {
  session = {
    id: crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'),
    at: stamp(),
    snapshots: {},
    events: [],
    hints: [],
    probes: [],
    grades: [0, 1].map(() => ({ level: null, note: '' })),
    feedback: '',
    confirmed: null,
    history: [],
    level: 0,
    phaseHint: false,
    probe: null,
  };
  $('feedback').value = '';
  $('revisionReason').value = '';
  $('tally').textContent = '';
  $('reviewNote').textContent = '';
  $('reviewCards').replaceChildren();
  $('content').textContent = '';
  $('editor').value = '';
  $('measures').replaceChildren();
  show('measures', false);
  show('attempts', false);
  $('attempts').replaceChildren();
  $('input').value = '';
  $('file').value = '';
  $('planCode').value = '';
  $('planFollow').value = '';
  $('planGoal').value = '';
  $('planLine').value = '';
  $('planList').replaceChildren();
  $('planStatus').textContent = '';
  planData = null;
  window.speechSynthesis?.cancel();
}
function eventLog(kind, detail) {
  session.events.push({ at: stamp(), kind, detail });
}
function setGoal(tuple) {
  target = tuple && source.includes(tuple[0]) ? source.replace(tuple[0], tuple[1]) : '';
  targetTask = target ? tuple[2] : '';
}
function sessionSetup() {
  if (session.q) {
    setupTask();
    return;
  }
  const oral = oralMode();
  const desc = descriptions[sample];
  const list = items.filter((a) => a.kind === examples[sample]?.focus);
  let focus = list[0] || items[0];
  if (sample === 3) focus = list.find((x) => x.old === 'color.red') || focus;
  if (sample === 4) focus = list.find((x) => x.n === 5) || focus;
  if (sample === 6) focus = list.find((x) => lineAt(x.n).includes('sphere(')) || focus;
  if (oral && list.length > 1) {
    const alt = {
      0: (a) => a.n === 9,
      1: (a) => a.concept === 'step',
      2: (a) => a.n === 10,
      3: (a) => a.old === 'color.green',
      4: (a) => a.n === 4,
      5: (a) => a.concept === 'velocity.y',
      6: (a) => lineAt(a.n).includes('sphere('),
    };
    focus = list.find(alt[sample] || (() => false)) || focus;
  }
  item = focus;
  session.initialItem = item;
  $('topic').selectedIndex = items.indexOf(item);
  setGoal((oral ? oralGoals : challenges)[sample]);
  $('lessonTag').textContent =
    (examples[sample]?.path ? 'VPyLab 공개 작품' : sample >= 0 ? '탐구 예제' : owner) +
    '　/　' +
    (desc?.[0] || '가져온 코드');
  if (desc) $('hint').textContent = desc[1];
  $('dialogTitle').textContent = oral ? '교사와 구술' : '혼자 탐구';
  document.body.classList.toggle('oral', oral);
  $('rubricSetup').hidden = !oral;
}
function opening() {
  if (session.q) return session.q.read;
  if (
    !oralMode() &&
    descriptions[sample] &&
    item?.kind === examples[sample].focus &&
    item === session.initialItem
  )
    return descriptions[sample][2];
  if (!item) return first(item, owner);
  const name =
    {
      radius: '반지름',
      step: '한 번에 가는 거리',
      color: '색',
      background: '배경색',
      rate: '반복 속도',
      thickness: '두께',
    }[item.concept] || item.concept;
  const lead = owner === '학생 작성' ? '이 작품에서 어떤 모습을 의도했나요? ' : '';
  return lead + name + '에 관련된 코드를 짚고, 그 값과 실행 결과가 어떻게 연결되는지 설명해 주세요.';
}
function diffs(a, b) {
  const x = split(a),
    y = split(b),
    out = [];
  let i = 0,
    lastX = x.length,
    lastY = y.length;
  while (i < lastX && i < lastY && x[i] === y[i]) i++;
  while (lastX > i && lastY > i && x[lastX - 1] === y[lastY - 1]) {
    lastX--;
    lastY--;
  }
  for (let j = i; j < Math.max(lastX, lastY) && out.length < 14; j++) {
    if (j < lastX && j < lastY && x[j] === y[j]) continue;
    if (j < lastX) out.push('− ' + (j + 1) + '  ' + x[j]);
    if (j < lastY) out.push('+ ' + (j + 1) + '  ' + y[j]);
  }
  if (Math.max(lastX, lastY) - i > 7) out.push('… 전체 코드는 문답 기록에서 볼 수 있습니다.');
  return out.join('\n') || '원본과 같음';
}
function measureText(before, after) {
  if (!before || !after) return '실행값이 아직 없어요. 장면과 코드로 비교하세요.';
  if ([before, after].some((s) => s.partial || s.state !== 'done'))
    return '진행 중이거나 일부만 기록된 실행입니다. 같은 시점의 장면을 직접 비교하세요.';
  if (
    before.objects.map((o) => o.type).join('|') !== after.objects.map((o) => o.type).join('|') ||
    before.notes.length !== after.notes.length
  )
    return '물체 또는 소리의 구성이나 순서가 다릅니다. 같은 대상을 직접 짚어 비교하세요.';
  const fields = {
    radius: '반지름',
    pos: '위치',
    color: '색',
    size: '크기',
    frequency: '주파수',
    duration: '길이',
    axis: '방향',
    background: '배경',
    range: '화면 범위',
    note: '음',
    visible: '보임',
    thickness: '두께',
  };
  const fmt = (x) =>
    Array.isArray(x)
      ? '(' + x.map(fmt).join(', ') + ')'
      : typeof x === 'number'
        ? String(+x.toPrecision(6))
        : String(x);
  const values = [];
  function compare(name, o, p) {
    for (const k of Object.keys(o)) {
      if (k === 'type' || p[k] === undefined || fmt(o[k]) === fmt(p[k])) continue;
      const unit = k === 'frequency' ? ' Hz' : k === 'duration' ? '초' : '';
      values.push(name + ' · ' + (fields[k] || k) + '   ' + fmt(o[k]) + unit + ' → ' + fmt(p[k]) + unit);
    }
  }
  compare('장면', before.scene, after.scene);
  before.objects.forEach((o, i) =>
    compare(
      i + 1 + '번 ' + ({ sphere: '구', box: '상자', ring: '고리' }[o.type] || o.type),
      o,
      after.objects[i],
    ),
  );
  before.notes.forEach((o, i) => compare(i + 1 + '번째 음', o, after.notes[i]));
  return values.length
    ? values.slice(0, 5).join('\n') + (values.length > 5 ? '\n외 ' + (values.length - 5) + '개 변화' : '')
    : '기록한 속성에서는 차이를 찾지 못했어요. 시간과 움직임은 직접 비교하세요.';
}
function showMeasure() {
  const box = $('measures');
  box.replaceChildren();
  const eligible = phase >= 3 && version !== 3 && version !== 0 && (version === 1 || runs.length);
  show('measures', eligible);
  if (!eligible) return;
  const label = version === 1 ? '원본 → 실험' : '원본 → 내 수정';
  box.append(
    el('strong', '실행 명령 비교　' + label),
    el('p', measureText(session.snapshots[0], session.snapshots[version])),
    el('small', '생성 순서 기준 · 화면과 실제 소리는 직접 확인하세요.'),
  );
}
function snapshot(data) {
  if (!Array.isArray(data?.objects) || !Array.isArray(data?.notes)) return;
  const trace = { ...data, at: stamp(), request };
  session.snapshots[version] = trace;
  if (version === 2 && runs.length) runs.at(-1).trace = trace;
  showMeasure();
}
function evidenceList() {
  const [read, followup, predict, compare] = turns;
  const last = turns.at(-1),
    attempt = runs[last.run - 1];
  return [
    '원본 ' +
      read.line +
      '줄　' +
      lineAt(read.line).trim() +
      '\n' +
      read.a +
      '\n\n꼬리질문　' +
      followup.q +
      '\n' +
      followup.a,
    predict.line + '줄　' + predict.after.trim() + '\n선택　' + predict.choice + '\n' + predict.a,
    '예측　' +
      predict.a +
      '\n관찰　' +
      compare.a +
      '\n\n실행 명령 · 생성 순서 기준\n' +
      (compare.measurement || '직접 확인'),
    last.q + '\n\n' + diffs(source, attempt.code) + '\n\n' + attempt.state,
    runs
      .map((r, i) => '시도 ' + (i + 1) + '　' + (r.hyp || '가설 미기록') + ' · ' + r.state.split('\n')[0])
      .join('\n') +
      '\n' +
      turns
        .slice(4)
        .map((t) => t.a)
        .join('\n') +
      '\n' +
      session.probes.map((p) => p.q + '\n' + p.a).join('\n'),
  ];
}

function saveFile(name, text, type = 'text/plain') {
  const a = el('a');
  a.download = name;
  a.href = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function qPublic(q) {
  return [
    q.id + '　' + q.name,
    q.code,
    '읽기　' + q.read,
    '예측　' + q.test.n + '줄을 ' + q.test.after.trim() + ' 로 바꾸면? ' + q.probe,
    '쓰기　' + q.practice,
    [
      '꼬리질문 유형　' + criteria[q.level - 1][0],
      '꼬리질문 예시　' + q.follow,
      '꼬리질문은 구술 중 제시합니다.',
    ][policy],
  ].join('\n\n');
}
function library() {
  $('levelButtons').replaceChildren(
    ...levels.map((name, i) => {
      const b = el('button', null, i + 1 === chosenLevel ? 'active' : '');
      b.setAttribute('aria-pressed', String(i + 1 === chosenLevel));
      b.append(el('small', 'LEVEL 0' + (i + 1)), el('b', name));
      b.onclick = () => {
        chosenLevel = i + 1;
        library();
        $('levelButtons').children[i].focus({ preventScroll: true });
      };
      return b;
    }),
  );
  const rows = bank.filter((q) => q.level === chosenLevel);
  $('drawLevel').textContent = levels[chosenLevel - 1] + ' · ' + rows.length + '문제';
  $('drawInfo').textContent = '읽기 최대 ' + chosenLevel * 2 + '점　쓰기 최대 ' + chosenLevel * 4 + '점';
  $('library').replaceChildren();
  for (const q of rows) {
    const d = el('details'),
      open = el('button', '이 문제로 자유 연습');
    const summary = el('summary');
    summary.append(el('small', q.id), el('span', q.name));
    d.append(summary, el('pre', qPublic(q)), open);
    open.onclick = () => launchQuestion(q, false);
    $('library').append(d);
  }
}
function launchQuestion(q, draw) {
  if ((!session.confirmed && !confirmLoss()) || lock) return;
  const assignment = { q, draw, policy, drawnAt: draw ? stamp() : null };
  $('bankBox').close();
  $('mode').selectedIndex = 0;
  begin(q.code, '공개 문제', q.name, -1, assignment);
}
function randomIndex(size) {
  const x = new Uint32Array(1);
  do {
    crypto.getRandomValues(x);
  } while (x[0] >= 4294967296 - (4294967296 % size));
  return x[0] % size;
}
function randomPick(draw) {
  const rows = bank.filter((q) => q.level === chosenLevel);
  if (rows.length) launchQuestion(rows[randomIndex(rows.length)], draw);
}
function setupTask() {
  const q = session.q;
  session.level = q.level;
  $('samples').selectedOptions[0].text = q.id + ' · ' + q.name;
  item = { ...(session.plan?.item || q.test) };
  items = [item];
  refreshTopics();
  $('topic').selectedIndex = 0;
  target = session.plan?.target || q.target;
  targetTask = session.plan?.goal || q.practice;
  $('lessonTag').textContent = q.id + '　/　' + levels[q.level - 1];
  $('hint').textContent = session.draw
    ? oralMode()
      ? '교사가 확정한 조건으로 구술 평가를 진행합니다.'
      : '혼자 연습한 뒤 같은 작품으로 교사와 구술 평가를 진행합니다.'
    : '자유 연습 · 평가 점수에 반영되지 않습니다.';
  $('dialogTitle').textContent = oralMode()
    ? '교사와 구술'
    : session.draw
      ? '추첨 문제 연습'
      : '자유 연습';
  document.body.classList.toggle('oral', oralMode());
  show('rubricSetup', true);
}
function planOptions(q) {
  if (q) {
    return [
      { item: q.oralTest, target: q.oralTarget, goal: q.exam, probe: q.follow },
      {
        ...q.alternative,
        probe: [
          '입력값을 다시 원래대로 바꾸면 어떤 변화가 취소될까요?',
          '조건이 참이 되는 가장 가까운 값은 무엇인가요?',
          '반복 횟수가 달라져도 같은 규칙을 지키나요?',
          '어느 호출의 결과만 달라지나요?',
          '중복값을 포함해 첫 두 번의 비교를 추적해 보세요.',
        ][q.level - 1],
      },
    ];
  }
  const tuple = oralGoals[sample];
  const candidates = items.filter((x) => x.after && x.after !== change);
  const goalCode = tuple ? source.replace(tuple[0], tuple[1]) : '';
  return [0, 1].map((i) => {
    const it = candidates[i] || candidates[0] || item;
    const candidate = split(source)
      .map((s, j) => (j === it.n - 1 ? it.after || change : s))
      .join('\n');
    return {
      item: { ...it, after: it.after || change },
      target: goalCode || candidate,
      goal: tuple?.[2] || '목표 장면을 재현하고 다른 입력에서도 확인하세요.',
      probe: i
        ? '원래 값의 부호가 바뀌면 어떤 조건을 다시 살펴야 할까요?'
        : '이 줄의 값이 어느 물체에 영향을 주는지 근거를 보여 주세요.',
    };
  });
}
function selectPlan(i) {
  const p = planData.options[i];
  planData.index = i;
  $('planFollow').value = p.probe;
  $('planGoal').value = p.goal;
  $('planLineLabel').textContent = p.item.n + '줄 원본　' + lineAt(p.item.n);
  $('planLine').value = p.item.after;
  $('planCode').value = p.target;
  for (const [j, b] of Array.from($('planList').children).entries()) {
    b.classList.toggle('selected', i === j);
    b.setAttribute('aria-pressed', String(i === j));
  }
}
function stopProposal() {
  planJob?.abort();
  planJob = null;
  $('propose').disabled = false;
  show('planSkip', false);
}
function resetProposal() {
  stopProposal();
  $('proposalText').textContent = '';
  show('applyProposal', false);
  if (planData) planData.preview = null;
}
async function propose() {
  if (!session.draw || !$('planBox').open || !room.ticket || guard.paused || lock) return;
  resetProposal();
  const controller = (planJob = new AbortController());
  $('proposalText').textContent =
    '교사 컴퓨터의 로컬 AI가 두 안을 검토하고 있습니다. 기다리지 않고 직접 확정해도 됩니다.';
  $('propose').disabled = true;
  show('planSkip', true);
  try {
    // Only the first answer of this assessed oral round can inform a replan.
    const firstAnswer = planData.replan ? turns[0] : null;
    const { text } = await post(
      'tutor',
      {
        task: 'plan',
        oral: firstAnswer
          ? { line: firstAnswer.line, q: firstAnswer.q.slice(0, 160), a: firstAnswer.a.slice(0, 320) }
          : null,
      },
      controller.signal,
    );
    if (planJob !== controller || !$('planBox').open) return;
    planData.preview = text;
    $('proposalText').textContent =
      '추천 ' +
      (text.index + 1) +
      '안　' +
      text.reason +
      '\n꼬리질문　' +
      text.probe +
      '\n적용하면 현재 편집 중인 조건과 목표, 질문이 바뀝니다.';
    show('applyProposal', true);
  } catch {
    if (planJob === controller)
      $('proposalText').textContent =
        '제안을 받지 못했습니다. 교사가 작성한 내용은 그대로 확정할 수 있습니다.';
  } finally {
    if (planJob === controller) stopProposal();
  }
}
function applyProposal() {
  const draft = planData?.preview;
  if (!draft || !session.draw || !$('planBox').open) return;
  selectPlan(draft.index);
  planData.ai = draft;
  resetProposal();
  $('planFollow').value = draft.probe;
  $('planStatus').textContent = '제안을 적용했습니다. 직접 수정하고 확인한 뒤 확정하세요.';
  $('planFollow').focus();
}
async function openPlan(approved) {
  if (lock || guard.paused) return;
  const formal = room.student && session.draw;
  if (formal && !approved?.ticket) return identify();
  show('guardOptions', formal && !session.plan);
  $('secureExam').checked = true;
  $('windowed').checked = false;
  show('fallbackOption', false);
  const original = session;
  let q = session.q;
  if (q) {
    busy(true);
    try {
      const details = formal ? approved : await post('teacher', { id: q.id, draw: !!session.draw });
      const { ticket, ...options } = details;
      if (session !== original || guard.paused) return;
      room.ticket = ticket || null;
      q = { ...q, ...options };
    } catch {
      msg('교사용 조건을 가져오지 못했습니다. 연결을 확인해 주세요.');
      return;
    } finally {
      busy(false);
    }
  }
  if (session !== original) return;
  planData = { options: planOptions(q), ai: null, replan: phase === 1 && !!session.plan };
  $('planConfirm').textContent = planData.replan
    ? '교사가 확인하고 조건 변경'
    : '교사가 확정하고 구술 시작';
  $('planStatus').textContent = '두 안 중 하나를 고르고 꼬리질문과 쓰기 목표를 직접 다듬어 주세요.';
  const assessment = !!(session.draw && room.ticket);
  show('oralAssist', assessment);
  show('randomPlan', !!q);
  $('oralAssist').open = false;
  $('assistScope').textContent = planData.replan
    ? '요청하면 교사 컴퓨터의 로컬 모델이 문제와 첫 구술 답변을 참고합니다. 적용 전에 제안을 검토하세요.'
    : '요청하면 교사 컴퓨터의 로컬 모델이 문제와 두 안을 검토합니다. 연습 답변은 보내지 않습니다.';
  show('voiceOption', assessment && voice);
  $('allowVoice').checked = !!session.plan?.allowVoice;
  $('planNotice').textContent =
    '학생에게 화면을 넘기기 전에 조건·질문·목표를 확인하세요. 연습 기록은 구술 점수에 포함되지 않습니다.';
  $('planList').replaceChildren(
    ...planData.options.map((p, i) => {
      const b = el('button', i + 1 + '안　' + p.item.n + '줄 → ' + p.item.after.trim() + '\n' + p.goal);
      b.onclick = () => {
        resetProposal();
        planData.ai = null;
        selectPlan(i);
        $('planStatus').textContent = '교사 선택 ' + (i + 1) + '안';
      };
      return b;
    }),
  );
  selectPlan(session.plan?.index ?? 0);
  if (planData.replan) {
    $('planFollow').value = session.plan.probe;
    $('planGoal').value = session.plan.goal;
    $('planLine').value = session.plan.item.after;
    $('planCode').value = session.plan.target;
    planData.ai = session.plan.ai;
  }
  resetProposal();
  $('planBox').showModal();
}
async function confirmPlan() {
  if (lock || guard.paused) return;
  stopProposal();
  const p = planData.options[planData.index],
    n = p.item.n;
  const after = $('planLine').value,
    targetCode = $('planCode').value;
  const goal = $('planGoal').value.trim(),
    probe = $('planFollow').value.trim();
  const changed = split(source)
    .map((s, i) => (i === n - 1 ? after : s))
    .join('\n');
  if (
    !valid(targetCode) ||
    targetCode === source ||
    !valid(changed) ||
    !after.trim() ||
    after.includes('\n') ||
    after === lineAt(n) ||
    !goal ||
    !probe
  ) {
    $('planNotice').textContent =
      '실험은 원본과 다른 한 줄, 목표는 변경된 코드가 필요합니다. 질문과 목표도 확인하세요.';
    return;
  }
  $('planConfirm').disabled = true;
  try {
    const checks = await Promise.all([
      post('analyze', { source: changed }),
      post('analyze', { source: targetCode }),
    ]);
    if (checks.some((x) => x.error)) {
      $('planNotice').textContent = '실험 또는 목표 코드의 문법을 확인하세요.';
      return;
    }
    if (!$('planBox').open || guard.paused) return;
    const plan = {
      at: stamp(),
      approved: true,
      ai: planData.ai,
      allowVoice: !!(session.draw && voice && $('allowVoice').checked),
      index: planData.index,
      item: { ...p.item, old: '', new: '', manual: false, n, after },
      probe,
      goal,
      target: targetCode,
    };
    if (planData.replan) {
      if (phase !== 1) return;
      eventLog(
        '교사 조건 변경',
        JSON.stringify({
          previous: session.plan.item.after,
          previousGoal: session.plan.goal,
          next: after,
          nextGoal: plan.goal,
        }),
      );
      session.plan = plan;
      show('mic', canDictate());
      item = plan.item;
      target = plan.target;
      targetTask = plan.goal;
      overrides.push(prompt);
      promptFor(probe, '교사 재확정 질문');
      $('planBox').close();
      $('teacher').open = false;
      msg('첫 설명을 유지하고 조건과 목표를 바꿨습니다.');
      return;
    }
    const { q, draw, drawnAt, policy } = session;
    const secure = room.student && draw && $('secureExam').checked;
    if (secure) {
      try {
        await guard.enter($('windowed').checked);
      } catch {
        show('fallbackOption', true);
        $('planNotice').textContent =
          '전체 화면을 시작하지 못했습니다. 전체 화면을 허용하고 다시 누르거나 교사가 창 모드를 선택해 주세요.';
        return;
      }
    }
    const assignment = { q, draw, drawnAt, policy, plan };
    $('planBox').close();
    $('mode').selectedIndex = 1;
    await begin(source, owner, $('title').textContent, sample, assignment);
    if (session.plan !== plan) {
      if (secure && document.fullscreenElement) document.exitFullscreen();
      $('mode').selectedIndex = 0;
      return;
    }
    if (room.student && draw) {
      document.body.classList.add('submitting');
      if (secure) guard.start();
      else eventLog('교사 확인', '평가 모드 제한 해제 상태로 시작');
    }
  } catch {
    $('planNotice').textContent = '문법을 확인할 수 없습니다. 실행기 연결을 확인하세요.';
  } finally {
    $('planConfirm').disabled = false;
  }
}

function points(lv) {
  return (
    '읽기 ' + lv[0] * 2 + '/10　쓰기 ' + lv[1] * 4 + '/20　합계 ' + (lv[0] * 2 + lv[1] * 4) + '/30점'
  );
}
function currentGrade() {
  const existing = portfolio.filter((x) => x.id !== session.id);
  return totalOf([...existing, { levels: session.grades.map((g) => g.level ?? 0) }]);
}
function updateTally() {
  const complete = session.grades.every((g) => g.level !== null);
  $('tally').textContent = complete
    ? (session.confirmed ? '확정 · ' : '예상 · ') + points(currentGrade())
    : '각 영역에서 실제로 확인한 수준을 선택하세요. 미관찰은 점수에 포함하지 않습니다.';
  $('confirmReview').textContent = session.confirmed ? '확정 기록 정정하기' : '교사 판단과 점수 확정';
  $('feedback').disabled = !!session.confirmed;
  $('studentReport').disabled = !session.confirmed;
  show('revisionReason', !!session.history.length && !session.confirmed);
  $('reviewNote').textContent = session.confirmed
    ? '확정했습니다. 다음 학생으로 넘기기 전에 기록을 내려받으세요.'
    : '근거를 확인한 레벨만 인정하세요. 말의 유창함과 시도 횟수는 배점에 들어가지 않습니다.';
}
function report() {
  const oral = oralMode(),
    canGrade = !room.student && oral && session.level > 0 && session.draw && session.plan?.approved;
  const evidence = evidenceList();
  if (room.desk) {
    $('receivedText').textContent = record();
    $('receivedEvidence').querySelector('summary').textContent =
      '전체 문답과 코드 보기 · 평가 일시 정지 ' +
      session.events.filter((e) => e.kind === '평가 일시 정지').length +
      '회';
  }
  $('reviewHeading').textContent = canGrade
    ? '구술 평가 · 교사 확인'
    : oral
      ? '구술 기록'
      : '연습 돌아보기';
  $('reviewIntro').textContent =
    (session.seat ? session.seat + '　·　' : '') +
    (session.q?.id || '') +
    '　' +
    $('title').textContent +
    (canGrade
      ? '　·　같은 학생의 영역별 최고 레벨로 환산합니다.'
      : '　·　연습과 자유 구술은 점수에 포함하지 않습니다.');
  show('feedbackBox', canGrade);
  show('tally', canGrade);
  show('studentReport', canGrade);
  const box = $('reviewCards');
  box.replaceChildren();
  for (const [i, name] of ['읽기', '쓰기'].entries()) {
    const tile = el('section');
    tile.append(el('h3', name + (canGrade ? '　' + (i === 0 ? '10점' : '20점') : '')));
    if (session.level) tile.append(el('b', 'L' + session.level + ' · ' + criteria[session.level - 1][i]));
    for (const j of i === 0 ? [0, 1, 2] : [3, 4]) {
      tile.append(
        el('h4', ['근거 줄과 설명', '실행 전 예측', '결과 해석', '직접 고친 코드', '검증과 설명'][j]),
        el('pre', evidence[j]),
      );
    }
    if (canGrade) {
      const grade = session.grades[i],
        select = el('select');
      select.id = 'grade' + i;
      select.setAttribute('aria-label', name + ' 인정 레벨');
      select.add(new Option('미관찰 · 추가 확인 필요', ''));
      for (let l = 0; l <= session.level; l++)
        select.add(
          new Option(
            l
              ? 'L' + l + ' 인정 · ' + l * (i ? 4 : 2) + '점 · ' + levels[l - 1]
              : '관련 수행 근거 없음 · 0점',
            l,
          ),
        );
      select.value = grade.level ?? '';
      const note = el('textarea');
      note.placeholder = name + ' 판단 근거를 남기세요.';
      note.maxLength = 600;
      note.id = 'gradeNote' + i;
      note.value = grade.note;
      select.disabled = note.disabled = !!session.confirmed;
      select.onchange = () => {
        grade.level = select.value === '' ? null : +select.value;
        updateTally();
      };
      note.oninput = () => (grade.note = note.value);
      tile.append(select, note);
    }
    box.append(tile);
  }
  if (canGrade) updateTally();
  if (!$('reviewBox').open) $('reviewBox').showModal();
}
function confirmGrade() {
  if (room.student || !session.plan?.approved || !session.draw || !oralMode() || phase !== 5) return;
  if (session.confirmed) {
    session.confirmed = null;
    $('revisionReason').value = '';
    $('round').textContent = '점수 정정 중 · 기존 확정 점수는 새 판단을 확정할 때까지 유지됩니다.';
    show('nextLevel', false);
    report();
    return;
  }
  const err = (s) => ($('reviewNote').textContent = s);
  if (
    session.grades.some(
      (g) => g.level === null || !Number.isInteger(g.level) || g.level < 0 || g.level > session.level,
    )
  )
    return err('두 영역 모두 확인한 뒤 확정할 수 있습니다. 미관찰은 0점과 다릅니다.');
  if (session.grades.some((g) => !g.note.trim())) return err('두 영역의 판단 근거를 각각 적어 주세요.');
  const reason = session.history.length ? $('revisionReason').value.trim() : '';
  if (session.history.length && !reason) return err('정정한 이유를 남겨 주세요.');
  const lv = session.grades.map((g) => g.level);
  session.feedback = $('feedback').value.trim();
  const record = {
    id: session.id,
    question: session.q.id,
    at: stamp(),
    levels: lv,
    read: lv[0] * 2,
    write: lv[1] * 4,
    notes: session.grades.map((g) => g.note),
    reason,
    feedback: session.feedback,
  };
  session.confirmed = record;
  session.history.push(record);
  portfolio = portfolio.filter((r) => r.id !== session.id);
  portfolio.push({ ...record, revisions: session.history.slice(), evidence: evidenceList() });
  if (room.desk) session.saved = portfolio.at(-1);
  report();
  $('nextLevel').hidden = false;
  $('round').textContent = '교사 확정　' + points(totalOf(portfolio));
}
function scoreText() {
  const r = session.confirmed;
  return r
    ? [
        session.q.id + '　' + session.q.name,
        '이번 구술　읽기 L' + r.levels[0] + ' · 쓰기 L' + r.levels[1],
        '최고 인정 레벨　' + points(totalOf(portfolio)),
        '읽기 근거　' + r.notes[0],
        '쓰기 근거　' + r.notes[1],
        '교사 피드백　' + (r.feedback || '별도 피드백 없음'),
      ].join('\n')
    : '교사 점수 미확정';
}
function summaryText() {
  const lines = [
    '\n문답 구분　' + (session.draw ? '교사 추첨' : '자유 선택') + '　' + (session.q?.id || ''),
    '시작　' + session.at,
  ];
  if (session.plan)
    lines.push(
      '교사 확정　' + session.plan.at,
      '실험 조건　' + session.plan.item.after,
      '확정 목표　' + session.plan.goal,
    );
  for (const p of session.probes) lines.push('추가 질문　' + p.q, '답변　' + p.a);
  for (const event of session.events) lines.push(event.at + '　' + event.kind + '　' + event.detail);
  if (turns[3]?.measurement) lines.push('실험 명령 비교　' + turns[3].measurement);
  if (oralMode()) lines.push(scoreText());
  if (session.confirmed)
    for (const r of portfolio)
      lines.push(
        '확정 이력　' + r.question + '　읽기 ' + r.read + '점　쓰기 ' + r.write + '점',
        ...r.revisions.map((t) => t.at + ' ' + (t.reason || '최초 확정') + ' ' + t.notes.join(' / ')),
      );
  return lines.join('\n');
}
function exportRecord() {
  if (
    !confirm('이 파일에는 원본 코드와 답변, 교사 확인 기록이 포함됩니다. 개인정보가 없는지 확인하셨나요?')
  )
    return;
  const { q, initialItem, saved, ...state } = session;
  const report = {
    format: 'code-talk-1',
    mode: $('mode').value,
    question: q?.id,
    title: $('title').textContent,
    owner,
    source,
    turns,
    runs,
    ...state,
    portfolio: session.confirmed ? portfolio : [],
    highest: session.confirmed ? totalOf(portfolio) : null,
  };
  if (phase !== 5 && report.plan) report.plan = { approved: true, at: report.plan.at };
  saveFile(
    'VPyTest-구술기록-' + Date.now() + '.json',
    JSON.stringify(report, null, 2),
    'application/json',
  );
}
function setupStudio(data) {
  bank = data.bank || [];
  levels = data.levels || [];
  $('bankBtn').onclick = () => {
    library();
    $('bankBox').showModal();
    $('bankBox').scrollTop = 0;
  };
  $('policy').onchange = () => {
    policy = $('policy').selectedIndex;
    library();
  };
  $('drawBtn').onclick = () => randomPick(true);
  $('randomPractice').onclick = () => randomPick(false);
  $('handout').onclick = () =>
    saveFile(
      'VPyTest-공개문제-50.txt',
      [
        'VPyTest 공개 문제 50',
        '읽기와 쓰기에서 교사가 인정한 최고 레벨에 각각 2점과 4점을 곱합니다.',
        ...levels.map((l, i) => 'L' + (i + 1) + ' ' + l + '　' + criteria[i].join(' / ')),
        ...bank.map(qPublic),
      ].join('\n\n'),
    );
  $('scale').replaceChildren(
    ...levels.map((name, i) => {
      const d = el('section');
      d.append(
        el('b', 'L' + (i + 1) + '　' + name),
        el('p', '읽기 ' + (i + 1) * 2 + '점 · ' + criteria[i][0]),
        el('p', '쓰기 ' + (i + 1) * 4 + '점 · ' + criteria[i][1]),
      );
      return d;
    }),
  );
  $('rubricSetup').onclick = () => $('weightsBox').showModal();
  $('replan').onclick = openPlan;
  $('randomPlan').onclick = () => {
    const i = randomIndex(planData.options.length);
    $('planList').children[i].click();
    $('planStatus').textContent = '무작위로 ' + (i + 1) + '안을 골랐습니다. 수정 후 확정하세요.';
  };
  for (const id of ['planLine', 'planCode', 'planFollow', 'planGoal'])
    $(id).oninput = () => {
      if (planJob) {
        resetProposal();
        $('planStatus').textContent = '직접 수정한 내용을 유지합니다.';
      }
    };
  $('oral').onclick = openPlan;
  $('propose').onclick = propose;
  $('applyProposal').onclick = applyProposal;
  $('planBox').onclose = () => {
    resetProposal();
    for (const d of $('planBox').querySelectorAll('details')) d.open = false;
  };
  $('planConfirm').onclick = confirmPlan;
  $('planSkip').onclick = () => {
    resetProposal();
    $('proposalText').textContent = '요청을 취소했습니다.';
  };
  $('reviewBtn').onclick = report;
  $('confirmReview').onclick = confirmGrade;
  $('textReport').onclick = download;
  $('jsonReport').onclick = exportRecord;
  $('studentReport').onclick = () => {
    if (session.confirmed) saveFile('VPyTest-학생-피드백-' + Date.now() + '.txt', scoreText());
  };
  $('nextLevel').onclick = () => {
    chosenLevel = Math.min(5, session.level + 1);
    library();
    $('bankBox').showModal();
  };
  $('clearSession').onclick = () => {
    if (lock || !confirm('전체 기록을 내려받았나요? 이번 학생의 모든 도전 기록과 점수를 지웁니다.'))
      return;
    portfolio = [];
    planData = null;
    chosenLevel = 1;
    session = null;
    location.reload();
  };
  $('halt').onclick = () => stopFrame('직접 정지');
  $('hintBtn').onclick = () => {
    show('clue', true);
    show('hintBtn', false);
    session.hints.push({ phase, at: stamp() });
  };
  $('reflect').onclick = askProbe;
  addEventListener('beforeunload', (e) => {
    if (
      !room.received &&
      session &&
      (turns.length || runs.length || portfolio.length || $('answer').value)
    ) {
      e.preventDefault();
      e.returnValue = true;
    }
  });
}

function stopFrame(why) {
  if (!frameEl) return;
  const text = why + ' · 다시 실행하려면 ↻ 또는 다른 장면을 누르세요.';
  eventLog('실행 중단', why);
  if (version === 2 && runs.length) runs.at(-1).state = why;
  frameEl.remove();
  frameEl = null;
  ready = false;
  request++;
  $('stage').replaceChildren(el('span', '실행을 멈췄습니다.', 'label'));
  $('status').textContent = '정지됨';
  $('notice').textContent = text;
  show('halt', false);
}
function studioPhase() {
  const oral = oralMode(),
    q = session.q;
  $('steps').replaceChildren(
    ...labels.map((x, i) => {
      const step = el(
        'span',
        (i < phase ? '✓ ' : i + 1 + ' ') + x,
        i === phase ? 'current' : i < phase ? 'past' : '',
      );
      if (i === phase) step.setAttribute('aria-current', 'step');
      return step;
    }),
  );
  $('mode').disabled = lock || phase !== 0 || !!q || !!session.plan;
  show('extra', phase === 4 && !session.plan);
  show('replan', oral && phase === 1 && !!session.plan);
  show('topicBox', phase === 0 && items.length > 0 && !q && !session.plan);
  show('helper', !oral && phase < 5);
  $('rubricSetup').textContent = session.draw ? '읽기 10점 · 쓰기 20점' : '레벨별 평가 기준 보기';
  show('hintBtn', true);
  show('clue', false);
  $('hintBtn').textContent = '생각이 막힐 때 · 힌트';
  $('clue').textContent =
    [
      q
        ? criteria[q.level - 1][0] + '에 집중하세요. 한 줄씩 값이 변하는 순서대로 따라가 보세요.'
        : '화면에 나타나는 물체 하나를 고르고 이름과 속성을 찾아보세요.',
      '처음에 선택한 ' + turns[0]?.line + '줄에서 값 하나만 바꾼다고 상상해 보세요.',
      '변한 값과 그대로인 값을 각각 짚어 보세요. 첫 단계부터 마지막까지 손으로 따라가세요.',
      '원본과 실험을 번갈아 보세요. 내 예상에서 맞은 부분 한 가지와 고칠 부분 한 가지를 나누어 말하세요.',
      '원본에서 바꿀 부분을 찾고 한 번에 한 곳씩 고치세요. 실행 전 예상도 적어 두세요.',
    ][phase] || '';
  show('oral', !oral && (!room.student || session.draw));
  $('oral').textContent = session.draw ? '교사에게 넘기고 구술 준비' : '같은 작품으로 자유 구술 연습';
  show('nextLevel', !!session.confirmed);
  show('reflect', phase === 4 && !session.probe);
  $('another').textContent = q ? '다른 문제 고르기' : '다른 부분 연습하기';
  $('reviewBtn').textContent = oral && session.draw ? '교사 채점 · 근거와 점수' : '근거별로 돌아보기';
  $('suggestions').replaceChildren();
  if (oral && phase < 5) {
    const prompts = [
      ['어떤 코드가 없어지면 지금의 결과가 달라질까요?', '위에서 아래로 값이 바뀐 순서를 설명하세요.'],
      [
        session.plan?.probe || q?.follow || '반대 사례를 떠올려 보세요.',
        '처음 설명을 확인할 다른 입력이 있을까요?',
      ],
      ['변하지 않는 부분도 하나 짚어 보세요.', '실행 중간에 어떤 값이 먼저 달라질까요?'],
      [
        '처음 생각을 유지하거나 바꾼 근거는 무엇인가요?',
        '예측을 검증하려면 어느 값 하나만 다시 바꾸겠어요?',
      ],
      ['이 코드를 다른 입력으로 어떻게 검증할 수 있을까요?', '오류가 생기면 어느 줄부터 확인할까요?'],
    ][phase];
    prompts.forEach((s) => {
      const b = el('button', s);
      b.onclick = () => ($('custom').value = s);
      $('suggestions').append(b);
    });
  }
  if (phase === 1 && session.plan) promptFor(session.plan.probe, '교사 확정 질문');
  if (phase === 2 && q)
    promptFor(
      session.plan ? '확정한 한 줄을 바꾸면 어떤 결과가 나올까요? 중간값도 함께 설명하세요.' : q.probe,
    );
  if (phase === 0 && q && !oral) {
    $('detail').textContent +=
      '\n' +
      [
        '다음 질문에서 확인할 내용　' + criteria[q.level - 1][0],
        '꼬리질문 예시 · ' + q.follow,
        '구술 꼬리질문은 현장에서 제시됩니다.',
      ][session.policy ?? 0];
  }
  if (phase === 4 && target && version === 3)
    $('detail').textContent =
      '왼쪽은 목표 장면입니다. 내 수정에서 코드를 작성하고 실행하세요. 풀이가 달라도 됩니다.';
  if (phase === 5)
    promptFor(
      oral ? '근거를 검토하고 교사가 최종 판단합니다.' : '예측과 관찰을 비교해 보세요.',
      oral ? '구술 마침' : '연습 마침',
    );
  const badge = $('round');
  show('round', portfolio.length > 0 || (q && oral && session.draw && phase === 5));
  badge.textContent = q
    ? (session.draw ? '교사 추첨' : '자유 연습') +
      '　·　' +
      q.id +
      '　' +
      (oral ? '구술 조건 확정' : session.draw ? '연습 중　→　교사와 구술' : '연습 중') +
      (portfolio.length ? '　·　이 학생의 이전 기록 ' + portfolio.length + '건' : '')
    : '현재 학생의 확정 기록 ' + portfolio.length + '건';
  showMeasure();
}
async function askProbe() {
  if (lock || phase !== 4 || session.probe) return;
  if (version !== 2 || !runs.length || $('editor').value !== latest() || latest() === source)
    return msg('내 수정에서 코드를 직접 고치고 실행한 다음 요청하세요.');
  const n = split(latest()).findIndex((l, i) => l !== lineAt(i + 1)) + 1;
  const q = runs.at(-1).state.includes('오류')
    ? '오류 메시지에서 어떤 단서를 찾았나요? 다음에 한 곳만 고친다면 어디인가요?'
    : '수정본 ' +
      n +
      '줄의 변화가 목표에 어떻게 기여하나요? 이 줄의 효과를 확인할 다른 입력도 제안해 보세요.';
  session.probe = { q, run: runs.length, at: stamp(), base: prompt };
  show('reflect', false);
  $('detail').textContent = '첫 과제　' + prompt + '\n\n' + q;
  eventLog('추가 질문', q);
  $('answer').focus();
}
function sessionStart(assignment) {
  newSession();
  $('samples').options[0].text = '가져온 작품';
  Object.assign(session, assignment || {});
  room.onExercise?.(session.q, session.draw, session.plan);
  if (session.plan) {
    $('mode').selectedIndex = 1;
    eventLog('교사 확인', session.plan.goal);
  }
  sessionSetup();
  if (session.plan && !session.q) {
    item = session.plan.item;
    target = session.plan.target;
    targetTask = session.plan.goal;
  }
}
