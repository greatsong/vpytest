// 사용자가 고친 코드를 직접 실행하지 않고 문법과 변경 후보만 읽습니다.
const base = new URL('./pyodide/v0.27.0/', self.location.href).href;
importScripts(base + 'pyodide.js');
const ready = (async () => {
  const [py, lesson, scene] = await Promise.all([
    loadPyodide({ indexURL: base }),
    fetch('./lesson.py').then((r) => r.text()),
    fetch('./fast_scene.py').then((r) => r.text()),
  ]);
  py.FS.writeFile('lesson.py', lesson);
  py.FS.writeFile('fast_scene.py', scene);
  py.runPython('import json, lesson, fast_scene');
  return py;
})();
self.onmessage = async ({ data: { id, source } }) => {
  let value = null;
  try {
    const py = await ready;
    py.globals.set('__source', source);
    try {
      value = JSON.parse(
        py.runPython(
          'json.dumps({**lesson.analyze(__source), "scene":fast_scene.instructions(__source)})',
        ),
      );
    } finally {
      py.globals.delete('__source');
    }
  } catch {
    /* 원문이나 답변을 로그로 보내지 않는다. */
  }
  self.postMessage({ id, value });
};
