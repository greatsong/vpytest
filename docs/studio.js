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
    probeMarks: ['', ''],
    field: { drawing: '', oral: '' },
    probeNotes: ['', ''],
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
  $('probeList').replaceChildren();
  $('growth').replaceChildren();
  $('planCode').value = '';
  $('planFollow').value = $('planTransfer').value = '';
  $('pairReview').replaceChildren();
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
function probeAnswer(t) {
  return (t.line ? '선택한 ' + t.line + '줄　' + lineAt(t.line).trim() + '\n' : '') + t.a;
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
      probeAnswer(followup) +
      (followup.second ? '\n\n적용 질문　' + followup.second.q + '\n' + probeAnswer(followup.second) : ''),
    predict.line +
      '줄　' +
      predict.after.trim() +
      '\n선택　' +
      predict.choice +
      (predict.choice === predict.a ? '' : '\n' + predict.a),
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
        .map((t) => t.a + (t.proof ? '\n검증 기록　' + t.proof : ''))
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
    '관찰　' + q.observe,
    '쓰기　' + q.practice,
    '검증　' + q.practiceChallenge,
    [
      '꼬리질문 유형　' + criteria[q.level - 1][0],
      '연습 꼬리질문 예시　' + q.follow,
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
  $('drawInfo').textContent =
    (bank.find((q) => q.level === chosenLevel)?.skill || '') +
    '　·　읽기 최대 ' +
    chosenLevel * 2 +
    '점　쓰기 최대 ' +
    chosenLevel * 4 +
    '점';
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
  $('dialogTitle').textContent = oralMode() ? '교사와 구술' : session.draw ? '추첨 문제 연습' : '자유 연습';
  document.body.classList.toggle('oral', oralMode());
  show('rubricSetup', true);
}
function planOptions(q) {
  if (q) {
    return [
      { item: q.oralTest, target: q.oralTarget, goal: q.exam, probe: q.probes[0] },
      { ...q.alternative, probe: q.probes[1] },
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
  if (!planData.pool) $('planFollow').value = p.probe;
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
  $(planData.slot === 1 ? 'planTransfer' : 'planFollow').value = draft.probe;
  setPicker(false);
  $('planStatus').textContent = '제안을 적용했습니다. 직접 수정하고 확인한 뒤 확정하세요.';
  $(planData.slot === 1 ? 'planTransfer' : 'planFollow').focus();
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
  planData = {
    pairVersion: q?.pairVersion,
    options: planOptions(q),
    ai: null,
    replan: phase === 1 && !!session.plan,
  };
  $('planConfirm').textContent = planData.replan ? '교사가 확인하고 조건 변경' : '교사가 확정하고 구술 시작';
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
    '질문이 쓰기 해법이나 실험 결과를 미리 알려 주지 않는지 확인하세요. 연습 기록은 구술 점수에 포함되지 않습니다.';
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
  show('boardSetting', !!q);
  $('planBoard').checked = !!session.plan?.board;
  preparePicker(q?.probes);
  $('planBox').showModal();
}
async function confirmPlan() {
  if (lock || guard.paused) return;
  if ($('planConfirm').disabled) return;
  const activePlan = planData;
  if (planData.drawProbe && $('probeSound').checked) primeSound();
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
    (!probe && !planData.drawProbe && !planData.locked)
  ) {
    $('planNotice').textContent =
      '실험은 원본과 다른 한 줄, 목표는 변경된 코드가 필요합니다. 질문과 목표도 확인하세요.';
    return;
  }
  const box = $('planBox');
  $('planConfirm').disabled = true;
  box.inert = true;
  try {
    const checks = await Promise.all([
      post('analyze', { source: changed }),
      post('analyze', { source: targetCode }),
    ]);
    if (checks.some((x) => x.error)) {
      $('planNotice').textContent = '실험 또는 목표 코드의 문법을 확인하세요.';
      return;
    }
    if (!box.open || guard.paused || activePlan !== planData) return;
    const picked = pickProbe(probe);
    if (!picked) {
      $('planNotice').textContent =
        '근거 1~2번, 적용 3~5번에서 하나씩 고르거나 서로 다른 질문 두 개를 작성하세요.';
      return;
    }
    const swapping = planData.replan && !planData.locked && picked.swapUsed;
    if (
      swapping &&
      ($('answer').value.trim() || clipURL) &&
      !confirm('새 질문으로 바꾸면 작성 중인 답변과 녹음이 지워집니다. 바꿀까요?')
    )
      return;
    const plan = {
      at: stamp(),
      approved: true,
      pairVersion: planData.pairVersion,
      board: !!session.q && $('planBoard').checked,
      ai: planData.ai,
      allowVoice: !!(session.draw && voice && $('allowVoice').checked),
      index: planData.index,
      item: { ...p.item, old: '', new: '', manual: false, n, after },
      ...picked,
      usePreset: after === p.item.after,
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
      if (swapping) {
        overrides.push(prompt);
        eventLog('꼬리질문 교체', prompt + ' → ' + (planData.slot === 1 ? plan.second.probe : plan.probe));
        $('answer').value = '';
        $('inPerson').checked = false;
        $('count').textContent = '';
        releaseAudio();
        selected = 0;
        draw();
      }
      $('planBox').close();
      $('teacher').open = false;
      presentProbe();
      msg(
        swapping
          ? '첫 설명을 유지하고 질문을 한 번 바꿨습니다.'
          : '첫 설명과 질문을 유지하고 조건을 확인했습니다.',
      );
      return;
    }
    const { q, draw: examDraw, drawnAt, policy } = session;
    const secure = room.student && examDraw && $('secureExam').checked;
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
    const assignment = { q, draw: examDraw, drawnAt, policy, plan };
    $('planBox').close();
    $('mode').selectedIndex = 1;
    await begin(source, owner, $('title').textContent, sample, assignment);
    if (session.plan !== plan) {
      if (secure && document.fullscreenElement) document.exitFullscreen();
      $('mode').selectedIndex = 0;
      return;
    }
    if (room.student && examDraw) {
      document.body.classList.add('submitting');
      if (secure) guard.start();
      else eventLog('교사 확인', '평가 모드 제한 해제 상태로 시작');
    }
  } catch {
    $('planNotice').textContent = '문법을 확인할 수 없습니다. 실행기 연결을 확인하세요.';
  } finally {
    box.inert = false;
    $('planConfirm').disabled = false;
  }
}

function points(lv) {
  return '읽기 ' + lv[0] * 2 + '/10　쓰기 ' + lv[1] * 4 + '/20　합계 ' + (lv[0] * 2 + lv[1] * 4) + '/30점';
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
function pairResult(marks) {
  const count = marks.filter((v) => v === '인정').length;
  const seen = marks.filter((v) => v === '인정' || v === '미달').length;
  if (marks.includes('')) return '교사 판정 대기';
  if (seen !== 2)
    return '보류 · 미관찰 ' + (2 - seen) + '개' + (seen ? ' · 확인한 1개 중 ' + count + '개 인정' : '');
  return ['C', 'B', 'A'][count] + ' · 2개 중 ' + count + '개 인정';
}
function nextStep(marks) {
  if (marks.includes('')) return '두 답의 근거가 서로 다른지 확인하세요.';
  if (marks.includes('미관찰')) return '다시 확인할 질문의 번호와 이유, 다음 기회에 물을 내용을 메모하세요.';
  if (marks[0] === '미달')
    return marks[1] === '인정'
      ? '다음 연습 · 바뀐 결과의 근거를 원본 한 줄에서 찾아보세요.'
      : '다음 연습 · 한 줄에서 값 하나를 고르고, 그 값만 바꿔 예상과 실제를 대조하세요.';
  return marks[1] === '인정'
    ? '다음 도전 · 친구가 한 예측을 검증할 새 입력을 만들어 보세요.'
    : '다음 연습 · 한 조건만 바꿔서 달라질 부분과 그대로일 부분을 구분해 보세요.';
}
function pairReport(canGrade) {
  const panel = $('pairReview');
  panel.replaceChildren();
  show('pairReview', !!(canGrade && turns[1].second));
  if (panel.hidden) return;
  const heading = el('div', null, 'row'),
    result = el('strong');
  result.id = 'pairResult';
  result.setAttribute('role', 'status');
  const next = el('p');
  next.id = 'pairNext';
  const update = () => {
    result.textContent = pairResult(session.probeMarks);
    next.textContent = nextStep(session.probeMarks);
  };
  heading.append(el('h3', '꼬리질문 두 개'), el('div', null, 'grow'), result);
  const cards = el('div', null, 'pairCards');
  panel.append(
    heading,
    el(
      'p',
      '두 답을 따로 판단하세요. A는 둘 다 인정, B는 하나, C는 둘 다 미달입니다. 미관찰은 판정을 보류합니다. 읽기·쓰기 점수는 아래에서 별도로 정합니다.',
    ),
    cards,
  );
  const id = session.q.id;
  let keys;
  for (const [i, t] of [turns[1], turns[1].second].entries()) {
    const tile = el('article'),
      title = ['① 근거', '② 적용'][i],
      pick = (i ? session.plan.second : session.plan).selection;
    tile.append(
      el(
        'b',
        title +
          '　·　' +
          (pick?.draw ? '추첨' : '교사 선택') +
          (pick?.index >= 0 ? ' ' + (pick.index + 1) + '번' : ''),
      ),
      el('p', t.q),
      el('pre', probeAnswer(t)),
    );
    if (t.changes.length)
      tile.append(el('small', '교체 전 질문　' + t.changes.join(' / ') + ' · 먼저 본 단서를 고려하세요.'));
    const guide = el('details');
    guide.append(el('summary', '인정할 근거 보기'));
    guide.ontoggle = async () => {
      if (!guide.open || guide.childElementCount > 1) return;
      const note = el('p', '확인 중…');
      guide.append(note);
      try {
        keys ??= post('teacher', { id, draw: false });
        const data = await keys;
        note.textContent =
          data.checks[data.probes.findIndex((x) => probeKey(x) === probeKey(t.q))] ||
          '직접 수정한 질문입니다. 실제 문구를 기준으로 원본 코드와 답의 근거를 대조하세요.';
      } catch {
        note.textContent = '예시를 불러오지 못했습니다. 코드와 답변을 직접 대조하세요.';
      }
    };
    const mark = el('select');
    mark.id = 'probeMark' + i;
    mark.setAttribute('aria-label', title + ' 판정');
    for (const [v, text] of [
      ['', '판정 선택'],
      ['인정', '인정 · 근거 확인'],
      ['미달', '미달 · 답에서 근거 부족'],
      ['미관찰', '미관찰 · 다시 확인'],
    ])
      mark.add(new Option(text, v));
    mark.value = session.probeMarks[i];
    mark.disabled = !!session.confirmed;
    const prompt = () => {
      note.placeholder =
        mark.value === '미관찰' ? '미관찰 이유와 다시 확인할 점 (필수)' : '확인한 말이나 다시 물을 점 (선택)';
    };
    mark.onchange = () => {
      session.probeMarks[i] = mark.value;
      prompt();
      update();
    };
    const note = el('textarea');
    note.id = 'probeNote' + i;
    note.maxLength = 350;
    prompt();
    note.setAttribute('aria-label', title + ' 관찰 메모');
    note.value = session.probeNotes[i];
    note.disabled = !!session.confirmed;
    note.oninput = () => (session.probeNotes[i] = note.value);
    tile.append(guide, mark, note);
    cards.append(tile);
  }
  panel.append(
    next,
    el(
      'small',
      [
        '짧은 말이나 가리킨 위치로도 값을 정확히 찾았다면 인정하세요.',
        '입력과 비교 결과를 실제 분기와 연결했는지 보세요.',
        '어떤 반복 번호에서 결과가 달라지는지 짚었는지 보세요.',
        '인수에서 반환값까지의 과정을 확인하세요. 같은 화면을 만드는 상수와 구별하세요.',
        '판단이 갈리는 비교, 중간 상태 또는 반례를 확인하세요. 맞힌 선택지만으로 인정하지 마세요.',
      ][session.level - 1] + ' 앞 질문에서 본 답을 그대로 반복하면 새 조건으로 다시 확인하세요.',
    ),
  );
  update();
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
  $('reviewHeading').textContent = canGrade ? '구술 평가 · 교사 확인' : oral ? '구술 기록' : '연습 돌아보기';
  $('reviewIntro').textContent =
    (session.seat ? session.seat + '　·　' : '') +
    (session.q?.id || '') +
    '　' +
    $('title').textContent +
    (canGrade
      ? '　·　같은 학생의 영역별 최고 레벨로 환산합니다.'
      : '　·　연습과 자유 구술은 점수에 포함하지 않습니다.');
  pairReport(canGrade);
  show('fieldReview', canGrade);
  if (canGrade) {
    const labels = turns
      .flatMap((t) => (t.second ? [t, t.second] : [t]))
      .filter((t) => t.inPerson)
      .map((t) => t.label);
    $('fieldSummary').textContent =
      (turns[2].board ? '화이트보드 예측 · ' + turns[2].after + '　' : '') +
      (labels.length ? '직접 설명　' + labels.join(' / ') : '그림이나 말로 추가로 확인한 내용을 남기세요.');
    for (const [id, k] of [
      ['drawingNote', 'drawing'],
      ['oralNote', 'oral'],
    ]) {
      $(id).value = session.field[k];
      $(id).disabled = !!session.confirmed;
      $(id).oninput = () => (session.field[k] = $(id).value);
    }
  }
  show('feedbackBox', canGrade);
  show('tally', canGrade);
  show('studentReport', canGrade);
  const box = $('reviewCards');
  box.replaceChildren();
  for (const [i, name] of ['읽기', '쓰기'].entries()) {
    const tile = el('section');
    tile.append(el('h3', name + (canGrade ? '　' + (i === 0 ? '10점' : '20점') : '')));
    if (session.level) tile.append(el('b', 'L' + session.level + ' · ' + criteria[session.level - 1][i]));
    if (canGrade)
      tile.append(
        el(
          'p',
          i === 0
            ? '첫 예측이 틀렸어도 어느 줄을 근거로 설명을 바로잡았는지 확인하세요.'
            : '수정한 코드가 새 입력에서도 목표를 만족하는지, 학생이 직접 검증한 근거를 확인하세요.',
        ),
      );
    for (const j of i === 0 ? [0, 1, 2] : [3, 4]) {
      tile.append(
        el('h4', ['근거 줄과 설명', '실행 전 예측', '결과 해석', '직접 고친 코드', '검증과 설명'][j]),
        el('pre', evidence[j]),
      );
    }
    if (
      i === 0 &&
      !turns[1].second &&
      oral &&
      !room.student &&
      session.q &&
      session.plan?.selection?.index >= 0
    ) {
      const guide = el('details');
      const question = turns[1].q,
        id = session.q.id;
      guide.append(el('summary', '꼬리질문 · 판단 근거 예시'));
      guide.ontoggle = async () => {
        if (!guide.open || guide.childElementCount > 1) return;
        const note = el('p', '확인 중…');
        guide.append(note);
        try {
          const data = await post('teacher', { id, draw: false });
          const key = data.checks[data.probes.indexOf(question)];
          note.textContent = key
            ? key + '  ·  표현이 달라도 코드와 근거가 맞는지 살펴보세요.'
            : '교사가 직접 정한 질문입니다. 학생의 설명과 코드를 대조하세요.';
        } catch {
          note.textContent = '지금은 예시를 불러올 수 없습니다. 원본과 학생의 근거를 비교하세요.';
        }
      };
      tile.append(guide);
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
  if (turns[1].second && session.probeMarks.includes(''))
    return err('두 질문을 각각 판정해 주세요. 확인할 수 없었다면 미관찰을 선택하세요.');
  if (turns[1].second && session.probeMarks.some((m, i) => m === '미관찰' && !session.probeNotes[i].trim()))
    return err('미관찰 이유와 다음에 확인할 점을 해당 질문에 적어 주세요.');
  if (session.grades.some((g) => !g.note.trim())) return err('두 영역의 판단 근거를 각각 적어 주세요.');
  if (turns[2].board && !session.field.drawing.trim())
    return err('화이트보드에서 관찰한 내용이나 확인하지 못한 사유를 남겨 주세요.');
  if (
    turns.flatMap((t) => (t.second ? [t, t.second] : [t])).some((t) => t.fieldOnly) &&
    !session.field.oral.trim()
  )
    return err('말로만 답한 내용의 근거나 미관찰 사유를 구술 메모에 남겨 주세요.');
  const reason = session.history.length ? $('revisionReason').value.trim() : '';
  if (session.history.length && !reason) return err('정정한 이유를 남겨 주세요.');
  const lv = session.grades.map((g) => g.level);
  session.feedback = $('feedback').value.trim();
  const record = {
    id: session.id,
    question: session.q.id,
    at: stamp(),
    levels: lv,
    field: { ...session.field },
    ...(turns[1].second
      ? {
          pair: {
            result: pairResult(session.probeMarks),
            marks: [...session.probeMarks],
            notes: [...session.probeNotes],
          },
        }
      : {}),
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
  const r = session.confirmed || session.history.at(-1);
  return r
    ? [
        session.q.id + '　' + session.q.name,
        ...(r.pair
          ? [
              '꼬리질문　' + r.pair.result,
              ...r.pair.marks.map((mark, i) => (i ? '적용' : '근거') + ' · ' + mark),
              ...(r.pair.marks.includes('미관찰') ? [] : [nextStep(r.pair.marks)]),
            ]
          : []),
        ...(!session.confirmed ? ['정정 진행 중 · 마지막 확정 결과'] : []),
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
  if (session.plan && phase === 5)
    lines.push(
      '교사 확정　' + session.plan.at,
      ...(session.plan.pairVersion ? ['기준 문항 버전　' + session.plan.pairVersion] : []),
      '꼬리질문　' + (session.plan.selection?.draw ? '추첨' : '교사 선택') + ' · ' + session.plan.probe,
      ...(session.plan.second
        ? [
            '적용 질문　' +
              (session.plan.second.selection.draw ? '추첨' : '교사 선택') +
              ' · ' +
              session.plan.second.probe,
          ]
        : []),
      '질문 교체　' + (session.plan.previousProbe?.text || '없음'),
      '실험 조건　' + session.plan.item.after,
      '확정 목표　' + session.plan.goal,
    );
  for (const p of session.probes) lines.push('추가 질문　' + p.q, '답변　' + p.a);
  for (const event of session.events)
    if (phase === 5 || !session.plan || event.kind === '꼬리질문 교체')
      lines.push(event.at + '　' + event.kind + '　' + event.detail);
  if (turns[3]?.measurement) lines.push('실험 명령 비교　' + turns[3].measurement);
  if (session.field.drawing) lines.push('화이트보드 관찰　' + session.field.drawing);
  if (session.field.oral) lines.push('구술 관찰　' + session.field.oral);
  if (oralMode()) lines.push(scoreText());
  if (session.history.length)
    for (const r of portfolio)
      lines.push(
        '확정 이력　' + r.question + '　읽기 ' + r.read + '점　쓰기 ' + r.write + '점',
        ...r.revisions.map(
          (t) =>
            t.at +
            ' ' +
            (t.reason || '최초 확정') +
            ' ' +
            t.notes.join(' / ') +
            (t.pair
              ? ' · ' + t.pair.result + ' ' + t.pair.marks.join(' / ') + ' ' + t.pair.notes.join(' / ')
              : ''),
        ),
      );
  return lines.join('\n');
}
function exportRecord() {
  if (!confirm('이 파일에는 원본 코드와 답변, 교사 확인 기록이 포함됩니다. 개인정보가 없는지 확인하셨나요?'))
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
    confirmed: session.confirmed || session.history.at(-1) || null,
    revising: !session.confirmed && session.history.length > 0,
    portfolio: session.history.length ? portfolio : [],
    highest: session.history.length ? totalOf(portfolio) : null,
  };
  if (phase !== 5 && report.plan) {
    report.plan = { approved: true, at: report.plan.at };
    report.events = [];
  }
  saveFile('VPyTest-구술기록-' + Date.now() + '.json', JSON.stringify(report, null, 2), 'application/json');
}
function setupStudio(data) {
  bank = data.bank || [];
  for (const q of bank) if (q.reading && q.writing) criteria[q.level - 1] = [q.reading, q.writing];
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
  $('swapProbe').onclick = openPlan;
  $('probeDirect').onclick = () => setPicker(false);
  $('probeDraw').onclick = () => setPicker(true);
  for (const id of ['planFollow', 'planTransfer']) $(id).addEventListener('input', () => setPicker(false));
  $('randomPlan').onclick = () => {
    const i = randomIndex(planData.options.length);
    $('planList').children[i].click();
    $('planStatus').textContent = '무작위로 ' + (i + 1) + '안을 골랐습니다. 수정 후 확정하세요.';
  };
  for (const id of ['planLine', 'planCode', 'planFollow', 'planTransfer', 'planGoal'])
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
    if (lock || !confirm('전체 기록을 내려받았나요? 이번 학생의 모든 도전 기록과 점수를 지웁니다.')) return;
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
    if (!room.received && session && (turns.length || runs.length || portfolio.length || $('answer').value)) {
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
  show('extra', phase === 4 && !session.plan && (!q || !goal));
  $('extra').textContent = q ? '다른 입력으로 한 번 더 검증' : '새 조건으로 한 번 더 수정';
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
      ['처음 생각을 유지하거나 바꾼 근거는 무엇인가요?', '예측을 검증하려면 어느 값 하나만 다시 바꾸겠어요?'],
      ['이 코드를 다른 입력으로 어떻게 검증할 수 있을까요?', '오류가 생기면 어느 줄부터 확인할까요?'],
    ][phase];
    prompts.forEach((s) => {
      const b = el('button', s);
      b.onclick = () => ($('custom').value = s);
      $('suggestions').append(b);
    });
  }
  const planned = phase === 1 && !!session.plan;
  const studentExam = room.student && session.draw && oral;
  if (studentExam) show('teacher', planned);
  for (const id of ['custom', 'override', 'suggestions']) show(id, !planned && !studentExam);
  show('probeTools', planned);
  if (planned) presentProbe();
  else if (phase === 1 && q) practiceFollow(q);
  growthStep(q, oral);
  if (planned && session.plan.second)
    $('skillFocus').textContent = turns[1]
      ? q.level === 1
        ? '이번에 바뀐 부분 하나만 찾아보세요.'
        : '새 질문은 원본에서 다시 시작하세요. 바뀐 조건에 맞춰 생각해 보세요.'
      : q.level === 1
        ? '한 단어나 가리키기로 답해도 돼요.'
        : '원본에서 어떤 줄을 보고 판단했는지 말해 보세요.';
  if (phase === 2 && q) {
    const preset = !session.plan || session.plan.usePreset;
    promptFor(
      preset ? q.probe : '교사가 바꾼 한 줄에서 처음 달라지는 값과 마지막 실행 결과를 연결해 예측하세요.',
    );
  }
  if (phase === 0 && q && !oral) {
    $('detail').textContent +=
      '\n' +
      [
        '다음 질문에서 확인할 내용　' + criteria[q.level - 1][0],
        '연습 꼬리질문 예시 · ' + q.follow,
        '구술 꼬리질문은 현장에서 제시됩니다.',
      ][session.policy ?? 0];
  }
  if (phase === 4 && target && version === 3)
    $('detail').textContent =
      '왼쪽은 목표 장면입니다. 내 수정에서 코드를 작성하고 실행하세요. 풀이가 달라도 됩니다.';
  if (phase === 5)
    promptFor(
      oral ? '근거를 검토하고 교사가 최종 판단합니다.' : '내 설명이 어떻게 달라졌나요?',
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
    : session.q && !session.plan && !goal
      ? session.q.verify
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

const probeKinds = ['근거 찾기', '순서 따라가기', '조건 바꾸기', '오류 찾기', '다른 상황에 적용'];
function preparePicker(pool) {
  const prior = planData.replan ? session.plan : null;
  const paired = !!(session.draw && pool?.length === 5);
  const slot = !paired ? -1 : prior && turns[1] ? 1 : 0;
  Object.assign(planData, { pool: pool || [], paired, slot, locked: !!prior?.swapUsed });
  if (paired) $('planTransfer').value = prior?.second.probe || pool[2];
  show('probePicker', !!pool && !planData.locked);
  if (planData.locked) show('oralAssist', false);
  $('pickerTitle').textContent = !paired
    ? '첫 설명 다음에 물어볼 질문'
    : prior
      ? '현재 질문 · ' + (slot === 0 ? '① 근거' : '② 적용')
      : '두 질문 · ① 근거를 읽고 ② 새 조건에 적용하기';
  $('probeLimit').textContent = planData.locked
    ? '질문 교체를 마쳤습니다. 실험 조건과 쓰기 목표만 조정할 수 있습니다.'
    : prior
      ? '현재 질문만 바꿀 수 있습니다. 조건만 바꾸면 교체 기회가 유지됩니다.'
      : paired
        ? '두 질문을 차례로 공개합니다. 교체는 두 질문을 합쳐 한 번, 현재 답변을 보내기 전에만 가능합니다.'
        : '학생이 첫 설명을 마치면 질문이 나옵니다. 답변 제출 전 교사가 한 번 바꿀 수 있습니다.';
  $('probeRule').textContent = prior
    ? paired
      ? '같은 묶음에서 현재 질문을 뺀 나머지 중 하나를 고릅니다.'
      : '확정하면 현재 질문을 제외하고 다시 뽑습니다.'
    : paired
      ? '근거 1·2번 중 하나와 적용 3·4·5번 중 하나를 뽑습니다. 여섯 조합의 확률이 같습니다.'
      : '첫 설명을 보낸 뒤 다섯 질문 중 하나를 같은 확률로 공개합니다.';
  document.querySelector('label[for=planFollow]').textContent = paired
    ? '① 근거 · 값과 실행 순서'
    : '꼬리질문 · 직접 수정 가능';
  $('probeList').replaceChildren(
    ...planData.pool.map((text, i) => {
      const b = el('button'),
        group = i < 2 ? 0 : 1;
      b.hidden = !!(prior && paired && group !== slot);
      b.append(
        el('b', (paired ? (group === 0 ? '근거 ' : '적용 ') : '') + (i + 1) + ' · ' + probeKinds[i]),
        el('span', text),
      );
      b.onclick = () => {
        const field = $(paired && group === 1 ? 'planTransfer' : 'planFollow');
        field.value = text;
        field.dispatchEvent(new Event('input'));
        $('probeMenu').open = false;
        field.focus();
      };
      return b;
    }),
  );
  $('probeMenu').querySelector('summary').textContent =
    '질문 ' + $('probeList').querySelectorAll('button:not([hidden])').length + '개 보기';
  setPicker(false);
}
function setPicker(draw) {
  const { locked, slot, replan, paired, pool } = planData;
  planData.drawProbe = draw && !locked && pool.length > 0;
  const edit = !planData.drawProbe && !locked;
  show('probePrefs', planData.drawProbe);
  show('probeEdit', edit && slot !== 1);
  show('transferEdit', edit && paired && (!replan || slot === 1));
  show('probeMenu', !planData.drawProbe);
  $('probeDirect').setAttribute('aria-pressed', String(!planData.drawProbe));
  $('probeDraw').setAttribute('aria-pressed', String(planData.drawProbe));
  Array.from($('probeList').children).forEach((b, i) =>
    b.setAttribute(
      'aria-pressed',
      String($(paired && i >= 2 ? 'planTransfer' : 'planFollow').value.trim() === pool[i]),
    ),
  );
}
function probeKey(text) {
  return text
    .normalize('NFC')
    .replace(/\s+/gu, '')
    .replace(/[?!.。？！]+$/u, '');
}
function pickProbe(text) {
  const { pool, paired, slot, locked, drawProbe: draw, replan } = planData;
  const prior = replan ? session.plan : null;
  const chosen = [];
  let previousProbe = prior?.previousProbe || null;
  for (const pos of paired ? [0, 1] : [0]) {
    const old = pos ? prior?.second : prior;
    const keep = prior && (locked || (paired && slot !== pos));
    const indices = pool
      .map((_, i) => i)
      .filter(
        (i) => (!paired || (i < 2 ? 0 : 1) === pos) && (!old || probeKey(pool[i]) !== probeKey(old.probe)),
      );
    const probe = keep
      ? old.probe
      : draw
        ? pool[indices[randomIndex(indices.length)]]
        : pos
          ? $('planTransfer').value.trim()
          : text;
    const index = pool.findIndex((v) => probeKey(v) === probeKey(probe));
    if (!probeKey(probe) || (paired && index >= 0 && (index < 2 ? 0 : 1) !== pos)) return null;
    if (old && probeKey(old.probe) === probeKey(probe)) {
      chosen.push({ probe: old.probe, selection: old.selection });
      continue;
    }
    if (old) previousProbe = { text: old.probe, selection: old.selection, slot: pos };
    chosen.push({
      probe,
      selection: {
        draw,
        index,
        kind: probeKinds[index] || '직접 작성',
        seconds: Number($('probeDuration').value),
        sound: $('probeSound').checked,
        indices,
      },
    });
  }
  if (paired && probeKey(chosen[0].probe) === probeKey(chosen[1].probe)) return null;
  return { ...chosen[0], second: chosen[1], previousProbe, swapUsed: !!previousProbe };
}
let toneContext;
function primeSound() {
  try {
    toneContext ??= new AudioContext();
    if (toneContext.state !== 'running') toneContext.resume().catch(() => {});
  } catch {
    /* Audio may be unavailable on a classroom device. */
  }
}
function tickTone(i, final) {
  const ctx = toneContext;
  if (ctx?.state !== 'running') return;
  const t = ctx.currentTime,
    length = final ? 0.24 : 0.055;
  const tone = ctx.createOscillator(),
    volume = ctx.createGain();
  tone.frequency.value = final ? 988 : [392, 494, 587, 659, 784][i];
  volume.gain.setValueAtTime(0.001, t);
  volume.gain.exponentialRampToValueAtTime(0.045, t + 0.007);
  volume.gain.exponentialRampToValueAtTime(0.001, t + length);
  tone.connect(volume).connect(ctx.destination);
  tone.start(t);
  tone.stop(t + length);
}
function presentProbe() {
  const plan = session.plan,
    second = !!(plan.second && turns[1]),
    current = second ? plan.second : plan,
    pick = current.selection;
  if (plan.second) {
    $('phase').textContent = '2 / 5　꼬리질문 ' + (second ? '2 / 2 · 적용' : '1 / 2 · 근거');
    $('send').textContent = second ? '예측으로 이동　→' : '다음 질문　→';
    if (second) $('detail').textContent = '첫 질문에 보낸 답　' + turns[1].a;
  }
  const label =
    (plan.second ? (second ? '② 적용 · ' : '① 근거 · ') : '') +
    (pick?.draw ? '무작위 추첨' : '교사 선택') +
    (pick?.index >= 0 ? ' · ' + (pick.index + 1) + ' ' + pick.kind : '') +
    (plan.swapUsed ? ' · 교체 완료' : '');
  show('swapProbe', !plan.swapUsed);
  $('swapNote').textContent = plan.swapUsed
    ? '교사가 질문을 한 번 바꿨습니다.'
    : '제출 전 한 번만 바꿀 수 있어요.';
  const reveal = () => promptFor(current.probe, label);
  if (!pick?.draw || pick.shown) return reveal();
  pick.shown = true;
  promptFor('잠시 후 질문이 열립니다.', '꼬리질문 추첨 중');
  $('drawHeading').textContent = plan.second
    ? second
      ? '두 번째 · 새 조건에 적용하기'
      : '첫 번째 · 근거 찾기'
    : '어떤 질문을 만날까요?';
  const dialog = $('drawReveal'),
    strip = $('drawStrip');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  strip.replaceChildren(
    ...probeKinds.map((_, i) => el('span', pick.indices.includes(i) ? '0' + (i + 1) : '–')),
  );
  const path = pick.indices;
  const count = pick.seconds * 5 + 5,
    duration = pick.seconds * 1000;
  const start = performance.now();
  let timer,
    finished = false;
  function finish() {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    if (dialog.open) dialog.close();
    if (session.plan === plan && phase === 1) reveal();
  }
  function step(n) {
    if (finished || !dialog.open || guard.paused || session.plan !== plan) return finish();
    const final = n === count;
    const i = path[(path.indexOf(pick.index) + path.length * count + n - count) % path.length];
    if (!reduced || final) {
      Array.from(strip.children).forEach((node, j) => node.classList.toggle('picked', j === i));
      $('drawFace').textContent = i + 1 + ' · ' + probeKinds[i];
      if (pick.sound) tickTone(i, final);
    }
    if (final) {
      timer = setTimeout(finish, 380);
      return;
    }
    const u = (n + 1) / count;
    timer = setTimeout(
      () => step(n + 1),
      Math.max(30, start + duration * (0.55 * u + 0.45 * u ** 3) - performance.now()),
    );
  }
  $('drawFace').textContent = '질문을 뽑고 있어요';
  $('skipDraw').onclick = finish;
  dialog.oncancel = finish;
  dialog.onclose = finish;
  dialog.showModal();
  step(reduced ? count : 0);
}

function practiceFollow(q) {
  const first = turns[0],
    code = lineAt(first.line).trim();
  const hesitant = /모르|몰라|글쎄|어려워|헷갈/.test(first.a);
  const evidence = /[0-9]|[<>=+*/%]|때문|이면|라서|므로|따라/.test(first.a);
  const next = hesitant
    ? first.line + '줄에서 값 하나를 짚으세요. ' + q.hint + ' 어떤 값부터 확인했나요?'
    : q.follow;
  promptFor(next, hesitant ? '작은 단서부터' : evidence ? '실행 순서 추적' : '코드에서 근거 찾기');
  $('detail').textContent = '내가 고른 ' + first.line + '줄　' + code + '\n처음 설명　' + first.a;
}
function growthStep(q, oral) {
  show('skillFocus', !!q && phase < 5);
  show('growth', !!q && !oral && phase === 5);
  if (!q) return;
  $('skillFocus').textContent =
    [
      q.skill + ' · ' + q.reading,
      q.level === 1 ? '코드에서 답을 찾아 짧게 말해 보세요.' : '첫 설명에서 한 걸음 더 나아가기',
      q.level === 1 ? '실행 전에 하나 골라 보기' : '실행하기 전에 결과와 이유 남기기',
      '생각을 고쳤다면 그 단서를 말해 주세요.',
      q.writing,
    ][phase] || '';
  if (phase === 3)
    promptFor(
      session.plan && !session.plan.usePreset
        ? '예측과 실제 결과를 비교하세요. 차이를 확인한 코드 줄과 중간값을 설명하세요.'
        : q.observe,
      '예측과 관찰 비교',
    );
  if (!oral && phase < 3) $('clue').textContent = q.hint;
  if (q.level === 1 && phase < 5)
    $('answer').placeholder = phase === 2 ? '선택만 해도 돼요.' : '한 단어나 짧은 말도 좋아요.';
  else if (phase === 4 && !goal)
    $('answer').placeholder = '어느 줄을 왜 바꿨나요? 다른 입력에서도 맞는지 어떻게 확인했나요?';
  if (phase !== 5 || oral) return;
  const box = $('growth');
  const check = el('details');
  check.append(el('summary', '내가 먼저 풀고 해설 확인하기'), el('p', q.debrief));
  if (q.follow === turns[1].q)
    check.append(
      el('strong', '처음 꼬리질문 돌아보기'),
      el('p', turns[1].q),
      el('p', '내 답 · ' + turns[1].a),
      el('p', '설명의 한 예 · ' + q.practiceKey),
    );
  box.replaceChildren(
    el('strong', q.level === 1 ? '한 걸음 더 · 해 보고 싶다면' : '내 코드, 다른 입력에서도 될까?'),
    el('p', q.verify),
    check,
    el('hr'),
    el('strong', '이제 내가 할 수 있는 것'),
  );
  const marks =
    q.level === 1
      ? ['한 줄에서 값을 찾았다.', '예상과 실제 모습을 비교했다.', '한 줄을 고쳐 달라진 점을 말했다.']
      : [
          '근거가 되는 줄을 짚고 설명할 수 있다.',
          '예측과 실행을 대조해 내 생각을 유지하거나 고친 이유를 말할 수 있다.',
          '내 풀이가 틀렸다면 그 차이가 드러날 입력을 만들 수 있다.',
        ];
  const next = el('p');
  const boxes = marks.map((text) => {
    const line = el('label'),
      mark = el('input');
    mark.type = 'checkbox';
    line.append(mark, el('span', text));
    box.append(line);
    return mark;
  });
  function advise() {
    const i = boxes.findIndex((x) => !x.checked);
    next.textContent =
      i === -1
        ? q.level === 1
          ? '다음 도전 · 같은 줄의 숫자나 색을 한 번 더 바꿔 보세요.'
          : '다음 도전 · 친구가 만든 다른 풀이와 내 풀이를 구별할 입력을 찾아보세요.'
        : [
            '다음 연습 · ' + q.hint,
            '다음 연습 · 내 예측과 관찰에서 숫자나 색 하나를 골라 그 차이를 만든 줄을 찾으세요.',
            '다음 연습 · 위의 새 입력을 넣고 실행하기 전에 결과부터 적어 보세요.',
          ][i];
  }
  boxes.forEach((x) => (x.onchange = advise));
  box.append(next, el('small', '혼자 돌아보는 항목입니다. 점수에 반영되지 않습니다.'));
  advise();
}
