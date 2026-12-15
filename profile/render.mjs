// Draws every card (light + dark) into cards/ and writes ../README.md.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const here = (p) => new URL(p, import.meta.url);
const cfg = JSON.parse(await readFile(here('config.json'), 'utf8'));

const THEMES = {
  light: {
    card: '#FBF3EC', border: '#EAD3CC', text: '#1E0B0C', muted: '#7A5E5A',
    sq: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#9A0B10'],
    // Photo, darkest part of the face to lightest.
    photo: ['#4A0508', '#74080C', '#9A0B10', '#C01015', '#E1141A', '#EB5550', '#F08A80'],
    lang: ['#E1141A', '#9A0B10', '#F08A80', '#1E0B0C', '#A98F8B', '#F7C6BF'],
  },
  dark: {
    card: '#140A0B', border: '#2E1A1C', text: '#FBF3EC', muted: '#A98F8B',
    sq: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'],
    photo: ['#4A0B0F', '#6E0E13', '#9A1218', '#C01319', '#E1141A', '#FF5A5E', '#FFA09C'],
    lang: ['#FF5A5E', '#C01319', '#FBF3EC', '#A98F8B', '#7A1015', '#4A2A2C'],
  },
};
const LOOP = 14; // seconds
const STEP = 0.05; // delay resolution, seconds

// ---------- data ----------
const data = await readFile(here('data/github.json'), 'utf8').then(JSON.parse, (e) => {
  if (e.code !== 'ENOENT') throw e;
  return sampleData();
});

function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

function sampleData() {
  const rand = rng(7);
  const end = new Date();
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate() - 364));
  start.setUTCDate(start.getUTCDate() - start.getUTCDay()); // back to Sunday
  const weeks = [];
  let total = 0;
  for (const d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() === 0) weeks.push([]);
    const level = Math.max(0, Math.floor(rand() * 7) - 2);
    total += level * 2;
    weeks.at(-1).push({ date: d.toISOString().slice(0, 10), weekday: d.getUTCDay(), count: level * 2, level });
  }
  return {
    sample: true, commits: 320, pullRequests: 24, issues: 12, stars: 8, repos: 16, followers: 0,
    languages: { JavaScript: 40, Python: 30, TypeScript: 15, Java: 10, CSS: 5 }, totalContributions: total, weeks,
  };
}

// ---------- drawing ----------
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const n = (v) => +v.toFixed(2);
const fonts = {};
for (const w of [400, 700]) {
  fonts[w] = await readFile(here(`node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-${w}-normal.woff2`));
}

const KEYFRAMES = {
  pop: '0%{opacity:0;transform:scale(0)}3%{opacity:1;transform:scale(1.15)}4.5%,82%{opacity:1;transform:none}85%,100%{opacity:0;transform:scale(0)}',
  fade: '0%{opacity:0;transform:translateY(8px)}4%,82%{opacity:1;transform:none}85%,100%{opacity:0;transform:none}',
  flip: '0%{opacity:0;transform:scaleX(0)}5%,82%{opacity:1;transform:none}85%,100%{opacity:0;transform:scaleX(0)}',
  drop: '0%{opacity:0;transform:translateY(-70px)}4%{opacity:1;transform:translateY(3px)}5.5%,82%{opacity:1;transform:none}85%,100%{opacity:0;transform:none}',
  draw: '0%{stroke-dashoffset:1}16%,90%{stroke-dashoffset:0;opacity:1}93%,100%{stroke-dashoffset:0;opacity:0}',
  sweep: '0%,20%{transform:translateX(0);opacity:1}34%{transform:translateX(1100px);opacity:1}35%,100%{transform:translateX(1100px);opacity:0}',
};

