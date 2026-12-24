// UI 层：顶部栏（品牌/搜索/尺度仪表）、左侧层级轨、右侧信息卡、底部时间轴、图层抽屉、帮助面板
import { ALL_BODIES, MOONS } from '../data/bodies.js';
import { CITIES, FEATURE_LABELS } from '../data/coastlines.js';
import { dateFromJD } from '../core/astro.js';
import { LAYERS, LAYER_GROUPS } from '../data/layers.js';

const el = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s || '').toLowerCase().replace(/[\s'’\-·.]/g, '');
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* 隐私模式忽略 */ } }
};
const REDUCE = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// 拼音/英文别名（供中文输入法之外的检索方式）
const PY_BODY = {
  sun: 'taiyang', mercury: 'shuixing', venus: 'jinxing', earth: 'diqiu', mars: 'huoxing',
  jupiter: 'muxing', saturn: 'tuxing', uranus: 'tianwangxing', neptune: 'haiwangxing',
  pluto: 'mingwangxing', ceres: 'gushenxing', eris: 'yishenxing', makemake: 'niaoshenxing',
  haumea: 'renshenxing', vesta: 'zaoshenxing', pallas: 'zhishenxing', hygiea: 'jianshenxing',
  halley: 'haleyuixing', encke: 'enkekuixing', '67p': 'chuliumofu gelaximengke', moon: 'yueliang yueqiu'
};

