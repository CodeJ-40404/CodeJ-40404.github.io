// 原型自检套件：在浏览器中直接运行，同时作为回归基线。
// 覆盖 SPEC §14 的三个完整示例、词法/语法/语义/求解/渲染各层。
import { compile } from '../src/compile.js';
import { renderSvg } from '../src/render.js';
import { rightAngleOptions } from '../src/model.js';
import * as G from '../src/geometry.js';

export const SAMPLES = {
  basic: `// 例一：直角三角形与旋转（SPEC §14.1）
right_triangle ABC(A): AB=4, AC=3, AB horizontal

D = mid(B, C)
E = foot(A->BC)
F = bisect(A) meet BC

mark right_angle at A
mark equal BD, DC
mark angle ∠B

style AC: #1233FF, width 2
style ABC: fill rgba(18,51,255,0.06)

rotate ABC by 10° about A`,

  exam: `// 例二：高考风格综合图（SPEC §14.2）
triangle ABC: AB=6, AC=5, ∠A=60°

D = foot(A->BC)
M = mid(BC)
O = circumcenter(ABC)
H = orthocenter(ABC)
G = centroid(ABC)
circle ω(O, A)

segment AD
segment OH

mark right_angle at D between AD, BC
mark equal BM, MC
mark angle ∠A, 60°

style AD: dash dashed
style ω: gray, dash dashed
label O "外心 O"`,

  circle: `// 例三：圆与切线（SPEC §14.3）
circle Γ(O): r=3
point A on Γ
t = tangent_at(A, Γ)
point B on Γ: ∠AOB=120°

segment OA
mark right_angle at A between OA, t
mark angle ∠AOB, 120°
style Γ: gray
style t: blue`,

  handshake: `// 例四：全等三角形 · 手拉手模型
// 等边 △ABC 与等边 △ADE 共顶点 A，∠BAD = ∠CAE
// 结论：△ABD ≌ △ACE，BD = CE，∠BPC = 60°
equilateral_triangle ABC: AB=3
equilateral_triangle ADE: AD=3, ∠DAB=42°, ∠CAE=42°

segment BD
segment CE

mark equal BD, CE
mark equal ∠BAD, ∠CAE

P = meet(line BD, line CE)
mark angle ∠BPC, 60°

style ABC: fill rgba(25,113,194,0.07)
style ADE: fill rgba(240,140,0,0.07)
style BD: red
style CE: blue
label P "交点 P"`,
};

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function approx(a, b, tol = 1e-6, msg = '') {
  if (!(Math.abs(a - b) <= tol)) {
    throw new Error(`${msg}：期望 ${b}，实际 ${Number(a).toFixed(6)}`);
  }
}

function errs(r) {
  return r.errors.map((e) => `${e.code} ${e.message}`).join('; ');
}

function distToLine(p, a, b) {
  const d = G.unit(G.sub(b, a));
  return Math.abs(G.cross(G.sub(p, a), d));
}

const deg = (r) => (r * 180) / Math.PI;

