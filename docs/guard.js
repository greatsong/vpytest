'use strict';
// This is a supervised browser activity, not a device lock.
const guard = (() => {
  let active = false,
    paused = false,
    windowed = false,
    timer,
    focusTimer;
  const full = () => document.fullscreenElement === document.documentElement;
  async function enter(allowWindow = false) {
    windowed = allowWindow;
    if (windowed) {
      if (document.hidden) throw Error();
      return;
    }
    if (!full()) await document.documentElement.requestFullscreen();
    if (!full() || document.hidden) throw Error();
  }
  function pause(reason) {
    if (!active || paused) return;
    paused = true;
    eventLog('평가 일시 정지', reason);
    if (rec?.state === 'recording') rec.stop();
    for (const d of document.querySelectorAll('dialog[open]')) d.close();
    $('pauseReason').textContent =
      reason + ' · 시간과 사유를 기록했습니다. 점수는 자동으로 변경되지 않습니다.';
    $('resumeNotice').textContent = '';
    $('resumePin').value = '';
    $('resumeWindowed').checked = windowed;
    show('resumeOption', false);
    $('resumeExam').textContent = windowed ? '교사 승인 후 재개' : '전체 화면으로 돌아가기';
    $('pausedBox').showModal();
  }
  function blocked(kind) {
    if (!active || paused) return;
    const text = kind + ' 제한 · 직접 입력하세요.';
    $('guardMessage').textContent = text;
    msg(text);
    eventLog('입력 제한', kind);
    clearTimeout(timer);
    timer = setTimeout(() => {
      $('guardMessage').textContent = '';
      if ($('msg').textContent === text) msg('');
    }, 2400);
  }
  const kinds = {
    copy: '복사',
    cut: '잘라내기',
    paste: '붙여넣기',
    dragstart: '끌기',
    drop: '놓기',
    dragover: '',
    beforeinput: '붙여넣기',
  };
  for (const name of Object.keys(kinds))
    addEventListener(
      name,
      (e) => {
        if (!active || (name === 'beforeinput' && !/^insertFrom(Paste|Drop)/.test(e.inputType))) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (kinds[name]) blocked(kinds[name]);
      },
      true,
    );
  document.addEventListener('fullscreenchange', () => {
    if (!windowed && !full()) pause('전체 화면 종료');
  });
  document.addEventListener('freeze', () => pause('평가 탭 실행 중지'));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause('평가 탭이 가려짐');
  });
  // Focus can move into the embedded 3D player without leaving the assessment.
  addEventListener('blur', () => {
    if (active)
      setTimeout(() => {
        if (!document.hasFocus()) pause('다른 창으로 초점 이동');
      }, 100);
  });
  addEventListener('beforeunload', (e) => {
    if (!active) return;
    pause('새로고침 또는 창 닫기 요청');
    e.preventDefault();
    e.returnValue = true;
  });
  document.getElementById('pausedBox').oncancel = (e) => e.preventDefault();
  document.getElementById('resumeExam').onclick = async () => {
    if (!paused) return;
    const button = $('resumeExam');
    button.disabled = true;
    const pin = $('resumePin').value;
    $('resumePin').value = '';
    try {
      await post('resume', { ticket: room.ticket, pin });
      try {
        await enter($('resumeWindowed').checked);
      } catch {
        show('resumeOption', true);
        $('resumeNotice').textContent =
          '전체 화면에 들어갈 수 없습니다. 교사가 창 모드로 재개할 수 있습니다.';
        return;
      }
      setLabel();
      $('pausedBox').close();
      eventLog('교사 승인', windowed ? '창 모드로 평가 재개' : '전체 화면으로 평가 재개');
      paused = false;
    } catch {
      $('resumeNotice').textContent = '교사 승인 번호, 교실 연결과 전체 화면 권한을 확인하세요.';
    } finally {
      button.disabled = false;
    }
  };
  function setLabel() {
    $('guardLabel').textContent =
      (windowed ? '창 모드 · 이탈 감지' : '전체 화면 유지') + ' · 복사 및 붙여넣기 제한';
  }
  return {
    enter,
    blocked,
    get active() {
      return active;
    },
    get paused() {
      return paused;
    },
    start() {
      active = true;
      show('examBar', true);
      setLabel();
      eventLog('평가 모드 시작', $('guardLabel').textContent);
      // A focused cross-origin frame can receive the blur instead of its parent.
      focusTimer = setInterval(() => {
        if (!document.hasFocus()) pause('다른 창으로 초점 이동');
      }, 500);
      if ((!windowed && !full()) || document.hidden) pause('전체 화면을 확인할 수 없음');
    },
    end() {
      if (!active) return;
      active = false;
      clearInterval(focusTimer);
      paused = false;
      eventLog('평가 모드 종료', '답변 제출');
      show('examBar', false);
      frameEl?.contentWindow.postMessage({ guarded: false }, engine);
      if (!windowed && full()) document.exitFullscreen().catch(() => {});
    },
  };
})();
