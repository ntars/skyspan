import './ui/style.css';
import { loadElevation } from './core/elevationLoader.js';

const boot = document.getElementById('boot');

// 先把真实高程格网（6.93 MB 二进制）异步拉取并在 Worker 中解码，再构建场景：
// 避免 9.25 MB base64 阻塞主包解析/首屏长任务；失败时在启动层给出明确提示。
try {
  await loadElevation();
} catch (err) {
  if (boot) {
    const p = boot.querySelector('p');
    if (p) {
      p.textContent = '高程数据加载失败 · 请检查网络后刷新重试';
      p.style.color = '#ff9a8a';
    }
  }
  console.error('[SkySpan] elevation load failed', err);
  throw err;
}

// 动态导入应用：保证 App 构造时高程格网已就绪
const { App } = await import('./core/App.js');
const app = new App();
window.__solarApp = app;   // 调试/自动化入口

// 首帧渲染后淡出启动过渡层
requestAnimationFrame(() => {
  if (boot) {
    boot.classList.add('done');
    setTimeout(() => boot.remove(), 700);
  }
});

// PWA：注册 Service Worker，发现新版本时提示「立即刷新」
function setupPWA() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  const showUpdate = (reg) => {
    let bar = document.getElementById('update-bar');
    if (!bar) {
      bar = document.createElement('button');
      bar.id = 'update-bar';
      bar.type = 'button';
      bar.textContent = '发现新版本 · 立即刷新';
      document.getElementById('app').appendChild(bar);
      let reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloading) return;
        reloading = true;
        location.reload();
      });
      bar.addEventListener('click', () => {
        const w = reg.waiting || reg.installing;
        if (w) w.postMessage({ type: 'SKIP_WAITING' });
        else location.reload();
      });
    }
    bar.classList.add('show');
  };
  let lastCheck = Date.now();
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register(new URL('./sw.js', document.baseURI));
      if (reg.waiting) showUpdate(reg);
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) showUpdate(reg);
        });
      });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && Date.now() - lastCheck > 1800000) {
          lastCheck = Date.now();
          reg.update().catch(() => {});
        }
      });
    } catch { /* 注册失败不影响主功能 */ }
  });
}
setupPWA();
