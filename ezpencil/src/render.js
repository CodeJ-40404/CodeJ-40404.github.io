// SVG 渲染：SPEC §9 标注 + §10 样式/视图 + §10.3 渲染默认值。
import * as G from './geometry.js';
import { rightAngleOptions } from './model.js';

const NAMED = {
  black: '#1a1a1a', white: '#ffffff', red: '#e03131', orange: '#f08c00', yellow: '#f2c94c',
  green: '#2f9e44', cyan: '#0ca678', blue: '#1971c2', purple: '#7048e8', brown: '#8d6e63',
  gray: '#868e96', lightblue: '#a5d8ff', lightgray: '#dee2e6',
};

const DASH = {
  solid: null,
  dashed: '7 4',
  dotted: '1.5 3',
  dashdot: '8 3 1.5 3',
};

const segKey = (a, b) => [a, b].sort().join('');

function keyOf(ref) {
  if (!ref) return null;
  if (ref.kind === 'name') return ref.name;
  if (ref.kind === 'pair') return ref.names.length === 2 ? segKey(ref.names[0], ref.names[1]) : ref.names.join('');
  if (ref.kind === 'carrier') return `${ref.carrier}:${ref.a}${ref.b}`;
  return null;
}

function resolveColor(v, fallback = '#1a1a1a') {
  if (v == null) return fallback;
  if (Array.isArray(v)) return `rgb(${v[0]},${v[1]},${v[2]})`;
  if (typeof v === 'object' && v.rgba) {
    const [r, g, b, a] = v.rgba;
    return `rgba(${r},${g},${b},${a})`;
  }
  if (typeof v === 'string' && v.startsWith('#')) return v;
  return NAMED[v] || fallback;
}

function buildStyleIndex(scene) {
  const idx = new Map();
  for (const st of scene.styles) {
    const key = keyOf(st.target);
    if (!key) continue;
    const cur = idx.get(key) || {};
    for (const p of st.props) cur[p.name] = p.value;
    idx.set(key, cur);
  }
  return idx;
}

function styleFor(idx, key) {
  const s = idx.get(key) || {};
  return {
    color: resolveColor(s.color),
    width: s.width ?? 1.2,
    dash: s.dash ?? 'solid',
    opacity: s.opacity ?? 1,
    fill: s.fill != null ? resolveColor(s.fill, 'none') : null,
    hidden: s.hidden === true,
    pointSize: s.point_size ?? 3.5,
  };
}

