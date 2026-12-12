// 数值求解内核：Levenberg–Marquardt + 数值雅可比（SPEC §7.1）。
// 系统规模为中学几何量级（未知数 < 200），稠密实现足够。

const BIG = 1e6;

function sanitize(r) {
  return r.map((v) => (Number.isFinite(v) ? v : BIG));
}

export function norm2(r) {
  let s = 0;
  for (const v of r) s += v * v;
  return s;
}

export function numericJacobian(residual, x, r0) {
  const m = r0.length;
  const n = x.length;
  const J = Array.from({ length: m }, () => new Float64Array(n));
  const xs = x.slice();
  for (let j = 0; j < n; j++) {
    // 中心差分：局部截断误差 O(h²)，保证解精度优于 1e-9
    const h = 1e-5 * Math.max(1, Math.abs(x[j]));
    xs[j] = x[j] + h;
    const rp = sanitize(residual(xs));
    xs[j] = x[j] - h;
    const rm = sanitize(residual(xs));
    xs[j] = x[j];
    for (let i = 0; i < m; i++) J[i][j] = (rp[i] - rm[i]) / (2 * h);
  }
  return J;
}

function solveDense(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-14) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c];
    for (let k = c; k <= n; k++) M[c][k] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c];
      if (Math.abs(f) < 1e-18) continue;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row) => row[n]);
}

export function solveLM(residual, x0, { maxIter = 200, tol = 1e-20 } = {}) {
  let x = x0.slice();
  let r = sanitize(residual(x));
  let cost = norm2(r);
  let lambda = 1e-3;
  let used = 0;
  let stall = 0;

  for (let iter = 0; iter < maxIter; iter++) {
    used = iter + 1;
    if (cost < tol) break;
    const J = numericJacobian(residual, x, r);
    const n = x.length;
    const m = r.length;

    // JtJ 与 Jt r
    const JtJ = Array.from({ length: n }, () => new Float64Array(n));
    const g = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      for (let k = j; k < n; k++) {
        let s = 0;
        for (let i = 0; i < m; i++) s += J[i][j] * J[i][k];
        JtJ[j][k] = s;
        JtJ[k][j] = s;
      }
      let s = 0;
      for (let i = 0; i < m; i++) s += J[i][j] * r[i];
      g[j] = s;
    }

    let accepted = false;
    let damping = lambda;
    for (let attempt = 0; attempt < 12; attempt++) {
      const A = JtJ.map((row, j) => {
        const out = [...row];
        out[j] += damping * (Math.abs(row[j]) + 1e-8);
        return out;
      });
      const dx = solveDense(A, Array.from(g, (v) => -v));
      if (!dx) { damping *= 10; continue; }
      const xn = x.map((v, j) => v + dx[j]);
      const rn = sanitize(residual(xn));
      const cn = norm2(rn);
      if (cn < cost) {
        const stepNorm = Math.sqrt(dx.reduce((s, v) => s + v * v, 0));
        x = xn;
        r = rn;
        const prev = cost;
        cost = cn;
        lambda = Math.max(1e-12, damping * 0.4);
        accepted = true;
        if (stepNorm < 1e-12 || prev - cost < 1e-24) {
          return { x, residuals: r, cost, iterations: iter + 1, converged: cost < 1e-14 };
        }
        break;
      }
      damping *= 6;
    }
    if (!accepted) {
      // 阻尼爬到上限时重置为小阻尼重新起步：否则一次"坏方向"会让后续步长永远被拒，
      // 解停在 1e-6 量级的残差上（例三曾因此把 ∠AOB 停在 119.9999°）。
      if (lambda > 1e6) lambda = 1e-3;
      else lambda *= 8;
      if (++stall >= 10) break;
    } else {
      stall = 0;
    }
  }
  return { x, residuals: r, cost, iterations: used, converged: cost < 1e-12 };
}

// 数值秩（Gram–Schmidt），用于自由度估计
export function matrixRank(J, tol = 1e-7) {
  if (!J.length) return 0;
  const m = J.length;
  const n = J[0].length;
  const rows = [];
  for (let i = 0; i < m; i++) {
    let v = Float64Array.from(J[i]);
    for (const u of rows) {
      let d = 0;
      for (let k = 0; k < n; k++) d += v[k] * u[k];
      for (let k = 0; k < n; k++) v[k] -= d * u[k];
    }
    let nl = 0;
    for (let k = 0; k < n; k++) nl += v[k] * v[k];
    nl = Math.sqrt(nl);
    if (nl > tol) {
      for (let k = 0; k < n; k++) v[k] /= nl;
      rows.push(v);
    }
  }
  return rows.length;
}
