// 语义模型：符号表 → 依赖图 → 约束系统 → 求值（SPEC §3/§4/§5/§6）。
import { EzError } from './errors.js';
import * as G from './geometry.js';

const POLY_CTORS = new Set([
  'triangle', 'right_triangle', 'isosceles_triangle', 'equilateral_triangle',
  'rectangle', 'square', 'parallelogram', 'rhombus', 'trapezoid', 'regular_polygon',
]);

const rad = (a) => (a.unit === 'rad' ? a.value : (a.value * Math.PI) / 180);
const HALF_PI = Math.PI / 2;

export function buildScene(program) {
  const b = new Builder(program);
  b.run();
  return b.scene;
}

class Builder {
  constructor(program) {
    this.program = program;
    this.origin = 0;
    this.scene = {
      nodes: [],
      basePoints: [],
      names: new Map(), // name → 'point' | 'object'
      effects: new Map(), // name → 副作用集合
      polygons: [],
      circles: [],
      drawSegments: [],
      constraints: [],
      marks: [],
      styles: [],
      transforms: [],
      view: { mode: 'fit', grid: false, axes: false },
      hasOrientation: false,
      hasCoordConstraint: false,
      warnings: [],
      errors: [],
      ast: program,
    };
  }

  run() {
    for (const st of this.program.statements) {
      try {
        this.statement(st);
      } catch (err) {
        if (err instanceof EzError) this.scene.errors.push(err);
        else throw err;
      }
    }
  }

  // ---------- 名字与点 ----------
  define(name, kind, tok) {
    if (this.scene.names.has(name)) {
      throw new EzError('E3002', `名字 "${name}" 重复定义`, tok?.line, tok?.col);
    }
    this.scene.names.set(name, kind);
  }

  newBase(name, seed, tok) {
    this.define(name, 'point', tok);
    const node = { type: 'base', name, idx: this.scene.basePoints.length, seed };
    this.scene.basePoints.push(node);
    this.scene.nodes.push(node);
    return node;
  }

  nextOrigin(step = 8) {
    const o = this.origin;
    this.origin += step;
    return o;
  }

  seedPolygon(n, o) {
    if (n === 3) return [{ x: o, y: 0 }, { x: o + 4, y: 0 }, { x: o + 1.2, y: 3 }];
    if (n === 4) return [{ x: o, y: 0 }, { x: o + 4, y: 0 }, { x: o + 4, y: 3 }, { x: o, y: 3 }];
    const R = 3;
    return Array.from({ length: n }, (_, i) => {
      const a = Math.PI / 2 + (i * 2 * Math.PI) / n;
      return { x: o + R * Math.cos(a), y: R * Math.sin(a) };
    });
  }

  // 圆上的自由点：沿圆周均匀撒点，避免与已有点重合导致角度退化
  seedForPoint(st) {
    const o = this.nextOrigin(6);
    const on = st.on && st.on.type === 'ref' && st.on.ref.kind === 'name' ? st.on.ref.name : null;
    if (on) {
      const node = this.scene.nodes.find((n) => n.type === 'circle' && n.name === on);
      const cbp = node && this.scene.basePoints.find((b) => b.name === node.center);
      if (node && cbp && node.radius != null) {
        this.onCircleIndex = (this.onCircleIndex || 0) + 1;
        const ang = 0.5 + this.onCircleIndex * ((2 * Math.PI) / 5);
        return {
          x: cbp.seed.x + node.radius * Math.cos(ang),
          y: cbp.seed.y + node.radius * Math.sin(ang),
        };
      }
    }
    return { x: o, y: 0 };
  }

  // ---------- 语句 ----------
  statement(st) {
    switch (st.type) {
      case 'Construct': return this.construct(st);
      case 'Derive': return this.derive(st);
      case 'Draw': return this.draw(st);
      case 'Transform': return this.transform(st);
      case 'Mark': this.scene.marks.push(st); return;
      case 'Style': this.scene.styles.push(st); return;
      case 'View': return this.view(st);
      case 'ConstraintStmt': return this.consList(st.cons, null, st.tok);
      default: throw new EzError('E2001', `未知语句 ${st.type}`, st.tok?.line, st.tok?.col);
    }
  }

  construct(st) {
    if (POLY_CTORS.has(st.ctor)) return this.polygon(st);
    if (st.ctor === 'circle') return this.circle(st);
    if (st.ctor === 'point') return this.point(st);
    if (st.ctor === 'arc') return this.arc(st);
    throw new EzError('E2001', `未知构造器 ${st.ctor}`, st.tok?.line, st.tok?.col);
  }