export function renderSvg(result, opts = {}) {
  const { scene, env } = result;
  const W = opts.width ?? 800;
  const H = opts.height ?? 600;
  const sidx = buildStyleIndex(scene);

  const items = collect(scene, env);
  const bbox = boundsOf(items, env);
  const view = makeView(scene.view, bbox, W, H);
  const P = (p) => ({ x: view.ox + view.sx * p.x, y: view.oy - view.sy * p.y });

  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`);
  out.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>`);

  if (scene.view.grid) out.push(gridSvg(view, W, H));
  if (scene.view.axes) out.push(axesSvg(view, W, H));

  // 1) 多边形填充
  for (const it of items) {
    if (it.type !== 'fill') continue;
    const st = styleFor(sidx, it.key);
    if (st.hidden || !st.fill) continue;
    const d = it.pts.map((p, i) => `${i ? 'L' : 'M'}${f(P(p).x)},${f(P(p).y)}`).join(' ') + ' Z';
    out.push(`<path d="${d}" fill="${st.fill}" fill-opacity="${st.opacity}" stroke="none"/>`);
  }

  // 2) 曲线（圆 / 弧 / 线段 / 直线 / 射线）
  for (const it of items) {
    const st = styleFor(sidx, it.key);
    if (st.hidden) continue;
    const dash = DASH[st.dash] ? ` stroke-dasharray="${DASH[st.dash]}"` : '';
    const common = `stroke="${st.color}" stroke-width="${st.width}" stroke-opacity="${st.opacity}" stroke-linecap="round"${dash}`;

    if (it.type === 'segment') {
      const a = P(it.a);
      const b = P(it.b);
      out.push(`<line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" ${common}/>`);
    } else if (it.type === 'circle') {
      const c = P(it.c);
      out.push(`<circle cx="${f(c.x)}" cy="${f(c.y)}" r="${f(it.r * view.sx)}" fill="none" ${common}/>`);
    } else if (it.type === 'arc') {
      out.push(arcSvg(it, P, view, common));
    } else if (it.type === 'line' || it.type === 'ray') {
      const seg = clipInfinite(it, P, view, W, H);
      if (seg) {
        out.push(`<line x1="${f(seg[0].x)}" y1="${f(seg[0].y)}" x2="${f(seg[1].x)}" y2="${f(seg[1].y)}" ${common}/>`);
      }
    }
  }

  // 3) 点
  for (const [name, p] of env.pts) {
    const st = styleFor(sidx, name);
    if (st.hidden) continue;
    const s = P(p);
    out.push(`<circle cx="${f(s.x)}" cy="${f(s.y)}" r="${f(st.pointSize / 2)}" fill="${st.color}" fill-opacity="${st.opacity}"/>`);
  }

  // 4) 标注
  out.push(renderMarks(scene, env, P, view, sidx));

  // 5) 标签
  out.push(renderLabels(scene, env, P, sidx));

  out.push('</svg>');
  return out.join('\n');
}

const f = (v) => (Math.round(v * 1000) / 1000).toString();

// ---------- 收集可绘制项 ----------
function collect(scene, env) {
  const items = [];
  const segSeen = new Map();

  const addSeg = (a, b, visible = true) => {
    if (!env.pts.has(a) || !env.pts.has(b)) return null;
    const key = segKey(a, b);
    if (segSeen.has(key)) return segSeen.get(key);
    const it = { type: 'segment', key, a: env.pts.get(a), b: env.pts.get(b), visible };
    segSeen.set(key, it);
    items.push(it);
    return it;
  };

  for (const poly of scene.polygons) {
    const pts = poly.vertices.map((v) => env.pts.get(v)).filter(Boolean);
    if (pts.length === poly.vertices.length) {
      items.push({ type: 'fill', key: poly.name, pts });
    }
    poly.vertices.forEach((v, i) => addSeg(v, poly.vertices[(i + 1) % poly.vertices.length]));
  }

  for (const s of scene.drawSegments) addSeg(s.a, s.b);

  for (const c of scene.circles) {
    const o = env.objs.get(c.name);
    if (o) items.push({ type: 'circle', key: c.name, c: o.c, r: o.r });
  }

  for (const node of scene.nodes) {
    if (node.type === 'arc') {
      const o = env.objs.get(node.name);
      if (o) items.push({ type: 'arc', key: node.name, ...o });
    }
    if (node.type === 'derived') {
      const o = env.objs.get(node.name);
      if (!o || !o.kind) continue;
      if (o.kind === 'line' || o.kind === 'ray') {
        items.push({ type: o.kind, key: node.name, p: o.p, d: o.d });
      } else if (o.kind === 'circle') {
        items.push({ type: 'circle', key: node.name, c: o.c, r: o.r });
      }
    }
  }

  // 可见引用：样式与标注引用到的线段需要实体化（SPEC §4.3）
  for (const st of scene.styles) {
    if (st.target.kind === 'pair' && st.target.names.length === 2) {
      addSeg(st.target.names[0], st.target.names[1]);
    }
  }
  for (const mk of scene.marks) {
    const refs = [];
    if (mk.mark === 'right_angle' && mk.between) refs.push(...mk.between);
    if (mk.mark === 'equal' || mk.mark === 'length') {
      for (const it of mk.items) if (it.ref) refs.push(it.ref);
    }
    if (mk.mark === 'midpoint') refs.push(mk.of);
    for (const r of refs) {
      if (r && r.kind === 'pair' && r.names.length === 2) addSeg(r.names[0], r.names[1]);
    }
  }

  return items;
}

