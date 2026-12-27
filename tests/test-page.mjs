/* 耳语调音 v1.0 页面逻辑测试（jsdom + mock Native bridge）
 * 运行：NODE_PATH=/tmp/node_modules node tests/test-page.mjs
 */
import fs from 'fs';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
// jsdom 不在工作区，从环境变量或常见路径找
let JSDOM;
for (const p of ['jsdom', process.env.JSDOM_PATH || '/tmp/node_modules/jsdom', '/root/workspace/chanting-test/node_modules/jsdom']) {
  try { JSDOM = require(p).JSDOM; break; } catch (e) {}
}
if (!JSDOM) { console.error('找不到 jsdom；请设置 JSDOM_PATH'); process.exit(2); }

const PAGE = process.argv[2] || new URL('../app/src/main/assets/index.html', import.meta.url).pathname;
const html = fs.readFileSync(PAGE, 'utf8');

let fails = 0;
const ok = (n, c, e) => { if (c) console.log('PASS', n); else { fails++; console.log('FAIL', n, e === undefined ? '' : JSON.stringify(e).slice(0, 400)); } };

// 与原生层等价的模拟：DP 10 段、音量 15 档、勿扰默认没有权限
function makeNative(opts = {}) {
  const st = {
    engine: opts.engine ?? 'dp', active: false, error: '', bands: 10,
    volume: { cur: 9, min: 0, max: 15, percent: 60, fixed: false },
    device: { kind: 'wired', name: 'Type-C 耳机' },
    dnd: { access: opts.dndAccess ?? false, on: false },
    spatial: Object.assign({ on: false, strength: 70, space: 'off', canVirt: opts.canVirt ?? true, canRev: opts.canRev ?? true }, opts.spatial || {}),
  };
  const calls = { apply: [], setActive: [], setVolume: [], setDnd: [], openSettings: [], toast: [] };
  const N = {
    state: () => JSON.stringify(st),
    apply(g, b, l, on, spatial) {
      calls.apply.push({ g: JSON.parse(g), b, l, on, sp: spatial ? JSON.parse(spatial) : null });
      st.active = !!on && st.engine !== 'none';
      if (spatial) {
        const sp = JSON.parse(spatial);
        st.spatial = { ...st.spatial, on: !!sp.v, strength: sp.s, space: sp.r };
      }
      return JSON.stringify(st);
    },
    setActive(on) { calls.setActive.push(on); st.active = !!on && st.engine !== 'none'; return JSON.stringify(st); },
    setVolume(p) { calls.setVolume.push(p); st.volume.cur = st.volume.min + Math.round(p * (st.volume.max - st.volume.min)); st.volume.percent = st.volume.cur / st.volume.max * 100; return JSON.stringify({ ...st, ok: true }); },
    setDnd(on) { calls.setDnd.push(on); if (!st.dnd.access) return JSON.stringify({ ...st, ok: false }); st.dnd.on = !!on; return JSON.stringify({ ...st, ok: true }); },
    openSettings(p) { calls.openSettings.push(p); },
    hasNotificationPermission: () => opts.notif ?? true,
    requestNotificationPermission() { calls.notifReq = (calls.notifReq || 0) + 1; },
    toast(m) { calls.toast.push(m); },
  };
  return { N, st, calls };
}

function mk(opts = {}, prefs = null) {
  const { N, st, calls } = makeNative(opts);
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', url: 'https://asmr.local/index.html', pretendToBeVisual: true,
    beforeParse(w) {
      w.Native = N;
      w.AndroidBridge = { setTheme(t) { w.__theme = t; } };
      w.ResizeObserver = class { observe() {} disconnect() {} };
      if (prefs) w.localStorage.setItem('asmr-comfort.v1', JSON.stringify(prefs));
    },
  });
  const w = dom.window, d = w.document;
  const click = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  const $ = (s) => d.querySelector(s);
  return { dom, w, d, st, calls, $, click, api: w.__asmr };
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const fire = (w, el, type, props = {}) => { const e = new w.Event(type, { bubbles: true }); Object.assign(e, props); el.dispatchEvent(e); };

