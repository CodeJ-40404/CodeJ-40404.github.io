// EZPencil 官方主页：用真实编译器现场渲染，带示例轮播、计数与滚动入场。
import { compile } from './src/compile.js';
import { renderSvg } from './src/render.js';
import { SAMPLES } from './test/suite.js';

const ORDER = ['basic', 'exam', 'circle', 'handshake'];
const META = {
  basic: { file: 'examples/basic.ezp', name: '直角三角形与旋转' },
  exam: { file: 'examples/exam.ezp', name: '高考风格综合图' },
  circle: { file: 'examples/circle.ezp', name: '圆与切线' },
  handshake: { file: 'examples/handshake.ezp', name: '手拉手模型' },
};

const KEYWORDS = new Set(
  (
    'right_triangle triangle equilateral_triangle isosceles_triangle square rectangle parallelogram rhombus ' +
    'trapezoid circle point segment line ray mark style rotate reflect translate scale view label ' +
    'mid foot bisect meet circumcenter incenter orthocenter centroid tangent_at perp_bisector ratio ' +
    'at between of by about across into on fit window grid axes off ' +
    'right_angle equal angle length midpoint dash width color fill opacity hidden point_size ' +
    'solid dashed dotted dashdot horizontal vertical parallel perpendicular ' +
    'red orange yellow green cyan blue purple brown gray lightblue lightgray black white ' +
    'clock_w'
  ).split(/\s+/),
);

const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const cache = new Map();

function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function highlight(src) {
  const token = /(\/\/[^\n]*)|("(?:[^"\\]|\\.)*")|(#[0-9a-fA-F]{3,8})|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)|([∠°])/g;
  let out = '';
  let last = 0;
  let match;
  while ((match = token.exec(src))) {
    out += escapeHtml(src.slice(last, match.index));
    const text = match[0];
    let cls = '';
    if (match[1]) cls = 'tok-com';
    else if (match[2]) cls = 'tok-str';
    else if (match[3] || match[4]) cls = 'tok-num';
    else if (match[5]) cls = KEYWORDS.has(match[5]) ? 'tok-kw' : 'tok-id';
    else if (match[6]) cls = 'tok-op';
    out += cls ? `<span class="${cls}">${escapeHtml(text)}</span>` : escapeHtml(text);
    last = match.index + text.length;
  }
  return out + escapeHtml(src.slice(last));
}

function build(key) {
  if (cache.has(key)) return cache.get(key);
  const started = performance.now();
  let out;
  try {
    const result = compile(SAMPLES[key]);
    const ms = performance.now() - started;
    if (!result.ok) {
      out = { ok: false, errors: result.errors, ms };
    } else {
      out = {
        ok: true,
        ms,
        svg: renderSvg(result, { width: 800, height: 600 }),
        points: result.scene.basePoints.length,
        constraints: result.scene.constraints.length,
        iterations: result.stats ? result.stats.iterations : 0,
        dof: result.stats ? result.stats.dof : 0,
      };
    }
  } catch (error) {
    out = { ok: false, errors: [{ message: error && error.message ? error.message : String(error) }], ms: 0 };
  }
  cache.set(key, out);
  return out;
}

function statLine(result) {
  return `${result.points} 个基础点 · ${result.constraints} 条约束 · LM ${result.iterations} 次迭代 · ${result.ms.toFixed(1)} ms`;
}

/* ---------- Hero 轮播 ---------- */
const heroCanvas = document.getElementById('hero-canvas');
const heroCode = document.getElementById('hero-code');
const heroFile = document.getElementById('hero-file');
const heroStat = document.getElementById('hero-stat');
const heroStage = document.querySelector('.ezp-hero-stage');
let heroIndex = 0;
let heroTimer = 0;

function paintHero(key, instant) {
  const result = build(key);
  const meta = META[key];
  const apply = () => {
    heroFile.textContent = meta.file;
    heroCode.innerHTML = highlight(SAMPLES[key].trim());
    if (result.ok) {
      heroCanvas.innerHTML = result.svg;
      heroStat.textContent = statLine(result);
    } else {
      heroCanvas.innerHTML = '<div style="padding:3rem 1rem;color:#c92a2a;font-family:monospace">编译失败</div>';
      heroStat.textContent = 'ERROR';
    }
    heroCanvas.classList.remove('is-fading');
  };

  if (instant || reduced) {
    apply();
    return;
  }
  heroCanvas.classList.add('is-fading');
  setTimeout(apply, 240);
}

function nextHero() {
  heroIndex = (heroIndex + 1) % ORDER.length;
  paintHero(ORDER[heroIndex]);
}