function boundsOf(items, env) {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  const add = (p) => {
    x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y);
    x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y);
  };
  for (const it of items) {
    if (it.type === 'segment') { add(it.a); add(it.b); }
    else if (it.type === 'fill') it.pts.forEach(add);
    else if (it.type === 'circle') {
      add({ x: it.c.x - it.r, y: it.c.y - it.r });
      add({ x: it.c.x + it.r, y: it.c.y + it.r });
    } else if (it.type === 'arc') {
      add({ x: it.c.x - it.r, y: it.c.y - it.r });
      add({ x: it.c.x + it.r, y: it.c.y + it.r });
    }
  }
  for (const [, p] of env.pts) add(p);
  if (!Number.isFinite(x1)) return { x: 0, y: 0, w: 1, h: 1 };
  return { x: x1, y: y1, w: Math.max(x2 - x1, 1e-6), h: Math.max(y2 - y1, 1e-6) };
}

function makeView(view, bbox, W, H) {
  const pad = 0.08;
  if (view.mode === 'window' && view.window && view.window.x && view.window.y) {
    const [x1, x2] = view.window.x;
    const [y1, y2] = view.window.y;
    const sx = W / (x2 - x1);
    const sy = H / (y2 - y1);
    return { sx, sy, ox: -x1 * sx, oy: y2 * sy, W, H };
  }
  let s;
  if (view.mode === 'scale' && view.scale) {
    s = view.scale;
  } else {
    s = Math.min((W * (1 - 2 * pad)) / bbox.w, (H * (1 - 2 * pad)) / bbox.h);
  }
  const cx = bbox.x + bbox.w / 2;
  const cy = bbox.y + bbox.h / 2;
  return { sx: s, sy: s, ox: W / 2 - s * cx, oy: H / 2 + s * cy, W, H };
}

// ---------- 无限直线裁剪 ----------
function clipInfinite(it, P, view, W, H) {
  const scale = Math.max(view.sx, view.sy);
  const t = (W + H) / Math.max(scale, 1e-9);
  const t0 = it.type === 'ray' ? 0 : -t;
  const t1 = t;
  const a = P({ x: it.p.x + it.d.x * t0, y: it.p.y + it.d.y * t0 });
  const b = P({ x: it.p.x + it.d.x * t1, y: it.p.y + it.d.y * t1 });
  return G.clipSegmentToRect(a, b, W, H);
}

// ---------- 弧 ----------
function arcSvg(it, P, view, common) {
  const c = P(it.c);
  const r = it.r * view.sx;
  const a1 = screenAngle(P, it.c, it.from);
  const a2 = screenAngle(P, it.c, it.to);
  let delta = a2 - a1;
  while (delta <= -Math.PI) delta += 2 * Math.PI;
  while (delta > Math.PI) delta -= 2 * Math.PI;
  const sweep = delta > 0 ? 1 : 0;
  const end = { x: c.x + r * Math.cos(a1 + delta), y: c.y + r * Math.sin(a1 + delta) };
  return `<path d="M${f(c.x + r * Math.cos(a1))},${f(c.y + r * Math.sin(a1))} A${f(r)},${f(r)} 0 0 ${sweep} ${f(end.x)},${f(end.y)}" fill="none" ${common}/>`;
}

function screenAngle(P, c, p) {
  const s = P(p);
  const sc = P(c);
  return Math.atan2(s.y - sc.y, s.x - sc.x);
}

