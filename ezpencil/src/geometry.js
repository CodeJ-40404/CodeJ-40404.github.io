// 平面几何基础运算。所有几何错误按 SPEC §11.2 抛出代码。
import { EzError } from './errors.js';

export const EPS = 1e-9;

export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
export const mul = (a, k) => ({ x: a.x * k, y: a.y * k });
export const dot = (a, b) => a.x * b.x + a.y * b.y;
export const cross = (a, b) => a.x * b.y - a.y * b.x;
export const len = (a) => Math.hypot(a.x, a.y);
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export function unit(a) {
  const l = len(a);
  if (l < EPS) throw new EzError('E4301', '零长度向量导致方向未定义');
  return { x: a.x / l, y: a.y / l };
}

export function rotate(p, o, ang) {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const v = sub(p, o);
  return { x: o.x + v.x * c - v.y * s, y: o.y + v.x * s + v.y * c };
}

export function reflect(p, a, b) {
  const d = unit(sub(b, a));
  const v = sub(p, a);
  const t = dot(v, d);
  const foot = add(a, mul(d, t));
  return { x: 2 * foot.x - p.x, y: 2 * foot.y - p.y };
}

// 有界性：线段 t∈[0,1]，射线 t≥0（单位方向），直线 t∈R
export function asCarrier(shape) {
  if (shape.kind === 'line') return { p: shape.p, d: shape.d, t0: -Infinity, t1: Infinity };
  if (shape.kind === 'ray') return { p: shape.p, d: shape.d, t0: 0, t1: Infinity };
  if (shape.kind === 'segment') {
    const d = sub(shape.b, shape.a);
    return { p: shape.a, d, t0: 0, t1: 1 };
  }
  return null;
}

const inRange = (t, t0, t1) => t >= t0 - 1e-7 && t <= t1 + 1e-7;

export function intersectLineLine(A, B) {
  const den = cross(A.d, B.d);
  if (Math.abs(den) < 1e-12) {
    throw new EzError('E4202', '两直线平行（或重合），交点位于无穷远');
  }
  const w = sub(B.p, A.p);
  const t = cross(w, B.d) / den;
  const u = cross(w, A.d) / den;
  if (!inRange(t, A.t0, A.t1) || !inRange(u, B.t0, B.t1)) {
    throw new EzError('E4201', '交点落在有界对象之外（线段/射线不延伸）');
  }
  return add(A.p, mul(A.d, t));
}

export function intersectLineCircle(A, c) {
  const v = sub(A.p, c.c);
  const a = dot(A.d, A.d);
  const b = 2 * dot(v, A.d);
  const cc = dot(v, v) - c.r * c.r;
  const disc = b * b - 4 * a * cc;
  if (disc < -1e-9) throw new EzError('E4201', '直线与圆不相交');
  const sd = Math.sqrt(Math.max(0, disc));
  const ts = [(-b - sd) / (2 * a), (-b + sd) / (2 * a)].filter((t) => inRange(t, A.t0, A.t1));
  if (!ts.length) throw new EzError('E4201', '交点落在有界对象之外（线段/射线不延伸）');
  ts.sort((x, y) => x - y);
  return add(A.p, mul(A.d, ts[0]));
}

export function intersectCircleCircle(c1, c2) {
  const d = dist(c1.c, c2.c);
  if (d < 1e-12) throw new EzError('E4202', '同心圆无唯一交点');
  if (d > c1.r + c2.r + 1e-9) throw new EzError('E4201', '两圆相离，无交点');
  if (d < Math.abs(c1.r - c2.r) - 1e-9) throw new EzError('E4201', '两圆内含，无交点');
  const a = (c1.r * c1.r - c2.r * c2.r + d * d) / (2 * d);
  const h2 = c1.r * c1.r - a * a;
  const h = Math.sqrt(Math.max(0, h2));
  const u = unit(sub(c2.c, c1.c));
  const base = add(c1.c, mul(u, a));
  const n = { x: -u.y, y: u.x };
  const p1 = add(base, mul(n, h));
  const p2 = sub(base, mul(n, h));
  // 规范化分支：取 y 较大者；相等时取 x 较大者（SPEC §7.3 确定性）
  const pick = p1.y > p2.y + 1e-12 || (Math.abs(p1.y - p2.y) <= 1e-12 && p1.x > p2.x) ? p1 : p2;
  return pick;
}

