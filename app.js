// AI知识库 PWA
'use strict';

const PAGE_SIZE = 20;

let cfg = { url: '', key: '' };
let state = { page: 0, total: 0, platform: 'all', search: '', records: [], detail: null };

const root = document.getElementById('root');

// ── Supabase REST client ──────────────────────────────
function headers() {
  return {
    'apikey': cfg.key,
    'Authorization': `Bearer ${cfg.key}`,
    'Content-Type': 'application/json',
    'Prefer': 'count=exact'
  };
}

async function dbSelect({ limit = PAGE_SIZE, offset = 0, platform, search } = {}) {
  const params = new URLSearchParams({ order: 'saved_at.desc', limit, offset });
  if (platform && platform !== 'all') params.set('platform', `eq.${platform}`);

  let url = `${cfg.url}/rest/v1/records?${params}`;
  if (search) {
    const q = search.replace(/[%_]/g, '\\$&');
    url += `&or=(content.ilike.*${encodeURIComponent(q)}*,question.ilike.*${encodeURIComponent(q)}*,page_title.ilike.*${encodeURIComponent(q)}*,note.ilike.*${encodeURIComponent(q)}*)`;
  }

  const res = await fetch(url, { headers: headers() });
  if (!res.ok) throw new Error(await res.text());
  const data  = await res.json();
  const range = res.headers.get('Content-Range') || '';
  const total = parseInt(range.split('/')[1]) || data.length;
  return { data, total };
}

async function dbPlatforms() {
  const res = await fetch(`${cfg.url}/rest/v1/records?select=platform`, { headers: headers() });
  if (!res.ok) return [];
  const rows = await res.json();
  return [...new Set(rows.map(r => r.platform))].sort();
}

async function testConn() {
  const res = await fetch(`${cfg.url}/rest/v1/records?limit=1`, { headers: headers() });
  return res.ok;
}

// ── Utilities ─────────────────────────────────────────
function esc(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
function relTime(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60)    return '刚刚';
  if (s < 3600)  return `${Math.floor(s/60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s/3600)} 小时前`;
  return new Date(iso).toLocaleDateString('zh-CN', { month:'short', day:'numeric' });
}

// ── Setup screen ──────────────────────────────────────
function renderSetup(err = '') {
  root.innerHTML = `
    <div class="setup">
      <h1>🗄 AI知识库</h1>
      <p>填写你的 Supabase 连接信息<br>即可在手机上查看所有AI对话记录</p>
      ${err ? `<div class="error-msg">${esc(err)}</div>` : ''}
      <div class="setup-card">
        <div class="field">
          <label>Supabase Project URL</label>
          <input id="s-url" type="url" inputmode="url"
            placeholder="https://xxxx.supabase.co"
            value="${esc(localStorage.getItem('sb_url') || '')}">
          <div class="hint">Dashboard → Settings → API → Project URL</div>
        </div>
        <div class="field">
          <label>Supabase Anon Key</label>
          <input id="s-key" type="password"
            placeholder="eyJhbGciOiJIUzI1NiIs..."
            value="${esc(localStorage.getItem('sb_key') || '')}">
          <div class="hint">Dashboard → Settings → API → anon public</div>
        </div>
        <button class="btn-primary" id="btn-connect">连接并进入知识库</button>
      </div>
    </div>`;

  document.getElementById('btn-connect').addEventListener('click', async () => {
    const url = document.getElementById('s-url').value.trim().replace(/\/$/, '');
    const key = document.getElementById('s-key').value.trim();
    if (!url || !key) { renderSetup('请填写完整信息'); return; }

    const btn = document.getElementById('btn-connect');
    btn.textContent = '连接中…';
    btn.disabled = true;

    cfg = { url, key };
    const ok = await testConn().catch(() => false);
    if (!ok) { renderSetup('连接失败，请检查 URL 和 Key'); return; }

    localStorage.setItem('sb_url', url);
    localStorage.setItem('sb_key', key);
    renderApp();
  });
}

// ── App shell ─────────────────────────────────────────
function renderApp() {
  root.innerHTML = `
    <div class="app">
      <div class="topbar">
        <h1>🗄 AI知识库</h1>
        <span class="count" id="total-count"></span>
      </div>
      <div class="toolbar">
        <div class="search-row">
          <span class="ico">🔍</span>
          <input id="search" type="search" placeholder="搜索内容、标签、平台…" autocomplete="off">
          <span class="clear" id="search-clear" style="display:none">✕</span>
        </div>
        <div class="filter-row" id="filters">
          <button class="f-btn active" data-p="all">全部</button>
        </div>
      </div>
      <div class="list" id="list">
        <div class="loading"><div class="spinner"></div>加载中…</div>
      </div>
    </div>`;

  // Search
  const searchEl = document.getElementById('search');
  const clearEl  = document.getElementById('search-clear');
  let timer = null;
  searchEl.addEventListener('input', () => {
    clearEl.style.display = searchEl.value ? 'block' : 'none';
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.search = searchEl.value.trim();
      state.page = 0;
      loadList();
    }, 350);
  });
  clearEl.addEventListener('click', () => {
    searchEl.value = ''; clearEl.style.display = 'none';
    state.search = ''; state.page = 0; loadList();
  });

  loadFilters();
  loadList();
}

