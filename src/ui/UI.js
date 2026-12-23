// UI 层：顶部栏（品牌/搜索/尺度仪表）、左侧层级轨、右侧信息卡、底部时间轴、图层抽屉
import { ALL_BODIES, MOONS } from '../data/bodies.js';
import { CITIES } from '../data/coastlines.js';
import { dateFromJD } from '../core/astro.js';
import { LAYERS, LAYER_GROUPS } from '../data/layers.js';

const el = (id) => document.getElementById(id);

const ICONS = {
  logo: `<svg viewBox="0 0 28 28" fill="none"><circle cx="14" cy="14" r="4.2" fill="currentColor"/><ellipse cx="14" cy="14" rx="11.5" ry="5.2" stroke="currentColor" stroke-width="1.4" transform="rotate(-24 14 14)"/><circle cx="23.4" cy="9.4" r="2" fill="currentColor"/></svg>`,
  search: `<svg viewBox="0 0 16 16" fill="none"><circle cx="7" cy="7" r="4.6" stroke="currentColor" stroke-width="1.5"/><path d="M10.6 10.6L14 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  layers: `<svg viewBox="0 0 16 16" fill="none"><path d="M8 1.8L14.2 5 8 8.2 1.8 5 8 1.8Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M2.2 8.2L8 11.2l5.8-3M2.2 11.2L8 14.2l5.8-3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  play: `<svg viewBox="0 0 16 16" fill="currentColor"><path d="M4.5 2.6v10.8L13 8 4.5 2.6Z"/></svg>`,
  pause: `<svg viewBox="0 0 16 16" fill="currentColor"><rect x="3.4" y="2.6" width="3.2" height="10.8" rx="1"/><rect x="9.4" y="2.6" width="3.2" height="10.8" rx="1"/></svg>`,
  back: `<svg viewBox="0 0 16 16" fill="none"><path d="M9.5 3L4.5 8l5 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  close: `<svg viewBox="0 0 16 16" fill="none"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`
};

const TYPE_LABEL = {
  star: '恒星', planet: '行星', dwarf: '矮行星', minor: '小行星', comet: '彗星', moon: '卫星'
};

const SUP = { '0':'⁰','1':'¹','2':'²','3':'³','4':'⁴','5':'⁵','6':'⁶','7':'⁷','8':'⁸','9':'⁹','-':'⁻','+':'⁺' };

function sci(n) {
  if (!n) return '—';
  const e = Math.floor(Math.log10(Math.abs(n)));
  const m = n / Math.pow(10, e);
  return `${m.toFixed(2)} × 10${String(e).split('').map(c => SUP[c] || c).join('')} kg`;
}
function fmtRadius(m) {
  const km = m / 1000;
  if (km >= 10000) return `${(km / 10000).toFixed(2)} 万 km`;
  return `${Math.round(km).toLocaleString('en-US')} km`;
}
function fmtPeriod(days) {
  const d = Math.abs(days);
  if (d < 1) return `${(d * 24).toFixed(1)} 小时`;
  if (d < 400) return `${d.toFixed(2)} 天`;
  if (d < 100000) return `${(d / 365.25).toFixed(2)} 年`;
  return `${(d / 365.25).toFixed(0)} 年`;
}
function fmtRotation(days) {
  if (!days) return '—';
  const retro = days < 0 ? '（逆行）' : '';
  const d = Math.abs(days);
  if (d < 1) return `${(d * 24).toFixed(1)} 小时${retro}`;
  return `${d.toFixed(2)} 天${retro}`;
}

export class UI {
  constructor(handlers) {
    this.h = handlers;
    this.labelEls = new Map();
    this.suggestIndex = -1;
    this.suggestHits = [];
    this.scrubbing = false;
    this.build();
  }

  build() {
    const root = el('ui-root');
    root.innerHTML = `
      <header id="topbar">
        <div id="brand" class="glass">
          <div class="logo">${ICONS.logo}</div>
          <div class="brand-text">
            <h1>SOLAR <em>SYSTEM</em></h1>
            <p>代码绘制 · 零外部素材 · 真实轨道</p>
          </div>
        </div>

        <div id="search-wrap">
          <div id="search" class="glass">
            <span class="s-icon">${ICONS.search}</span>
            <input id="q" placeholder="搜索天体 · 卫星 · 城市" autocomplete="off" spellcheck="false" />
            <kbd>/</kbd>
          </div>
          <div id="suggest" class="glass"></div>
        </div>

        <div id="top-right">
          <div id="hud" class="glass">
            <div class="hud-cell"><span class="k">层级</span><span class="v" id="h-level">太阳系</span></div>
            <div class="hud-cell"><span class="k">视场</span><span class="v" id="h-fov">—</span></div>
            <div class="hud-cell"><span class="k">目标</span><span class="v" id="h-target">太阳</span></div>
            <div class="hud-cell" id="h-geo-cell"><span class="k">坐标</span><span class="v" id="h-geo">—</span></div>
          </div>
          <button id="layer-btn" class="glass icon-btn" title="图层与筛选 (L)">
            ${ICONS.layers}<span>图层</span>
          </button>
        </div>
      </header>

      <div id="scale-progress"><div id="scale-thumb"></div></div>

      <nav id="levels" class="glass" aria-label="尺度层级">
        <div class="lv" data-level="solar"><span class="dot"></span><span>太阳系</span></div>
        <div class="lv" data-level="outer"><span class="dot"></span><span>外行星</span></div>
        <div class="lv" data-level="inner"><span class="dot"></span><span>内行星</span></div>
        <div class="lv" data-level="earth"><span class="dot"></span><span>地球</span></div>
        <div class="lv" data-level="surface"><span class="dot"></span><span>地表</span></div>
      </nav>

      <aside id="info-card" class="glass">
        <div class="ic-top">
          <span class="ic-badge" id="ic-badge">恒星</span>
          <button class="ic-close" id="ic-close" title="收起信息卡">${ICONS.close}</button>
        </div>
        <h2 id="ic-name">太阳</h2>
        <div class="ic-en" id="ic-en">Sun</div>
        <p class="ic-desc" id="ic-desc"></p>
        <div class="ic-stats" id="ic-stats"></div>
        <div class="ic-live" id="ic-live"></div>
      </aside>

      <div id="exit-surface" class="glass" role="button">${ICONS.back}<span>返回太空</span></div>

      <footer id="timeline" class="glass">
        <div class="tl-row">
          <button id="tl-play" class="tl-main" title="播放 / 暂停 (空格)"></button>
          <div class="tl-date">
            <span id="tl-date">—</span>
            <small id="tl-speed-label">已暂停</small>
          </div>
          <div class="tl-slider">
            <input type="range" id="time-range" min="0" max="1000" value="0" aria-label="时间轴" />
            <div class="tl-ticks"><span>2000</span><span>2025</span><span>2050</span><span>2075</span><span>2100</span></div>
          </div>
          <div id="speed" title="时间流速">
            <button data-s="1" class="active">实时</button>
            <button data-s="60">1分/秒</button>
            <button data-s="3600">1时/秒</button>
            <button data-s="86400">1天/秒</button>
            <button data-s="2592000">1月/秒</button>
            <button data-s="31536000">1年/秒</button>
          </div>
          <button id="tl-now" title="跳回当前时刻 (T)">现在</button>
        </div>
      </footer>

      <div id="help" class="glass">
        <span><b>滚轮</b>缩放</span><span><b>拖拽</b>平移/旋转</span><span><b>点击</b>聚焦</span>
        <span><b>双击</b>放大/聚焦</span>
        <span><kbd>F</kbd>聚焦</span><span><kbd>空格</kbd>暂停</span><span><kbd>ESC</kbd>返回</span>
        <span><kbd>0-9</kbd>天体</span><span><kbd>T</kbd>现在</span><span><kbd>R</kbd>复位</span>
      </div>

      <div id="layer-panel" class="glass">
        <div class="lp-head">
          <div><b>图层与筛选</b><small>所有信息可独立隐藏</small></div>
          <button id="lp-close" class="ic-close" title="关闭">${ICONS.close}</button>
        </div>
        <div class="lp-actions">
          <button id="lp-min">精简模式</button>
          <button id="lp-all">全部显示</button>
        </div>
        <div id="lp-body"></div>
      </div>

      <div id="labels"></div>
      <div id="hover-tip" class="glass"></div>
      <div id="surface-probe" class="glass"></div>
      <div id="toast"></div>
    `;

    // 「现在」按钮
    el('tl-now').onclick = () => this.h.onNow && this.h.onNow();

    // 图层面板
    const lpBody = el('lp-body');
    for (const group of LAYER_GROUPS) {
      const title = document.createElement('div');
      title.className = 'lp-group';
      title.textContent = group;
      lpBody.appendChild(title);
      for (const l of LAYERS.filter(x => x.group === group)) {
        const row = document.createElement('label');
        row.className = 'lp-row';
        const cb = document.createElement('input');
        cb.type = 'checkbox'; cb.checked = l.default; cb.dataset.layer = l.id;
        cb.onchange = () => this.h.onLayer && this.h.onLayer(l.id, cb.checked);
        const sw = document.createElement('span'); sw.className = 'switch';
        const span = document.createElement('span'); span.className = 'lp-name'; span.textContent = l.name;
        row.append(cb, sw, span);
        lpBody.appendChild(row);
      }
    }
    const toggleLayers = () => el('layer-panel').classList.toggle('open');
    el('layer-btn').onclick = toggleLayers;
    el('lp-close').onclick = () => el('layer-panel').classList.remove('open');
    el('lp-min').onclick = () => this.h.onLayersPreset && this.h.onLayersPreset('min');
    el('lp-all').onclick = () => this.h.onLayersPreset && this.h.onLayersPreset('all');

    // 层级导航
    el('levels').querySelectorAll('.lv').forEach(d => {
      d.onclick = () => this.h.onLevel && this.h.onLevel(d.dataset.level);
    });

    // 时间轴
    const range = el('time-range');
    range.addEventListener('pointerdown', () => { this.scrubbing = true; });
    range.addEventListener('pointerup', () => { this.scrubbing = false; });
    range.addEventListener('change', () => { this.scrubbing = false; });
    range.oninput = () => this.h.onTimeScrub && this.h.onTimeScrub(+range.value / 1000);
    el('tl-play').onclick = () => this.h.onPlay && this.h.onPlay(!this.playing);
    el('speed').onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      this.setSpeedActive(+b.dataset.s);
      this.h.onSpeed && this.h.onSpeed(+b.dataset.s);
    };
    this.setSpeedActive(1);

    // 返回太空按钮
    el('exit-surface').onclick = () => this.h.onExitSurface && this.h.onExitSurface();
    el('ic-close').onclick = () => { el('info-card').classList.remove('open'); this.infoClosed = true; };
    // 标签点击聚焦
    el('labels').addEventListener('click', (e) => {
      const node = e.target.closest('.label');
      if (node && node.dataset.id && this.h.onLabelClick) this.h.onLabelClick(node.dataset.id);
    });

    // 搜索
    this.items = [
      ...ALL_BODIES.map(b => ({ name: b.name, en: b.en || '', sub: TYPE_LABEL[b.type] || '', kind: 'body', data: b })),
      ...MOONS.map(b => ({ name: b.name, en: b.en || '', sub: '卫星', kind: 'body', data: b })),
      ...CITIES.map(c => ({ name: c.name, en: '', sub: `${Math.abs(c.lat).toFixed(1)}°${c.lat >= 0 ? 'N' : 'S'} ${Math.abs(c.lon).toFixed(1)}°${c.lon >= 0 ? 'E' : 'W'}`, kind: 'city', data: c }))
    ];
    const q = el('q');
    q.oninput = () => this.showSuggest(q.value.trim());
    q.onfocus = () => this.showSuggest(q.value.trim());
    q.onkeydown = (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!this.suggestHits.length) return;
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        this.suggestIndex = (this.suggestIndex + dir + this.suggestHits.length) % this.suggestHits.length;
        this.renderSuggestActive();
      } else if (e.key === 'Enter') {
        const item = this.suggestHits[this.suggestIndex] || this.suggestHits[0];
        if (item) this.pick(item);
      } else if (e.key === 'Escape') {
        el('suggest').classList.remove('open'); this.suggestIndex = -1; q.blur();
      }
    };
    document.addEventListener('click', (e) => {
      if (!el('search-wrap').contains(e.target)) el('suggest').classList.remove('open');
    });
    // 全局快捷键：/ 聚焦搜索框，L 打开图层
    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      if (e.key === '/') { e.preventDefault(); q.focus(); q.select(); }
      if (e.key.toLowerCase() === 'l') toggleLayers();
    });
  }

  // ---------- 搜索 ----------
  showSuggest(text) {
    const box = el('suggest');
    this.suggestIndex = -1;
    if (!text) {
      box.classList.remove('open');
      this.suggestHits = [];
      return;
    }
    const lower = text.toLowerCase();
    this.suggestHits = this.items
      .map(i => {
        let score = -1;
        if (i.name === text) score = 100;
        else if (i.name.startsWith(text)) score = 80;
        else if (i.name.includes(text)) score = 60;
        else if (i.en && i.en.toLowerCase().startsWith(lower)) score = 55;
        else if (i.en && i.en.toLowerCase().includes(lower)) score = 40;
        else if (i.sub && i.sub.toLowerCase().includes(lower)) score = 10;
        return score >= 0 ? { item: i, score } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score)
      .slice(0, 9)
      .map(x => x.item);

    box.innerHTML = this.suggestHits.length
      ? this.suggestHits.map((h, i) => `
          <div class="sug" data-i="${i}">
            <span class="sug-name">${h.name}</span>
            <span class="sug-en">${h.en || ''}</span>
            <span class="sug-sub">${h.sub}</span>
          </div>`).join('')
      : '<div class="sug-empty">无匹配结果</div>';
    box.classList.add('open');
    box.querySelectorAll('.sug[data-i]').forEach(d => {
      d.onclick = () => this.pick(this.suggestHits[+d.dataset.i]);
    });
  }

  renderSuggestActive() {
    el('suggest').querySelectorAll('.sug').forEach((d, i) => {
      d.classList.toggle('active', i === this.suggestIndex);
      if (i === this.suggestIndex) d.scrollIntoView({ block: 'nearest' });
    });
  }

  pick(item) {
    el('suggest').classList.remove('open');
    el('q').value = item.name;
    el('q').blur();
    this.suggestIndex = -1;
    this.h.onSearch && this.h.onSearch(item);
  }

  // ---------- 时间 ----------
  setTime(jd) {
    const d = dateFromJD(jd);
    const pad = (n) => String(n).padStart(2, '0');
    const txt = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}  ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
    if (txt !== this._timeTxt) { this._timeTxt = txt; el('tl-date').textContent = txt; }
    if (!this.scrubbing) {
      const val = Math.round(Math.max(0, Math.min(1, (jd - 2451545.0) / 36525)) * 1000);
      if (val !== this._rangeVal) { this._rangeVal = val; el('time-range').value = val; }
    }
  }

  setPlaying(on) {
    this.playing = on;
    el('tl-play').innerHTML = on ? ICONS.pause : ICONS.play;
    el('tl-play').classList.toggle('playing', on);
    el('tl-speed-label').textContent = on ? this.speedLabel || '播放中' : '已暂停';
  }

  setSpeedActive(s) {
    el('speed').querySelectorAll('button').forEach(b => b.classList.toggle('active', +b.dataset.s === s));
    const b = el('speed').querySelector(`button[data-s="${s}"]`);
    this.speedLabel = b ? b.textContent : '';
    if (this.playing) el('tl-speed-label').textContent = this.speedLabel;
  }

  // ---------- HUD ----------
  /** 写 HUD 并缓存上次值：仅在文本/进度变化时触碰 DOM（每帧调用也几乎零开销） */
  setHUD({ level, fov, target, geo, logFrac, surface }) {
    const c = this._hud || (this._hud = {});
    const geoText = geo || '—';
    if (c.level !== level) { c.level = level; el('h-level').textContent = level; }
    if (c.fov !== fov) { c.fov = fov; el('h-fov').textContent = fov; }
    if (c.target !== target) { c.target = target; el('h-target').textContent = target; }
    if (c.geo !== geoText) {
      c.geo = geoText;
      el('h-geo').textContent = geoText;
      el('h-geo-cell').style.display = geo ? '' : 'none';
    }
    const frac = Math.max(0, Math.min(1, logFrac));
    const pct = Math.round(frac * 1000) / 10;
    if (c.pct !== pct) { c.pct = pct; el('scale-thumb').style.left = pct + '%'; }
    if (c.surface !== !!surface) { c.surface = !!surface; el('exit-surface').classList.toggle('show', !!surface); }
  }

  setActiveLevel(level) {
    if (this._activeLevel === level) return;
    this._activeLevel = level;
    el('levels').querySelectorAll('.lv').forEach(d => d.classList.toggle('active', d.dataset.level === level));
  }

  setUiVisible(id, on) {
    const map = { uiBrand: 'brand', uiHud: 'hud', uiInfo: 'info-card', uiTime: 'timeline', uiLevels: 'levels', uiHelp: 'help' };
    const node = el(map[id]);
    if (!node) return;
    if (id === 'uiInfo') {
      node.style.display = on ? '' : 'none';
      if (on) { this.infoClosed = false; if (this._lastInfo) this.setInfo(this._lastInfo.body, this._lastInfo.extra); }
      return;
    }
    node.style.display = on ? '' : 'none';
    if (id === 'uiTime') el('scale-progress').style.display = on ? '' : 'none';
  }

  setLayerChecked(id, on) {
    const cb = el('lp-body').querySelector(`input[data-layer="${id}"]`);
    if (cb) cb.checked = on;
  }

  // ---------- 信息卡 ----------
  setInfo(body, extra = {}) {
    if (!body) return;
    this._lastInfo = { body, extra };
    const card = el('info-card');
    el('ic-badge').textContent = TYPE_LABEL[body.type] || '天体';
    el('ic-name').textContent = body.name;
    el('ic-en').textContent = body.en || '';
    el('ic-desc').textContent = body.desc || '';

    const rows = [];
    if (body.type === 'moon') {
      rows.push(['母星', extra.parentName || '—']);
      rows.push(['轨道半径', fmtRadius(body.a)]);
      rows.push(['公转周期', fmtPeriod(body.period)]);
      rows.push(['半径', fmtRadius(body.radius)]);
      if (body.mass) rows.push(['质量', sci(body.mass)]);
      if (body.gravity != null) rows.push(['表面重力', `${body.gravity} m/s²`]);
      if (body.temp != null) rows.push(['平均温度', `${body.temp} °C`]);
    } else {
      if (body.a) rows.push(['轨道半长轴', `${body.a.toFixed(2)} AU`]);
      if (body.period) rows.push(['公转周期', fmtPeriod(body.period)]);
      if (body.rotation) rows.push(['自转周期', fmtRotation(body.rotation)]);
      rows.push(['平均半径', fmtRadius(body.radius)]);
      if (body.mass) rows.push(['质量', sci(body.mass)]);
      if (body.gravity != null) rows.push(['表面重力', `${body.gravity} m/s²`]);
      if (body.temp != null) rows.push(['平均温度', `${body.temp} °C`]);
      if (body.tilt) rows.push(['转轴倾角', `${body.tilt}°`]);
      if (body.moons != null && body.type !== 'star') rows.push(['已知卫星', `${body.moons} 颗`]);
      if (body.albedo != null && body.type !== 'star') rows.push(['反照率', `${body.albedo}`]);
    }
    el('ic-stats').innerHTML = rows.map(([k, v]) => `<div class="stat"><span class="k">${k}</span><span class="v">${v}</span></div>`).join('');
    el('ic-live').textContent = '';
    card.classList.add('open');
  }

  setInfoLive(text) {
    const node = el('ic-live');
    if (node && node.textContent !== text) node.textContent = text;
  }

  toast(msg) {
    const t = el('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }

  /** 近地地表光标探针（海拔 / 经纬度读数） */
  setProbe(info) {
    const node = el('surface-probe');
    if (!node) return;
    if (!info) { node.classList.remove('show'); return; }
    if (node.textContent !== info.text) node.textContent = info.text;
    const w = node.offsetWidth || 220;
    const x = Math.max(w / 2 + 10, Math.min(innerWidth - w / 2 - 10, info.x));
    const y = Math.max(44, info.y - 18);
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    node.classList.add('show');
  }

  /** 悬停天体名称提示 */
  setHover(info) {
    const tip = el('hover-tip');
    if (!tip) return;
    if (!info) { tip.classList.remove('show'); return; }
    tip.textContent = info.name;
    tip.style.left = `${info.x + 14}px`;
    tip.style.top = `${info.y - 26}px`;
    tip.classList.add('show');
  }

  // ---------- 天体标签 ----------
  updateLabels(items) {
    const layer = el('labels');
    const seen = new Set();
    for (const it of items) {
      seen.add(it.id);
      let node = this.labelEls.get(it.id);
      if (!node) {
        node = document.createElement('div');
        node.className = 'label ' + (it.cls || '');
        node.dataset.id = it.id;
        node.innerHTML = `<i></i><span>${it.name}</span>`;
        layer.appendChild(node);
        this.labelEls.set(it.id, node);
      }
      if (it.visible && it.x > -100 && it.x < innerWidth + 100 && it.y > -100 && it.y < innerHeight + 100) {
        node.style.display = '';
        node.style.transform = `translate(${it.x.toFixed(1)}px, ${it.y.toFixed(1)}px)`;
        node.style.opacity = it.opacity ?? 0.9;
      } else node.style.display = 'none';
    }
    for (const [id, node] of this.labelEls) if (!seen.has(id)) node.style.display = 'none';
  }
}
