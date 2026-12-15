// Local preview of README.md at GitHub's README width, in dark and light.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const here = (p) => new URL(p, import.meta.url);
const port = Number(process.env.PORT ?? 4173);

async function page() {
  const md = await readFile(here('../README.md'), 'utf8');
  const light = md.replace(/<source[^>]*>/g, '');
  const dark = light.replaceAll('-light.svg', '-dark.svg');
  const col = (cls, html) => `<section class="${cls}"><div>${html}</div></section>`;
  return `<!doctype html><meta charset="utf-8"><title>Profile preview</title><style>
body{margin:0;display:flex;flex-wrap:wrap}section{flex:1 1 894px;padding:24px 0}section>div{width:846px;max-width:96vw;margin:auto;font:16px/1.5 sans-serif}
p{margin:0 0 16px}img{max-width:100%;vertical-align:middle}.light{background:#fff}.dark{background:#0d1117}</style>${col('dark', dark)}${col('light', light)}`;
}

createServer(async (req, res) => {
  try {
    const card = /^\/profile\/cards\/([\w-]+\.svg)$/.exec(req.url);
    if (card) {
      const svg = await readFile(here(`cards/${card[1]}`));
      res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' }).end(svg);
    } else if (req.url === '/') {
      const html = await page();
      res.writeHead(200, { 'content-type': 'text/html' }).end(html);
    } else res.writeHead(404).end();
  } catch (e) {
    res.writeHead(500).end(String(e));
  }
}).listen(port, '127.0.0.1', () => console.log(`Preview: http://localhost:${port}`));