/* 1. 初始状态 */
{
  const t = mk();
  await sleep(30);
  ok('初始：默认模式是触发音', t.api.prefs.mode === 'trigger');
  ok('初始：未开启', t.api.active === false && t.$('#master').getAttribute('aria-checked') === 'false');
  ok('初始：设备显示为有线耳机', t.$('#devText').textContent.includes('有线耳机') && t.$('#devText').textContent.includes('Type-C 耳机'), t.$('#devText').textContent);
  ok('初始：引擎行显示 DynamicsProcessing 10 段', t.$('#engLine').textContent.includes('DynamicsProcessing') && t.$('#engLine').textContent.includes('10 段'), t.$('#engLine').textContent);
  ok('初始：选中频段 1kHz', t.$('#selBand').textContent === '1 kHz', t.$('#selBand').textContent);
  ok('初始：触发音曲线已高亮', t.$('[data-mode="trigger"]').classList.contains('on'));
  ok('初始：媒体音量显示 60%', t.$('#volVal').textContent === '60%', t.$('#volVal').textContent);
  ok('初始：平衡显示居中', t.$('#balVal').textContent === '居中');
  ok('初始：限幅器开', t.$('#limSw').getAttribute('aria-checked') === 'true');
  ok('初始：小声补偿待命（音量 60%）', t.$('#compNote').textContent.includes('待命'), t.$('#compNote').textContent);
  ok('初始：未开调音时不调用 Native.apply', t.calls.apply.length === 0);
  ok('初始：勿扰没有权限时显示去授权', !t.$('#dndGrantWrap').hidden && t.$('#dndSw').classList.contains('dim'));
}

/* 2. 开启主开关 → 写入活跃状态并请求通知权限 */
{
  const t = mk({ notif: false });
  await sleep(30);
  t.click(t.$('#master'));
  await sleep(20);
  ok('开启：active = true', t.api.active === true);
  ok('开启：aria-checked = true', t.$('#master').getAttribute('aria-checked') === 'true' && t.$('#masterTxt').textContent === '已开启');
  const last = t.calls.apply[t.calls.apply.length - 1];
  ok('开启：Native.apply 收到 on=true 且 10 个增益', last && last.on === true && last.g.length === 10, last);
  ok('开启：曲线是触发音预设', JSON.stringify(last.g) === JSON.stringify([-3,-2,-1,0,1,2,2.5,1.5,3,2.5]), last.g);
  ok('开启：请求了一次通知权限', t.calls.notifReq === 1);
  ok('开启：标题变「调音已开启」', t.$('#heroTitle').textContent === '调音已开启');
  // 再点一次关闭
  t.click(t.$('#master'));
  await sleep(20);
  ok('关闭：active = false', t.api.active === false && t.calls.apply[t.calls.apply.length - 1].on === false);
}

/* 3. 切换模式 */
{
  const t = mk();
  await sleep(30);
  t.click(t.$('#master')); await sleep(10);
  t.click(t.$('[data-mode="mouth"]')); await sleep(20);
  const last = t.calls.apply[t.calls.apply.length - 1];
  ok('切到舔耳·口腔音：曲线 = 低压提、高频削', JSON.stringify(last.g) === JSON.stringify([1,3,4,3,1.5,0.5,1,-1,-2,-3]), last.g);
  ok('切到口腔音：active_btn 唯一', t.d.querySelectorAll('.mode.on').length === 1 && t.$('[data-mode="mouth"]').classList.contains('on'));
  t.click(t.$('[data-mode="voice"]')); await sleep(20);
  ok('切到人声：写进 apply', JSON.stringify(t.calls.apply[t.calls.apply.length - 1].g) === JSON.stringify([-4,-3,-1,0,1,2.5,3,1.5,1,0]));
  t.click(t.$('[data-mode="mix"]')); await sleep(20);
  ok('切到综合：写进 apply', JSON.stringify(t.calls.apply[t.calls.apply.length - 1].g) === JSON.stringify([-2,-1,0,0.5,0.5,1,1,0.5,1.5,1]));
  t.click(t.$('[data-mode="custom"]')); await sleep(20);
  ok('切到自定义：继承上一模式的曲线', JSON.stringify(t.calls.apply[t.calls.apply.length - 1].g) === JSON.stringify([-2,-1,0,0.5,0.5,1,1,0.5,1.5,1]));
  ok('切到自定义：显示「曲线归零」', t.$('#resetCurve').hidden === false);
}