// Icons simple-icons doesn't have, as 24x24 line drawings.
const LINE_ICONS = {
  globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2c6 6 6 14 0 20M12 2c-6 6-6 14 0 20"/>',
  linkedin: '<rect x="2" y="2" width="20" height="20" rx="3"/><path d="M7 10.5v7M7 6.5v.5M11.5 17.5v-7M11.5 13.5c0-4 5.500-4 5.500 0v4"/>',
  box: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 9l-3 3 3 3M16 9l3 3-3 3"/>',
};

class Card {
  constructor(w, h, theme) {
    Object.assign(this, { w, h, t: theme, body: [], chars: { 400: '', 700: '' }, delays: new Set(), used: new Set(), css: '' });
  }
  add(s) { this.body.push(s); }
  // Class list for an animation that starts `delay` seconds into the loop.
  anim(kind, delay = 0) {
    const d = Math.round(delay / STEP);
    this.used.add(kind);
    this.delays.add(d);
    return `${kind} d${d}`;
  }
  sq(x, y, s, fill, cls = '', extra = '') {
    this.add(`<rect${cls && ` class="${cls}"`} x="${n(x)}" y="${n(y)}" width="${s}" height="${s}" rx="${n(s * 0.2)}" fill="${fill}"${extra}/>`);
  }
  text(x, y, str, { size = 20, fill = this.t.text, bold = false, anchor = 'start', cls = '' } = {}) {
    const w = bold ? 700 : 400;
    this.chars[w] += str;
    this.add(`<text${cls && ` class="${cls}"`} x="${n(x)}" y="${n(y)}" font-size="${size}" fill="${fill}" font-weight="${w}"${anchor === 'start' ? '' : ` text-anchor="${anchor}"`}>${esc(str)}</text>`);
  }
  icon(name, x, y, size, fill) {
    const si = simpleIcons[`si${name[0].toUpperCase()}${name.slice(1)}`];
    const at = `transform="translate(${n(x)} ${n(y)}) scale(${n(size / 24)})"`;
    this.add(si
      ? `<path ${at} fill="${fill}" d="${si.path}"/>`
      : `<g ${at} fill="none" stroke="${fill}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${LINE_ICONS[name] ?? LINE_ICONS.box}</g>`);
  }
  title(str, usesData = false) {
    this.text(32, 46, str, { size: 22, bold: true });
    if (usesData && data.sample) this.text(this.w - 32, 46, 'Sample data', { size: 18, fill: this.t.muted, anchor: 'end' });
  }
  async svg(label) {
    let css = '';
    for (const w of [400, 700]) {
      if (!this.chars[w]) continue;
      const font = await subsetFont(fonts[w], [...new Set(this.chars[w])].sort().join(''), { targetFormat: 'woff2' });
      css += `@font-face{font-family:JBM;font-weight:${w};src:url(data:font/woff2;base64,${font.toString('base64')}) format("woff2")}`;
    }
    css += 'text{font-family:JBM,ui-monospace,monospace;white-space:pre}';
    for (const k of this.used) {
      if (KEYFRAMES[k]) css += `@keyframes ${k}{${KEYFRAMES[k]}}.${k}{animation:${k} ${LOOP}s ease-out infinite backwards}`;
    }
    css += '.pop,.flip{transform-box:fill-box;transform-origin:center}';
    css += this.css;
    for (const d of this.delays) if (d) css += `.d${d}{animation-delay:${n(d * STEP)}s}`;
    css += '@media (prefers-reduced-motion:reduce){*{animation:none!important}.sweep{display:none}}';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.w} ${this.h}" width="${this.w}" height="${this.h}" role="img" aria-label="${esc(label)}"><style>${css}</style>`
      + `<rect x="1" y="1" width="${this.w - 2}" height="${this.h - 2}" rx="16" fill="${this.t.card}" stroke="${this.t.border}" stroke-width="2"/>${this.body.join('')}</svg>\n`;
  }
}

function wrap(str, max) {
  const lines = [''];
  for (const word of str.split(' ')) {
    if (lines.at(-1) && lines.at(-1).length + 1 + word.length > max) lines.push('');
    lines[lines.length - 1] += (lines.at(-1) && ' ') + word;
  }
  return lines;
}