  polygon(st) {
    const vs = st.vertices;
    if (!vs || vs.length < 3) {
      throw new EzError('E2001', '多边形至少需要 3 个顶点', st.tok?.line, st.tok?.col);
    }
    const seeds = this.seedPolygon(vs.length, this.nextOrigin());
    vs.forEach((v, i) => {
      // 顶点已作为点存在时复用（共顶点作图，如手拉手模型），否则新建 base 点
      if (this.scene.names.has(v)) {
        if (this.scene.names.get(v) !== 'point') {
          throw new EzError('E3101', `"${v}" 不是点，不能作为多边形顶点`, st.tok?.line, st.tok?.col);
        }
        return;
      }
      this.newBase(v, seeds[i], st.tok);
    });

    const node = { type: 'polygon', name: st.name, vertices: vs };
    this.define(st.name, 'object', st.tok);
    this.scene.nodes.push(node);
    this.scene.polygons.push(node);

    const V = (i) => vs[(i + vs.length) % vs.length];
    const idx = (name) => vs.indexOf(name);

    switch (st.ctor) {
      case 'right_triangle': {
        const rv = st.specials[0] || vs[0];
        const i = idx(rv);
        if (i < 0) throw new EzError('E3201', `直角顶点 ${rv} 不在 ABC 中`, st.tok?.line, st.tok?.col);
        this.addAngleConstraint(V(i - 1), V(i), V(i + 1), HALF_PI);
        break;
      }
      case 'isosceles_triangle': {
        const ap = st.specials[0] || vs[0];
        const i = idx(ap);
        if (i < 0) throw new EzError('E3201', `顶角顶点 ${ap} 不在三角形中`, st.tok?.line, st.tok?.col);
        this.addLenEq(V(i - 1), ap, ap, V(i + 1));
        break;
      }
      case 'equilateral_triangle':
        this.addLenEq(V(0), V(1), V(1), V(2));
        this.addLenEq(V(1), V(2), V(2), V(0));
        break;
      case 'rectangle':
      case 'square':
        for (let i = 1; i < 4; i++) this.addAngleConstraint(V(i - 1), V(i), V(i + 1), HALF_PI);
        if (st.ctor === 'square') this.addLenEq(V(0), V(1), V(1), V(2));
        break;
      case 'parallelogram':
      case 'rhombus':
        this.addPara(V(0), V(1), V(3), V(2));
        this.addPara(V(1), V(2), V(0), V(3));
        if (st.ctor === 'rhombus') this.addLenEq(V(0), V(1), V(0), V(3));
        break;
      case 'trapezoid': {
        const a = st.specials[0] || V(0);
        const bb = st.specials[1] || V(1);
        if (!vs.includes(a) || !vs.includes(bb)) {
          throw new EzError('E3201', 'trapezoid 的平行边必须位于本四边形上', st.tok?.line, st.tok?.col);
        }
        const rest = vs.filter((v) => v !== a && v !== bb);
        this.addPara(a, bb, rest[1], rest[0]);
        break;
      }
      case 'regular_polygon': {
        for (let i = 0; i < vs.length; i++) this.addLenEq(V(i), V(i + 1), V(0), V(1));
        for (let i = 2; i < vs.length; i++) {
          this.addAngleEq(V(0), V(1), V(2), V(i - 1), V(i), V(i + 1));
        }
        break;
      }
      default:
        break;
    }

    this.consList(st.cons, { kind: 'polygon', name: st.name, vertices: vs }, st.tok);
  }

  circle(st) {
    const name = st.name;
    const centerName = st.specials[0];
    const through = st.specials[1] || null;
    if (!centerName) throw new EzError('E2101', 'circle 缺少圆心', st.tok?.line, st.tok?.col);

    if (!this.scene.names.has(centerName)) {
      this.newBase(centerName, { x: this.nextOrigin(7), y: 0 }, st.tok);
    }
    this.define(name, 'object', st.tok);

    const node = { type: 'circle', name, center: centerName, radius: null, through };
    this.scene.nodes.push(node);
    this.scene.circles.push(node);

    this.consList(st.cons, { kind: 'circle', node }, st.tok);
    if (node.radius === null && !node.through) {
      throw new EzError('E2101', 'circle 必须给出半径 r= 或过点', st.tok?.line, st.tok?.col);
    }
  }

  point(st) {
    if (this.scene.names.has(st.name)) {
      throw new EzError('E3002', `点 "${st.name}" 重复定义`, st.tok?.line, st.tok?.col);
    }
    const seed = this.seedForPoint(st);
    this.newBase(st.name, seed, st.tok);

    if (st.on) {
      const shape = compileExpr(st.on);
      const refName = st.on.type === 'ref' ? st.on.ref : null;
      this.scene.constraints.push({
        kind: 'on', p: st.name, ref: refName, shapeFn: shape, tok: st.tok,
      });
    }
    this.consList(st.cons, { kind: 'point', name: st.name }, st.tok);
  }