/* 3b. 术力口 · 听歌模式 */
{
  const t = mk();
  await sleep(30);
  const btn = t.$('[data-mode="vocaloid"]');
  ok('新模式按钮存在：术力口 · 听歌', !!btn && btn.textContent.includes('术力口'));
  t.click(t.$('#master')); await sleep(10);
  t.click(btn); await sleep(20);
  const last = t.calls.apply[t.calls.apply.length - 1];
  ok('切到术力口：曲线 = 低频收、2k 提亮、8k 不刺', JSON.stringify(last.g) === JSON.stringify([-2,-1.5,-0.5,0,0.5,1.5,2.5,1.5,0.5,1]), last.g);
  ok('切到术力口：按钮唯一高亮', t.d.querySelectorAll('.mode.on').length === 1 && btn.classList.contains('on'));
  ok('切到术力口：开启状态副标题说「切到听歌的 App」', t.$('#heroSub').textContent.includes('切到听歌的 App'), t.$('#heroSub').textContent);
  ok('术力口：预设曲线就是 10 段数组、2k 为 +2.5', t.api.PRESETS.vocaloid.gains.length === 10 && t.api.PRESETS.vocaloid.gains[6] === 2.5, t.api.PRESETS.vocaloid.gains);
  // 在术力口模式上微调一个频段 → 自动切自定义，其余频段保留术力口预设
  const t2 = mk();
  await sleep(30);
  t2.click(t2.$('[data-mode="vocaloid"]')); await sleep(10);
  t2.api.setBandGain(6, 4, true); await sleep(20);
  ok('术力口上微调：切自定义且其余频段是术力口曲线', t2.api.prefs.mode === 'custom' && t2.api.prefs.custom.join(',') === '-2,-1.5,-0.5,0,0.5,1.5,4,1.5,0.5,1', t2.api.prefs.custom);
  // 记忆偏好
  const t3 = mk({}, { theme:'dark', mode:'vocaloid' });
  await sleep(30);
  ok('重开：记住术力口模式', t3.api.prefs.mode === 'vocaloid' && t3.$('[data-mode="vocaloid"]').classList.contains('on'));
  // 旧版本偏好（没有 vocaloid 字段）仍落回触发音
  const t4 = mk({}, { theme:'dark', mode:'trigger' });
  await sleep(30);
  ok('旧偏好：仍是触发音', t4.api.prefs.mode === 'trigger');
}

/* 3b2. 高清臻音 · 细节 模式 */
{
  const t = mk();
  await sleep(30);
  const btn = t.$('[data-mode="hifi"]');
  ok('新模式按钮存在：高清臻音 · 细节', !!btn && btn.textContent.includes('高清臻音'));
  ok('高清臻音：预设曲线 = 高频细节抬升（8k +3、16k +2.5）', JSON.stringify(t.api.PRESETS.hifi.gains) === JSON.stringify([-1,-1,-0.5,0,0.5,1,2,2.5,3,2.5]), t.api.PRESETS.hifi.gains);

  // 点高清臻音：自动配轻度环绕 + 小房间
  t.click(t.$('#master')); await sleep(10);
  t.click(btn); await sleep(20);
  let last = t.calls.apply[t.calls.apply.length - 1];
  ok('高清臻音：apply 曲线 = 高清臻音预设', JSON.stringify(last.g) === JSON.stringify([-1,-1,-0.5,0,0.5,1,2,2.5,3,2.5]), last.g);
  ok('高清臻音：自动配上 3D 环绕 45% + 小房间（apply 第 5 参数）', last.sp && last.sp.v === true && last.sp.s === 45 && last.sp.r === 'smallroom', last.sp);
  ok('高清臻音：顶部副标题说「切到听歌的 App」', t.$('#heroSub').textContent.includes('切到听歌的 App'), t.$('#heroSub').textContent);
  ok('高清臻音：提示 toast 说明搭配了轻度环绕', t.calls.toast.some(m => m.includes('高清臻音') && m.includes('轻度 3D 环绕')), t.calls.toast);
  ok('高清臻音：环绕开关和混响按钮同步高亮', t.$('#spatialSw').getAttribute('aria-checked') === 'true' && t.$('#spaceVal').textContent === '小房间', t.$('#spaceVal').textContent);

  // 用户已经自己设过环绕时，不覆盖
  const t2 = mk({}, { theme:'dark', mode:'trigger', spatial:{ v:true, s:80, r:'largehall' } });
  await sleep(30);
  t2.click(t2.$('[data-mode="hifi"]')); await sleep(20);
  last = t2.calls.apply[t2.calls.apply.length - 1];
  ok('高清臻音：已有自定义环绕时不覆盖（仍 80% 大音乐厅）', last.sp.v === true && last.sp.s === 80 && last.sp.r === 'largehall', last.sp);
  ok('高清臻音：不覆盖时不弹搭配提示', !t2.calls.toast.some(m => m.includes('高清臻音：已搭配')), t2.calls.toast);

  // 机型不支持环绕/混响时，高清臻音照样切换
  const t3 = mk({ canVirt: false, canRev: false });
  await sleep(30);
  t3.click(t3.$('[data-mode="hifi"]')); await sleep(20);
  last = t3.calls.apply[t3.calls.apply.length - 1];
  ok('高清臻音：不支持环绕的机型也能切，不自动开环绕', last.sp.v === false && last.sp.r === 'off' && JSON.stringify(last.g) === JSON.stringify([-1,-1,-0.5,0,0.5,1,2,2.5,3,2.5]), last);
  ok('高清臻音：机型不支持时不弹搭配提示', !t3.calls.toast.some(m => m.includes('高清臻音：已搭配')));

  // 偏好记忆
  const t4 = mk({}, { theme:'dark', mode:'hifi' });
  await sleep(30);
  ok('重开：记住高清臻音模式', t4.api.prefs.mode === 'hifi' && t4.$('[data-mode="hifi"]').classList.contains('on'));

  // 在高清臻音上微调 → 转自定义
  const t5 = mk(); await sleep(30);
  t5.click(t5.$('[data-mode="hifi"]')); await sleep(10);
  t5.api.setBandGain(8, 5, true); await sleep(20);
  ok('高清臻音上微调：切自定义且保留其余频段', t5.api.prefs.mode === 'custom' && t5.api.prefs.custom.join(',') === '-1,-1,-0.5,0,0.5,1,2,2.5,5,2.5', t5.api.prefs.custom);
}