// ---------- photo: 40x40 shade indexes 0-6, or -1 for background ----------
const GRID = 40;
async function readPhoto() {
  const { file, crop, outline } = cfg.photo;
  const region = { left: crop.left, top: crop.top, width: crop.size, height: crop.size };
  const raw = (img) => img.greyscale().raw().toBuffer({ resolveWithObject: true });
  const small = await sharp(await readFile(here(file))).extract(region)
    .resize(GRID, GRID, { kernel: 'lanczos3' }).sharpen({ sigma: 0.8 }).png().toBuffer();
  const { data: px, info } = await raw(sharp(small));
  let mask = null;
  if (outline) {
    const pts = outline.map(([x, y]) => `${x - crop.left},${y - crop.top}`).join(' ');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${GRID * 4}" height="${GRID * 4}" viewBox="0 0 ${crop.size} ${crop.size}"><rect width="100%" height="100%"/><polygon points="${pts}" fill="#fff"/></svg>`;
    const big = await sharp(Buffer.from(svg)).png().toBuffer();
    mask = await raw(sharp(big).resize(GRID, GRID));
  }
  const lum = Array.from({ length: GRID * GRID }, (_, i) => px[i * info.channels]);
  const inside = lum.map((_, i) => !mask || mask.data[i * mask.info.channels] > 127);
  // Blend brightness with rank, so dark hair and lit skin both keep some detail.
  const sorted = lum.filter((_, i) => inside[i]).sort((a, b) => a - b);
  const lo = sorted[Math.floor(sorted.length * 0.02)];
  const hi = sorted[Math.floor(sorted.length * 0.98)];
  return lum.map((v, i) => {
    if (!inside[i]) return -1;
    const linear = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
    const rank = sorted.findIndex((s) => s >= v) / sorted.length;
    return Math.min(6, Math.floor((linear * 0.6 + rank * 0.4) * 7));
  });
}
const photo = await readPhoto();

// 5x7 pixel font
const FONT = {
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01110 10001 10000 10000 10000 10001 01110', D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01110', H: '10001 10001 10001 11111 10001 10001 10001',
  I: '01110 00100 00100 00100 00100 00100 01110', J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 11001 10101 10011 10001 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110', P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110', V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 11011 10001', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111',
};

// ---------- cards ----------
function header(t) {
  const c = new Card(1280, 420, t);
  const P = 9;
  photo.forEach((shade, i) => {
    const col = i % GRID;
    const row = Math.floor(i / GRID);
    c.sq(30 + col * P, 30 + row * P, 7.5, shade < 0 ? t.sq[0] : t.photo[shade], shade < 0 ? '' : c.anim('pop', (col + row) * 0.03));
  });

  const name = cfg.name.toUpperCase();
  if (!/^[A-Z]{1,8}$/.test(name)) throw new Error('config.name must be 1 to 8 letters A-Z');
  const letters = name.length * 6 - 1;
  const cols = Math.max(letters + 4, 36);
  const rows = 11;
  const pitch = Math.min(22, 806 / cols);
  const size = n(pitch * 0.84);
  const x0 = 436;
  const y0 = 34;
  const left = Math.floor((cols - letters) / 2);
  const rand = rng(42);
  // Each cell starts at a random level, then settles: name cells light up, the rest go empty.
  for (let l = 0; l <= 4; l++) {
    for (const [cls, rest] of [['on', t.sq[3]], ['off', t.sq[0]]]) {
      c.css += `@keyframes ${cls}${l}{0%,8%{fill:${t.sq[l]}}12%,86%{fill:${rest}}92%,100%{fill:${t.sq[l]}}}.${cls}${l}{animation:${cls}${l} ${LOOP}s linear infinite backwards}`;
    }
  }
  let clip = '';
  for (let col = 0; col < cols; col++) {
    for (let row = 0; row < rows; row++) {
      const k = col - left;
      const on = k >= 0 && k < letters && k % 6 < 5 && row >= 2 && row < 9
        && FONT[name[Math.floor(k / 6)]].split(' ')[row - 2][k % 6] === '1';
      const level = rand() < 0.4 ? 0 : 1 + Math.floor(rand() * 4);
      const x = x0 + col * pitch;
      const y = y0 + row * pitch;
      c.sq(x, y, size, on ? t.sq[3] : t.sq[0], c.anim(`${on ? 'on' : 'off'}${level}`, col * 0.04));
      if (on) clip += `M${n(x)} ${n(y)}h${size}v${size}h-${size}z`;
    }
  }
  c.used.add('sweep');
  c.add(`<defs><clipPath id="name"><path d="${clip}"/></clipPath><linearGradient id="light"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".6"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`);
  c.add(`<g clip-path="url(#name)"><rect class="sweep" x="${x0 - 200}" y="${y0}" width="180" height="${n(rows * pitch)}" fill="url(#light)"/></g>`);

  c.text(x0, 326, cfg.role, { size: 30, bold: true, cls: c.anim('fade', 1.4) });
  c.text(x0, 368, `${cfg.focus} · ${cfg.location}`, { size: 22, fill: t.muted, cls: c.anim('fade', 1.7) });
  return c;
}