export function runTests() {
  const results = [];
  const t = (name, fn) => {
    try {
      fn();
      results.push({ name, ok: true });
    } catch (err) {
      results.push({ name, ok: false, message: err.message });
    }
  };

  // ---------- 词法 / 语法 ----------
  t('T01 词法：注释、块注释与点序列', () => {
    const r = compile(`// 行注释
/* 块
   注释 */
point A: x=0, y=0
point B: x=2, y=0
AB=2`);
    assert(r.ok, errs(r));
    approx(G.dist(r.env.pts.get('A'), r.env.pts.get('B')), 2, 1e-9, 'AB');
  });

  t('T02 语法错误返回 E2001 并定位', () => {
    const r = compile('triangle ABC AB=4');
    assert(!r.ok, '应报错');
    assert(r.errors.some((e) => e.code === 'E2001'), errs(r));
    assert(r.errors[0].line === 1, `行号应为 1，实际 ${r.errors[0].line}`);
  });

  // ---------- 例一 ----------
  t('T03 例一：编译通过', () => {
    const r = compile(SAMPLES.basic);
    assert(r.ok, errs(r));
  });

  t('T04 例一：直角三角形三边与直角', () => {
    const r = compile(SAMPLES.basic);
    assert(r.ok, errs(r));
    const p = (n) => r.env.pts.get(n);
    approx(G.dist(p('A'), p('B')), 4, 1e-6, 'AB');
    approx(G.dist(p('A'), p('C')), 3, 1e-6, 'AC');
    approx(G.dist(p('B'), p('C')), 5, 1e-6, 'BC 自动求解');
    approx(deg(G.angleAt(p('B'), p('A'), p('C'))), 90, 1e-6, '∠A');
  });

  t('T05 例一：mid / foot / bisect 语义', () => {
    const r = compile(SAMPLES.basic);
    assert(r.ok, errs(r));
    const p = (n) => r.env.pts.get(n);
    approx(G.dist(p('D'), G.mid(p('B'), p('C'))), 0, 1e-6, 'D 为中点');
    approx(distToLine(p('E'), p('B'), p('C')), 0, 1e-6, 'E 在 BC 上');
    approx(G.dot(G.sub(p('A'), p('E')), G.unit(G.sub(p('C'), p('B')))), 0, 1e-6, 'AE⊥BC');
    approx(distToLine(p('F'), p('B'), p('C')), 0, 1e-6, 'F 在 BC 上');
    approx(
      Math.abs(G.angleAt(p('B'), p('A'), p('F')) - G.angleAt(p('F'), p('A'), p('C'))),
      0,
      1e-6,
      'AF 平分 ∠A',
    );
  });

  t('T06 例一：原地旋转后派生点跟随', () => {
    const r = compile(SAMPLES.basic);
    assert(r.ok, errs(r));
    const p = (n) => r.env.pts.get(n);
    const ang = deg(Math.atan2(p('B').y - p('A').y, p('B').x - p('A').x));
    approx(ang, 10, 1e-5, 'AB 被逆时针旋转 10°');
    approx(G.dist(p('A'), p('B')), 4, 1e-6, '旋转不改变 AB');
    approx(distToLine(p('E'), p('B'), p('C')), 0, 1e-6, '旋转后 E 仍在 BC 上');
  });

  // ---------- 例二 ----------
  t('T07 例二：编译通过', () => {
    const r = compile(SAMPLES.exam);
    assert(r.ok, errs(r));
  });

  t('T08 例二：三角形成立与外心/垂心', () => {
    const r = compile(SAMPLES.exam);
    assert(r.ok, errs(r));
    const p = (n) => r.env.pts.get(n);
    approx(G.dist(p('A'), p('B')), 6, 1e-6, 'AB');
    approx(G.dist(p('A'), p('C')), 5, 1e-6, 'AC');
    approx(deg(G.angleAt(p('B'), p('A'), p('C'))), 60, 1e-6, '∠A');
    const o = p('O');
    approx(G.dist(o, p('A')), G.dist(o, p('B')), 1e-6, 'OA=OB');
    approx(G.dist(o, p('A')), G.dist(o, p('C')), 1e-6, 'OA=OC');
    approx(G.dot(G.sub(p('B'), p('H')), G.sub(p('A'), p('C'))), 0, 1e-5, 'BH⊥AC');
    approx(G.dist(p('D'), G.projection(p('A'), p('B'), p('C'))), 0, 1e-6, 'D 为垂足');
  });

  t('T09 例二：外接圆半径等于 OA', () => {
    const r = compile(SAMPLES.exam);
    assert(r.ok, errs(r));
    const circ = r.env.objs.get('ω');
    assert(circ && circ.kind === 'circle', 'ω 应为圆');
    approx(circ.r, G.dist(r.env.pts.get('O'), r.env.pts.get('A')), 1e-9, '半径');
  });

  // ---------- 例三 ----------
  t('T10 例三：编译通过', () => {
    const r = compile(SAMPLES.circle);
    assert(r.ok, errs(r));
  });

  t('T11 例三：圆上两点与切线', () => {
    const r = compile(SAMPLES.circle);
    assert(r.ok, errs(r));
    const p = (n) => r.env.pts.get(n);
    approx(G.dist(p('O'), p('A')), 3, 1e-6, 'OA=3');
    approx(G.dist(p('O'), p('B')), 3, 1e-6, 'OB=3');
    approx(deg(G.angleAt(p('A'), p('O'), p('B'))), 120, 1e-5, '∠AOB');
    const t = r.env.objs.get('t');
    assert(t && t.kind === 'line', 't 应为直线');
    approx(G.dot(t.d, G.unit(G.sub(p('A'), p('O')))), 0, 1e-6, '切线⊥OA');
  });

  // ---------- 变换 ----------
  t('T12 变换：into 生成副本且原图不变', () => {
    const r = compile(`right_triangle ABC(A): AB=4, AC=3, AB horizontal
rotate ABC by 90° about A into A′B′C′`);
    assert(r.ok, errs(r));
    const p = (n) => r.env.pts.get(n);
    assert(p('A′') && p('B′') && p('C′'), '副本点应存在');
    approx(G.dist(p('A′'), p('B′')), 4, 1e-6, 'A′B′');
    approx(deg(G.angleAt(p('B′'), p('A′'), p('C′'))), 90, 1e-6, '副本仍为直角三角形');
    approx(deg(Math.atan2(p('B').y - p('A').y, p('B').x - p('A').x)), 0, 1e-6, '原图未被旋转');
  });

  t('T13 变换：clock_w 为顺时针', () => {
    const r = compile(`right_triangle ABC(A): AB=4, AC=3, AB horizontal
rotate ABC by 90° clock_w about A`);
    assert(r.ok, errs(r));
    const p = (n) => r.env.pts.get(n);
    approx(deg(Math.atan2(p('B').y - p('A').y, p('B').x - p('A').x)), -90, 1e-5, '顺时针 90°');
  });

  // ---------- 派生 ----------
  t('T14 中垂线：过中点且垂直', () => {
    const r = compile(`triangle ABC: AB=5, AC=5, BC=6
l = perp_bisector(BC)`);
    assert(r.ok, errs(r));
    const p = (n) => r.env.pts.get(n);
    const l = r.env.objs.get('l');
    assert(l && l.kind === 'line', 'l 应为直线');
    const M = G.mid(p('B'), p('C'));
    approx(distToLine(M, l.p, G.add(l.p, l.d)), 0, 1e-6, '中点 M 在 l 上');
    approx(G.dot(G.unit(G.sub(p('C'), p('B'))), G.unit(l.d)), 0, 1e-6, 'l ⊥ BC');
    approx(G.dist(p('B'), l.p) - G.dist(p('C'), l.p), 0, 1e-6, 'B、C 到 l 上任一点等距');
  });

  // ---------- 错误码 ----------
  t('T15 错误：重复定义 E3002', () => {
    const r = compile(`point A: x=0, y=0
point A: x=1, y=1`);
    assert(!r.ok, '应报错');
    assert(r.errors.some((e) => e.code === 'E3002'), errs(r));
  });

  t('T16 错误：前向引用 E3003', () => {
    const r = compile('D = mid(B, C)');
    assert(!r.ok, '应报错');
    assert(r.errors.some((e) => e.code === 'E3003'), errs(r));
  });

  t('T17 错误：meet 越界 E4201', () => {
    const r = compile(`point A: x=0, y=0
point B: x=1, y=0
point C: x=2, y=1
point D: x=3, y=-1
X = AB meet CD`);
    assert(!r.ok, '应报错');
    assert(r.errors.some((e) => e.code === 'E4201'), errs(r));
  });

  t('T18 错误：约束矛盾 E4101', () => {
    const r = compile(`triangle ABC: AB=4, AC=3, ∠A=90
AB=5`);
    assert(!r.ok, '应报错');
    assert(r.errors.some((e) => e.code === 'E4101'), errs(r));
  });

  t('T19 错误：circle 缺半径 E2101', () => {
    const r = compile('circle Γ(O)');
    assert(!r.ok, '应报错');
    assert(r.errors.some((e) => e.code === 'E2101'), errs(r));
  });

  // ---------- 渲染 ----------
  t('T20 渲染：SVG 结构与尺寸', () => {
    const r = compile(SAMPLES.basic);
    assert(r.ok, errs(r));
    const svg = renderSvg(r, { width: 800, height: 600 });
    assert(svg.startsWith('<svg'), '应为 SVG');
    assert(svg.includes('width="800"') && svg.includes('height="600"'), '尺寸');
    assert(svg.includes('<circle'), '应有点');
    assert(svg.includes('<line'), '应有线段');
    assert(svg.includes('<text'), '应有标签');
    assert(svg.includes('<path'), '应有填充或直角记号');
    assert(svg.trim().endsWith('</svg>'), '闭合');
  });

  t('T21 渲染：样式与标注生效', () => {
    const r = compile(SAMPLES.basic);
    assert(r.ok, errs(r));
    const svg = renderSvg(r, { width: 800, height: 600 });
    assert(svg.includes('#1233FF'), 'AC 应为指定蓝色');
    assert(svg.includes('fill="rgba(18,51,255,0.06)"'), '三角应带填充');
    assert((svg.match(/<text/g) || []).length >= 3, '应有点标签与角度值');
  });

  t('T22 渲染：window 视图不报错', () => {
    const r = compile(`${SAMPLES.basic}
view: window x -2..6, y -2..6`);
    assert(r.ok, errs(r));
    const svg = renderSvg(r, { width: 640, height: 480 });
    assert(svg.includes('width="640"'), '尺寸');
  });

  t('T23 确定性：同源码两次编译结果一致', () => {
    const a = compile(SAMPLES.circle);
    const b = compile(SAMPLES.circle);
    assert(a.ok && b.ok, errs(a) + errs(b));
    for (const [name, p] of a.env.pts) {
      const q = b.env.pts.get(name);
      approx(p.x, q.x, 1e-12, `点 ${name}.x`);
      approx(p.y, q.y, 1e-12, `点 ${name}.y`);
    }
  });
  // ---------- 全等 · 手拉手 ----------
  t('T24 手拉手：共顶点等边三角形 → △ABD ≌ △ACE', () => {
    const r = compile(SAMPLES.handshake);
    assert(r.ok, errs(r));
    const p = (n) => r.env.pts.get(n);
    approx(G.dist(p('A'), p('B')), 3, 1e-6, 'AB');
    approx(G.dist(p('A'), p('D')), 3, 1e-6, 'AD');
    approx(deg(G.angleAt(p('B'), p('A'), p('C'))), 60, 1e-6, '△ABC 为等边');
    approx(deg(G.angleAt(p('D'), p('A'), p('E'))), 60, 1e-6, '△ADE 为等边');
    approx(G.dist(p('B'), p('D')), G.dist(p('C'), p('E')), 1e-6, 'BD = CE');
    approx(
      deg(G.angleAt(p('B'), p('A'), p('D'))),
      deg(G.angleAt(p('C'), p('A'), p('E'))),
      1e-6,
      '∠BAD = ∠CAE',
    );
  });

  // ---------- 直角标记 ----------
  t('T25 直角标记与额外连线共存（不吞符号）', () => {
    const r = compile(`right_triangle ABC(A): AB=4, AC=3, AB horizontal
E = foot(A->BC)
segment AE
mark right_angle at A`);
    assert(r.ok, errs(r));
    const opt = rightAngleOptions(r.env, r.scene, 'A');
    assert(opt.names.length === 3, 'A 处应有 3 个端点，实际 ' + opt.names.length);
    assert(opt.rights.length === 1, '直角候选应唯一，实际 ' + opt.rights.length);
    const pair = opt.rights[0].slice().sort().join('');
    assert(pair === 'BC', '直角应取 AB 与 AC，实际取到 ' + pair);
  });

  return results;
}
