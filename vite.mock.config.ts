/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';

/** モックのサムネイル。一部は 404 にして「サムネイルなし」の表示も確かめる */
function mockThumbnails(): Plugin {
  return {
    name: 'mock-thumbnails',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /^\/v1\/thumbnail\/([^?]+)\?(.*)$/.exec(req.url ?? '');
        if (!m) return next();
        const id = m[1];
        const size = Number(new URLSearchParams(m[2]).get('viewBox') ?? 240);
        const n = Number(id.replace(/\D/g, '')) || 0;
        if (n % 11 === 0) {
          res.statusCode = 404;
          return res.end();
        }
        const hue = (n * 47) % 360;
        // 縦位置の規則は dev/mockApi.ts の photo() と同じ
        const portrait = n % 3 === 0;
        const [w, h] = portrait ? [Math.round(size * 0.66), size] : [size, Math.round(size * 0.66)];
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 300 200" preserveAspectRatio="xMidYMid slice">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},60%,55%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360},60%,35%)"/></linearGradient></defs>
<rect width="300" height="200" fill="url(#g)"/><circle cx="220" cy="60" r="28" fill="rgba(255,255,255,.7)"/>
<path d="M0 200 L90 110 L150 160 L210 100 L300 200Z" fill="rgba(0,0,0,.35)"/>
<text x="12" y="28" font-family="sans-serif" font-size="18" fill="#fff">${id.slice(-4)}</text></svg>`;
        res.setHeader('Content-Type', 'image/svg+xml');
        res.end(svg);
      });
    },
  };
}

export default defineConfig({
  root: 'dev',
  plugins: [preact(), mockThumbnails()],
  server: { port: 5199 },
});