function about(t) {
  const gap = 52;
  const c = new Card(1280, 92 + cfg.about.length * gap, t);
  c.title('git log --graph');
  const y = (i) => 98 + i * gap;
  c.add(`<path class="${c.anim('draw')}" d="M46 ${y(0)}V${y(cfg.about.length - 1)}" pathLength="1" stroke-dasharray="1" stroke="${t.sq[2]}" stroke-width="4" fill="none"/>`);
  cfg.about.forEach(({ message, date }, i) => {
    const d = 0.2 + i * 0.4;
    const hash = createHash('sha1').update(message).digest('hex').slice(0, 7);
    c.sq(35, y(i) - 11, 22, i ? t.sq[3] : t.sq[4], c.anim('pop', d), ` stroke="${t.card}" stroke-width="3"`);
    c.add(`<g class="${c.anim('fade', d + 0.1)}">`);
    c.text(80, y(i) + 7, hash, { fill: t.sq[3] });
    let x = 180;
    if (!i) {
      c.text(x, y(i) + 7, '(HEAD -> main)', { bold: true });
      x += 15 * 12;
    }
    c.text(x, y(i) + 7, message);
    c.text(1248, y(i) + 7, date, { fill: t.muted, anchor: 'end' });
    c.add('</g>');
  });
  return c;
}

function stack(t) {
  const size = 138;
  const pitch = (1216 - size) / 7;
  const rows = Math.ceil(cfg.stack.length / 8);
  const c = new Card(1280, 86 + rows * 154, t);
  c.title('Stack');
  cfg.stack.forEach(({ name, icon }, i) => {
    const x = 32 + (i % 8) * pitch;
    const y = 76 + Math.floor(i / 8) * 154;
    c.add(`<g class="${c.anim('flip', i * 0.14)}"><rect x="${n(x)}" y="${y}" width="${size}" height="${size}" rx="14" fill="${t.sq[0]}"/>`);
    c.icon(icon, x + size / 2 - 25, y + 26, 50, t.text);
    c.text(x + size / 2, y + 112, name, { size: name.length > 11 ? 16.5 : 18, anchor: 'middle' });
    c.add('</g>');
  });
  return c;
}