// ---------- 标注 ----------
function renderMarks(scene, env, P, view, sidx) {
  const parts = [];

  let group = 0;
  for (const mk of scene.marks) {
    if (mk.mark === 'right_angle') {
      const v = env.pts.get(mk.at);
      if (!v) continue;
      const ends = mk.between
        ? mk.between.map((r) => dirEnd(env, r, mk.at))
        : inferRightAngleEnds(env, scene, mk.at);
      if (!ends || ends.length !== 2 || !ends[0] || !ends[1]) continue;
      const sv = P(v);
      const u1 = unitScreen(P(v), P(ends[0]));
      const u2 = unitScreen(P(v), P(ends[1]));
      const m = 12;
      const p1 = { x: sv.x + u1.x * m, y: sv.y + u1.y * m };
      const p2 = { x: p1.x + u2.x * m, y: p1.y + u2.y * m };
      const p3 = { x: sv.x + u2.x * m, y: sv.y + u2.y * m };
      parts.push(`<path d="M${f(p1.x)},${f(p1.y)} L${f(p2.x)},${f(p2.y)} L${f(p3.x)},${f(p3.y)}" fill="none" stroke="#1a1a1a" stroke-width="1.2"/>`);
    } else if (mk.mark === 'equal') {
      let k = (group % 3) + 1;
      for (const it of mk.items) {
        if (it.ref && it.ref.kind === 'pair' && it.ref.names.length === 2) {
          const a = env.pts.get(it.ref.names[0]);
          const b = env.pts.get(it.ref.names[1]);
          if (a && b) parts.push(tickSvg(P(a), P(b), k));
        } else if (it.angleRef) {
          const av = angleVertices(env, scene, it.angleRef);
          if (av) parts.push(angleArcSvg(av, P, 18 + k * 4));
        }
      }
      group++;
    } else if (mk.mark === 'angle') {
      const av = angleVertices(env, scene, mk.ref);
      if (!av) continue;
      parts.push(angleArcSvg(av, P, 22));
      const val = mk.value ? mk.value.value : (G.angleAt(av[0], av[1], av[2]) * 180) / Math.PI;
      const mid = midDirection(P, av);
      const sv = P(av[1]);
      parts.push(textSvg(sv.x + mid.x * 34, sv.y + mid.y * 34, `${round(val)}°`, '#333', 13));
    } else if (mk.mark === 'length') {
      let textItem = null;
      for (const it of mk.items) {
        if (it.text) { textItem = it.text; continue; }
        if (it.angle) { textItem = String(it.angle.value); continue; }
        if (it.ref && it.ref.kind === 'pair' && it.ref.names.length === 2) {
          const a = env.pts.get(it.ref.names[0]);
          const b = env.pts.get(it.ref.names[1]);
          if (!a || !b) continue;
          const pa = P(a);
          const pb = P(b);
          const mid = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
          const n = unitScreen(pa, pb);
          const label = textItem ?? String(round(G.dist(a, b)));
          parts.push(textSvg(mid.x - n.y * 12, mid.y + n.x * 12, label, '#333', 13));
        }
      }
    } else if (mk.mark === 'midpoint') {
      const r = mk.of;
      if (r && r.kind === 'pair' && r.names.length === 2) {
        const a = env.pts.get(r.names[0]);
        const b = env.pts.get(r.names[1]);
        if (a && b) {
          const m = P(G.mid(a, b));
          parts.push(`<line x1="${f(m.x - 4)}" y1="${f(m.y + 5)}" x2="${f(m.x + 4)}" y2="${f(m.y - 5)}" stroke="#1a1a1a" stroke-width="1.2"/>`);
        }
      }
    }
  }
  return parts.join('\n');
}

function round(v) {
  return Math.round(v * 100) / 100;
}