/* 3c. 3D 环绕 · 空间（Virtualizer + PresetReverb） */
{
  const t = mk();
  await sleep(30);
  ok('环绕区：初始关闭、强度 70%、混响关闭', t.$('#spatialSw').getAttribute('aria-checked') === 'false' && t.$('#spatialVal').textContent === '70%' && t.$('#spaceVal').textContent === '关闭', [t.$('#spatialVal').textContent, t.$('#spaceVal').textContent]);
  ok('环绕区：空间混响有 4 个按钮（关闭/小房间/中厅/大音乐厅）', t.d.querySelectorAll('#spaceSeg button').length === 4 && t.d.querySelectorAll('#spaceSeg button.on').length === 1 && t.$('#spaceSeg [data-space="off"]').classList.contains('on'));
  ok('环绕区：关闭时强度滑块禁用', t.$('#spatialRange').disabled === true);

  // 打开 3D 环绕
  t.click(t.$('#spatialSw')); await sleep(20);
  let last = t.calls.apply[t.calls.apply.length - 1];
  ok('打开 3D 环绕：apply 第 5 参数带 {v:true, s:70, r:"off"}', last.sp && last.sp.v === true && last.sp.s === 70 && last.sp.r === 'off', last.sp);
  ok('打开 3D 环绕：开关亮起、强度滑块可用', t.$('#spatialSw').getAttribute('aria-checked') === 'true' && t.$('#spatialRange').disabled === false);
  ok('打开 3D 环绕：提示文字变成「已开启」', t.$('#spatialTip').textContent.includes('已开启'), t.$('#spatialTip').textContent);

  // 调强度
  const r = t.$('#spatialRange');
  r.value = '35'; fire(t.w, r, 'input'); await sleep(80);
  ok('强度调到 35：显示 35% 且 apply 收到 s=35', t.$('#spatialVal').textContent === '35%' && t.calls.apply[t.calls.apply.length - 1].sp.s === 35, t.calls.apply[t.calls.apply.length - 1].sp);

  // 选空间混响
  t.click(t.$('#spaceSeg [data-space="mediumhall"]')); await sleep(20);
  last = t.calls.apply[t.calls.apply.length - 1];
  ok('选中厅：apply 收到 r=mediumhall，显示「中厅」', last.sp.r === 'mediumhall' && t.$('#spaceVal').textContent === '中厅', [last.sp, t.$('#spaceVal').textContent]);
  ok('选中厅：分段按钮唯一高亮', t.d.querySelectorAll('#spaceSeg button.on').length === 1 && t.$('#spaceSeg [data-space="mediumhall"]').classList.contains('on'));

  // 关掉环绕但保留混响
  t.click(t.$('#spatialSw')); await sleep(20);
  last = t.calls.apply[t.calls.apply.length - 1];
  ok('关掉 3D 环绕：v=false，混响设置仍在', last.sp.v === false && last.sp.r === 'mediumhall' && last.sp.s === 35, last.sp);

  // 记忆
  const t2 = mk({}, { theme:'dark', mode:'vocaloid', spatial:{ v:true, s:55, r:'largehall' } });
  await sleep(30);
  ok('重开：记住 3D 环绕开、强度 55%、大音乐厅', t2.api.prefs.spatial.v === true && t2.api.prefs.spatial.s === 55 && t2.api.prefs.spatial.r === 'largehall' && t2.$('#spaceVal').textContent === '大音乐厅', t2.api.prefs.spatial);
  ok('重开：环绕开关亮、强度 55%', t2.$('#spatialSw').getAttribute('aria-checked') === 'true' && t2.$('#spatialVal').textContent === '55%');

  // 机型不支持
  const t3 = mk({ canVirt: false, canRev: false });
  await sleep(30);
  ok('不支持虚拟环绕：标注此机型不可用并禁用', t3.$('#spatialVal').textContent === '此机型不可用' && t3.$('#spatialSw').classList.contains('dim') && t3.$('#spatialRange').disabled === true && t3.$('#spatialTip').textContent.includes('不开放'), [t3.$('#spatialVal').textContent, t3.$('#spatialTip').textContent]);
  ok('不支持预设混响：标注此机型不可用且按钮禁用', t3.$('#spaceVal').textContent === '此机型不可用' && t3.$('#spaceSeg [data-space="smallroom"]').disabled === true, t3.$('#spaceVal').textContent);
  t3.click(t3.$('#spatialSw')); await sleep(20);
  ok('不支持时点开关：仍能把偏好写下去，不抛错', t3.api.prefs.spatial.v === true && t3.calls.apply[t3.calls.apply.length - 1].sp.v === true);
}

