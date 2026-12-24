// Service Worker：离线可用 + 版本化缓存 + 新版本提示（构建时由 vite 插件注入版本号与预缓存清单）
// 导航请求网络优先（发版后立即拿到新壳）；静态资源缓存优先 + 后台刷新（stale-while-revalidate）
const HASH = '__BUILD_HASH__';
const CACHE = `skyspan-${HASH}`;
// 构建时替换为完整产物清单（含 data/elevation.bin 与各 chunk），首次安装后台预缓存以支持离线
const PRECACHE = ['__PRECACHE_LIST__'];
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    const isTpl = PRECACHE.length === 1 && PRECACHE[0] === '__PRECACHE_LIST__';
    const list = [...new Set([...SHELL, ...(isTpl ? [] : PRECACHE)])];
    await Promise.all(list.map((u) => c.add(u).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE && (k.startsWith('skyspan-') || k === 'skyspan-v2')).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

// 页面点击「立即刷新」后：立即接管并让页面 reload
self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

function cachePut(request, response) {
  if (response && response.ok && response.type === 'basic') {
    const copy = response.clone();
    caches.open(CACHE).then((c) => c.put(request, copy)).catch(() => {});
  }
  return response;
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;

  // 页面导航：网络优先，离线回退缓存
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request)
        .then((res) => cachePut(e.request, res))
        .catch(() => caches.match(e.request).then((r) => r || caches.match('./index.html') || caches.match('./')))
    );
    return;
  }

  // 静态资源：缓存优先 + 后台更新
  e.respondWith(
    caches.match(e.request).then((cached) => {
      const network = fetch(e.request)
        .then((res) => cachePut(e.request, res))
        .catch(() => cached);
      return cached || network;
    })
  );
});