  arc(st) {
    const [o, a, b] = st.specials;
    if (!o || !a || !b) throw new EzError('E2101', 'arc 需要 (圆心, 起点, 终点)', st.tok?.line, st.tok?.col);
    for (const n of [o, a, b]) {
      if (!this.scene.names.has(n)) throw new EzError('E3003', `引用未定义的名字 "${n}"`, st.tok?.line, st.tok?.col);
    }
    this.define(st.name, 'object', st.tok);
    const node = { type: 'arc', name: st.name, center: o, from: a, to: b };
    this.scene.nodes.push(node);
  }

  draw(st) {
    const [a, b] = st.pair;
    for (const n of [a, b]) {
      if (!this.scene.names.has(n)) throw new EzError('E3003', `引用未定义的名字 "${n}"`, st.tok?.line, st.tok?.col);
    }
    const name = a + b;
    const node = { type: 'segment', name, a, b };
    this.scene.nodes.push(node);
    this.scene.drawSegments.push(node);
  }

  derive(st) {
    if (this.scene.names.has(st.name)) {
      throw new EzError('E3002', `名字 "${st.name}" 重复定义`, st.tok?.line, st.tok?.col);
    }
    const compute = compileExpr(st.expr, this.scene);
    this.define(st.name, 'object', st.tok);
    const node = { type: 'derived', name: st.name, compute };
    this.scene.nodes.push(node);
  }

  view(st) {
    for (const p of st.props) {
      if (p.name === 'mode') this.scene.view.mode = p.value;
      else if (p.name === 'scale') { this.scene.view.scale = p.value; this.scene.view.mode = 'scale'; }
      else if (p.name === 'window') {
        this.scene.view.window = {};
        for (const r of p.value) this.scene.view.window[r.axis] = [r.a, r.b];
        this.scene.view.mode = 'window';
      } else if (p.name === 'grid') this.scene.view.grid = p.value;
      else if (p.name === 'axes') this.scene.view.axes = p.value;
    }
  }

  // ---------- 变换 ----------
  transform(st) {
    const names = this.targetNames(st.target, st.tok);
    if (st.into) {
      if (st.into.length !== names.length) {
        throw new EzError('E2101', `into 需要 ${names.length} 个新名字`, st.tok?.line, st.tok?.col);
      }
      names.forEach((src, i) => {
        const dst = st.into[i];
        if (this.scene.names.has(dst)) {
          throw new EzError('E3002', `名字 "${dst}" 重复定义`, st.tok?.line, st.tok?.col);
        }
        this.define(dst, 'point', st.tok);
        const node = {
          type: 'derived',
          name: dst,
          compute: (env) => applyTransformPoint(st, requirePoint(env, src), env),
        };
        this.scene.nodes.push(node);
      });
      st.applied = true;
      return;
    }
    st.names = names;
    this.scene.transforms.push(st);
  }

  targetNames(ref, tok) {
    if (ref.kind === 'pair') return ref.names;
    if (ref.kind === 'carrier') return [ref.a, ref.b];
    const n = this.scene.names.get(ref.name);
    if (!n) throw new EzError('E3003', `引用未定义的名字 "${ref.name}"`, tok?.line, tok?.col);
    const node = this.scene.nodes.find((x) => x.name === ref.name);
    if (!node) return [ref.name];
    if (node.type === 'polygon') return node.vertices.slice();
    if (node.type === 'circle') return [node.center];
    if (node.type === 'segment') return [node.a, node.b];
    return [ref.name];
  }

  // ---------- 约束 ----------
  consList(cons, ctx, tok) {
    for (const c of cons || []) this.constraint(c, ctx, tok);
  }

  constraint(c, ctx, tok) {
    if (c.kind === 'eq') return this.eq(c, ctx);
    if (c.kind === 'angle') return this.angleCons(c, ctx);
    if (c.kind === 'parallel' || c.kind === 'perpendicular') {
      const A = this.pair(c.a);
      const B = this.pair(c.b);
      this.scene.constraints.push({ kind: c.kind === 'parallel' ? 'para' : 'perp', a: A, b: B, tok: c.tok || tok });
      return;
    }
    if (c.kind === 'horizontal' || c.kind === 'vertical') {
      const A = this.pair(c.a);
      this.scene.hasOrientation = true;
      this.scene.constraints.push({ kind: c.kind, a: A, tok: c.tok || tok });
      return;
    }
    if (c.kind === 'on') {
      throw new EzError('E2001', 'on 约束只能用于 point 构造', c.tok?.line, c.tok?.col);
    }
    throw new EzError('E2001', '未知约束', c.tok?.line, c.tok?.col);
  }