/* 4. 编辑曲线：在预设上拖 → 自动切自定义；+/- 步进 */
{
  const t = mk();
  await sleep(30);
  t.api.setBandGain(5, 4, true); await sleep(20);
  ok('拖一个频段：模式自动切到自定义', t.api.prefs.mode === 'custom');
  ok('拖一个频段：其余频段保留原预设', t.api.prefs.custom.join(',') === '-3,-2,-1,0,1,4,2.5,1.5,3,2.5', t.api.prefs.custom);
  ok('拖一个频段：立即 apply 给原生', JSON.stringify(t.calls.apply[t.calls.apply.length - 1].g) === '[-3,-2,-1,0,1,4,2.5,1.5,3,2.5]', t.calls.apply[t.calls.apply.length - 1].g);
  ok('拖一个频段：模式按钮高亮自定义', t.$('[data-mode="custom"]').classList.contains('on'));

  // 步进按钮：1kHz 选中
  t.click(t.$('#bandPlus')); await sleep(20);
  ok('+ 按钮：1kHz 4 → 4.5 dB', t.api.baseGains()[5] === 4.5 && t.$('#selVal').textContent.startsWith('+4.5 dB'), t.$('#selVal').textContent);
  t.click(t.$('#bandMinus')); await sleep(20);
  t.click(t.$('#bandMinus')); await sleep(20);
  ok('− 按钮：4.5 → 3.5 dB', t.api.baseGains()[5] === 3.5, t.api.baseGains()[5]);

  // 归零
  t.click(t.$('#resetCurve')); await sleep(20);
  ok('曲线归零：全 0 且调用 apply', t.api.baseGains().every(v => v === 0) && JSON.stringify(t.calls.apply[t.calls.apply.length - 1].g) === '[0,0,0,0,0,0,0,0,0,0]');

  // 超出范围被夹住
  t.api.setBandGain(0, 99, true); await sleep(20);
  ok('增益上限夹在 +10 dB', t.api.baseGains()[0] === 10);
  t.api.setBandGain(9, -99, true); await sleep(20);
  ok('增益下限夹在 -10 dB', t.api.baseGains()[9] === -10);
}

/* 5. 主开关在 engine=none 时禁用并给出说明 */
{
  const t = mk({ engine: 'none' });
  await sleep(30);
  ok('不支持：主开关禁用', t.$('#master').disabled === true);
  ok('不支持：标题显示不可用', t.$('#heroTitle').textContent === '全局调音不可用');
  ok('不支持：提示 callout 出现', t.$('#callouts').textContent.includes('没有开放全局调音'), t.$('#callouts').textContent);
  t.click(t.$('#master')); await sleep(20);
  ok('不支持：点主开关不会调用 apply', t.calls.apply.length === 0);
  ok('不支持：平衡滑块也禁用', t.$('#balRange').disabled === true && t.$('#balVal').textContent === '此机型不可用', t.$('#balVal').textContent);
}

