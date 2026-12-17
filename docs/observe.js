// Runs inside the isolated VPyLab frame. Only a bounded subset of drawing
// instructions is observed. Do not send source, console text or input events.
(() => {
  const Native = window.Worker;
  const fields = [
    'radius',
    'pos',
    'size',
    'color',
    'axis',
    'thickness',
    'height',
    'width',
    'length',
    'visible',
  ];
  const value = (v) =>
    Number.isFinite(v) ||
    typeof v === 'boolean' ||
    (Array.isArray(v) && v.length === 3 && v.every(Number.isFinite));
  let current = null;
  function stop(run, why) {
    if (current !== run || run.ticket !== request) return;
    run.worker.terminate();
    parent.postMessage({ event: 'halt', request, detail: why }, parentOrigin);
    current = null;
  }
  function trace(worker, runId) {
    const objects = new Map(),
      notes = [],
      scene = {};
    let count = 0,
      partial = false,
      started = false,
      timer = 0,
      closed = false;
    const run = { worker, runId, ticket: request, read };
    const cutoff = setTimeout(() => stop(run, '실행 시간 45초에 도달했습니다.'), 45000);
    const idle = setTimeout(() => {
      if (!started) stop(run, '실행 명령이 6초간 없습니다. 반복 조건을 확인하세요.');
    }, 6000);
    function send(state) {
      if (closed || current !== run || run.ticket !== request || !active) return;
      clearTimeout(timer);
      if (state !== 'live') {
        closed = true;
        clearTimeout(cutoff);
        clearTimeout(idle);
      }
      parent.postMessage(
        {
          event: 'trace',
          request: run.ticket,
          trace: { state, partial, scene, notes, objects: Array.from(objects.values()) },
        },
        parentOrigin,
      );
    }
    function read(data) {
      if (closed || run.ticket !== request || data.runId !== runId || !active) return;
      if (data.type === 'error') {
        send('error');
        return;
      }
      if (data.type === 'done') {
        send(data.stopped ? 'stopped' : 'done');
        return;
      }
      if (data.type !== 'batch' || !Array.isArray(data.commands) || !data.commands.length) return;
      if (!started) {
        started = true;
        timer = setTimeout(() => send('live'), 2500);
      }
      for (const c of data.commands) {
        if (++count > 10000) {
          partial = true;
          send('limit');
          stop(run, '명령 수 제한에 도달했습니다. 반복 범위를 줄여 주세요.');
          break;
        }
        if (!c || typeof c !== 'object') continue;
        if (c.action === 'sound') {
          if (notes.length >= 8) {
            partial = true;
            continue;
          }
          const note = {};
          for (const k of ['frequency', 'duration']) if (Number.isFinite(c[k])) note[k] = c[k];
          if (typeof c.note === 'string') note.note = c.note.slice(0, 12);
          if (Object.keys(note).length) notes.push(note);
        }
        if (c.action === 'scene' && ['range', 'background'].includes(c.property) && value(c.value))
          scene[c.property] = c.value;
        if (c.action === 'create') {
          if (objects.size >= 30) {
            partial = true;
            continue;
          }
          objects.set(c.id, { type: String(c.type).slice(0, 22) });
        }
        if (c.action === 'delete' || c.action === 'remove') {
          objects.delete(c.id);
          partial = true;
        }
        if (c.action !== 'create' && c.action !== 'update') continue;
        const entry = objects.get(c.id);
        if (!entry) continue;
        for (const key of fields) if (value(c[key])) entry[key] = c[key];
      }
    }
    return run;
  }
  window.Worker = class ObservedWorker extends Native {
    constructor(...args) {
      super(...args);
      this.addEventListener('message', (e) => {
        if (this.pending && ['ready', 'error'].includes(e.data?.type)) {
          const job = this.pending;
          this.pending = null;
          e.stopImmediatePropagation();
          if (e.data.type === 'error') this.deliver({ ...e.data, runId: job.runId });
          else if (job.stopped) this.deliver({ type: 'done', stopped: true, runId: job.runId });
          else super.postMessage(job);
          return;
        }
        if (current?.worker !== this || current.ticket !== request) return;
        let data = e.data;
        if (typeof data === 'string') {
          if (data.length > 1500000) {
            e.stopImmediatePropagation();
            stop(current, '한 번에 너무 많은 명령이 도착했습니다.');
            return;
          }
          try {
            data = JSON.parse(data);
          } catch {
            return;
          }
        }
        if (data) {
          current.read(data);
          if (!current) e.stopImmediatePropagation();
        }
      });
    }
    deliver(data) {
      this.dispatchEvent(new MessageEvent('message', { data }));
    }
    postMessage(data, ...args) {
      if (data?.type === 'init' && prepared?.result) {
        this.initial = data;
        queueMicrotask(() => this.deliver({ type: 'ready' }));
        return;
      }
      if (this.pending) {
        if (data?.type === 'stop') this.pending.stopped = true;
        return;
      }
      if (this.initial) {
        if (data?.type !== 'run') return;
        const { runId } = data;
        current = trace(this, runId);
        if (prepared?.result && prepared.code === data.code) {
          const { commands, lines } = prepared.result;
          queueMicrotask(() => {
            this.deliver({ type: 'batch', runId, commands });
            if (lines.length) this.deliver({ type: 'stdout', runId, text: lines.join('\n') });
            this.deliver({ type: 'done', runId });
          });
        } else {
          this.pending = data;
          super.postMessage(this.initial);
          this.initial = null;
        }
        return;
      }
      if (data?.type === 'run') current = trace(this, data.runId);
      return super.postMessage(data, ...args);
    }
  };
})();