  pair(ref) {
    if (ref.kind === 'pair' && ref.names.length === 2) return ref.names;
    if (ref.kind === 'carrier') return [ref.a, ref.b];
    if (ref.kind === 'name') {
      const node = this.scene.nodes.find((n) => n.name === ref.name && n.type === 'segment');
      if (node) return [node.a, node.b];
      throw new EzError('E3101', `"${ref.name}" 不是可度量的线段`, 1, 1);
    }
    throw new EzError('E3101', '该引用不能作为线段使用', 1, 1);
  }

  eq(c, ctx) {
    const lhs = c.lhs;
    const vals = c.rhs;

    // circle: r = 数值
    if (lhs.kind === 'name' && ctx && ctx.kind === 'circle' && (lhs.name === 'r')) {
      const v = evalConst(vals[0]);
      if (v === null) throw new EzError('E3101', '半径必须是数值', c.tok?.line, c.tok?.col);
      ctx.node.radius = v;
      return;
    }
    // point: x = , y =
    if (lhs.kind === 'name' && ctx && ctx.kind === 'point' && (lhs.name === 'x' || lhs.name === 'y')) {
      const v = evalConst(vals[0]);
      if (v === null) throw new EzError('E3101', '坐标必须是数值', c.tok?.line, c.tok?.col);
      this.scene.hasCoordConstraint = true;
      this.scene.constraints.push({
        kind: lhs.name === 'x' ? 'xEq' : 'yEq', p: ctx.name, value: v, tok: c.tok,
      });
      return;
    }
    if (lhs.kind === 'name' && (lhs.name === 'x' || lhs.name === 'y') && !ctx) {
      throw new EzError('E2001', 'x/y 约束只能出现在 point 后', c.tok?.line, c.tok?.col);
    }

    let prev = this.pair(lhs);
    for (const r of vals) {
      if (r.type === 'ref') {
        const next = this.pair(r.ref);
        this.scene.constraints.push({ kind: 'lenEq', a: prev, b: next, tok: c.tok });
        prev = next;
        continue;
      }
      const v = evalConst(r);
      if (v === null) throw new EzError('E3101', '等式右侧必须是数值或线段', c.tok?.line, c.tok?.col);
      this.scene.constraints.push({ kind: 'len', a: prev, value: v, tok: c.tok });
      prev = null;
    }
  }

  angleCons(c, ctx) {
    const names = c.ref.names;
    const value = rad(c.value);
    if (names.length === 1) {
      const v = names[0];
      const poly = this.scene.polygons.find((p) => p.vertices.includes(v));
      if (!poly) throw new EzError('E3201', `顶点 ${v} 不属于任何多边形`, c.tok?.line, c.tok?.col);
      const i = poly.vertices.indexOf(v);
      const n = poly.vertices.length;
      this.addAngleConstraint(poly.vertices[(i - 1 + n) % n], v, poly.vertices[(i + 1) % n], value);
      return;
    }
    if (names.length === 3) {
      this.addAngleConstraint(names[0], names[1], names[2], value);
      return;
    }
    throw new EzError('E2001', '角度引用需要 1 或 3 个顶点', c.tok?.line, c.tok?.col);
  }

  addAngleConstraint(p, v, q, value) {
    this.scene.constraints.push({ kind: 'angle', p, v, q, value, tok: null });
  }

  addAngleEq(p1, v1, q1, p2, v2, q2) {
    this.scene.constraints.push({ kind: 'angleEq', p1, v1, q1, p2, v2, q2, tok: null });
  }

  addLenEq(a, b, c, d) {
    this.scene.constraints.push({ kind: 'lenEq', a: [a, b], b: [c, d], tok: null });
  }

  addPara(a, b, c, d) {
    this.scene.constraints.push({ kind: 'para', a: [a, b], b: [c, d], tok: null });
  }
}

// ---------- 常量求值 ----------
function evalConst(ast) {
  if (!ast) return null;
  if (ast.type === 'num') return ast.value;
  if (ast.type === 'angle_lit') return rad(ast);
  if (ast.type === 'neg') {
    const v = evalConst(ast.a);
    return v === null ? null : -v;
  }
  if (ast.type === 'bin') {
    const a = evalConst(ast.a);
    const b = evalConst(ast.b);
    if (a === null || b === null) return null;
    if (ast.op === '+') return a + b;
    if (ast.op === '-') return a - b;
    if (ast.op === '*') return a * b;
    if (ast.op === '/') return b === 0 ? null : a / b;
  }
  return null;
}

