// 수업용 정적 장면만 해석한다. 검증 도중 실패하면 부분 출력 없이 기존 Worker로 넘긴다.
function fastScene(program) {
  const env = new Map(),
    functions = new Map(),
    commands = [],
    lines = [];
  const palette = new Map(
    Object.entries({
      red: [1, 0, 0],
      blue: [0, 0, 1],
      green: [0, 1, 0],
      cyan: [0, 1, 1],
      yellow: [1, 1, 0],
      orange: [1, 0.6, 0],
      white: [1, 1, 1],
      black: [0, 0, 0],
      magenta: [1, 0, 1],
      purple: [0.4, 0.2, 0.6],
    }),
  );
  const reserved = new Set([
    'range',
    'min',
    'max',
    'len',
    'abs',
    'print',
    'sphere',
    'box',
    'arrow',
    'ring',
    'vec',
    'vector',
    'scene',
    'color',
  ]);
  const check = (ok) => {
    if (!ok) throw Error('Python');
  };
  const number = (x) => {
    check(Number.isFinite(x) && Math.abs(x) <= 1e8);
    return x;
  };
  const integer = (x) => {
    check(Number.isSafeInteger(number(x)));
    return x;
  };
  const tuples = new WeakSet();
  const list = (x) => {
    check(Array.isArray(x));
    return x;
  };
  const vector = (x) => {
    check(x?.v?.length === 3);
    return x.v.map(number);
  };
  let budget = 20000,
    id = 0,
    depth = 0;
  function arithmetic(op, a, b) {
    number(a);
    number(b);
    switch (op) {
      case 'Add':
        return number(a + b);
      case 'Sub':
        return number(a - b);
      case 'Mult':
        return number(a * b);
      case 'Div':
        return number(a / b);
      case 'Mod':
        return number(integer(a) - Math.floor(a / integer(b)) * b);
      case 'FloorDiv':
        return number(Math.floor(integer(a) / integer(b)));
      case 'Pow':
        check(integer(b) >= 0 && b <= 10);
        return number(a ** b);
      default:
        check(false);
    }
  }
  function compare(op, a, b) {
    if (op === 'In') return list(b).includes(integer(a));
    number(a);
    number(b);
    switch (op) {
      case 'Eq':
        return a === b;
      case 'NotEq':
        return a !== b;
      case 'Gt':
        return a > b;
      case 'GtE':
        return a >= b;
      case 'Lt':
        return a < b;
      case 'LtE':
        return a <= b;
      default:
        check(false);
    }
  }
  function draw(type, params) {
    check(++id <= 100);
    const fields = {
      sphere: ['radius'],
      box: ['size'],
      arrow: ['axis'],
      ring: ['axis', 'radius', 'thickness'],
    }[type];
    check(
      Array.isArray(fields) &&
        Object.keys(params).every((k) => ['pos', 'color', 'emissive', ...fields].includes(k)),
    );
    const command = {
      action: 'create',
      id: 'obj_' + id,
      type,
      pos: 'pos' in params ? vector(params.pos) : [0, 0, 0],
      color: 'color' in params ? vector(params.color) : [1, 1, 1],
      visible: true,
      opacity: 1,
      make_trail: false,
      trail_color: null,
    };
    if ('emissive' in params) {
      check(typeof params.emissive === 'boolean');
      command.emissive = params.emissive;
    }
    if (type === 'sphere' || type === 'ring') {
      command.radius = number('radius' in params ? params.radius : 1);
      check(command.radius > 0);
    }
    if (type === 'box') {
      command.size = vector(params.size);
      check(command.size.every((x) => x > 0));
      command.axis = [command.size[0], 0, 0];
      command.up = [0, 1, 0];
    }
    if (type === 'ring' || type === 'arrow') {
      command.axis = vector(params.axis);
      check(command.axis.some(Boolean));
      if (type === 'ring') {
        command.thickness = number(params.thickness);
        check(command.thickness > 0);
      } else
        Object.assign(command, {
          up: [0, 1, 0],
          shaftwidth: 0.1,
          headwidth: 0,
          headlength: 0,
          round: true,
          style: 'vpylab',
        });
    }
    commands.push(command);
    return { shape: id };
  }
  function call(n, local) {
    const args = n.args.map((x) => expr(x, local));
    if (n.func.kind === 'Attribute') {
      check(n.func.attr === 'append' && !n.keywords.length && args.length === 1);
      const a = list(expr(n.func.value, local));
      check(!tuples.has(a) && a.length < 100);
      a.push(integer(args[0]));
      return;
    }
    check(n.func.kind === 'Name');
    const name = n.func.id;
    if (['box', 'sphere', 'arrow', 'ring'].includes(name)) {
      check(!args.length);
      const params = Object.create(null);
      for (const k of n.keywords) {
        check(k.arg);
        params[k.arg] = expr(k.value, local);
      }
      return draw(name, params);
    }
    check(!n.keywords.length);
    if (name === 'vec' || name === 'vector') {
      check(args.length === 3);
      return { v: args.map(number) };
    }
    if (name === 'range') {
      check(args.length >= 1 && args.length <= 3);
      args.forEach(integer);
      const [start, end, step = 1] = args.length === 1 ? [0, args[0]] : args;
      check(step !== 0);
      const size = Math.max(0, Math.ceil((end - start) / step));
      check(size <= 100);
      return { range: Array.from({ length: size }, (_, i) => start + i * step) };
    }
    if (name === 'len' && args.length === 1) return list(args[0]).length;
    if (name === 'abs' && args.length === 1) return Math.abs(number(args[0]));
    if (['min', 'max'].includes(name) && args.length === 2) return Math[name](...args.map(number));
    if (name === 'print') {
      check(args.length === 1 && lines.length < 100 && !tuples.has(args[0]));
      const a = args[0];
      lines.push(Array.isArray(a) ? '[' + a.map(integer).join(', ') + ']' : String(integer(a)));
      return;
    }
    const fn = functions.get(name);
    check(fn && fn.args.args.length === args.length && ++depth <= 8);
    const val = expr(fn.body[0].value, new Map(fn.args.args.map((a, i) => [a.arg, number(args[i])])));
    depth--;
    return number(val);
  }
  function expr(n, local = env) {
    check(--budget > 0);
    const get = (x) => expr(x, local);
    switch (n.kind) {
      case 'Name':
        check(local.has(n.id));
        return local.get(n.id);
      case 'Constant':
        return typeof n.value === 'boolean' ? n.value : number(n.value);
      case 'Attribute':
        check(n.value.id === 'color' && palette.has(n.attr));
        return { v: palette.get(n.attr) };
      case 'List':
      case 'Tuple': {
        check(n.elts.length <= 100);
        const a = n.elts.map(get);
        if (n.kind === 'Tuple') tuples.add(a);
        return a;
      }
      case 'Subscript': {
        const a = list(get(n.value)),
          i = integer(get(n.slice));
        check(i >= 0 && i < a.length);
        return a[i];
      }
      case 'UnaryOp':
        check(n.op.kind === 'USub');
        return -number(get(n.operand));
      case 'BinOp':
        return arithmetic(n.op.kind, get(n.left), get(n.right));
      case 'Compare': {
        let a = get(n.left);
        for (const [i, op] of n.ops.entries()) {
          const b = get(n.comparators[i]);
          if (!compare(op.kind, a, b)) return false;
          a = b;
        }
        return true;
      }
      case 'BoolOp':
        return n.values[n.op.kind === 'And' ? 'every' : 'some']((x) => {
          const v = get(x);
          check(typeof v === 'boolean');
          return v;
        });
      case 'Call':
        return call(n, local);
      default:
        check(false);
    }
  }
  function assign(t, v) {
    if (t.kind === 'Name') {
      check(!reserved.has(t.id) && !functions.has(t.id) && v !== undefined);
      env.set(t.id, v);
    } else if (t.kind === 'Tuple') {
      check(list(v).length === t.elts.length);
      t.elts.forEach((x, i) => assign(x, v[i]));
    } else if (t.kind === 'Subscript') {
      const a = list(expr(t.value)),
        i = integer(expr(t.slice));
      check(!tuples.has(a) && i >= 0 && i < a.length);
      a[i] = number(v);
    } else {
      check(t.kind === 'Attribute' && t.value.id === 'scene' && ['range', 'background'].includes(t.attr));
      const c = { action: 'scene', property: t.attr, value: t.attr === 'range' ? number(v) : vector(v) };
      if (t.attr === 'range') {
        check(v > 0);
        c.camera_revision = 1;
      }
      commands.push(c);
    }
  }
  function block(body) {
    for (const n of body) {
      check(--budget > 0);
      switch (n.kind) {
        case 'Assign':
          check(n.targets.length === 1);
          assign(n.targets[0], expr(n.value));
          break;
        case 'AugAssign':
          check(n.target.kind === 'Name');
          assign(n.target, arithmetic(n.op.kind, expr(n.target), expr(n.value)));
          break;
        case 'Expr':
          expr(n.value);
          break;
        case 'FunctionDef':
          check(
            !reserved.has(n.name) &&
              !env.has(n.name) &&
              !n.args.args.some((a) => reserved.has(a.arg) || functions.has(a.arg)),
          );
          functions.set(n.name, n);
          break;
        case 'If': {
          const v = expr(n.test);
          check(typeof v === 'boolean');
          if (block(v ? n.body : n.orelse)) return true;
          break;
        }
        case 'For': {
          const it = expr(n.iter);
          for (const x of list(it?.range ?? it)) {
            assign(n.target, x);
            if (block(n.body)) break;
          }
          break;
        }
        case 'Break':
          return true;
        default:
          check(false);
      }
    }
  }
  try {
    block(program);
    check(id > 0);
    return { commands, lines };
  } catch {
    return null;
  }
}