function dirEnd(env, ref, vertex) {
  if (!ref) return null;
  if (ref.kind === 'pair' && ref.names.length === 2) {
    const [a, b] = ref.names;
    const other = a === vertex ? b : a;
    return env.pts.get(other) || null;
  }
  if (ref.kind === 'name') {
    const s = env.objs.get(ref.name);
    if (!s) return null;
    if (s.kind === 'line' || s.kind === 'ray') {
      const v = env.pts.get(vertex) || s.p;
      return { x: v.x + s.d.x, y: v.y + s.d.y };
    }
    if (s.kind === 'segment') {
      const v = env.pts.get(vertex);
      if (!v) return null;
      return G.dist(s.a, v) < G.dist(s.b, v) ? s.b : s.a;
    }
  }
  return null;
}

function inferRightAngleEnds(env, scene, v) {
  const { names, rights } = rightAngleOptions(env, scene, v);
  // 优先取 v 处唯一一对互成直角的边（如三角形内角 + 额外连线时的 AB/AC）
  const pick = rights.length === 1 ? rights[0] : names.length === 2 ? names : null;
  if (!pick) return null;
  return pick.map((n) => env.pts.get(n));
}

function angleVertices(env, scene, ref) {
  const names = ref.names;
  if (names.length === 3) {
    return [env.pts.get(names[0]), env.pts.get(names[1]), env.pts.get(names[2])];
  }
  if (names.length === 1) {
    const v = names[0];
    const poly = scene.polygons.find((p) => p.vertices.includes(v));
    if (!poly) return null;
    const vs = poly.vertices;
    const i = vs.indexOf(v);
    return [env.pts.get(vs[(i - 1 + vs.length) % vs.length]), env.pts.get(v), env.pts.get(vs[(i + 1) % vs.length])];
  }
  return null;
}

function angleArcSvg(av, P, r) {
  const [a, v, b] = av;
  const sv = P(v);
  const sa = P(a);
  const sb = P(b);
  const a1 = Math.atan2(sa.y - sv.y, sa.x - sv.x);
  const a2 = Math.atan2(sb.y - sv.y, sb.x - sv.x);
  let delta = a2 - a1;
  while (delta <= -Math.PI) delta += 2 * Math.PI;
  while (delta > Math.PI) delta -= 2 * Math.PI;
  const sweep = delta > 0 ? 1 : 0;
  const p1 = { x: sv.x + r * Math.cos(a1), y: sv.y + r * Math.sin(a1) };
  const p2 = { x: sv.x + r * Math.cos(a1 + delta), y: sv.y + r * Math.sin(a1 + delta) };
  return `<path d="M${f(p1.x)},${f(p1.y)} A${f(r)},${f(r)} 0 0 ${sweep} ${f(p2.x)},${f(p2.y)}" fill="none" stroke="#1a1a1a" stroke-width="1.2"/>`;
}

function midDirection(P, av) {
  const [a, v, b] = av;
  const sv = P(v);
  const u1 = unitScreen(sv, P(a));
  const u2 = unitScreen(sv, P(b));
  const m = { x: u1.x + u2.x, y: u1.y + u2.y };
  const l = Math.hypot(m.x, m.y);
  if (l < 1e-6) return { x: 0, y: -1 };
  return { x: m.x / l, y: m.y / l };
}

function tickSvg(a, b, count) {
  const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const u = unitScreen(a, b);
  const n = { x: -u.y, y: u.x };
  const out = [];
  for (let i = 0; i < count; i++) {
    const off = (i - (count - 1) / 2) * 4;
    const c = { x: m.x + u.x * off, y: m.y + u.y * off };
    out.push(`<line x1="${f(c.x - n.x * 4)}" y1="${f(c.y - n.y * 4)}" x2="${f(c.x + n.x * 4)}" y2="${f(c.y + n.y * 4)}" stroke="#1a1a1a" stroke-width="1.2"/>`);
  }
  return out.join('\n');
}

function unitScreen(a, b) {
  const d = { x: b.x - a.x, y: b.y - a.y };
  const l = Math.hypot(d.x, d.y) || 1;
  return { x: d.x / l, y: d.y / l };
}