// ---------- 表达式编译 ----------
export function compileExpr(ast, scene) {
  switch (ast.type) {
    case 'num': return () => ast.value;
    case 'angle_lit': return () => rad(ast);
    case 'color': return () => ast.value;
    case 'str': return () => ast.value;
    case 'neg': {
      const f = compileExpr(ast.a, scene);
      return (env) => -numOf(f(env), ast);
    }
    case 'bin': {
      const a = compileExpr(ast.a, scene);
      const b = compileExpr(ast.b, scene);
      return (env) => {
        const x = numOf(a(env), ast);
        const y = numOf(b(env), ast);
        if (ast.op === '+') return x + y;
        if (ast.op === '-') return x - y;
        if (ast.op === '*') return x * y;
        if (ast.op === '/') {
          if (Math.abs(y) < 1e-12) throw new EzError('E4301', '除数为零');
          return x / y;
        }
        throw new EzError('E2001', '未知运算符');
      };
    }
    case 'ref': {
      const ref = ast.ref;
      return (env) => resolveRef(env, ref);
    }
    case 'meet': {
      const a = compileExpr(ast.a, scene);
      const b = compileExpr(ast.b, scene);
      return (env) => G.intersect(asShape(a(env)), asShape(b(env)));
    }
    case 'call': return compileCall(ast, scene);
    default:
      throw new EzError('E2001', `不支持的表达式 ${ast.type}`);
  }
}

function numOf(v, ast) {
  if (typeof v === 'number') return v;
  throw new EzError('E3101', '此处需要标量', ast?.tok?.line, ast?.tok?.col);
}

function asShape(v) {
  if (v && typeof v === 'object' && v.kind) return v;
  throw new EzError('E3101', '此处需要几何对象');
}

function compileCall(ast, scene) {
  const name = ast.name;
  const args = ast.args;

  if (name === 'mid') {
    if (args.length === 1) {
      const f = compileExpr(args[0], scene);
      return (env) => {
        const s = asShape(f(env));
        if (s.kind === 'segment') return G.mid(s.a, s.b);
        throw new EzError('E3101', 'mid 参数应为线段');
      };
    }
    const a = compileExpr(args[0], scene);
    const b = compileExpr(args[1], scene);
    return (env) => G.mid(requirePointValue(a(env), args[0]), requirePointValue(b(env), args[1]));
  }

  if (name === 'foot') {
    const arg = args[0];
    if (!arg || arg.type !== 'proj') throw new EzError('E3101', 'foot 需要 foot(P->对象) 形式');
    const target = compileExpr(arg.target, scene);
    return (env) => {
      const p = requirePoint(env, arg.point);
      const s = asShape(target(env));
      if (s.kind === 'circle') {
        const d = G.unit(G.sub(p, s.c));
        return G.add(s.c, G.mul(d, s.r));
      }
      const car = G.asCarrier(s);
      if (!car) throw new EzError('E3101', 'foot 的目标应为线或圆');
      const d = G.unit(car.d);
      const t = G.dot(G.sub(p, car.p), d);
      return G.add(car.p, G.mul(d, t));
    };
  }

  if (name === 'bisect') {
    const arg = args[0];
    const pointName = arg && (arg.type === 'in' ? arg.point : arg.type === 'ref' ? arg.ref.name : null);
    const polyName = arg && arg.type === 'in' ? arg.poly : null;
    if (!pointName) throw new EzError('E3101', 'bisect 需要顶点');
    return (env) => {
      let polys = scene ? scene.polygons : [];
      if (polyName) polys = polys.filter((p) => p.name === polyName);
      const hits = polys.filter((p) => p.vertices.includes(pointName));
      if (hits.length === 0) throw new EzError('E3201', `顶点 ${pointName} 不属于任何多边形`);
      if (hits.length > 1) throw new EzError('E3201', `顶点 ${pointName} 的归属有歧义，请写 bisect(${pointName} in XXX)`);
      const poly = hits[0];
      const vs = poly.vertices;
      const i = vs.indexOf(pointName);
      const n = vs.length;
      const a = requirePoint(env, vs[(i - 1 + n) % n]);
      const v = requirePoint(env, pointName);
      const c = requirePoint(env, vs[(i + 1) % n]);
      const d = G.add(G.unit(G.sub(a, v)), G.unit(G.sub(c, v)));
      const dir = G.unit(d);
      return { kind: 'ray', p: v, d: dir };
    };
  }

  if (name === 'perp_bisector') {
    const f = compileExpr(args[0], scene);
    return (env) => {
      const s = asShape(f(env));
      if (s.kind !== 'segment') throw new EzError('E3101', 'perp_bisector 需要线段');
      const m = G.mid(s.a, s.b);
      const d = G.unit(G.sub(s.b, s.a));
      return { kind: 'line', p: m, d: { x: -d.y, y: d.x } };
    };
  }

  if (name === 'meet' && args.length === 2) {
    const a = compileExpr(args[0], scene);
    const b = compileExpr(args[1], scene);
    return (env) => G.intersect(asShape(a(env)), asShape(b(env)));
  }

  if (name === 'tangent_at') {
    const P = args[0];
    const C = compileExpr(args[1], scene);
    return (env) => {
      const p = requirePoint(env, P.ref ? P.ref.name : P.name);
      const c = asShape(C(env));
      const d = G.unit(G.sub(c.c, p));
      return { kind: 'line', p, d: { x: -d.y, y: d.x } };
    };
  }

  if (name === 'parallel' || name === 'perpendicular') {
    const P = args[0];
    const L = compileExpr(args[1], scene);
    return (env) => {
      const p = requirePoint(env, P.ref ? P.ref.name : P.name);
      const s = asShape(L(env));
      const car = G.asCarrier(s);
      if (!car) throw new EzError('E3101', `${name} 需要一条线`);
      const d = G.unit(car.d);
      return name === 'parallel'
        ? { kind: 'line', p, d }
        : { kind: 'line', p, d: { x: -d.y, y: d.x } };
    };
  }

  if (['centroid', 'incenter', 'circumcenter', 'orthocenter'].includes(name)) {
    const f = compileExpr(args[0], scene);
    return (env) => {
      const s = asShape(f(env));
      const pts = s.kind === 'polygon' ? s.pts : s.kind === 'segment' ? [s.a, s.b] : null;
      if (!pts || pts.length < 3) throw new EzError('E3101', `${name} 需要多边形`);
      if (name === 'centroid') return G.centroid(pts);
      if (name === 'incenter') return G.incenter(pts[0], pts[1], pts[2]);
      if (name === 'circumcenter') return G.circumcenter(pts[0], pts[1], pts[2]);
      return G.orthocenter(pts[0], pts[1], pts[2]);
    };
  }

  if (name === 'ratio') {
    const A = args[0];
    const B = args[1];
    const T = compileExpr(args[2], scene);
    return (env) => {
      const a = requirePoint(env, A.ref ? A.ref.name : A.name);
      const b = requirePoint(env, B.ref ? B.ref.name : B.name);
      const t = numOf(T(env));
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    };
  }

  throw new EzError('E3003', `未知函数 ${name}()`);
}

