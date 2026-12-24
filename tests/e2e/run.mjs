// SkySpan E2E 总入口：启动（或复用）vite preview + 无头 Chrome，顺序执行 scenarios/*.json 并汇总结果
// 运行：npm run test:e2e            （全部场景）
//      npm run test:e2e -- layout   （按名字筛选）
// 环境变量：CHROME_PATH 指定浏览器；E2E_BASE 复用已启动的服务地址；E2E_CDP 复用已启动的调试端口（如 9222）
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runScenario } from './cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const SCEN_DIR = path.join(HERE, 'scenarios');
const OUT_DIR = path.join(HERE, 'out');
const BASE = process.env.E2E_BASE || 'http://127.0.0.1:4173/';
const CDP_PORT = +(process.env.E2E_CDP || 9333);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const filter = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const scenarios = fs.readdirSync(SCEN_DIR).filter((f) => f.endsWith('.json')).sort()
  .filter((f) => !filter.length || filter.some((k) => f.includes(k)))
  .map((f) => ({ ...JSON.parse(fs.readFileSync(path.join(SCEN_DIR, f), 'utf8')), file: f }));
if (!scenarios.length) { console.error('未找到匹配的场景'); process.exit(2); }

function findChrome() {
  const cands = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    'C:/Program Files/Google/Chrome/Application/chrome.exe'
  ].filter(Boolean);
  return cands.find((p) => fs.existsSync(p));
}

async function waitHttp(url, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const r = await fetch(url); if (r.ok) return true; } catch { /* 尚未就绪 */ }
    await sleep(300);
  }
  return false;
}

let preview = null, chrome = null, tmpProfile = null, reuseServer = false, reuseBrowser = false;
const cleanup = () => {
  for (const p of [chrome, preview]) { try { p && p.kill('SIGTERM'); } catch { /* 忽略 */ } }
  try { if (tmpProfile) fs.rmSync(tmpProfile, { recursive: true, force: true }); } catch { /* 忽略 */ }
};
process.on('exit', cleanup);

try {
  // 1) 预览服务：已有可用服务则复用；否则构建 + 启动
  if (await waitHttp(BASE, 800)) {
    reuseServer = true;
    console.log(`复用已有服务 ${BASE}`);
  } else {
    console.log('构建产物并启动 vite preview …');
    await new Promise((res, rej) => {
      const b = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
      b.on('exit', (c) => c === 0 ? res() : rej(new Error('build 失败，退出码 ' + c)));
    });
    preview = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
    if (!(await waitHttp(BASE, 20000))) throw new Error('vite preview 启动超时');
  }

  // 2) 调试浏览器：已有可用端口则复用；否则启动无头 Chrome（SwiftShader WebGL）
  if (!process.env.E2E_CDP || !(await waitHttp(`http://127.0.0.1:${CDP_PORT}/json/version`, 800))) {
    const exe = findChrome();
    if (!exe) throw new Error('未找到 Chrome/Chromium，可通过 CHROME_PATH 指定');
    tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'skyspan-e2e-'));
    const args = [
      '--headless=new', '--no-sandbox', '--disable-gpu-sandbox', '--disable-dev-shm-usage',
      `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${tmpProfile}`,
      '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio', '--hide-scrollbars',
      '--window-size=1440,900', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      'about:blank'
    ];
    chrome = spawn(exe, args, { stdio: 'ignore' });
    if (!(await waitHttp(`http://127.0.0.1:${CDP_PORT}/json/version`, 25000))) throw new Error('Chrome 调试端口启动超时');
    console.log(`已启动无头 Chrome（CDP ${CDP_PORT}）`);
  } else {
    reuseBrowser = true;
    console.log(`复用已有浏览器（CDP ${CDP_PORT}）`);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log(`E2E 场景 ${scenarios.length} 个 · 输出 ${path.relative(ROOT, OUT_DIR)}/`);
  const summary = [];
  for (const sc of scenarios) {
    console.log(`\n▶ ${sc.file}  ${sc.width || 1440}×${sc.height || 900}  ${sc.url}`);
    const t0 = Date.now();
    const r = await runScenario(sc, { port: CDP_PORT, base: BASE, outDir: OUT_DIR });
    summary.push({ ...r, ms: Date.now() - t0 });
  }
  const failed = summary.reduce((a, s) => a + s.failed, 0);
  const total = summary.reduce((a, s) => a + s.total, 0);
  console.log('\n================ E2E 汇总 ================');
  for (const s of summary) console.log(`${s.failed ? 'FAIL' : 'PASS'}  ${s.name.padEnd(22)} ${s.total - s.failed}/${s.total}  ${(s.ms / 1000).toFixed(1)}s`);
  console.log(`合计：${total - failed}/${total} 通过`);
  process.exitCode = failed ? 1 : 0;
} catch (e) {
  console.error('E2E 运行失败：' + e.message);
  process.exitCode = 1;
}
// 注意：场景内浏览器复用时不关闭外部浏览器/服务
if (!reuseBrowser) { try { chrome && chrome.kill('SIGTERM'); } catch { /* 忽略 */ } }
if (!reuseServer) { try { preview && preview.kill('SIGTERM'); } catch { /* 忽略 */ } }
process.exit(process.exitCode || 0);
