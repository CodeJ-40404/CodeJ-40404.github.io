// BLOG_ARCHIVE — 读取 posts.json，提供标签筛选、搜索与归档统计。
(function () {
  const state = { posts: [], tag: 'ALL', query: '' };
  const listEl = document.getElementById('blog-list');
  const tagsEl = document.getElementById('blog-tags');
  const sideTagsEl = document.getElementById('side-tags');
  const countEl = document.getElementById('result-count');
  const searchEl = document.getElementById('blog-search');

  function escapeHtml(value) {
    return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function readTime(post) {
    if (post.read) return post.read;
    return Math.max(1, Math.round((post.excerpt || '').length / 120));
  }

  function tagClass(tag) {
    return 'post-tag tag-' + String(tag).toLowerCase();
  }

  function getTags() {
    const counts = new Map();
    state.posts.forEach((post) => {
      counts.set(post.tag, (counts.get(post.tag) || 0) + 1);
    });
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }

  function filtered() {
    const query = state.query.trim().toLowerCase();
    return state.posts.filter((post) => {
      if (state.tag !== 'ALL' && post.tag !== state.tag) return false;
      if (!query) return true;
      return [post.title, post.excerpt, post.tag, post.date]
        .join(' ')
        .toLowerCase()
        .includes(query);
    });
  }

  function renderTags() {
    const tags = getTags();
    const all = `<button class="blog-chip${state.tag === 'ALL' ? ' is-active' : ''}" type="button" data-tag="ALL">ALL<sup>${state.posts.length}</sup></button>`;
    tagsEl.innerHTML = all + tags.map(([tag, count]) => (
      `<button class="blog-chip${state.tag === tag ? ' is-active' : ''}" type="button" data-tag="${escapeHtml(tag)}">` +
      `${escapeHtml(tag)}<sup>${count}</sup></button>`
    )).join('');

    sideTagsEl.innerHTML = tags.map(([tag, count]) => (
      `<button class="side-tag" type="button" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}<sup>${count}</sup></button>`
    )).join('');

    tagsEl.querySelectorAll('[data-tag]').forEach((button) => {
      button.addEventListener('click', () => setTag(button.dataset.tag));
    });
    sideTagsEl.querySelectorAll('[data-tag]').forEach((button) => {
      button.addEventListener('click', () => {
        setTag(button.dataset.tag);
        window.scrollTo({ top: document.querySelector('.blog-body').offsetTop - 90, behavior: 'smooth' });
      });
    });
  }

  function renderStats() {
    document.getElementById('stat-posts').textContent = String(state.posts.length).padStart(2, '0');
    document.getElementById('stat-tags').textContent = String(getTags().length).padStart(2, '0');
    const latest = state.posts[0];
    document.getElementById('stat-latest').textContent = latest
      ? latest.date.slice(0, 7).replace('-', '.')
      : '----';
  }

  function renderList() {
    const items = filtered();
    const query = state.query.trim();
    countEl.innerHTML =
      `MATCHED <b>${items.length}</b> / ${state.posts.length} ENTRIES` +
      (state.tag !== 'ALL' ? ` · TAG:${state.tag}` : '') +
      (query ? ` · Q:"${escapeHtml(query)}"` : '');

    if (!items.length) {
      listEl.innerHTML =
        '<div class="blog-empty"><b>没有匹配的条目</b>' +
        '试试更短的关键词，或清除筛选。<br>' +
        '<button class="blog-reset" type="button" id="blog-reset">清除筛选 // RESET</button></div>';
      const reset = document.getElementById('blog-reset');
      if (reset) {
        reset.addEventListener('click', () => {
          state.query = '';
          state.tag = 'ALL';
          searchEl.value = '';
          syncUrl();
          renderTags();
          renderList();
        });
      }
      return;
    }

    listEl.innerHTML = items.map((post, index) => {
      const number = String(index + 1).padStart(2, '0');
      return (
        '<article class="blog-card">' +
        `<a class="bc-link" href="post.html?p=${encodeURIComponent(post.slug)}">` +
        `<div class="bc-num">${number}</div>` +
        '<div class="bc-main">' +
        '<div class="bc-top">' +
        `<span class="bc-date">${escapeHtml(post.date)}</span>` +
        '<span class="bc-sep">/</span>' +
        `<span class="bc-read">${readTime(post)} MIN READ</span>` +
        `<span class="${tagClass(post.tag)} bc-tag">${escapeHtml(post.tag)}</span>` +
        '</div>' +
        `<h2 class="bc-title">${escapeHtml(post.title)}</h2>` +
        `<p class="bc-excerpt">${escapeHtml(post.excerpt || '')}</p>` +
        '<div class="bc-foot">READ_ARTICLE <i class="fas fa-arrow-right"></i></div>' +
        '</div></a></article>'
      );
    }).join('');
  }

  function setTag(tag) {
    state.tag = tag;
    syncUrl();
    renderTags();
    renderList();
  }

  function syncUrl() {
    const url = new URL(location.href);
    if (state.tag === 'ALL') url.searchParams.delete('tag');
    else url.searchParams.set('tag', state.tag);
    history.replaceState(null, '', url);
  }

  function applyQuery() {
    state.query = searchEl.value;
    renderList();
  }

  function init() {
    const params = new URLSearchParams(location.search);
    const requested = params.get('tag');

    fetch('posts.json', { cache: 'no-cache' })
      .then((response) => {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then((posts) => {
        state.posts = posts
          .slice()
          .sort((a, b) => String(b.date).localeCompare(String(a.date)));
        if (requested) {
          const hit = state.posts.find((post) => post.tag.toLowerCase() === requested.toLowerCase());
          if (hit) state.tag = hit.tag;
        }
        renderStats();
        renderTags();
        renderList();
      })
      .catch((error) => {
        countEl.textContent = 'ARCHIVE OFFLINE';
        listEl.innerHTML =
          '<div class="blog-empty"><b>归档加载失败</b>' +
          escapeHtml(error.message) +
          '<br>请通过静态服务器访问本页，而不是 file://。</div>';
      });

    let timer = 0;
    searchEl.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(applyQuery, 120);
    });

    document.addEventListener('keydown', (event) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey) return;
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      event.preventDefault();
      searchEl.focus();
    });
  }

  init();
})();