const STATS = [['Commits', data.commits], ['PRs', data.pullRequests], ['Issues', data.issues], ['Stars', data.stars], ['Repos', data.repos]];
function stats(t) {
  const c = new Card(630, 420, t);
  c.title('Stats', true);
  const max = Math.max(1, ...STATS.map((s) => s[1]));
  STATS.forEach(([label, value], i) => {
    const x = 34 + i * 120;
    // Log scale, so small numbers still show. Zero is one empty block.
    const height = value ? Math.max(1, Math.round((Math.log(value + 1) / Math.log(max + 1)) * 9)) : 0;
    const blocks = Math.max(1, height);
    const base = 336;
    for (let r = 0; r < blocks; r++) {
      const level = height ? 1 + Math.min(3, Math.floor((r / 9) * 4)) : 0;
      c.add(`<g class="${c.anim('drop', i * 0.2 + r * 0.12)}">`);
      for (let k = 0; k < 3; k++) c.sq(x + k * 28, base - r * 28, 24, t.sq[level]);
      c.add('</g>');
    }
    c.text(x + 40, base - (blocks - 1) * 28 - 12, value.toLocaleString('en-US'), { size: 24, bold: true, anchor: 'middle', cls: c.anim('fade', i * 0.2 + blocks * 0.12 + 0.3) });
    c.text(x + 40, 392, label, { size: 19, fill: t.muted, anchor: 'middle' });
  });
  return c;
}

// Percentages that add up to exactly 100 (largest remainder).
const languages = (() => {
  const all = Object.entries(data.languages).sort((a, b) => b[1] - a[1]);
  const total = all.reduce((s, [, v]) => s + v, 0);
  if (!total) return [];
  const top = all.slice(0, 5);
  const rest = all.slice(5).reduce((s, [, v]) => s + v, 0);
  if (rest) top.push(['Other', rest]);
  const out = top.map(([name, v]) => ({ name, exact: (v / total) * 100, pct: Math.floor((v / total) * 100) }));
  const short = 100 - out.reduce((s, l) => s + l.pct, 0);
  [...out].sort((a, b) => b.exact - b.pct - (a.exact - a.pct)).slice(0, short).forEach((l) => l.pct++);
  return out;
})();
function langs(t) {
  const c = new Card(630, 420, t);
  c.title('Languages', true);
  const cells = languages.flatMap((l, i) => Array(l.pct).fill(i));
  for (let i = 0; i < 100; i++) {
    const fill = cells[i] === undefined ? t.sq[0] : t.lang[cells[i]];
    c.sq(32 + (i % 10) * 32, 76 + Math.floor(i / 10) * 32, 27, fill, c.anim('pop', i * 0.025));
  }
  languages.forEach((l, i) => {
    const y = 98 + i * 54;
    c.add(`<g class="${c.anim('fade', 0.3 + i * 0.35)}">`);
    c.sq(374, y - 15, 18, t.lang[i]);
    c.text(404, y, l.name, { size: 19 });
    c.text(404, y + 23, `${l.pct}%`, { size: 17, fill: t.muted });
    c.add('</g>');
  });
  return c;
}

