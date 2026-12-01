import fs from 'node:fs';
import { chromium } from 'playwright';

const svg = fs.readFileSync('/tmp/chat-king-repo/public/icon.svg', 'utf8');
const b64 = Buffer.from(svg).toString('base64');

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();

async function renderIcon(size, paddingPct, outFile) {
  await page.setViewportSize({ width: size, height: size });
  const pad = Math.round((size * paddingPct) / 100);
  await page.setContent(`
    <html><body style="margin:0;width:${size}px;height:${size}px;background:#0B0F17;display:flex;align-items:center;justify-content:center;">
      <img src="data:image/svg+xml;base64,${b64}" style="width:${size - pad * 2}px;height:${size - pad * 2}px;display:block;" />
    </body></html>
  `);
  await page.screenshot({ path: outFile, type: 'png' });
}

await renderIcon(192, 0, '/tmp/chat-king-repo/public/pwa-192x192.png');
await renderIcon(512, 0, '/tmp/chat-king-repo/public/pwa-512x512.png');
await renderIcon(512, 14, '/tmp/chat-king-repo/public/pwa-maskable-512x512.png');
await renderIcon(180, 0, '/tmp/chat-king-repo/public/apple-touch-icon.png');
await browser.close();
console.log('Generated all 4 PNG icons cleanly.');