/* 5b. 旧版 Equalizer：平衡不可用并禁用 */
{
  const t = mk({ engine: 'legacy' });
  await sleep(30);
  ok('旧版均衡器：引擎行标注旧版', t.$('#engLine').textContent.includes('旧版均衡器'), t.$('#engLine').textContent);
  ok('旧版均衡器：平衡滑块禁用并标注不可用', t.$('#balRange').disabled === true && t.$('#balVal').textContent === '此机型不可用', t.$('#balVal').textContent);
  ok('旧版均衡器：主开关仍可用', t.$('#master').disabled === false);
}

/* 6. 外放提醒 */
{
  const t = mk({}); t.st.device = { kind: 'speaker', name: '' };
  t.api.syncFromNative(); await sleep(10);
  ok('外放：有提醒 callout', t.$('#callouts').textContent.includes('没检测到耳机'), t.$('#callouts').textContent);
  ok('外放：设备小药丸显示外放', t.$('#devText').textContent === '外放', t.$('#devText').textContent);
}

/* 7. 蓝牙：开启时提醒 LDAC */
{
  const t = mk({}); t.st.device = { kind: 'bt', name: 'WH-1000XM5' };
  t.api.syncFromNative(); await sleep(10);
  ok('蓝牙未开启：不显示 LDAC 提示', !t.$('#callouts').textContent.includes('LDAC'));
  t.click(t.$('#master')); t.api.syncFromNative(); await sleep(20);
  ok('蓝牙开启：显示 LDAC / AAC 提示', t.$('#callouts').textContent.includes('LDAC'), t.$('#callouts').textContent);
  ok('蓝牙：小药丸显示蓝牙耳机 + 设备名', t.$('#devText').textContent === '蓝牙耳机 · WH-1000XM5', t.$('#devText').textContent);
}

/* 8. 音量滑块 → setVolume 并重算小声补偿 */
{
  const t = mk();
  await sleep(30);
  const r = t.$('#volRange');
  fire(t.w, r, 'input', {});
  r.value = '20'; fire(t.w, r, 'input'); await sleep(120);
  ok('音量 20%：调用 Native.setVolume(0.2)', t.calls.setVolume.length === 1 && Math.abs(t.calls.setVolume[0] - 0.2) < 1e-6, t.calls.setVolume);
  ok('音量 20%：小声补偿生效并显示', t.$('#compNote').textContent.includes('生效') && t.$('#compNote').textContent.includes('20%'), t.$('#compNote').textContent);
  const eff = t.api.effectiveGains();
  // 补偿系数 t=(60-20)/60=0.667，125Hz: -1+1.8t≈0.2 → 四舍五入到 0.5 档 = 0；1kHz 补偿为 0 仍是 2
  ok('音量 20%：有效曲线 = 预设 + 补偿，落到 0.5 dB 档', JSON.stringify(eff) === JSON.stringify([-1.5,-0.5,0,0.5,1.5,2,2.5,2,4,3.5]), eff);
  ok('音量 20%：apply 收到的是补偿后的曲线', JSON.stringify(t.calls.apply[t.calls.apply.length - 1].g) === JSON.stringify(eff));
  // 关掉小声补偿
  t.click(t.$('#compSw')); await sleep(20);
  ok('关闭小声补偿：曲线回到纯预设', JSON.stringify(t.calls.apply[t.calls.apply.length - 1].g) === JSON.stringify([-3,-2,-1,0,1,2,2.5,1.5,3,2.5]));
  ok('关闭小声补偿：说明文字更新', t.$('#compNote').textContent.includes('已关闭'));
}

/* 9. 平衡 → 透传 -1..1 */
{
  const t = mk();
  await sleep(30);
  const r = t.$('#balRange');
  r.value = '40'; fire(t.w, r, 'input'); await sleep(80);
  ok('平衡 40：显示偏右 40', t.$('#balVal').textContent === '偏右 40', t.$('#balVal').textContent);
  ok('平衡 40：Native.apply 收到 0.4', Math.abs(t.calls.apply[t.calls.apply.length - 1].b - 0.4) < 1e-6);
  r.value = '-100'; fire(t.w, r, 'input'); fire(t.w, r, 'change'); await sleep(80);
  ok('平衡 -100：偏左 100 且 b=-1', t.$('#balVal').textContent === '偏左 100' && t.calls.apply[t.calls.apply.length - 1].b === -1);
}