// ---------- 标签 ----------
function renderLabels(scene, env, P, sidx) {
  const overrides = new Map();
  for (const mk of scene.marks) {
    if (mk.mark === 'label') overrides.set(mk.name, mk);
  }

  const globalC = G.centroid([...env.pts.values()]);
  const polyCenter = new Map();
  for (const poly of scene.polygons) {
    const c = G.centroid(poly.vertices.map((v) => env.pts.get(v)).filter(Boolean));
    for (const v of poly.vertices) polyCenter.set(v, c);
  }

  const parts = [];
  for (const [name, p] of env.pts) {
    const st = styleFor(sidx, name);
    if (st.hidden) continue;
    const ov = overrides.get(name);
    if (ov && ov.text === '') continue;
    const text = ov?.text ?? name;
    const sp = P(p);
    const c = polyCenter.get(name) || globalC;
    const sc = P(c);
    let dir = { x: sp.x - sc.x, y: sp.y - sc.y };
    const l = Math.hypot(dir.x, dir.y);
    dir = l < 1e-6 ? { x: 0, y: -1 } : { x: dir.x / l, y: dir.y / l };

    let anchor = 'middle';
    let offset = { x: 0, y: 0 };
    const at = ov?.at;
    if (at === 'top') { dir = { x: 0, y: -1 }; }
    else if (at === 'bottom') { dir = { x: 0, y: 1 }; }
    else if (at === 'left') { dir = { x: -1, y: 0 }; anchor = 'end'; }
    else if (at === 'right') { dir = { x: 1, y: 0 }; anchor = 'start'; }
    else if (at) {
      const ang = (Number(at) * Math.PI) / 180;
      dir = { x: Math.cos(ang), y: -Math.sin(ang) };
    }
    offset = { x: dir.x * 13, y: dir.y * 13 };
    if (anchor === 'middle') offset.y += 4;
    parts.push(textSvg(sp.x + offset.x, sp.y + offset.y, text, st.color, 15, anchor));
  }
  return parts.join('\n');
}

function textSvg(x, y, text, color, size = 14, anchor = 'middle') {
  return `<text x="${f(x)}" y="${f(y)}" font-family="'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif" font-size="${size}" fill="${color}" text-anchor="${anchor}">${esc(text)}</text>`;
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ---------- 网格 / 坐标轴 ----------
function gridSvg(view, W, H) {
  const step = niceStep(view);
  const parts = [];
  const x0 = Math.floor((0 - view.ox) / view.sx);
  const x1 = Math.ceil((W - view.ox) / view.sx);
  for (let i = x0; i <= x1; i += step) {
    const x = view.ox + view.sx * i;
    if (x < 0 || x > W) continue;
    parts.push(`<line x1="${f(x)}" y1="0" x2="${f(x)}" y2="${H}" stroke="#e9ecef" stroke-width="1"/>`);
  }
  const y0 = Math.floor((view.oy - H) / view.sy);
  const y1 = Math.ceil(view.oy / view.sy);
  for (let i = y0; i <= y1; i += step) {
    const y = view.oy - view.sy * i;
    if (y < 0 || y > H) continue;
    parts.push(`<line x1="0" y1="${f(y)}" x2="${W}" y2="${f(y)}" stroke="#e9ecef" stroke-width="1"/>`);
  }
  return parts.join('\n');
}

function niceStep(view) {
  const target = 60;
  const raw = target / view.sx;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  const m = n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10;
  return Math.max(1, m * p);
}

function axesSvg(view, W, H) {
  const y = view.oy;
  const x = -view.ox;
  const parts = [];
  if (y >= 0 && y <= H) parts.push(`<line x1="0" y1="${f(y)}" x2="${W}" y2="${f(y)}" stroke="#adb5bd" stroke-width="1"/>`);
  if (x >= 0 && x <= W) parts.push(`<line x1="${f(x)}" y1="0" x2="${f(x)}" y2="${H}" stroke="#adb5bd" stroke-width="1"/>`);
  return parts.join('\n');
}