const ICONS = {
  logo: `<svg viewBox="0 0 28 28" fill="none"><circle cx="14" cy="14" r="4.2" fill="currentColor"/><ellipse cx="14" cy="14" rx="11.5" ry="5.2" stroke="currentColor" stroke-width="1.4" transform="rotate(-24 14 14)"/><circle cx="23.4" cy="9.4" r="2" fill="currentColor"/></svg>`,
  search: `<svg viewBox="0 0 16 16" fill="none"><circle cx="7" cy="7" r="4.6" stroke="currentColor" stroke-width="1.5"/><path d="M10.6 10.6L14 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  layers: `<svg viewBox="0 0 16 16" fill="none"><path d="M8 1.8L14.2 5 8 8.2 1.8 5 8 1.8Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M2.2 8.2L8 11.2l5.8-3M2.2 11.2L8 14.2l5.8-3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  play: `<svg viewBox="0 0 16 16" fill="currentColor"><path d="M4.5 2.6v10.8L13 8 4.5 2.6Z"/></svg>`,
  pause: `<svg viewBox="0 0 16 16" fill="currentColor"><rect x="3.4" y="2.6" width="3.2" height="10.8" rx="1"/><rect x="9.4" y="2.6" width="3.2" height="10.8" rx="1"/></svg>`,
  back: `<svg viewBox="0 0 16 16" fill="none"><path d="M9.5 3L4.5 8l5 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  share: `<svg viewBox="0 0 16 16" fill="none"><circle cx="12" cy="3.4" r="2" stroke="currentColor" stroke-width="1.4"/><circle cx="4" cy="8" r="2" stroke="currentColor" stroke-width="1.4"/><circle cx="12" cy="12.6" r="2" stroke="currentColor" stroke-width="1.4"/><path d="M5.8 7.1l4.4-2.6M5.8 8.9l4.4 2.6" stroke="currentColor" stroke-width="1.3"/></svg>`,
  close: `<svg viewBox="0 0 16 16" fill="none"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`
};

const TYPE_LABEL = {
  star: '恒星', planet: '行星', dwarf: '矮行星', minor: '小行星', comet: '彗星', moon: '卫星'
};
const FEATURE_KIND = { ocean: '海洋', land: '大洲/岛屿', feature: '地貌' };

const SUP = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻', '+': '⁺' };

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

const HELP_ROWS = [
  ['滚轮', '缩放（锚定光标）'],
  ['拖拽', '轨道旋转 / 地表平移'],
  ['右键 / Shift+拖拽', '地表倾斜视角与朝向'],
  ['双指捏合 / 双指拖动', '缩放 · 倾斜与旋转'],
  ['单击', '聚焦天体 / 地表钉住探针'],
  ['双击', '放大 / 聚焦'],
  ['F', '聚焦当前天体'],
  ['Enter', '聚焦画面中心天体 / 展开信息卡'],
  ['空格', '播放 / 暂停时间'],
  ['+ / −', '缩放'],
  ['T', '回到当前时刻'],
  ['J', '打开时间跳转（日期输入 / 倒放 / ±1 天）'],
  ['U', '复制当前视角分享链接'],
  ['R', '复位视角'],
  ['C', '进入地球近地'],
  ['L', '图层与筛选'],
  ['/', '搜索天体 · 城市 · 地名'],
  ['0–9', '聚焦太阳与行星'],
  ['方向键 / WASD', '旋转轨道视角 · 地表平移'],
  ['Q / E', '地表倾斜视角'],
  ['?', '打开 / 关闭本帮助'],
  ['Esc', '关闭面板 / 返回上一层']
];

export class UI {
  constructor(handlers) {
    this.h = handlers;
    this.labelEls = new Map();
    this.suggestIndex = -1;
    this.suggestHits = [];
    this.scrubbing = false;
    this._uiInfoOn = true;
    this._lastInfo = null;
    // 信息卡折叠偏好：记忆上次选择；首次访问移动端默认收起以免遮挡场景
    const saved = store.get('skyspan.infoClosed');
    this.infoClosed = saved === '1' || (saved == null && typeof innerWidth !== 'undefined' && innerWidth <= 760);
    this.build();
  }

  build() {
    const root = el('ui-root');
    root.innerHTML = `
      <header id="topbar">
        <div id="brand" class="glass">
          <div class="logo">${ICONS.logo}</div>
          <div class="brand-text">
            <h1>SKY<em>SPAN</em></h1>
            <p>代码绘制 · 零外部素材 · 真实轨道</p>
          </div>
        </div>

        <div id="search-wrap">
          <div id="search" class="glass" role="search">
            <span class="s-icon">${ICONS.search}</span>
            <input id="q" placeholder="搜索天体 · 城市 · 地名" autocomplete="off" spellcheck="false"
              role="combobox" aria-label="搜索天体、城市或地名" aria-autocomplete="list" aria-expanded="false" aria-controls="suggest" />
            <button id="q-clear" type="button" title="清空搜索" aria-label="清空搜索">${ICONS.close}</button>
            <kbd aria-hidden="true">/</kbd>
          </div>
          <div id="suggest" class="glass" role="listbox" aria-label="搜索建议"></div>
        </div>

        <div id="top-right">
          <span id="refine-badge" aria-hidden="true" title="地表细节正在逐帧细化"><i></i>细化中</span>
          <div id="hud" class="glass">
            <div class="hud-cell h-level" data-id="level"><span class="k">层级</span><span class="v" id="h-level">太阳系</span></div>
            <div class="hud-cell h-fov" data-id="fov"><span class="k">视场</span><span class="v" id="h-fov">—</span></div>
            <div class="hud-cell h-target" data-id="target"><span class="k">目标</span><span class="v" id="h-target">太阳</span></div>
            <div class="hud-cell h-geo" data-id="geo" id="h-geo-cell"><span class="k">坐标</span><span class="v" id="h-geo">—</span></div>
          </div>
          <button id="share-btn" class="glass icon-btn" type="button" title="复制当前视角链接 (U)" aria-label="复制当前视角链接">${ICONS.share}<span>分享</span></button>
          <button id="layer-btn" class="glass icon-btn" type="button" title="图层与筛选 (L)" aria-label="图层与筛选" aria-expanded="false" aria-controls="layer-panel">
            ${ICONS.layers}<span>图层</span>
          </button>
        </div>
      </header>

      <div id="scale-progress" aria-hidden="true"><div id="scale-thumb"></div></div>

      <nav id="levels" class="glass" aria-label="尺度层级">
        <button class="lv" type="button" data-level="solar"><span class="dot"></span><span>太阳系</span></button>
        <button class="lv" type="button" data-level="outer"><span class="dot"></span><span>外行星</span></button>
        <button class="lv" type="button" data-level="inner"><span class="dot"></span><span>内行星</span></button>
        <button class="lv" type="button" data-level="earth"><span class="dot"></span><span>地球</span></button>
        <button class="lv" type="button" data-level="surface"><span class="dot"></span><span>地表</span></button>
      </nav>

      <aside id="info-card" class="glass" aria-label="天体信息">
        <div class="ic-top">
          <span class="ic-badge" id="ic-badge">恒星</span>
          <button class="ic-close" id="ic-close" type="button" title="收起信息卡" aria-label="收起信息卡">${ICONS.close}</button>
        </div>
        <h2 id="ic-name">太阳</h2>
        <div class="ic-en" id="ic-en">Sun</div>
        <p class="ic-desc" id="ic-desc"></p>
        <div class="ic-stats" id="ic-stats"></div>
        <div class="ic-live" id="ic-live"></div>
      </aside>
      <button id="ic-restore" class="glass" type="button" title="显示信息卡" aria-controls="info-card">查看详情</button>

      <button id="exit-surface" class="glass" type="button">${ICONS.back}<span>返回太空</span></button>

      <footer id="timeline" class="glass" aria-label="时间控制">
        <div class="tl-row">
          <button id="tl-play" class="tl-main" type="button" title="播放 / 暂停 (空格)" aria-label="播放时间" aria-pressed="false"></button>
          <button class="tl-date" id="tl-date-btn" type="button" title="点击跳转日期时间 (J)" aria-haspopup="dialog" aria-expanded="false" aria-controls="tl-pop">
            <span id="tl-date">—</span>
            <small id="tl-speed-label">已暂停</small>
          </button>
          <div class="tl-slider">
            <input type="range" id="time-range" min="0" max="1000" value="0" aria-label="时间轴（2000–2100）" />
            <div class="tl-ticks" aria-hidden="true"><span>2000</span><span>2025</span><span>2050</span><span>2075</span><span>2100</span></div>
          </div>
          <select id="speed-select" aria-label="时间流速"></select>
          <div id="speed" role="group" aria-label="时间流速">
            <button type="button" data-s="1">实时</button>
            <button type="button" data-s="60">1分/秒</button>
            <button type="button" data-s="3600">1时/秒</button>
            <button type="button" data-s="86400">1天/秒</button>
            <button type="button" data-s="2592000">1月/秒</button>
            <button type="button" data-s="31536000">1年/秒</button>
          </div>
          <button id="tl-now" type="button" title="跳回当前时刻 (T)">现在</button>
        </div>
      </footer>

      <div id="tl-pop" class="glass" role="dialog" aria-label="时间跳转" aria-hidden="true">
        <div class="tp-head">
          <div><b>时间跳转</b><small>UTC 时刻 · 范围 2000–2100</small></div>
          <button id="tp-close" class="ic-close" type="button" aria-label="关闭时间跳转">${ICONS.close}</button>
        </div>
        <div class="tp-row">
          <input type="datetime-local" id="tl-jump" step="60" aria-label="跳转到 UTC 日期时间" />
          <button id="tp-apply" type="button">跳转</button>
        </div>
        <div class="tp-row tp-actions">
          <button id="tl-prev" type="button" title="提前 1 天">−1 天</button>
          <button id="tl-next" type="button" title="推后 1 天">+1 天</button>
          <button id="tl-rev" type="button" aria-pressed="false" title="时间倒放">倒放</button>
          <button id="tl-now2" type="button">现在</button>
        </div>
      </div>

      <button id="help" class="glass" type="button" title="快捷键与操作说明 (?)" aria-label="快捷键与操作说明" aria-expanded="false" aria-controls="help-panel">?</button>
      <div id="help-panel" class="glass" role="dialog" aria-label="快捷键与操作说明">
        <div class="hp-head">
          <div><b>快捷键与操作</b><small>鼠标 / 触屏均可</small></div>
          <button id="hp-close" class="ic-close" type="button" aria-label="关闭帮助">${ICONS.close}</button>
        </div>
        <div class="hp-grid">
          ${HELP_ROWS.map(([k, d]) => `<kbd>${k}</kbd><span>${d}</span>`).join('')}
        </div>
      </div>

      <div id="layer-panel" class="glass" role="dialog" aria-label="图层与筛选" aria-hidden="true">
        <div class="lp-top">
          <div class="lp-head">
            <div><b>图层与筛选</b><small>所有信息可独立隐藏</small></div>
            <button id="lp-close" class="ic-close" type="button" title="关闭" aria-label="关闭图层面板">${ICONS.close}</button>
          </div>
          <div class="lp-actions">
            <button id="lp-min" type="button" title="恢复默认精简图层">恢复精简</button>
            <button id="lp-all" type="button" title="显示全部图层">全部显示</button>
          </div>
        </div>
        <div id="lp-body"></div>
      </div>

      <div id="labels"></div>
      <div id="hover-tip" role="tooltip"></div>
      <div id="probe-pin" aria-hidden="true"></div>
      <div id="surface-probe"></div>
      <div id="toast" role="status" aria-live="polite"></div>
    `;

    // 「现在」按钮
    el('tl-now').onclick = () => this.h.onNow && this.h.onNow();
    el('tl-now2').onclick = () => { this.h.onNow && this.h.onNow(); this.closeTimePop(); };

    // 分享视角
    el('share-btn').onclick = () => this.h.onShare && this.h.onShare();

    // 时间跳转弹层
    el('tl-date-btn').onclick = () => {
      if (el('tl-pop').classList.contains('open')) this.closeTimePop(); else this.openTimePop();
    };
    el('tp-close').onclick = () => this.closeTimePop();
    el('tp-apply').onclick = () => {
      const v = el('tl-jump').value;
      if (v && this.h.onTimeJump) this.h.onTimeJump(v);
    };
    el('tl-jump').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); const v = el('tl-jump').value; if (v && this.h.onTimeJump) this.h.onTimeJump(v); }
    });
    el('tl-prev').onclick = () => this.h.onStepDays && this.h.onStepDays(-1);
    el('tl-next').onclick = () => this.h.onStepDays && this.h.onStepDays(1);
    el('tl-rev').onclick = () => this.h.onReverse && this.h.onReverse(!this.reverse);
    el('tl-pop').addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const f = [...el('tl-pop').querySelectorAll('button, input')].filter(n => !n.disabled && n.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });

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
    const panel = el('layer-panel');
    el('layer-btn').onclick = () => {
      if (panel.classList.contains('open')) this.closePanel(); else this.openPanel();
    };
    el('lp-close').onclick = () => this.closePanel();
    el('lp-min').onclick = () => this.h.onLayersPreset && this.h.onLayersPreset('min');
    el('lp-all').onclick = () => this.h.onLayersPreset && this.h.onLayersPreset('all');
    // 面板内 Tab 焦点圈定
    panel.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const f = [...panel.querySelectorAll('button, input[type="checkbox"]')].filter(n => !n.disabled);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });

    // 帮助面板
    el('help').onclick = () => this.toggleHelp();
    el('hp-close').onclick = () => this.closeHelp();

    // 层级导航
    el('levels').querySelectorAll('.lv').forEach(d => {
      d.onclick = () => this.h.onLevel && this.h.onLevel(d.dataset.level);
    });

    // 时间轴
    const range = el('time-range');
    range.addEventListener('pointerdown', () => { this.scrubbing = true; });
    range.addEventListener('pointerup', () => { this.scrubbing = false; });
    range.addEventListener('change', () => { this.scrubbing = false; });
    range.addEventListener('pointercancel', () => { this.scrubbing = false; });
    range.oninput = () => this.h.onTimeScrub && this.h.onTimeScrub(+range.value / 1000);
    el('tl-play').onclick = () => this.h.onPlay && this.h.onPlay(!this.playing);
    const speedSel = el('speed-select');
    speedSel.innerHTML = [...el('speed').querySelectorAll('button')]
      .map(b => `<option value="${b.dataset.s}">${b.textContent}</option>`).join('');
    speedSel.onchange = () => {
      const s = +speedSel.value;
      this.setSpeedActive(s);
      this.h.onSpeed && this.h.onSpeed(s);
    };
    el('speed').onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      this.setSpeedActive(+b.dataset.s);
      this.h.onSpeed && this.h.onSpeed(+b.dataset.s);
    };
    this.setSpeedActive(1);

    // 返回太空 / 信息卡折叠与恢复
    el('exit-surface').onclick = () => this.h.onExitSurface && this.h.onExitSurface();
    const persistInfo = () => store.set('skyspan.infoClosed', this.infoClosed ? '1' : '0');
    el('ic-close').onclick = () => {
      this.infoClosed = true;
      persistInfo();
      el('info-card').classList.remove('open');
      this._syncRestore();
    };
    el('ic-restore').onclick = () => {
      this.infoClosed = false;
      persistInfo();
      if (this._lastInfo) this.setInfo(this._lastInfo.body, this._lastInfo.extra);
      else this._syncRestore();
    };

    // 标签点击/键盘聚焦
    const labels = el('labels');
    labels.addEventListener('click', (e) => {
      const node = e.target.closest('.label');
      if (node && node.dataset.id && this.h.onLabelClick) this.h.onLabelClick(node.dataset.id);
    });
    labels.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const node = e.target.closest('.label');
      if (node && node.dataset.id && this.h.onLabelClick) {
        e.preventDefault();
        this.h.onLabelClick(node.dataset.id);
      }
    });

    // 探针复制
    const probe = el('surface-probe');
    probe.title = '点击复制坐标';
    const copyProbe = () => {
      if (!this._probeInfo) return;
      const txt = this._probeInfo.text;
      const done = () => this.toast('已复制：' + txt);
      const fallback = () => {
        try {
          const ta = document.createElement('textarea');
          ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
          document.body.appendChild(ta); ta.select();
          const ok = document.execCommand('copy');
          ta.remove();
          return ok;
        } catch { return false; }
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(done, () => { if (fallback()) done(); });
      } else if (fallback()) done();
    };
    probe.addEventListener('click', copyProbe);
    probe.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); copyProbe(); }
    });

    // 搜索数据源：天体 + 卫星 + 城市 + 地名
    this.items = [
      ...ALL_BODIES.map(b => ({ name: b.name, en: b.en || '', py: PY_BODY[b.id] || '', kind: 'body', kindLabel: TYPE_LABEL[b.type] || '天体', sub: '', data: b })),
      ...MOONS.map(b => ({ name: b.name, en: b.en || '', py: PY_BODY[b.id] || '', kind: 'body', kindLabel: '卫星', sub: '', data: b })),
      ...CITIES.map(c => ({
        name: c.name, en: c.en || '', py: c.py || '', kind: 'city', kindLabel: '城市',
        sub: `${Math.abs(c.lat).toFixed(1)}°${c.lat >= 0 ? 'N' : 'S'} ${Math.abs(c.lon).toFixed(1)}°${c.lon >= 0 ? 'E' : 'W'}`, data: c
      })),
      ...FEATURE_LABELS.map(f => ({ name: f.name, en: f.en || '', py: f.py || '', kind: 'place', kindLabel: FEATURE_KIND[f.type] || '地名', sub: '', data: f }))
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
        el('suggest').classList.remove('open');
        q.setAttribute('aria-expanded', 'false');
        this.suggestIndex = -1;
        q.blur();
      }
    };
    el('q-clear').onclick = () => { q.value = ''; q.focus(); this.showSuggest(''); };

    // 点击面板/搜索外部关闭浮层
    document.addEventListener('pointerdown', (e) => {
      if (panel.classList.contains('open') && !panel.contains(e.target) && !el('layer-btn').contains(e.target)) this.closePanel(false);
      const hp = el('help-panel');
      if (hp.classList.contains('open') && !hp.contains(e.target) && !el('help').contains(e.target)) this.closeHelp();
      const tp = el('tl-pop');
      if (tp.classList.contains('open') && !tp.contains(e.target) && !el('tl-date-btn').contains(e.target)) this.closeTimePop();
      if (!el('search-wrap').contains(e.target)) {
        el('suggest').classList.remove('open');
        q.setAttribute('aria-expanded', 'false');
      }
    });

    // 全局快捷键：/ 搜索，L 图层，? 帮助
    window.addEventListener('keydown', (e) => {
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === '/') { e.preventDefault(); q.focus(); q.select(); }
      else if (e.key === '?' || e.key === 'F1') { e.preventDefault(); this.toggleHelp(); }
      else if (e.key.toLowerCase() === 'l') { e.preventDefault(); if (panel.classList.contains('open')) this.closePanel(); else this.openPanel(); }
    });
  }

  // ---------- 浮层面板 ----------
  openPanel() {
    const panel = el('layer-panel');
    if (panel.classList.contains('open')) return;
    this.closeHelp();
    this._panelPrevFocus = document.activeElement;
    panel.classList.add('open');
    panel.setAttribute('aria-hidden', 'false');
    el('layer-btn').setAttribute('aria-expanded', 'true');
    const f = panel.querySelector('button, input');
    if (f) setTimeout(() => { if (panel.classList.contains('open')) f.focus({ preventScroll: true }); }, 60);
  }

  closePanel(restore = true) {
    const panel = el('layer-panel');
    if (!panel.classList.contains('open')) return;
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
    el('layer-btn').setAttribute('aria-expanded', 'false');
    if (restore) {
      const prev = this._panelPrevFocus;
      const target = prev && prev !== document.body && prev.focus ? prev : el('layer-btn');
      target.focus({ preventScroll: true });
    }
  }

  toggleHelp() {
    const hp = el('help-panel');
    if (hp.classList.contains('open')) this.closeHelp();
    else {
      this.closePanel(false);
      hp.classList.add('open');
      el('help').setAttribute('aria-expanded', 'true');
    }
  }

  closeHelp() {
    const hp = el('help-panel');
    if (!hp || !hp.classList.contains('open')) return;
    hp.classList.remove('open');
    el('help').setAttribute('aria-expanded', 'false');
  }

  /** Esc：优先关闭最上层浮层；返回 true 表示已处理 */
  closeTopPanel() {
    if (el('tl-pop').classList.contains('open')) { this.closeTimePop(); return true; }
    if (el('help-panel').classList.contains('open')) { this.closeHelp(); return true; }
    if (el('layer-panel').classList.contains('open')) { this.closePanel(); return true; }
    if (el('suggest').classList.contains('open')) {
      el('suggest').classList.remove('open');
      el('q').setAttribute('aria-expanded', 'false');
      return true;
    }
    return false;
  }

  // ---------- 搜索 ----------
  showSuggest(text) {
    const box = el('suggest');
    const qEl = el('q');
    const hasText = !!qEl.value;
    el('q-clear').hidden = !hasText;
    el('search').classList.toggle('has-text', hasText);
    this.suggestIndex = -1;
    qEl.setAttribute('aria-expanded', 'false');
    qEl.removeAttribute('aria-activedescendant');
    const raw = String(text || '').trim();
    if (!raw) {
      box.classList.remove('open');
      this.suggestHits = [];
      return;
    }
    const lower = raw.toLowerCase(), nq = norm(raw);
    this.suggestHits = this.items
      .map(i => {
        const nm = i.name.toLowerCase(), ne = (i.en || '').toLowerCase(), npy = norm(i.py || '');
        let score = -1;
        if (i.name === raw) score = 130;
        else if (nm.startsWith(lower)) score = 112;
        else if (nm.includes(lower)) score = 96;
        else if (ne && ne === lower) score = 108;
        else if (ne && ne.startsWith(lower)) score = 90;
        else if (npy && nq && npy.startsWith(nq)) score = 86;
        else if (ne && ne.includes(lower)) score = 74;
        else if (npy && nq && npy.includes(nq)) score = 60;
        else if (i.kindLabel && i.kindLabel.includes(raw)) score = 22;
        return score >= 0 ? { item: i, score } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score)
      .slice(0, 10)
      .map(x => x.item);

    box.innerHTML = this.suggestHits.length
      ? this.suggestHits.map((h, i) => {
        let nameHtml = esc(h.name);
        let enHtml = h.en ? esc(h.en) : '';
        let highlighted = false;
        const nmL = h.name.toLowerCase(), neL = (h.en || '').toLowerCase();
        if (h.name !== raw && nmL.includes(lower)) {
          const idx = nmL.indexOf(lower);
          nameHtml = esc(h.name.slice(0, idx)) + '<mark>' + esc(h.name.slice(idx, idx + lower.length)) + '</mark>' + esc(h.name.slice(idx + lower.length));
          highlighted = true;
        }
        if (!highlighted && h.en && neL.includes(lower)) {
          const idx = neL.indexOf(lower);
          enHtml = esc(h.en.slice(0, idx)) + '<mark>' + esc(h.en.slice(idx, idx + lower.length)) + '</mark>' + esc(h.en.slice(idx + lower.length));
        }
        const pyHit = (!highlighted && nq && h.py && norm(h.py).includes(nq))
          ? `<span class="sug-py">${esc(h.py.split(' ')[0])}</span>` : '';
        return `<div class="sug" id="sug-${i}" role="option" aria-selected="false" data-i="${i}">
            <span class="sug-kind k-${h.kind}">${esc(h.kindLabel)}</span>
            <span class="sug-main"><span class="sug-name">${nameHtml}</span>${enHtml ? `<span class="sug-en">${enHtml}</span>` : ''}${pyHit}</span>
            ${h.sub ? `<span class="sug-sub">${esc(h.sub)}</span>` : ''}
          </div>`;
      }).join('')
      : '<div class="sug-empty" role="status">无匹配结果 · 可试「火星」「beijing」「东京」</div>';
    box.classList.add('open');
    qEl.setAttribute('aria-expanded', 'true');
    box.querySelectorAll('.sug[data-i]').forEach(d => {
      d.onclick = () => this.pick(this.suggestHits[+d.dataset.i]);
    });
  }

  renderSuggestActive() {
    el('suggest').querySelectorAll('.sug[data-i]').forEach((d, i) => {
      const on = i === this.suggestIndex;
      d.classList.toggle('active', on);
      d.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) {
        d.scrollIntoView({ block: 'nearest' });
        el('q').setAttribute('aria-activedescendant', d.id);
      }
    });
  }

  pick(item) {
    el('suggest').classList.remove('open');
    const q = el('q');
    q.value = item.name;
    q.setAttribute('aria-expanded', 'false');
    q.removeAttribute('aria-activedescendant');
    el('q-clear').hidden = false;
    el('search').classList.add('has-text');
    q.blur();
    this.suggestIndex = -1;
    this.h.onSearch && this.h.onSearch(item);
  }

  // ---------- 时间 ----------
  setTime(jd) {
    this._lastJD = jd;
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
    const btn = el('tl-play');
    btn.innerHTML = on ? ICONS.pause : ICONS.play;
    btn.classList.toggle('playing', on);
    btn.setAttribute('aria-label', on ? '暂停时间' : '播放时间');
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    el('tl-speed-label').textContent = on ? this.speedLabel || '播放中' : '已暂停';
  }

  setSpeedActive(s) {
    el('speed').querySelectorAll('button').forEach(b => {
      const on = +b.dataset.s === s;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const sel = el('speed-select');
    if (sel && sel.value !== String(s)) sel.value = String(s);
    const b = el('speed').querySelector(`button[data-s="${s}"]`);
    this.speedLabel = b ? b.textContent : '';
    if (this.playing) el('tl-speed-label').textContent = this.speedLabel;
  }

  // ---------- 时间跳转弹层 / 倒放 / 信息卡展开 ----------
  openTimePop() {
    const pop = el('tl-pop');
    if (!pop) return;
    this.closeTimePop(true);
    const inp = el('tl-jump');
    if (inp) {
      const d = dateFromJD(this._lastJD != null ? this._lastJD : 2451545.0);
      const p = (n) => String(n).padStart(2, '0');
      inp.value = `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
    }
    pop.classList.add('open');
    pop.setAttribute('aria-hidden', 'false');
    el('tl-date-btn').setAttribute('aria-expanded', 'true');
    setTimeout(() => { if (inp && pop.classList.contains('open')) { try { inp.focus(); } catch {} } }, 30);
  }

  closeTimePop(silent = false) {
    const pop = el('tl-pop');
    if (!pop || !pop.classList.contains('open')) return;
    pop.classList.remove('open');
    pop.setAttribute('aria-hidden', 'true');
    const b = el('tl-date-btn');
    if (b) {
      b.setAttribute('aria-expanded', 'false');
      if (!silent) { try { b.focus(); } catch {} }
    }
  }

  setReverse(on) {
    this.reverse = !!on;
    const b = el('tl-rev');
    if (b) b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  restoreInfo() {
    this.infoClosed = false;
    store.set('skyspan.infoClosed', '0');
    if (this._lastInfo) this.setInfo(this._lastInfo.body, this._lastInfo.extra);
    else this._syncRestore();
  }

  // ---------- HUD ----------
  /** 写 HUD 并缓存上次值：仅在文本/进度变化时触碰 DOM（每帧调用也几乎零开销） */
  setHUD({ level, fov, target, geo, logFrac, surface }) {
    const c = this._hud || (this._hud = {});
    const geoText = geo || '';
    if (c.level !== level) { c.level = level; el('h-level').textContent = level; }
    if (c.fov !== fov) { c.fov = fov; el('h-fov').textContent = fov; }
    if (c.target !== target) { c.target = target; el('h-target').textContent = target; }
    if (c.geo !== geoText) {
      c.geo = geoText;
      el('h-geo').textContent = geoText;
      el('h-geo-cell').classList.toggle('hide', !geoText);
    }
    const frac = Math.max(0, Math.min(1, logFrac));
    const pct = Math.round(frac * 1000) / 10;
    if (c.pct !== pct) { c.pct = pct; el('scale-thumb').style.left = pct + '%'; }
    if (c.surface !== !!surface) { c.surface = !!surface; el('exit-surface').classList.toggle('show', !!surface); }
  }

  /** 地表细化状态指示（draft→full / 窗口重建 / 补丁计算中） */
  setRefine(on) {
    const b = el('refine-badge');
    if (!b) return;
    const v = !!on;
    if (this._refine === v) return;
    this._refine = v;
    b.classList.toggle('show', v);
    b.setAttribute('aria-hidden', v ? 'false' : 'true');
  }

  setActiveLevel(level) {
    if (this._activeLevel === level) return;
    this._activeLevel = level;
    el('levels').querySelectorAll('.lv').forEach(d => {
      const on = d.dataset.level === level;
      d.classList.toggle('active', on);
      if (on) d.setAttribute('aria-current', 'true');
      else d.removeAttribute('aria-current');
    });
  }

  setUiVisible(id, on) {
    const map = { uiBrand: 'brand', uiHud: 'hud', uiInfo: 'info-card', uiTime: 'timeline', uiLevels: 'levels', uiHelp: 'help' };
    const node = el(map[id]);
    if (!node) return;
    if (id === 'uiInfo') {
      this._uiInfoOn = on;
      node.style.display = on ? '' : 'none';
      if (on && !this.infoClosed && this._lastInfo) this.setInfo(this._lastInfo.body, this._lastInfo.extra);
      this._syncRestore();
      return;
    }
    if (id === 'uiHelp') {
      node.style.display = on ? '' : 'none';
      if (!on) this.closeHelp();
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
  _syncRestore() {
    const btn = el('ic-restore');
    if (!btn) return;
    const show = this.infoClosed && this._uiInfoOn !== false && !!this._lastInfo;
    btn.classList.toggle('show', show);
    if (show) {
      const nm = this._lastInfo.body && this._lastInfo.body.name;
      btn.textContent = nm ? `查看 ${nm} 详情` : '查看详情';
    }
  }

  setInfo(body, extra = {}) {
    if (!body) return;
    const prevKey = this._infoKey;
    const key = body.id || body.name;
    this._lastInfo = { body, extra };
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
      if (body.tilt) rows.push(['转轴倾角', `${+(+body.tilt).toFixed(2)}°`]);
      if (body.moons != null && body.type !== 'star') rows.push(['已知卫星', `${body.moons} 颗`]);
      if (body.albedo != null && body.type !== 'star') rows.push(['反照率', `${body.albedo}`]);
    }
    el('ic-stats').innerHTML = rows.map(([k, v]) => `<div class="stat"><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></div>`).join('');
    el('ic-live').textContent = '';
    const card = el('info-card');
    if (this.infoClosed) {
      card.classList.remove('open');
    } else {
      card.classList.add('open');
      if (prevKey && prevKey !== key) {
        card.classList.remove('swap');
        void card.offsetWidth;
        card.classList.add('swap');
      }
    }
    this._infoKey = key;
    this._syncRestore();
  }

  setInfoLive(text) {
    const node = el('ic-live');
    if (node && node.textContent !== text) node.textContent = text;
  }

  toast(msg, ms = 2600) {
    const t = el('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => t.classList.remove('show'), REDUCE ? Math.min(ms, 2200) : ms);
  }

  /** 近地地表光标探针（海拔 / 经纬度读数），pinned 时钉点并支持点击复制 */
  setProbe(info) {
    const node = el('surface-probe');
    const pin = el('probe-pin');
    if (!node) return;
    if (!info) {
      this._probeInfo = null;
      node.classList.remove('show', 'pinned');
      node.removeAttribute('role'); node.removeAttribute('tabindex'); node.removeAttribute('aria-label');
      pin.classList.remove('show');
      return;
    }
    this._probeInfo = info;
    if (node.textContent !== info.text) node.textContent = info.text;
    node.classList.toggle('pinned', !!info.pinned);
    if (info.pinned) {
      node.setAttribute('role', 'button');
      node.setAttribute('tabindex', '0');
      node.setAttribute('aria-label', '复制探针读数：' + info.text);
    } else {
      node.removeAttribute('role'); node.removeAttribute('tabindex'); node.removeAttribute('aria-label');
    }
    const w = node.offsetWidth || 220;
    const h = node.offsetHeight || 26;
    const x = Math.max(w / 2 + 10, Math.min(innerWidth - w / 2 - 10, info.x));
    // 默认在光标上方；接近顶部时翻到下方
    let y = info.y - 18;
    if (y - h < 60) y = info.y + h + 26;
    y = Math.max(h + 8, Math.min(innerHeight - 8, y));
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    node.classList.add('show');
    if (info.pinned) {
      pin.style.left = `${info.px}px`;
      pin.style.top = `${info.py}px`;
      pin.classList.add('show');
    } else pin.classList.remove('show');
  }

  /** 悬停天体名称提示：自动夹到视口内 */
  setHover(info) {
    const tip = el('hover-tip');
    if (!tip) return;
    if (!info) { tip.classList.remove('show'); return; }
    if (tip.textContent !== info.name) tip.textContent = info.name;
    const w = tip.offsetWidth || 80;
    const h = tip.offsetHeight || 26;
    let x = info.x + 14;
    let y = info.y - h - 10;
    if (x + w > innerWidth - 8) x = info.x - w - 14;
    if (x < 8) x = 8;
    if (y < 8) y = info.y + 18;
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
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
        node.tabIndex = 0;
        node.setAttribute('role', 'button');
        node.innerHTML = `<i></i><span>${esc(it.name)}</span>`;
        layer.appendChild(node);
        this.labelEls.set(it.id, node);
      }
      const onScreen = it.visible && it.x > -100 && it.x < innerWidth + 100 && it.y > -100 && it.y < innerHeight + 100;
      if (onScreen) {
        node.style.transform = `translate(${it.x.toFixed(1)}px, ${it.y.toFixed(1)}px)`;
        node.style.opacity = it.opacity ?? 0.9;
      }
      node.classList.toggle('hide', !onScreen);
    }
    for (const [id, node] of this.labelEls) if (!seen.has(id)) node.classList.add('hide');
  }
}