/* 10. 限幅器开关 */
{
  const t = mk();
  await sleep(30);
  t.click(t.$('#limSw')); await sleep(20);
  ok('关限幅器：apply.l = false', t.calls.apply[t.calls.apply.length - 1].l === false);
  ok('关限幅器：aria-checked = false', t.$('#limSw').getAttribute('aria-checked') === 'false');
}

/* 11. 勿扰：没权限时点开关去系统设置；有权限时切换 */
{
  const t = mk({ dndAccess: false });
  await sleep(30);
  t.click(t.$('#dndSw')); await sleep(20);
  ok('勿扰无权限：点开关去 dnd 设置页', t.calls.openSettings.join(',') === 'dnd' && t.calls.setDnd.length === 0);
  t.click(t.$('#btnDndGrant')); await sleep(10);
  ok('去授权按钮：也打开 dnd 页', t.calls.openSettings.length === 2);

  const t2 = mk({ dndAccess: true });
  await sleep(30);
  ok('勿扰有权限：不显示去授权行', t2.$('#dndGrantWrap').hidden === true);
  t2.click(t2.$('#dndSw')); await sleep(20);
  ok('勿扰有权限：调用 setDnd(true)', t2.calls.setDnd[0] === true && t2.$('#dndSw').getAttribute('aria-checked') === 'true');
  ok('勿扰有权限：副标题变已开启', t2.$('#dndSub').textContent.includes('已开启'));
}

/* 12. 系统按钮与通知权限 */
{
  const t = mk({ notif: false });
  await sleep(30);
  ok('没通知权限：显示允许通知行', t.$('#notifRow').hidden === false);
  t.click(t.$('#btnNotif')); await sleep(10);
  ok('点允许通知：调用 requestNotificationPermission', t.calls.notifReq === 1);
  t.click(t.$('#btnSound')); await sleep(10);
  ok('系统声音设置：openSettings(sound)', t.calls.openSettings.join(',') === 'sound');
  const t2 = mk({ notif: true }); await sleep(30);
  ok('有通知权限：隐藏允许通知行', t2.$('#notifRow').hidden === true);
}

/* 13. 主题与持久化 */
{
  const t = mk();
  await sleep(30);
  t.click(t.$('#btnTheme')); await sleep(10);
  ok('切主题：data-theme = light', t.d.documentElement.getAttribute('data-theme') === 'light');
  ok('切主题：通知 AndroidBridge', t.w.__theme === 'light');
  ok('切主题：写入 localStorage', JSON.parse(t.w.localStorage.getItem('asmr-comfort.v1')).theme === 'light');
  t.click(t.$('#btnTheme')); await sleep(10);
  ok('再切回：dark', t.d.documentElement.getAttribute('data-theme') === 'dark' && t.w.__theme === 'dark');
}

{
  const prefs = { theme: 'light', mode: 'custom', custom: [1,2,3,4,5,6,7,8,9,-4], customOwned: true, balance: -25, limiter: false, loudComp: false };
  const t = mk({}, prefs);
  await sleep(30);
  ok('恢复偏好：自定义曲线 + 选择频段 1kHz=6', t.api.prefs.mode === 'custom' && t.api.prefs.custom[5] === 6);
  ok('恢复偏好：浅色主题', t.d.documentElement.getAttribute('data-theme') === 'light');
  ok('恢复偏好：平衡 偏左 25', t.$('#balVal').textContent === '偏左 25', t.$('#balVal').textContent);
  ok('恢复偏好：限幅器关、小声补偿关', t.$('#limSw').getAttribute('aria-checked') === 'false' && t.$('#compSw').getAttribute('aria-checked') === 'false');
  ok('恢复偏好：曲线归零按钮可见', t.$('#resetCurve').hidden === false);
}

/* 14. 启动时原生已经是开启状态 → 页面同步为开启并重新下发 */
{
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', url: 'https://asmr.local/index.html', pretendToBeVisual: true,
    beforeParse(w) {
      const { N, calls } = makeNative({});
      N.__calls = calls;
      const orig = N.state;
      N.state = () => { const o = JSON.parse(orig()); o.active = true; return JSON.stringify(o); };
      w.Native = N; w.AndroidBridge = { setTheme() {} }; w.ResizeObserver = class { observe() {} };
    },
  });
  await sleep(30);
  ok('原生已开启：页面同步 active=true', dom.window.__asmr.active === true && dom.window.document.getElementById('master').getAttribute('aria-checked') === 'true');
  ok('原生已开启：启动时立刻下发一次 apply(on=true)', dom.window.Native.__calls.apply.length === 1 && dom.window.Native.__calls.apply[0].on === true);
}

