// SkySpan E2E：Chrome DevTools Protocol 场景执行器（Node 22+ 内置 WebSocket / fetch）
// 场景 JSON：{ name, url, width, height, wait, steps:[...] }
// 步骤：eval / check / shot / sleep / key / text / click / dblclick / move / down / up / wheel
//   check: { type:'check', label, expr, expect }  expect 支持原始值深比较，或 { approx, tol } / { min } / { max } / { includes } / { gte } / { lte } / { truthy } / { length }
import fs from 'node:fs';
import path from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SPEC_KEYS = ['approx', 'tol', 'min', 'max', 'gte', 'lte', 'includes', 'truthy', 'length'];
export function matchExpect(actual, expect) {
  if (expect !== null && typeof expect === 'object' && !Array.isArray(expect)) {
    const keys = Object.keys(expect);
    const isSpec = keys.length > 0 && keys.every((k) => SPEC_KEYS.includes(k));
    if (isSpec) {
      if ('approx' in expect) return typeof actual === 'number' && Math.abs(actual - expect.approx) <= (expect.tol ?? 1e-6);
      if ('truthy' in expect && !!actual !== !!expect.truthy) return false;
      if ('min' in expect && !(typeof actual === 'number' && actual >= expect.min)) return false;
      if ('max' in expect && !(typeof actual === 'number' && actual <= expect.max)) return false;
      if ('gte' in expect && !(typeof actual === 'number' && actual >= expect.gte)) return false;
      if ('lte' in expect && !(typeof actual === 'number' && actual <= expect.lte)) return false;
      if ('includes' in expect && !(typeof actual === 'string' && actual.includes(expect.includes))) return false;
      if ('length' in expect && (!actual || actual.length !== expect.length)) return false;
      return true;
    }
    // 普通对象：逐键递归匹配（actual 必须为对象且包含同名键）
    if (actual === null || typeof actual !== 'object') return false;
    return keys.every((k) => (k in actual) && matchExpect(actual[k], expect[k]));
  }
  if (Array.isArray(expect)) {
    return Array.isArray(actual) && actual.length === expect.length && expect.every((v, i) => matchExpect(actual[i], v));
  }
  return actual === expect;
}

