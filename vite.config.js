import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** 构建后处理：按产物内容哈希注入 sw.js 版本号与完整预缓存清单，并清理旧版本缓存 */
function pwaVersionPlugin() {
  return {
    name: 'skyspan-pwa-version',
    apply: 'build',
    closeBundle() {
      const dist = path.resolve('dist');
      const swPath = path.join(dist, 'sw.js');
      if (!fs.existsSync(swPath)) return;
      const walk = (dir, rel = '') => {
        const out = [];
        for (const name of fs.readdirSync(dir).sort()) {
          if (name === '.DS_Store') continue;
          const abs = path.join(dir, name);
          const r = rel ? `${rel}/${name}` : name;
          const st = fs.statSync(abs);
          if (st.isDirectory()) out.push(...walk(abs, r));
          else out.push({ rel: r, size: st.size });
        }
        return out;
      };
      const all = walk(dist).filter((f) => f.rel !== 'sw.js');
      const h = crypto.createHash('sha1');
      for (const f of all) h.update(`${f.rel}:${f.size};`);
      const hash = h.digest('hex').slice(0, 10);
      // 预缓存：页面壳 + 全部 hashed 资源 + 高程二进制
      const pre = ['./', './index.html', './manifest.webmanifest', './icons/icon.svg',
        ...all.filter((f) => /\.(js|css|bin|webmanifest|svg|png|ico)$/.test(f.rel)).map((f) => './' + f.rel)];
      let sw = fs.readFileSync(swPath, 'utf8');
      sw = sw.replace("'__BUILD_HASH__'", `'${hash}'`).replace("['__PRECACHE_LIST__']", JSON.stringify(pre));
      fs.writeFileSync(swPath, sw);
      console.log(`[pwa] sw.js cache=skyspan-${hash}, precache ${pre.length} files`);
    }
  };
}

export default defineConfig({
  base: './',
  plugins: [pwaVersionPlugin()],
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 100000000,
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three']
        }
      }
    }
  },
  server: { port: 5173, host: true }
});