function requirePointValue(v, ast) {
  if (v && typeof v === 'object') {
    if (typeof v.x === 'number' && typeof v.y === 'number') return v;
    if (v.kind === 'point' && v.p) return v.p;
  }
  throw new EzError('E3101', '此处需要点', ast?.tok?.line, ast?.tok?.col);
}

function requirePoint(env, name) {
  const p = env.pts.get(name);
  if (!p) throw new EzError('E3003', `引用未定义的点 "${name}"`);
  return p;
}

export function resolveRef(env, ref) {
  if (ref.kind === 'carrier') {
    const a = requirePoint(env, ref.a);
    const b = requirePoint(env, ref.b);
    const d = G.unit(G.sub(b, a));
    if (ref.carrier === 'line') return { kind: 'line', p: a, d };
    if (ref.carrier === 'ray') return { kind: 'ray', p: a, d };
    return { kind: 'segment', a, b };
  }
  if (ref.kind === 'pair') {
    const names = ref.names;
    if (names.length === 2) {
      const key = names.join('');
      if (env.objs.has(key)) return env.objs.get(key);
      return { kind: 'segment', a: requirePoint(env, names[0]), b: requirePoint(env, names[1]) };
    }
    return { kind: 'polygon', pts: names.map((n) => requirePoint(env, n)) };
  }
  if (env.objs.has(ref.name)) return env.objs.get(ref.name);
  if (env.pts.has(ref.name)) return { kind: 'point', p: env.pts.get(ref.name) };
  throw new EzError('E3003', `引用未定义的名字 "${ref.name}"`);
}

function pointByName(env, name) {
  return requirePoint(env, name);
}

// ---------- 变换 ----------
function applyTransformPoint(st, p, env) {
  if (st.kind === 'rotate') {
    const o = centerOf(env, st.about);
    let ang = rad(st.angle);
    if (st.spin === 'clock_w') ang = -ang;
    return G.rotate(p, o, ang);
  }
  if (st.kind === 'reflect') {
    const s = resolveRef(env, st.across);
    if (s.kind === 'circle') throw new EzError('E3101', 'reflect 需要一条线');
    const car = G.asCarrier(s);
    const b = G.add(car.p, car.d);
    return G.reflect(p, car.p, b);
  }
  if (st.kind === 'translate') return { x: p.x + st.vector.x, y: p.y + st.vector.y };
  if (st.kind === 'scale') {
    const o = centerOf(env, st.about);
    const k = evalConst(st.factor);
    if (k === null) throw new EzError('E3101', 'scale 系数必须是数值');
    return { x: o.x + (p.x - o.x) * k, y: o.y + (p.y - o.y) * k };
  }
  throw new EzError('E2001', '未知变换');
}