export async function runScenario(scenario, { port = 9222, base = 'http://127.0.0.1:4173/', outDir = null } = {}) {
  const url = /^https?:/.test(scenario.url) ? scenario.url : base.replace(/\/$/, '') + '/' + scenario.url.replace(/^\//, '');
  const results = [];
  const events = [];
  let failed = 0;
  const record = (ok, label, detail) => {
    if (!ok) failed++;
    results.push({ ok, label, detail });
    console.log(`${ok ? '  ok  ' : '  FAIL'}  ${label}${detail ? '  ' + detail : ''}`);
  };

  const resp = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
  if (!resp.ok) throw new Error(`无法创建调试目标（CDP ${port}）：HTTP ${resp.status}`);
  const target = await resp.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    } else if (msg.method) {
      if (msg.method === 'Runtime.exceptionThrown') {
        events.push({ type: 'exception', text: msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text });
      } else if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
        events.push({ type: 'console.' + msg.params.type, text: msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ') });
      }
    }
  };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id; pending.set(mid, { resolve, reject }); ws.send(JSON.stringify({ id: mid, method, params }));
  });

  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error('页面表达式异常：' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  };

  const BTN = { left: 1, right: 2, middle: 4 };
  const mouse = { x: 0, y: 0, buttons: 0 };
  const move = async (x, y, extra = {}) => {
    mouse.x = x; mouse.y = y;
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: mouse.buttons, ...extra });
  };

  try {
    await send('Page.enable');
    await send('Runtime.enable');
    try { await send('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch { /* 部分版本无 */ }
    try { await send('Page.setWebLifecycleState', { state: 'active' }); } catch { /* 可选 */ }
    const W = scenario.width || 1440, H = scenario.height || 900;
    await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    try { await send('Page.bringToFront'); } catch { /* 可选 */ }
    // 场景间隔离：清掉上一场景可能写入的 localStorage（如信息卡展开状态 / 图层偏好）
    try { await send('Storage.clearDataForOrigin', { origin: new URL(url).origin, storageTypes: 'local_storage' }); } catch { /* 可选 */ }
    await send('Page.navigate', { url });
    await sleep(scenario.wait ?? 12000);

    for (const st of scenario.steps || []) {
      try {
        if (st.type === 'eval') {
          const v = await evaluate(st.expr);
          if (st.print !== false) console.log(`  eval  ${st.label || ''} => ${JSON.stringify(v)}`);
          if (st.expect !== undefined) record(matchExpect(v, st.expect), st.label || 'eval', JSON.stringify(v));
        } else if (st.type === 'check') {
          const v = await evaluate(st.expr);
          record(matchExpect(v, st.expect), st.label, `${JSON.stringify(v)}${st.note ? '  (' + st.note + ')' : ''}`);
        } else if (st.type === 'sleep') {
          await sleep(st.ms);
        } else if (st.type === 'shot') {
          const r = await send('Page.captureScreenshot', { format: 'png' });
          const file = outDir ? path.join(outDir, st.path) : st.path;
          fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
          console.log(`  shot  ${file}`);
        } else if (st.type === 'move') {
          await move(st.x, st.y, st.mods ? { modifiers: st.mods } : {});
          if (st.steps) {
            for (let k = 1; k <= st.steps; k++) {
              await sleep(st.stepMs || 16);
              await move(st.x + (st.x2 - st.x) * k / st.steps, st.y + (st.y2 - st.y) * k / st.steps);
            }
          }
        } else if (st.type === 'down') {
          mouse.buttons |= BTN[st.button || 'left'];
          await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: st.x ?? mouse.x, y: st.y ?? mouse.y, button: st.button || 'left', buttons: mouse.buttons, clickCount: 1, modifiers: st.mods || 0 });
        } else if (st.type === 'up') {
          mouse.buttons &= ~BTN[st.button || 'left'];
          await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: st.x ?? mouse.x, y: st.y ?? mouse.y, button: st.button || 'left', buttons: mouse.buttons, clickCount: st.clickCount || 1, modifiers: st.mods || 0 });
        } else if (st.type === 'wheel') {
          // 若未给 x/y，则落在视口中心（画布上）
          await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: st.x ?? Math.round(W / 2), y: st.y ?? Math.round(H / 2), deltaX: st.dx || 0, deltaY: st.dy || 0, modifiers: st.mods || 0 });
        } else if (st.type === 'click' || st.type === 'dblclick') {
          const n = st.type === 'dblclick' ? 2 : 1;
          const x = st.x ?? mouse.x, y = st.y ?? mouse.y;
          await move(x, y, st.mods ? { modifiers: st.mods } : {});
          for (let c = 1; c <= n; c++) {
            await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: st.button || 'left', buttons: BTN[st.button || 'left'], clickCount: c, modifiers: st.mods || 0 });
            await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: st.button || 'left', buttons: 0, clickCount: c, modifiers: st.mods || 0 });
          }
        } else if (st.type === 'key') {
          const k = st.key;
          const base = { key: st.key, code: st.code || ('Key' + st.key.toUpperCase()), windowsVirtualKeyCode: st.vk || st.key.toUpperCase().charCodeAt(0), nativeVirtualKeyCode: st.vk || st.key.toUpperCase().charCodeAt(0), modifiers: st.mods || 0 };
          await send('Input.dispatchKeyEvent', { type: st.text ? 'keyDown' : 'rawKeyDown', ...base, text: st.text });
          await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
        } else if (st.type === 'text') {
          await send('Input.insertText', { text: st.text });
        } else {
          record(false, `未知步骤类型 ${st.type}`);
        }
      } catch (e) {
        record(false, st.label || st.type, '步骤异常：' + e.message);
      }
    }
  } finally {
    ws.close();
    try { await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`); } catch { /* 忽略 */ }
  }

  // 页面异常 / 控制台 error / warning 一律判失败（three.js 着色器编译错误以 console.error 输出）
  if (events.length) {
    failed += events.length;
    for (const ev of events) console.log(`  FAIL  [${ev.type}] ${String(ev.text).slice(0, 300)}`);
  } else {
    console.log('  ok    [events] 无页面异常 / 控制台错误');
  }
  return { name: scenario.name || path.basename(scenario.file || ''), total: results.length + 1, failed, events, results };
}