export function intersect(A, B) {
  const ca = asCarrier(A);
  const cb = asCarrier(B);
  if (ca && cb) return intersectLineLine(ca, cb);
  if (ca && B.kind === 'circle') return intersectLineCircle(ca, B);
  if (cb && A.kind === 'circle') return intersectLineCircle(cb, A);
  if (A.kind === 'circle' && B.kind === 'circle') return intersectCircleCircle(A, B);
  throw new EzError('E3101', '不支持求交的对象类型');
}

export function projection(p, a, b) {
  const d = unit(sub(b, a));
  const t = dot(sub(p, a), d);
  return add(a, mul(d, t));
}

export function circumcenter(a, b, c) {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-9) throw new EzError('E4301', '三点共线，外接圆不存在');
  const ax = a.x * a.x + a.y * a.y;
  const bx = b.x * b.x + b.y * b.y;
  const cx = c.x * c.x + c.y * c.y;
  return {
    x: (ax * (b.y - c.y) + bx * (c.y - a.y) + cx * (a.y - b.y)) / d,
    y: (ax * (c.x - b.x) + bx * (a.x - c.x) + cx * (b.x - a.x)) / d,
  };
}

export function incenter(a, b, c) {
  const la = dist(b, c);
  const lb = dist(a, c);
  const lc = dist(a, b);
  const s = la + lb + lc;
  if (s < 1e-9) throw new EzError('E4301', '退化三角形，内心不存在');
  return { x: (a.x * la + b.x * lb + c.x * lc) / s, y: (a.y * la + b.y * lb + c.y * lc) / s };
}

export function orthocenter(a, b, c) {
  const o = circumcenter(a, b, c);
  return { x: a.x + b.x + c.x - 2 * o.x, y: a.y + b.y + c.y - 2 * o.y };
}

export function centroid(pts) {
  const s = pts.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
  return { x: s.x / pts.length, y: s.y / pts.length };
}

// 顶点 V 处、两边指向 P、Q 的角度（有符号，弧度）
export function angleAt(P, V, Q) {
  const u = sub(P, V);
  const v = sub(Q, V);
  const lu = len(u);
  const lv = len(v);
  if (lu < 1e-9 || lv < 1e-9) throw new EzError('E4301', '顶点与邻点重合');
  const c = Math.max(-1, Math.min(1, dot(u, v) / (lu * lv)));
  return Math.acos(c);
}

export function signedAngle(P, V, Q) {
  const u = sub(P, V);
  const v = sub(Q, V);
  return Math.atan2(cross(u, v), dot(u, v));
}

export function normalizeAngle(a) {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x < -Math.PI) x += 2 * Math.PI;
  return x;
}

export function distToShape(p, shape) {
  if (shape.kind === 'circle') return Math.abs(dist(p, shape.c) - shape.r);
  const car = asCarrier(shape);
  if (!car) throw new EzError('E3101', '该对象不支持点到线距离');
  const d = unit(car.d);
  const t = dot(sub(p, car.p), d);
  const clamped = Math.max(car.t0 === -Infinity ? t : car.t0, Math.min(car.t1 === Infinity ? t : car.t1, t));
  const foot = add(car.p, mul(d, clamped));
  return dist(p, foot);
}

// 直线与矩形（屏幕坐标）裁剪
export function clipSegmentToRect(p, q, w, h) {
  let t0 = 0;
  let t1 = 1;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const checks = [
    [-dx, p.x],
    [dx, w - p.x],
    [-dy, p.y],
    [dy, h - p.y],
  ];
  for (const [pk, qk] of checks) {
    if (Math.abs(pk) < 1e-12) {
      if (qk < 0) return null;
      continue;
    }
    const r = qk / pk;
    if (pk < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  return [
    { x: p.x + t0 * dx, y: p.y + t0 * dy },
    { x: p.x + t1 * dx, y: p.y + t1 * dy },
  ];
}