function centerOf(env, ref) {
  const s = resolveRef(env, ref);
  if (s.kind !== 'point') throw new EzError('E3101', '变换中心必须是点');
  return s.p;
}

// ---------- 求值 ----------
export function evaluate(scene, x, strict = false) {
  const env = { pts: new Map(), objs: new Map(), bad: false };
  for (const node of scene.nodes) {
    try {
      switch (node.type) {
        case 'base':
          env.pts.set(node.name, { x: x[node.idx * 2], y: x[node.idx * 2 + 1] });
          break;
        case 'polygon':
          env.objs.set(node.name, {
            kind: 'polygon',
            name: node.name,
            pts: node.vertices.map((v) => requirePoint(env, v)),
          });
          break;
        case 'segment':
          env.objs.set(node.name, {
            kind: 'segment',
            a: requirePoint(env, node.a),
            b: requirePoint(env, node.b),
          });
          break;
        case 'circle': {
          const c = requirePoint(env, node.center);
          const r = node.radius !== null ? node.radius : G.dist(c, requirePoint(env, node.through));
          env.objs.set(node.name, { kind: 'circle', c, r });
          break;
        }
        case 'arc': {
          const c = requirePoint(env, node.center);
          env.objs.set(node.name, {
            kind: 'arc',
            c,
            r: G.dist(c, requirePoint(env, node.from)),
            from: requirePoint(env, node.from),
            to: requirePoint(env, node.to),
          });
          break;
        }
        case 'derived': {
          const v = node.compute(env);
          if (v && typeof v === 'object' && typeof v.x === 'number') env.pts.set(node.name, v);
          else env.objs.set(node.name, v);
          break;
        }
        default:
          break;
      }
    } catch (err) {
      if (!(err instanceof EzError)) throw err;
      if (strict) throw err;
      env.bad = true;
    }
  }
  return env;
}

// ---------- 残差 ----------
// 直角标记的候选端点：多边形在 v 处的两条边 + 以 v 为端的已绘制线段（SPEC §9）
// 返回 v 处的端点名字与其中互成直角的点对；渲染取唯一的那一对，编译期对多对报 E3201。
export function rightAngleOptions(env, scene, v) {
  const raw = [];
  for (const poly of scene.polygons) {
    const vs = poly.vertices;
    const i = vs.indexOf(v);
    if (i >= 0) raw.push(vs[(i - 1 + vs.length) % vs.length], vs[(i + 1) % vs.length]);
  }
  for (const s of scene.drawSegments) {
    if (s.a === v) raw.push(s.b);
    if (s.b === v) raw.push(s.a);
  }
  const names = [];
  for (const n of raw) if (n && n !== v && !names.includes(n)) names.push(n);

  const o = env.pts.get(v);
  const rights = [];
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const a = env.pts.get(names[i]);
      const b = env.pts.get(names[j]);
      if (!o || !a || !b) continue;
      const u = G.sub(a, o);
      const w = G.sub(b, o);
      const nu = Math.hypot(u.x, u.y);
      const nw = Math.hypot(w.x, w.y);
      if (nu < 1e-12 || nw < 1e-12) continue;
      if (Math.abs((u.x * w.x + u.y * w.y) / (nu * nw)) < 1e-6) rights.push([names[i], names[j]]);
    }
  }
  return { names, rights };
}

export function residuals(scene, x) {
  const env = evaluate(scene, x);
  const out = [];
  for (const c of scene.constraints) {
    try {
      out.push(residualOf(c, env));
    } catch (err) {
      if (!(err instanceof EzError)) throw err;
      out.push(1e3);
    }
  }
  return out;
}

