/* 无浏览器整站自测：用极简 DOM 桩跑通 ui.js / main.js / renderer.js，
 * 把最终画面写成 PNG，用于验证「单线程兜底」路径与界面绑定是否报错。
 * 用法：node tools/app-test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const root = path.join(__dirname, '..');

/* ------------------------------ DOM 桩 ------------------------------ */
const elements = {};
function makeEl(id) {
  const el = {
    id, value: '', checked: false, textContent: '', style: {},
    listeners: {},
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    removeEventListener() { },
    getBoundingClientRect() { return { width: 1120, height: 720, left: 0, top: 0 }; },
    setPointerCapture() { }, releasePointerCapture() { },
    classList: { add() { }, remove() { }, toggle() { } },
    appendChild() { }, click() { },
    files: []
  };
  return el;
}

// 按 index.html 里的 id 与默认值建桩
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const defaults = {
  fov: '38', dist: '8.8', elev: '11', aa: '2', res: '1', depth: '5', refl: '1',
  sunEl: '52', sunAz: '-38'
};
html.replace(/id="([^"]+)"/g, (m, id) => {
  const el = makeEl(id);
  if (defaults[id] !== undefined) el.value = defaults[id];
  if (['tShadows', 'tReflect', 'tRefract', 'tSky', 'tChecker'].includes(id)) el.checked = true;
  elements[id] = el;
  return m;
});

let captured = null;
const ctx = {
  createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
  putImageData(img) { captured = img; },
  clearRect() { }
};
const canvas = elements['view'];
canvas.width = 0; canvas.height = 0;
canvas.getContext = () => ctx;

global.document = {
  getElementById: id => elements[id] || makeEl(id),
  createElement: tag => makeEl(tag),
  body: makeEl('body'),
  addEventListener() { }
};

let rafQueue = [];
global.requestAnimationFrame = fn => { rafQueue.push(fn); return rafQueue.length; };
global.window = {
  addEventListener() { },
  requestAnimationFrame: global.requestAnimationFrame
};
global.performance = { now: () => Date.now() };
if (!global.navigator) global.navigator = { hardwareConcurrency: 4 };

/* ------------------------------ 载入应用 ------------------------------ */
['math.js', 'shapes.js', 'scene.js', 'tracer.js', 'renderer.js', 'ui.js', 'main.js'].forEach(f => {
  require(path.join(root, 'src', f));
});

const app = global.RTApp;
if (!app) { console.error('RTApp 未初始化'); process.exit(1); }

// 用小分辨率跑，缩短测试时间
app.ui.state.resScale = 0.45;
app.ui.state.n = 2;
app.render('full');

const t0 = Date.now();
let guard = 0;
while (rafQueue.length && guard++ < 200000) {
  const q = rafQueue;
  rafQueue = [];
  for (const fn of q) {
    try { fn(); } catch (e) { console.error('rAF 回调异常:', e); process.exit(1); }
  }
  if (Date.now() - t0 > 60000) break;
}

console.log('渲染完成，用时', Date.now() - t0, 'ms');
console.log('画布尺寸', canvas.width, 'x', canvas.height);
console.log('状态栏：', elements['stat-res'].textContent, elements['stat-spp'].textContent,
  elements['stat-time'].textContent, elements['stat-mrps'].textContent);
console.log('线程标记：', elements['threadBadge'].textContent);
console.log('信息：物体', elements['iObj'].textContent, '三角面', elements['iTri'].textContent, '线程', elements['iThr'].textContent);

if (!captured) { console.error('没有画面输出'); process.exit(1); }

/* ------------------------------ 写 PNG ------------------------------ */
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = (crc ^ buf[i]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const W = captured.width, H = captured.height;
const raw = Buffer.alloc((W * 4 + 1) * H);
for (let y = 0; y < H; y++) {
  raw[y * (W * 4 + 1)] = 0;
  Buffer.from(captured.data.buffer, y * W * 4, W * 4).copy(raw, y * (W * 4 + 1) + 1);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))
]);
const out = path.join(root, 'preview_app.png');
fs.writeFileSync(out, png);
console.log('写出', out);