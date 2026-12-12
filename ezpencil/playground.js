// EZPencil 在线编辑台：浏览器内完成编译、求解、渲染与自检。
import { compile } from './src/compile.js';
import { renderSvg } from './src/render.js';
import { runTests, SAMPLES } from './test/suite.js';

const $ = (selector) => document.querySelector(selector);
const srcEl = $('#src');
const preview = $('#preview');
const statusEl = $('#status');
const errorsEl = $('#errors');
const summaryEl = $('#summary');
const listEl = $('#testList');
const previewMeta = $('#preview-meta');
const sampleButtons = Array.from(document.querySelectorAll('[data-sample]'));

let lastResult = null;
let lastKey = 'basic';

function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function setSampleActive(key) {
  sampleButtons.forEach((button) => {
    button.classList.toggle('is-active', button.dataset.sample === key);
  });
}

function render(src) {
  const started = performance.now();
  const result = compile(src);
  const ms = performance.now() - started;

  errorsEl.hidden = true;
  errorsEl.innerHTML = '';

  if (!result.ok) {
    preview.innerHTML = '<div class="pg-placeholder">编译失败<br>请查看左侧诊断信息</div>';
    const lines = result.errors.map((error) => {
      const where = error.line ? ` (行 ${error.line}${error.col ? `, 列 ${error.col}` : ''})` : '';
      return `${error.code || 'ERROR'}: ${error.message}${where}`;
    });
    errorsEl.hidden = false;
    errorsEl.innerHTML = lines.map((line) => `<div>${escapeHtml(line)}</div>`).join('');
    statusEl.innerHTML = `<span class="bad">失败</span> · ${result.errors.length} 个错误 · ${ms.toFixed(1)} ms`;
    previewMeta.textContent = 'NO OUTPUT';
    lastResult = result;
    return result;
  }

  const svg = renderSvg(result, { width: 800, height: 600 });
  preview.innerHTML = svg;
  const svgEl = preview.querySelector('svg');
  if (svgEl) svgEl.classList.add('enter');

  const points = result.scene.basePoints.length;
  const constraints = result.scene.constraints.length;
  const iterations = result.stats ? result.stats.iterations : 0;
  const dof = result.stats ? result.stats.dof : 0;
  const warnings = result.warnings.length
    ? ` · <span class="warn">${result.warnings.length} 条警告</span>`
    : '';

  statusEl.innerHTML =
    `<span class="ok">成功</span> · <b>${points}</b> 个点 · <b>${constraints}</b> 条约束 · ` +
    `LM <b>${iterations}</b> 次迭代 · DOF <b>${dof}</b> · ${ms.toFixed(1)} ms${warnings}`;
  previewMeta.textContent = `${points} pts · ${constraints} cons · ${ms.toFixed(1)} ms`;

  lastResult = result;
  return result;
}

function run() {
  const results = runTests();
  const passed = results.filter((item) => item.ok).length;
  summaryEl.innerHTML =
    `共 <b>${results.length}</b> 项，通过 <b>${passed}</b> 项，失败 ` +
    `<b>${results.length - passed}</b> 项`;
  listEl.innerHTML = results
    .map((item) => (
      `<li class="${item.ok ? 'pass' : 'fail'}">` +
      `<span class="tag">${item.ok ? 'PASS' : 'FAIL'}</span>` +
      `<span>${escapeHtml(item.name)}` +
      `${item.ok ? '' : `<div class="msg">${escapeHtml(item.message || '')}</div>`}` +
      '</span></li>'
    ))
    .join('');
  return results;
}

/* ---------- 初始化 ---------- */
const params = new URLSearchParams(location.search);
const initial = params.get('sample');
if (initial && SAMPLES[initial]) {
  lastKey = initial;
  srcEl.value = SAMPLES[initial];
} else {
  srcEl.value = SAMPLES.basic;
}
setSampleActive(lastKey);

render(srcEl.value);

$('#renderBtn').addEventListener('click', () => render(srcEl.value));

$('#testBtn').addEventListener('click', run);

sampleButtons.forEach((button) => {
  button.addEventListener('click', () => {
    const key = button.dataset.sample;
    if (!SAMPLES[key]) return;
    lastKey = key;
    srcEl.value = SAMPLES[key];
    setSampleActive(key);
    render(srcEl.value);
    const url = new URL(location.href);
    url.searchParams.set('sample', key);
    history.replaceState(null, '', url);
  });
});

srcEl.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    render(srcEl.value);
  }
});

$('#copyBtn').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const old = button.innerHTML;
  try {
    await navigator.clipboard.writeText(srcEl.value);
    button.innerHTML = '<i class="fas fa-check"></i> 已复制';
  } catch (error) {
    const area = document.createElement('textarea');
    area.value = srcEl.value;
    document.body.appendChild(area);
    area.select();
    try { document.execCommand('copy'); } catch (e) { /* ignore */ }
    area.remove();
    button.innerHTML = '<i class="fas fa-check"></i> 已复制';
  }
  setTimeout(() => { button.innerHTML = old; }, 1500);
});

$('#downloadBtn').addEventListener('click', () => {
  const svg = preview.querySelector('svg');
  if (!svg) return;
  const text = new XMLSerializer().serializeToString(svg);
  const blob = new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${text}`], {
    type: 'image/svg+xml;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${lastKey || 'ezpencil'}.svg`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// 首屏渲染后自动跑一次自检，方便确认 25 / 25 基线
setTimeout(() => {
  run();
  window.__EZP_READY__ = true;
}, 180);

window.EZ = { compile, renderSvg, runTests, SAMPLES, last: () => lastResult };