const fmt = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const fmtYear = (d) => `${fmt(d.date)}, ${d.date.slice(0, 4)}`;
const range = (ds) => (ds.length > 1 ? `${fmt(ds[0].date)} - ${fmt(ds.at(-1).date)}` : ds.length ? fmt(ds[0].date) : 'No days yet');
const days = (k) => `${k} day${k === 1 ? '' : 's'}`;
const streaks = (() => {
  const all = data.weeks.flat();
  let run = [];
  let longest = [];
  for (const d of all) {
    run = d.count ? [...run, d] : [];
    if (run.length > longest.length) longest = run;
  }
  // An empty today doesn't end the streak until the day is over.
  let end = all.length;
  if (end && !all[end - 1].count) end--;
  let start = end;
  while (start > 0 && all[start - 1].count) start--;
  return { all, longest, current: all.slice(start, end) };
})();
function streak(t) {
  const c = new Card(1280, 290, t);
  c.title('Contributions, last 12 months', true);
  const P = 17;
  const lit = new Map(streaks.longest.map((d, i) => [d.date, i]));
  const step = Math.min(0.25, 2 / Math.max(1, lit.size));
  const highlight = ` stroke="${t.text}" stroke-width="2"`;
  let month = '';
  let lastLabel = -9;
  data.weeks.forEach((week, w) => {
    const m = new Date(`${week[0].date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
    if (m !== month && w - lastLabel > 2 && w < data.weeks.length - 1) {
      c.text(32 + w * P, 98, m, { size: 16, fill: t.muted });
      lastLabel = w;
    }
    month = m;
    for (const d of week) {
      const x = 32 + w * P;
      const y = 112 + d.weekday * P;
      c.sq(x, y, 14, t.sq[d.level], c.anim('pop', (w + d.weekday) * 0.02));
      if (lit.has(d.date)) c.sq(x, y, 14, t.sq[4], c.anim('pop', 1.5 + lit.get(d.date) * step), highlight);
    }
  });
  c.sq(32, 247, 14, t.sq[4], '', highlight);
  c.text(56, 260, 'Longest streak', { size: 17, fill: t.muted });
  [
    [data.totalContributions.toLocaleString('en-US'), 'contributions', `${fmtYear(streaks.all[0])} - ${fmtYear(streaks.all.at(-1))}`],
    [days(streaks.current.length), 'current streak', streaks.current.length ? range(streaks.current) : 'Next one starts soon'],
    [days(streaks.longest.length), 'longest streak', range(streaks.longest)],
  ].forEach(([big, label, sub], i) => {
    const y = 70 + i * 78;
    c.add(`<g class="${c.anim('fade', 0.5 + i * 0.5)}">`);
    c.text(970, y, big, { size: 28, bold: true });
    c.text(970 + big.length * 16.8 + 12, y, label, { size: 17 });
    c.text(970, y + 25, sub, { size: 17, fill: t.muted });
    c.add('</g>');
  });
  return c;
}

function projectsHeading(t) {
  const c = new Card(1280, 84, t);
  c.text(32, 51, 'Projects', { size: 24, bold: true });
  for (let i = 0; i < 48; i++) c.sq(194 + i * 22, 33, 18, t.sq[[1, 2, 3, 4, 3, 2][i % 6]], c.anim('pop', i * 0.04));
  return c;
}

const project = (p) => (t) => {
  const c = new Card(630, 250, t);
  c.sq(32, 30, 22, t.sq[3], c.anim('pop', 0));
  c.text(68, 49, p.name, { size: 24, bold: true, cls: c.anim('fade', 0.1) });
  const lines = wrap(p.description, 47);
  if (lines.length > 3) throw new Error(`Description too long: ${p.name}`);
  lines.forEach((l, i) => c.text(32, 92 + i * 29, l, { size: 20, fill: t.muted, cls: c.anim('fade', 0.4 + i * 0.25) }));
  c.add(`<g class="${c.anim('fade', 1.2)}"><circle cx="40" cy="212" r="8" fill="${t.sq[4]}"/>`);
  c.text(58, 218, p.language, { size: 18 });
  c.add('</g>');
  let x = 598;
  [...p.tags].reverse().forEach((tag, i) => {
    const w = tag.length * 9.6 + 20;
    x -= w;
    c.add(`<g class="${c.anim('flip', 1.9 - i * 0.2)}"><rect x="${n(x)}" y="197" width="${n(w)}" height="30" rx="6" fill="${t.sq[0]}"/>`);
    c.text(x + w / 2, 217.5, tag, { size: 16, anchor: 'middle' });
    c.add('</g>');
    x -= 8;
  });
  return c;
};

const link = (l, index) => (t) => {
  const c = new Card(300, 84, t);
  const w = 48 + l.name.length * 13.2;
  c.add(`<g class="${c.anim('flip', index * 0.25)}">`);
  c.icon(l.icon, 150 - w / 2, 26, 32, t.sq[3]);
  c.text(150 - w / 2 + 48, 50, l.name, { size: 22, bold: true });
  c.add('</g>');
  return c;
};

function footer(t) {
  const c = new Card(1280, 176, t);
  c.text(32, 50, '$ git push origin main', { size: 22, bold: true, cls: c.anim('fade', 0) });
  for (let i = 0; i < 48; i++) {
    const x = 32 + i * 25.45;
    c.sq(x, 78, 20, t.sq[0]);
    c.sq(x, 78, 20, t.sq[1 + Math.floor(i / 12)], c.anim('pop', 0.5 + i * 0.045));
  }
  c.text(32, 142, 'Everything up-to-date', { size: 22, fill: t.muted, cls: c.anim('fade', 2.8) });
  return c;
}

// ---------- output ----------
const sample = data.sample ? ' (sample data)' : '';
const cards = {
  header: [header, `${cfg.name}: ${cfg.role}. ${cfg.focus}. ${cfg.location}.`],
  about: [about, `About: ${cfg.about.map((a) => `${a.message} (${a.date})`).join('; ')}`],
  stack: [stack, `Stack: ${cfg.stack.map((s) => s.name).join(', ')}`],
  stats: [stats, `Stats${sample}: ${STATS.map(([l, v]) => `${l} ${v}`).join(', ')}`],
  languages: [langs, `Languages${sample}: ${languages.map((l) => `${l.name} ${l.pct}%`).join(', ')}`],
  streak: [streak, `${data.totalContributions} contributions in the last 12 months${sample}. Current streak ${days(streaks.current.length)}, longest ${days(streaks.longest.length)}.`],
  projects: [projectsHeading, 'Projects'],
  footer: [footer, 'git push origin main. Everything up-to-date.'],
};
cfg.projects.forEach((p, i) => { cards[`project-${i + 1}`] = [project(p), `${p.name}: ${p.description} ${p.language}. ${p.tags.join(', ')}.`]; });
cfg.links.forEach((l, i) => { cards[`link-${i + 1}`] = [link(l, i), l.name]; });

await rm(here('cards/'), { recursive: true, force: true });
await mkdir(here('cards/'), { recursive: true });
let bytes = 0;
for (const [id, [draw, label]] of Object.entries(cards)) {
  for (const [name, theme] of Object.entries(THEMES)) {
    const svg = await draw(theme).svg(label);
    if (/<script|="undefined|NaN[" ]|(?:href|src)="http|url\(http/.test(svg)) throw new Error(`Bad content in ${id}-${name}.svg`);
    await sharp(Buffer.from(svg)).png().toBuffer(); // throws if the SVG is not valid XML
    await writeFile(here(`cards/${id}-${name}.svg`), svg);
    bytes += svg.length;
  }
}

const pic = (id, width) => {
  const src = (theme) => `./profile/cards/${id}-${theme}.svg`;
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="${src('dark')}"><img src="${src('light')}" width="${width}" alt="${esc(cards[id][1])}"></picture>`;
};
const linked = (url, html) => `<a href="${esc(url)}">${html}</a>`;
const projectPics = cfg.projects.map((p, i) => linked(p.url, pic(`project-${i + 1}`, '49%')));
const projectRows = [];
for (let i = 0; i < projectPics.length; i += 2) projectRows.push(projectPics.slice(i, i + 2).join('\n'));
const rows = [
  pic('header', '100%'), pic('about', '100%'), pic('stack', '100%'),
  `${pic('stats', '49%')}\n${pic('languages', '49%')}`,
  pic('streak', '100%'), pic('projects', '100%'), ...projectRows,
  cfg.links.map((l, i) => linked(l.url, pic(`link-${i + 1}`, '23%'))).join('\n'),
  pic('footer', '100%'),
];
await writeFile(here('../README.md'), `<!-- Generated by profile/render.mjs. Edit profile/config.json instead. -->\n${rows.map((r) => `<p align="center">\n${r}\n</p>`).join('\n')}\n`);
console.log(`Rendered ${Object.keys(cards).length * 2} cards (${Math.round(bytes / 1024)} KB), all valid${data.sample ? ', using sample data' : ''}.`);