/* 15. 没有 Native（在普通浏览器打开）：不崩、显示不可用 */
{
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://asmr.local/index.html', pretendToBeVisual: true,
    beforeParse(w) { w.ResizeObserver = class { observe() {} }; } });
  await sleep(30);
  const d = dom.window.document;
  ok('无 Native：页面不崩，标题不可用', d.getElementById('heroTitle').textContent === '全局调音不可用', d.getElementById('heroTitle').textContent);
  d.getElementById('master').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  ok('无 Native：点主开关不抛错', dom.window.__asmr.active === false);
}

/* 16. canvas 指针拖动（模拟带坐标的 pointer 事件） */
{
  const t = mk();
  await sleep(30);
  const cv = t.$('#curve');
  cv.getBoundingClientRect = () => ({ left: 0, top: 0, width: 320, height: 212, right: 320, bottom: 212 });
  const pd = new t.w.Event('pointerdown', { bubbles: true, cancelable: true });
  Object.assign(pd, { clientX: 12 + (320 - 24) * 5 / 9, clientY: 100, pointerId: 1 });
  cv.dispatchEvent(pd);
  ok('指针按下：选中 1 kHz 频段', t.api.selBand === 5, t.api.selBand);
  const pm = new t.w.Event('pointermove', { bubbles: true, cancelable: true });
  Object.assign(pm, { clientX: 12 + (320 - 24) * 5 / 9, clientY: 12, pointerId: 1 });
  cv.dispatchEvent(pm);
  await sleep(10);
  ok('指针拖到顶部：1kHz 变成 +10 dB 并切自定义', t.api.prefs.mode === 'custom' && t.api.baseGains()[5] === 10, t.api.baseGains());
  const pu = new t.w.Event('pointerup', { bubbles: true });
  Object.assign(pu, { pointerId: 1 });
  cv.dispatchEvent(pu); await sleep(20);
  ok('指针抬起：apply 已下发 +10', t.calls.apply[t.calls.apply.length - 1].g[5] === 10);
  // 点最左边的 32Hz 位置
  const pd2 = new t.w.Event('pointerdown', { bubbles: true, cancelable: true });
  Object.assign(pd2, { clientX: 12, clientY: 60, pointerId: 2 });
  cv.dispatchEvent(pd2);
  ok('指针点最左：选中 32 Hz', t.api.selBand === 0);
  cv.dispatchEvent(Object.assign(new t.w.Event('pointerup', { bubbles: true }), { pointerId: 2 }));
}

/* 17. 轮询同步：原生状态从外部变化（通知栏停止）→ 页面跟着变回未开启 */
{
  const t = mk();
  await sleep(30);
  t.click(t.$('#master')); await sleep(20);
  ok('外部停止前：已开启', t.api.active === true);
  t.st.active = false;
  t.api.syncFromNative(); await sleep(10);
  ok('外部停止后：页面同步为未开启', t.api.active === false && t.$('#master').getAttribute('aria-checked') === 'false');
}

/* 18. 外部用音量键改音量 → 轮询发现后重算小声补偿并重新 apply */
{
  const t = mk();
  await sleep(30);
  const before = t.calls.apply.length;
  t.st.volume.cur = 3; t.st.volume.percent = 20;   // 相当于按了音量减键
  t.api.syncFromNative(); await sleep(20);
  ok('音量键改小：页面音量跟着变', t.$('#volVal').textContent === '20%', t.$('#volVal').textContent);
  ok('音量键改小：自动重新 apply 带补偿的曲线', t.calls.apply.length > before && t.calls.apply[t.calls.apply.length - 1].g[8] === 4 /* 3+1.2×0.667≈3.8 落到 4 档 */, t.calls.apply[t.calls.apply.length - 1].g);
  // 连续轮询状态不变 → 不再重复 apply
  const n = t.calls.apply.length;
  t.api.syncFromNative(); t.api.syncFromNative(); await sleep(10);
  ok('状态没变：轮询不重复 apply', t.calls.apply.length === n);
}

console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