function residualOf(c, env) {
  switch (c.kind) {
    case 'len': {
      const [a, b] = c.a;
      return G.dist(requirePoint(env, a), requirePoint(env, b)) - c.value;
    }
    case 'lenEq': {
      const [a, b] = c.a;
      const [d, e] = c.b;
      return G.dist(requirePoint(env, a), requirePoint(env, b))
        - G.dist(requirePoint(env, d), requirePoint(env, e));
    }
    case 'angle': {
      return G.angleAt(
        requirePoint(env, c.p), requirePoint(env, c.v), requirePoint(env, c.q),
      ) - c.value;
    }
    case 'angleEq': {
      const a1 = G.angleAt(requirePoint(env, c.p1), requirePoint(env, c.v1), requirePoint(env, c.q1));
      const a2 = G.angleAt(requirePoint(env, c.p2), requirePoint(env, c.v2), requirePoint(env, c.q2));
      return a1 - a2;
    }
    case 'perp': {
      const u = G.unit(G.sub(pointByName(env, c.a[1]), pointByName(env, c.a[0])));
      const v = G.unit(G.sub(pointByName(env, c.b[1]), pointByName(env, c.b[0])));
      return G.dot(u, v);
    }
    case 'para': {
      const u = G.unit(G.sub(pointByName(env, c.a[1]), pointByName(env, c.a[0])));
      const v = G.unit(G.sub(pointByName(env, c.b[1]), pointByName(env, c.b[0])));
      return G.cross(u, v);
    }
    case 'horizontal': {
      const a = pointByName(env, c.a[0]);
      const b = pointByName(env, c.a[1]);
      const d = G.dist(a, b);
      return d < 1e-9 ? 1e3 : (b.y - a.y) / d;
    }
    case 'vertical': {
      const a = pointByName(env, c.a[0]);
      const b = pointByName(env, c.a[1]);
      const d = G.dist(a, b);
      return d < 1e-9 ? 1e3 : (b.x - a.x) / d;
    }
    case 'xEq': return pointByName(env, c.p).x - c.value;
    case 'yEq': return pointByName(env, c.p).y - c.value;
    case 'on': {
      const p = pointByName(env, c.p);
      let shape;
      if (c.ref) shape = resolveRef(env, c.ref);
      else shape = c.shapeFn(env);
      return G.distToShape(p, asShape(shape));
    }
    default:
      throw new EzError('E2001', '未知约束类型');
  }
}

export function initialVector(scene) {
  const n = scene.basePoints.length;
  const x = new Float64Array(n * 2);
  for (const bp of scene.basePoints) {
    x[bp.idx * 2] = bp.seed.x;
    x[bp.idx * 2 + 1] = bp.seed.y;
  }
  return x;
}

export function baseIndexOf(scene, name) {
  const bp = scene.basePoints.find((p) => p.name === name);
  return bp ? bp.idx : -1;
}

// 原地变换：在解向量上依次施加
export function applyInPlaceTransforms(scene, x) {
  if (!scene.transforms.length) return x;
  let cur = x;
  for (const st of scene.transforms) {
    const env = evaluate(scene, cur);
    const params = transformParams(st, env);
    for (const name of st.names) {
      const idx = baseIndexOf(scene, name);
      if (idx < 0) continue;
      const p = { x: cur[idx * 2], y: cur[idx * 2 + 1] };
      const q = applyToPoint(params, p);
      cur = Float64Array.from(cur);
      cur[idx * 2] = q.x;
      cur[idx * 2 + 1] = q.y;
    }
  }
  return cur;
}

function transformParams(st, env) {
  if (st.kind === 'rotate' || st.kind === 'scale') {
    const o = centerOf(env, st.about);
    let k = null;
    if (st.kind === 'scale') k = evalConst(st.factor);
    let ang = 0;
    if (st.kind === 'rotate') {
      ang = rad(st.angle);
      if (st.spin === 'clock_w') ang = -ang;
    }
    return { kind: st.kind, o, ang, k };
  }
  if (st.kind === 'reflect') {
    const s = resolveRef(env, st.across);
    const car = G.asCarrier(s);
    return { kind: 'reflect', a: car.p, b: G.add(car.p, car.d) };
  }
  return { kind: 'translate', v: st.vector };
}

function applyToPoint(params, p) {
  if (params.kind === 'rotate') return G.rotate(p, params.o, params.ang);
  if (params.kind === 'reflect') return G.reflect(p, params.a, params.b);
  if (params.kind === 'translate') return { x: p.x + params.v.x, y: p.y + params.v.y };
  if (params.kind === 'scale') {
    const k = params.k || 1;
    return { x: params.o.x + (p.x - params.o.x) * k, y: params.o.y + (p.y - params.o.y) * k };
  }
  return p;
}

// 姿态归一：无朝向约束且无原地变换时，令首个多边形的首边水平（SPEC §7.4）
export function normalizePose(scene, x) {
  if (scene.hasOrientation || scene.hasCoordConstraint || scene.transforms.length) return x;
  const poly = scene.polygons[0];
  if (!poly) return x;
  const env = evaluate(scene, x);
  const a = env.pts.get(poly.vertices[0]);
  const b = env.pts.get(poly.vertices[1]);
  if (!a || !b) return x;
  const theta = Math.atan2(b.y - a.y, b.x - a.x);
  if (!Number.isFinite(theta) || Math.abs(theta) < 1e-12) return x;
  const out = Float64Array.from(x);
  for (const bp of scene.basePoints) {
    const p = { x: out[bp.idx * 2], y: out[bp.idx * 2 + 1] };
    const q = G.rotate(p, a, -theta);
    out[bp.idx * 2] = q.x;
    out[bp.idx * 2 + 1] = q.y;
  }
  return out;
}
