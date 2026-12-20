/* ============================================================
   封禁守卫：未加载 app.js 的页面使用
   被封禁的 IP 访问时跳转到 fanxing.html（作者密码可豁免）
   ============================================================ */
(function () {
  'use strict';
  if (window.__codejBanGuard) return;
  window.__codejBanGuard = true;
  if (location.pathname.indexOf('fanxing') >= 0) return;

  var KEY = 'sb_publishable_3amXrW3GqBUB677QUX5kFQ_JckiFWHn';
  var pw = '';
  try { pw = sessionStorage.getItem('codej-wall-pw') || ''; } catch (e) {}

  fetch('https://mycivwimtxuimoinldbs.supabase.co/rest/v1/rpc/ip_ban_check', {
    method: 'POST',
    headers: {
      'apikey': KEY,
      'Authorization': 'Bearer ' + KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ pw: pw })
  }).then(function (r) { return r.ok ? r.json() : false; })
    .then(function (banned) {
      if (banned === true) location.replace('fanxing.html');
    })
    .catch(function () {});
})();