async function loadFilters() {
  const platforms = await dbPlatforms().catch(() => []);
  const wrap = document.getElementById('filters');
  if (!wrap) return;
  platforms.forEach(p => {
    const b = document.createElement('button');
    b.className = 'f-btn'; b.dataset.p = p; b.textContent = p;
    wrap.appendChild(b);
  });
  wrap.querySelectorAll('.f-btn').forEach(b => {
    b.addEventListener('click', () => {
      wrap.querySelectorAll('.f-btn').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      state.platform = b.dataset.p;
      state.page = 0;
      loadList();
    });
  });
}

async function loadList() {
  const listEl = document.getElementById('list');
  if (!listEl) return;
  listEl.innerHTML = '<div class="loading"><div class="spinner"></div>加载中…</div>';

  try {
    const { data, total } = await dbSelect({
      limit: PAGE_SIZE, offset: state.page * PAGE_SIZE,
      platform: state.platform, search: state.search
    });
    state.records = data;
    state.total   = total;

    const countEl = document.getElementById('total-count');
    if (countEl) countEl.textContent = `${total} 条`;

    if (!data.length) {
      listEl.innerHTML = `
        <div class="empty">
          <div class="e-ico">📭</div>
          <p>${state.search ? '没有匹配的记录' : '还没有记录<br>在电脑上使用 Chrome 扩展保存对话'}</p>
        </div>`;
      return;
    }

    listEl.innerHTML = data.map((r, i) => `
      <div class="card" data-idx="${i}">
        <div class="card-top">
          <span class="badge">${esc(r.platform)}</span>
          <span class="card-time">${relTime(r.saved_at)}</span>
        </div>
        ${r.question ? `<div class="card-q">Q: ${esc(r.question)}</div>` : ''}
        <div class="card-text">${esc(r.content)}</div>
        ${r.topic?.length ? `<div class="card-tags">${r.topic.map(t=>`<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}
        ${r.note ? `<div class="card-note">📝 ${esc(r.note)}</div>` : ''}
      </div>`).join('') + renderPagination(total);

    listEl.querySelectorAll('.card').forEach(card => {
      card.addEventListener('click', () => {
        const r = state.records[parseInt(card.dataset.idx)];
        if (r) renderDetail(r);
      });
    });

    listEl.querySelector('#pg-prev')?.addEventListener('click', () => { state.page--; loadList(); });
    listEl.querySelector('#pg-next')?.addEventListener('click', () => { state.page++; loadList(); });

  } catch (e) {
    listEl.innerHTML = `<div class="error-msg">加载失败：${esc(e.message)}</div>`;
  }
}

function renderPagination(total) {
  const pages = Math.ceil(total / PAGE_SIZE);
  if (pages <= 1) return '';
  return `
    <div class="pg">
      <button id="pg-prev" ${state.page === 0 ? 'disabled' : ''}>← 上页</button>
      <span class="pg-info">${state.page + 1} / ${pages}</span>
      <button id="pg-next" ${state.page >= pages - 1 ? 'disabled' : ''}>下页 →</button>
    </div>`;
}

// ── Detail view ───────────────────────────────────────
function renderDetail(r) {
  root.innerHTML = `
    <div class="detail">
      <div class="detail-bar">
        <button class="btn-back" id="btn-back">←</button>
        <h2>${esc(r.page_title || r.platform)}</h2>
      </div>
      <div class="detail-body">
        <div class="detail-meta">
          <span class="badge">${esc(r.platform)}</span>
          <span class="detail-time">${new Date(r.saved_at).toLocaleString('zh-CN')}</span>
          ${r.topic?.map(t=>`<span class="tag">${esc(t)}</span>`).join('') || ''}
        </div>
        ${r.question ? `
          <div class="detail-label">问题</div>
          <div class="detail-content" style="color:#6366f1">${esc(r.question)}</div>` : ''}
        <div class="detail-label">回答</div>
        <div class="detail-content">${esc(r.content)}</div>
        ${r.note ? `
          <div class="detail-label">备注</div>
          <div class="detail-note">${esc(r.note)}</div>` : ''}
      </div>
    </div>`;

  document.getElementById('btn-back').addEventListener('click', () => {
    renderApp();
    // 恢复之前的筛选和搜索状态
    setTimeout(() => {
      const s = document.getElementById('search');
      if (s && state.search) { s.value = state.search; document.getElementById('search-clear').style.display = 'block'; }
      document.querySelectorAll('.f-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.p === state.platform);
      });
      loadList();
    }, 0);
  });
}

// ── Boot ──────────────────────────────────────────────
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

const savedUrl = localStorage.getItem('sb_url');
const savedKey = localStorage.getItem('sb_key');

if (savedUrl && savedKey) {
  cfg = { url: savedUrl, key: savedKey };
  renderApp();
} else {
  renderSetup();
}
