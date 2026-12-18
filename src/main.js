import './ui/style.css';
import { App } from './core/App.js';

const app = new App();
window.__solarApp = app;   // 调试/自动化入口

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(new URL('./sw.js', document.baseURI)).catch(() => {});
  });
}
