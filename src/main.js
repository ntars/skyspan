import './ui/style.css';
import { App } from './core/App.js';

const app = new App();
window.__solarApp = app;   // 调试/自动化入口

// 首帧渲染后淡出启动过渡层
requestAnimationFrame(() => {
  const boot = document.getElementById('boot');
  if (boot) {
    boot.classList.add('done');
    setTimeout(() => boot.remove(), 700);
  }
});

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(new URL('./sw.js', document.baseURI)).catch(() => {});
  });
}