paintHero(ORDER[heroIndex], true);
if (!reduced) {
  heroTimer = setInterval(nextHero, 6000);
  if (heroStage) {
    heroStage.addEventListener('mouseenter', () => {
      clearInterval(heroTimer);
      heroTimer = 0;
    });
    heroStage.addEventListener('mouseleave', () => {
      if (!heroTimer) heroTimer = setInterval(nextHero, 6000);
    });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearInterval(heroTimer);
      heroTimer = 0;
    } else if (!heroTimer) {
      heroTimer = setInterval(nextHero, 6000);
    }
  });
}

/* ---------- 示例实验室 ---------- */
const labCanvas = document.getElementById('lab-canvas');
const labCode = document.getElementById('lab-code');
const labFile = document.getElementById('lab-file');
const labStatus = document.getElementById('lab-status');
const labOpen = document.getElementById('lab-open');
const tabs = Array.from(document.querySelectorAll('.ezp-tab'));
let labKey = 'basic';

function renderLab(key, instant) {
  labKey = key;
  const result = build(key);
  const meta = META[key];

  tabs.forEach((tab) => {
    const active = tab.dataset.sample === key;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
  });

  labFile.textContent = `${key}.ezp`;
  labCode.innerHTML = highlight(SAMPLES[key].trim());
  labOpen.href = `playground.html?sample=${encodeURIComponent(key)}`;

  if (result.ok) {
    labStatus.innerHTML = `SUCCESS · <b>${statLine(result)}</b>`;
    labCanvas.innerHTML = result.svg;
    if (!instant && !reduced) {
      const svg = labCanvas.querySelector('svg');
      if (svg) svg.classList.add('fade-in');
    }
  } else {
    const message = result.errors.map((e) => `${e.code || 'ERROR'}: ${e.message}`).join(' / ');
    labStatus.innerHTML = `<span class="err">FAILED · ${escapeHtml(message)}</span>`;
    labCanvas.innerHTML = '<div style="padding:3rem 1rem;color:#c92a2a;font-family:monospace">编译失败</div>';
  }
}

tabs.forEach((tab) => {
  tab.addEventListener('click', () => renderLab(tab.dataset.sample));
});

renderLab('basic', true);

/* ---------- 复制 ---------- */
document.querySelectorAll('[data-copy]').forEach((button) => {
  button.addEventListener('click', async () => {
    const target = document.querySelector(button.dataset.copy);
    if (!target) return;
    const text = target.textContent;
    const old = button.textContent;
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'COPIED';
    } catch (error) {
      const area = document.createElement('textarea');
      area.value = text;
      document.body.appendChild(area);
      area.select();
      try { document.execCommand('copy'); } catch (e) { /* ignore */ }
      area.remove();
      button.textContent = 'COPIED';
    }
    setTimeout(() => { button.textContent = old; }, 1400);
  });
});

/* ---------- 数字计数 ---------- */
const counters = Array.from(document.querySelectorAll('[data-count]'));
function animateCounter(el) {
  const target = Number(el.dataset.count) || 0;
  if (reduced || target === 0) {
    el.textContent = String(target);
    return;
  }
  const start = performance.now();
  const duration = 1100;
  function frame(now) {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = String(Math.round(target * eased));
    if (t < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

if ('IntersectionObserver' in window) {
  const counterObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      animateCounter(entry.target);
      counterObserver.unobserve(entry.target);
    });
  }, { threshold: 0.6 });
  counters.forEach((el) => counterObserver.observe(el));
} else {
  counters.forEach(animateCounter);
}

/* ---------- 滚动入场 ---------- */
const revealTargets = Array.from(document.querySelectorAll(
  '.ezp-sec-head, .ezp-lab, .ezp-compare-col, .ezp-quote, .ezp-feature, .ezp-pipe-step, ' +
  '.ezp-lang, .ezp-figure, .ezp-steps, .ezp-term, .ezp-pipe-note, .ezp-cta-inner'
));

if (reduced || !('IntersectionObserver' in window)) {
  revealTargets.forEach((el) => el.classList.add('is-in'));
} else {
  const revealObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-in');
      revealObserver.unobserve(entry.target);
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
  revealTargets.forEach((el, index) => {
    el.classList.add('ezp-reveal');
    el.style.transitionDelay = `${(index % 4) * 60}ms`;
    revealObserver.observe(el);
  });
}

/* 页面隐藏时暂停轮播，避免后台耗电 */
window.addEventListener('pagehide', () => {
  if (heroTimer) clearInterval(heroTimer);
});

// 方便自动化测试读取当前演示状态
window.EZP_LANDING = {
  build,
  samples: ORDER,
  current: () => labKey,
};
