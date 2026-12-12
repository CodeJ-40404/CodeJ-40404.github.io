// 编译管线：源码 → 词法 → 语法 → 语义模型 → 约束求解 → 姿态处理 → 求值。
import { tokenize } from './lexer.js';
import { parse } from './parser.js';
import { buildScene, evaluate, residuals, initialVector, applyInPlaceTransforms, normalizePose, rightAngleOptions } from './model.js';
import { solveLM, numericJacobian, matrixRank } from './solver.js';
import { EzError } from './errors.js';

export function compile(src) {
  const errors = [];
  const warnings = [];

  let program;
  try {
    program = parse(tokenize(src));
  } catch (err) {
    return { ok: false, errors: [err], warnings, scene: null, env: null, x: null, stats: null };
  }
  errors.push(...program.errors);
  if (errors.length) return { ok: false, errors, warnings, scene: null, env: null, x: null, stats: null };

  let scene;
  try {
    scene = buildScene(program);
  } catch (err) {
    return { ok: false, errors: [err], warnings, scene: null, env: null, x: null, stats: null };
  }
  errors.push(...scene.errors);
  warnings.push(...scene.warnings);
  if (errors.length) return { ok: false, errors, warnings, scene, env: null, x: null, stats: null };

  let x = initialVector(scene);
  const stats = { iterations: 0, cost: 0, dof: 0, rank: 0, points: scene.basePoints.length };

  if (scene.basePoints.length > 0 && scene.constraints.length > 0) {
    const out = solveLM((v) => residuals(scene, v), x);
    x = out.x;
    stats.iterations = out.iterations;
    stats.cost = out.cost;
    if (!Number.isFinite(out.cost) || out.cost > 1e-8) {
      errors.push(new EzError('E4101', `约束系统无法满足（残差平方和 ${Number(out.cost).toExponential(2)}）`));
    }
  }

  if (!errors.length) {
    x = normalizePose(scene, x);
    x = applyInPlaceTransforms(scene, x);

    try {
      const r0 = residuals(scene, x);
      const J = numericJacobian((v) => residuals(scene, v), x, r0);
      const rank = matrixRank(J);
      stats.rank = rank;
      stats.dof = 2 * scene.basePoints.length - rank;
      if (stats.dof > 3) {
        warnings.push({
          code: 'W7001',
          message: `约束不足，剩余 ${stats.dof} 个自由度，已按默认规则摆放`,
        });
      }
    } catch (err) {
      if (!(err instanceof EzError)) throw err;
    }
  }

  let env;
  try {
    env = evaluate(scene, x, true);
  } catch (err) {
    errors.push(err);
    return { ok: false, errors, warnings, scene, env: null, x, stats };
  }

  // SPEC §9：mark right_angle at X 的直角候选多于一对时，必须报 E3201 要求改用 between
  for (const mk of scene.marks) {
    if (mk.mark !== 'right_angle' || mk.between) continue;
    if (rightAngleOptions(env, scene, mk.at).rights.length > 1) {
      errors.push(new EzError('E3201', `顶点 ${mk.at} 处有多组直角，请改用 between 指定`, mk.tok?.line, mk.tok?.col));
    }
  }

  return { ok: errors.length === 0, errors, warnings, scene, env, x, stats };
}
