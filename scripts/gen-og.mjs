// 產生分享預覽圖（og:image）：每個語系一張首頁圖、每一站一張，1200×630 PNG。
// 輸出到 public/og/<語系>/（首頁 home.png、已開放的站 station-NN.png），跟著 repo 一起提交。改了站名、站的提問或網站名稱後重跑：npm run gen:og
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const root = resolve(import.meta.dirname, '..');
const mod = (p) => pathToFileURL(join(root, 'node_modules', p)).href;
const json = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));

// 和 src/components/fonts/ 一致：每個語系用自己的字體，全部從 node_modules 讀，不連外部。
const FONTS = {
  'zh-hant': {
    css: [
      '@fontsource/noto-sans-tc/700.css',
      '@fontsource/noto-sans-tc/900.css',
      '@fontsource/lxgw-wenkai-tc/400.css',
    ],
    sans: 'Noto Sans TC',
    hand: 'LXGW WenKai TC',
  },
  'zh-hans': {
    css: [
      '@fontsource/noto-sans-sc/700.css',
      '@fontsource/noto-sans-sc/900.css',
      'lxgw-wenkai-webfont/lxgwwenkai-regular.css',
    ],
    sans: 'Noto Sans SC',
    hand: 'LXGW WenKai',
  },
  en: {
    css: [
      '@fontsource/noto-sans/latin-700.css',
      '@fontsource/noto-sans/latin-900.css',
      'lxgw-wenkai-webfont/lxgwwenkai-regular.css',
    ],
    sans: 'Noto Sans',
    hand: 'LXGW WenKai',
  },
};
const LANG = { 'zh-hant': 'zh-Hant-TW', 'zh-hans': 'zh-Hans', en: 'en' };
const MONO = ['@fontsource/ibm-plex-mono/latin-600.css'];

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const pad = (n) => String(n).padStart(2, '0');
const fill = (t, v) => t.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));

// 顏色取自 src/styles/tokens.css
const css = (f) => `
  * { box-sizing: border-box; margin: 0; }
  html, body { width: 1200px; height: 630px; }
  body {
    background: oklch(99.4% 0.002 250); color: oklch(22.9% 0.009 255.6);
    font-family: '${f.sans}', sans-serif; padding: 64px 72px 56px;
    display: flex; flex-direction: column; position: relative; overflow: hidden;
  }
  body::before { content: ''; position: absolute; inset: 0 0 auto 0; height: 14px; background: oklch(42.3% 0.139 254.9); }
  .top { display: flex; justify-content: space-between; align-items: baseline; }
  .wordmark { font-family: 'IBM Plex Mono', monospace; font-weight: 600; letter-spacing: 0.18em; color: oklch(42.3% 0.139 254.9); font-size: 26px; }
  .site { font-weight: 700; font-size: 26px; color: oklch(37.4% 0.016 244.6); }
  .main { flex: 1; display: flex; flex-direction: column; justify-content: center; gap: 22px; }
  .kicker { font-family: '${f.sans}', sans-serif; font-weight: 600; font-size: 30px; color: oklch(42.3% 0.139 254.9); }
  h1 { font-weight: 900; font-size: 84px; line-height: 1.12; letter-spacing: -0.01em; }
  h1 .mark { background: linear-gradient(transparent 62%, oklch(86.7% 0.151 92.6) 62%); }
  .lead { font-family: '${f.hand}', serif; font-size: 40px; line-height: 1.4; color: oklch(37.4% 0.016 244.6); max-width: 1000px; }
  .home h1 { font-size: 72px; }
  .home .lead { font-size: 32px; }
  .route { display: flex; align-items: center; gap: 0; }
  .stop { width: 46px; height: 46px; border-radius: 50%; border: 3px solid oklch(85.6% 0.012 239.9);
    display: grid; place-items: center; font-family: 'IBM Plex Mono', monospace; font-weight: 600; font-size: 17px; color: oklch(52.3% 0.023 239); background: #fff; flex: none; }
  .stop.open { border-color: oklch(42.3% 0.139 254.9); color: oklch(42.3% 0.139 254.9); }
  .stop.now { background: oklch(42.3% 0.139 254.9); border-color: oklch(42.3% 0.139 254.9); color: #fff; width: 58px; height: 58px; font-size: 20px; }
  .road { flex: 1; height: 3px; background: oklch(85.6% 0.012 239.9); }
  .road.open { background: oklch(42.3% 0.139 254.9); }
`;

const route = (stations, now) =>
  `<div class="route">${stations
    .map((s, i) => {
      const cls = ['stop', s.playable ? 'open' : '', s.num === now ? 'now' : ''].join(' ');
      const road =
        i < stations.length - 1 ? `<span class="road ${stations[i + 1].playable ? 'open' : ''}"></span>` : '';
      return `<span class="${cls}">${pad(s.num)}</span>${road}`;
    })
    .join('')}</div>`;

const page = (locale, body) => {
  const f = FONTS[locale];
  const links = [...f.css, ...MONO].map((p) => `<link rel="stylesheet" href="${mod(p)}">`).join('');
  return `<!doctype html><html lang="${LANG[locale]}"><head><meta charset="utf-8">${links}<style>${css(f)}</style></head><body>${body}</body></html>`;
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
const tab = await ctx.newPage();
const work = mkdtempSync(join(tmpdir(), 'og-'));

const shoot = async (html, out) => {
  const file = join(work, 'page.html');
  writeFileSync(file, html);
  await tab.goto(pathToFileURL(file).href);
  await tab.evaluate(() => document.fonts.ready);
  mkdirSync(join(out, '..'), { recursive: true });
  await tab.screenshot({ path: out, type: 'png' });
  console.log('寫入', out.replace(root + '/', ''));
};

try {
  for (const locale of Object.keys(FONTS)) {
    const ui = json(`src/content/${locale}/ui.json`);
    const { stations } = json(`src/content/${locale}/stations.json`);
    const dir = join(root, 'public/og', locale);
    const top = `<div class="top"><span class="wordmark">${esc(ui.site.wordmark)}</span><span class="site">${esc(ui.site.name)}</span></div>`;

    // 首頁：網站名稱、一句話說明、九站路線
    const [, rest = ''] = ui.site.homeTitle.split(/：|: /);
    const tagline = rest.charAt(0).toUpperCase() + rest.slice(1);
    await shoot(
      page(
        locale,
        `${top}<div class="main home"><h1><span class="mark">${esc(tagline)}</span></h1><p class="lead">${esc(ui.site.description)}</p></div>${route(stations, 0)}`,
      ),
      join(dir, 'home.png'),
    );

    // 每一站：第幾站、站名、這一站的提問。只做已開放的站（有站內頁才需要分享圖）；開新站後重跑。
    for (const s of stations.filter((x) => x.playable)) {
      await shoot(
        page(
          locale,
          `${top}<div class="main"><p class="kicker">${esc(fill(ui.station.label, { n: s.num }))}</p><h1>${esc(s.name)}</h1><p class="lead">${esc(s.teaser)}</p></div>${route(stations, s.num)}`,
        ),
        join(dir, `station-${pad(s.num)}.png`),
      );
    }
  }
} finally {
  await browser.close();
  rmSync(work, { recursive: true, force: true });
}
