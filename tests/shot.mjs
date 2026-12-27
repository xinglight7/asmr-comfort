// 用 playwright-core 在 390x844 的真实渲染里截图检查界面
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
const require = createRequire(import.meta.url);
const { chromium } = require('/tmp/pw/node_modules/playwright-core');
const PAGE = process.argv[2] || path.resolve('app/src/main/assets/index.html');
const OUT = process.argv[3] || 'design';
const html = fs.readFileSync(PAGE, 'utf8');

const mock = (opts) => `
  const st = {engine:'${opts.engine||'dp'}',active:${!!opts.active},error:'',bands:10,
    volume:{cur:9,min:0,max:15,percent:60,fixed:false},
    device:{kind:'${opts.device||'wired'}',name:'${opts.name||'Type-C 耳机'}'},
    dnd:{access:${!!opts.dndAccess},on:false},
    spatial:{on:${!!opts.spatialOn},strength:${opts.spatialStrength||70},space:'${opts.space||'off'}',canVirt:${opts.canVirt===false?false:true},canRev:${opts.canRev===false?false:true}}};
  window.Native = {
    state: () => JSON.stringify(st),
    apply: (g,b,l,on,sp) => { st.active = on; if (sp) { const o = JSON.parse(sp); st.spatial = {...st.spatial, on: !!o.v, strength: o.s, space: o.r}; } return JSON.stringify(st); },
    setActive: (on) => { st.active = on; return JSON.stringify(st); },
    setVolume: (p) => { st.volume.percent = p*100; return JSON.stringify({...st, ok:true}); },
    setDnd: (on) => { st.dnd.on = on; return JSON.stringify({...st, ok:true}); },
    openSettings(){}, hasNotificationPermission: () => true, requestNotificationPermission(){}, toast(){}
  };
  window.AndroidBridge = { setTheme(){} };
`;

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'zh-CN' });
const errs = [];

async function shot(name, opts, fn, prefs){
  const page = await ctx.newPage();
  page.on('pageerror', e => errs.push(name + ': ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push(name + ': console ' + m.text()); });
  await page.addInitScript(mock(opts) + (prefs ? `\ntry{localStorage.setItem('asmr-comfort.v1', ${JSON.stringify(JSON.stringify(prefs))});}catch(e){}` : ''));
  await page.goto('file://' + path.resolve(PAGE));
  await page.waitForTimeout(120);
  if (fn) await fn(page);
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true });
  await page.close();
}

await shot('shot-dark-off', {}, null);
await shot('shot-dark-on-mouth', {}, async (p) => { await p.click('#master'); await p.click('[data-mode="mouth"]'); });
await shot('shot-light', { active: true }, null, { theme: 'light', mode: 'voice', custom: [0,0,0,0,0,0,0,0,0,0], customOwned: false, balance: 0, limiter: true, loudComp: true });
await shot('shot-legacy-none', { engine: 'none', device: 'speaker' }, null);
await shot('shot-tall', { active: true, device: 'bt', name: 'WH-1000XM5' }, async (p) => { await p.evaluate(() => window.scrollTo(0, 99999)); });
await shot('shot-vocaloid', {}, async (p) => { await p.click('#master'); await p.click('[data-mode="vocaloid"]'); });
await shot('shot-spatial', { spatialOn: true, spatialStrength: 70, space: 'mediumhall' }, async (p) => { await p.click('#master'); await p.click('[data-mode="vocaloid"]'); });
await shot('shot-hifi', {}, async (p) => { await p.click('#master'); await p.click('[data-mode="hifi"]'); });
await shot('shot-spatial-none', { canVirt: false, canRev: false });

// 交互冒烟：真实浏览器里点模式、拖曲线、调音量
{
  const page = await ctx.newPage();
  page.on('pageerror', e => errs.push('interact: ' + e.message));
  await page.addInitScript(mock({}));
  await page.goto('file://' + path.resolve(PAGE));
  await page.waitForTimeout(100);
  await page.click('#master');
  await page.click('[data-mode="voice"]');
  const box = await page.locator('#curve').boundingBox();
  await page.mouse.move(box.x + 12 + (box.width - 24) * 5 / 9, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 12 + (box.width - 24) * 5 / 9, box.y + 40, { steps: 5 });
  await page.mouse.up();
  const r = await page.evaluate(() => ({ mode: window.__asmr.prefs.mode, custom: window.__asmr.prefs.custom, active: window.__asmr.active }));
  console.log('interact', JSON.stringify(r));
  await page.close();
}

await browser.close();
console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'NO PAGE ERRORS');
