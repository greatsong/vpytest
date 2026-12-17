'use strict';
const examples = [
  {
    name: '고리가 있는 행성',
    focus: '크기',
    code: `from vpython import *
scene.range = 3.6
scene.background = vec(0.045, 0.06, 0.16)
planet = sphere(radius=1.35,
                color=color.orange)
ring(radius=2.1, thickness=0.08,
     axis=vec(-0.3, 1, 0.38), color=color.cyan)
moon = sphere(pos=vec(2.8, 0.9, 0),
              radius=0.33, color=color.white)
for x, y in [(-3,2), (-4,-1), (1,2.5), (3,-2), (-1,-2)]:
    sphere(pos=vec(x,y,-2), radius=0.045, emissive=True)`,
  },
  {
    name: '구슬의 발자국',
    focus: '운동',
    code: `from vpython import *
scene.range = 4
step = 0.05
track = box(size=vec(7,0.12,1), color=color.cyan)
ball = sphere(pos=vec(0,0.5,0),
              radius=0.45, color=color.orange)
for i in range(60):
    rate(30)
    ball.pos.x += step`,
  },
  {
    name: '두 음의 대화',
    focus: '소리',
    code: `from vpython import *
scene.range = 3.2
left = sphere(pos=vec(-1.3,0,0), color=color.blue)
right = sphere(pos=vec(1.3,0,0), color=color.orange)
left.emissive = True
sound(440, 0.45)
sleep(0.6)
left.emissive = False
right.emissive = True
sound(660, 0.45)
sleep(0.6)
right.emissive = False`,
  },
  {
    name: '빛나는 신호등',
    focus: '색깔',
    code: `from vpython import *
scene.range = 3
box(size=vec(5.9, 2, 0.4), color=vec(0.15,0.18,0.28))
a = sphere(pos=vec(-1.8,0,0.3), radius=0.65, color=color.red)
b = sphere(pos=vec(0,0,0.3), radius=0.65, color=color.yellow)
c = sphere(pos=vec(1.8,0,0.3), radius=0.65, color=color.green)
b.emissive = True`,
  },
  {
    name: '엇갈린 두 상자',
    focus: '위치',
    code: `from vpython import *
scene.range = 3.4
floor = box(pos=vec(0,-1.2,0), size=vec(7,0.1,3))
a = box(pos=vec(-2,0,0), color=color.magenta)
b = box(pos=vec(1,0,0), color=color.cyan)`,
    last: true,
  },
];
const labels = ['코드 읽기', '꼬리질문', '예측', '비교', '직접 수정'];
function first(item, owner) {
  const focus = item ? item.concept : '주요 코드';
  return owner === '학생 작성'
    ? '이 작품에서 ' + focus + ' 부분을 이렇게 작성한 이유를 실행 결과와 연결해 설명해 주세요.'
    : '이 코드에서 ' + focus + ' 부분은 실행 결과에 어떤 영향을 주나요?';
}
function follow(item, turn) {
  const a = turn.a,
    key = item?.concept || '이 코드',
    n = turn.line;
  let branch =
    a.length < 12
      ? 'locate'
      : /때문|할 때|따라|만큼|에서|그래서|하면|마다/.test(a)
        ? 'contrast'
        : 'trace';
  if (/모르|몰라|글쎄/.test(a)) branch = 'locate';
  const branchText = {
    locate: n
      ? n + '번째 줄에서 방금 설명과 관련 있는 이름이나 값 하나를 짚어 그 역할을 말해 주세요.'
      : '장면에서 확인한 부분을 만드는 줄은 어디인가요? 한 줄을 골라 설명해 주세요.',
    trace: n
      ? n + '번째 줄을 실행하기 직전과 직후에 어떤 차이가 생기나요?'
      : key + '에 지정한 값이 실제로 사용되는 과정을 순서대로 설명해 주세요.',
    contrast:
      {
        소리: '소리의 높이와 지속 시간을 따로 조절하려면 각각 어느 값을 확인해야 할까요?',
        크기: '크기와 위치 중 크기만 바뀐 것을 어떻게 구별할 수 있을까요?',
        색깔: '화면의 다른 물체와 비교했을 때 이 색을 정하는 코드는 무엇인가요?',
        운동: '한 번에 움직이는 거리와 반복 횟수는 최종 위치에 각각 어떤 영향을 줄까요?',
        '운동 속도': '실행 속도와 최종 위치가 서로 어떤 관계인지 코드로 설명할 수 있나요?',
        위치: '다른 두 좌표를 그대로 두면 어느 방향의 변화만 관찰할 수 있을까요?',
      }[item?.kind] || key + ' 부분의 영향을 다른 설정과 어떻게 구별할 수 있을까요?',
  };
  return branchText[branch];
}

// Only the result of each small challenge is shown while the student edits.
const challenges = [
  ['radius=1.35', 'radius=0.8', '행성의 크기를 목표 장면과 맞춰 보세요. 고리와 달은 그대로 둡니다.'],
  [
    'step = 0.05',
    'step = 0.025',
    '출발점과 움직이는 시간은 유지하면서 목표와 같은 곳에 구슬이 멈추게 해 보세요.',
  ],
  [
    'sound(440,',
    'sound(330,',
    '첫 번째 소리만 목표와 같은 높이로 바꾸세요. 두 번째 음과 두 음의 길이는 유지하세요.',
  ],
  ['color=color.red', 'color=color.magenta', '목표 장면의 신호등 색을 재현해 보세요. 위치는 유지하세요.'],
  [
    'pos=vec(1,0,0)',
    'pos=vec(1,1.5,0)',
    '두 상자 중 하나만 움직여 목표 장면을 재현해 보세요. 바닥은 유지하세요.',
  ],
  [
    'velocity = vector(2.7, 3.5, 0)',
    'velocity = vector(1.2, 3.5, 0)',
    '공이 처음 벽에 닿는 지점을 목표에 맞춰 보세요. 출발점은 그대로 둡니다.',
  ],
  [
    'pos=vector(0, 0.5, -5)',
    'pos=vector(-4, 0.5, -5)',
    '출구는 그대로 두고 공의 출발 위치를 목표와 맞춰 보세요.',
  ],
];
