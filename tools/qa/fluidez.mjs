// Cuánto trabajo le cuesta a Orbit cada gesto, para ver si una versión va más pesada que otra.
//
//   node tools/qa/orbit-qa.mjs start 1 3440x1440
//   node tools/qa/fluidez.mjs 1                    todos los gestos, una tabla
//   node tools/qa/fluidez.mjs 1 --solo raton       solo los que casen con eso
//   node tools/qa/fluidez.mjs 1 --perfil sonando   y además qué funciones se llevan el tiempo
//   node tools/qa/fluidez.mjs 1 --traza abrir      lo mismo con lo que no es JavaScript: pintar, colocar, gráfica
//   node tools/qa/fluidez.mjs 1 --ritmo 60         el ratón a 60 pasos por segundo, y no a 240
//   node tools/qa/fluidez.mjs 1 --tema dark        (si no, acrílico)
//   node tools/qa/fluidez.mjs 1 --antes "<JS>"      cambia algo antes de medir, para aislar una causa
//
// La instancia es la de tools/qa/orbit-qa.mjs: sin ventana, muda y con perfil vacío.
// Para comparar dos versiones se abre una de cada árbol y se mide UNA detrás de otra.
//
// Las columnas son milisegundos de hilo principal por cada segundo de gesto (1000 = ocupado
// del todo): total, JavaScript, recalcular estilos y colocar. Detrás, lo mismo del
// procesador del proceso que pinta (gpu) y el hueco entre fotogramas (mediana y percentil 95) y cuántas tareas pasaron de 50 ms.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const WebSocket = createRequire(import.meta.url)('ws');
const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const file = join(tmpdir(), 'orbit-qa', `${args[0] ?? '0'}.json`);
if (!existsSync(file)) throw new Error(`no hay instancia ${args[0] ?? '0'}: node tools/qa/orbit-qa.mjs start ${args[0] ?? '0'}`);
const instance = JSON.parse(readFileSync(file, 'utf8'));
const profile = opt('--perfil');
const traced = opt('--traza');
const only = opt('--solo') ?? profile ?? traced;
const theme = opt('--tema') ?? 'acrylic';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const targets = await (await fetch(`http://127.0.0.1:${instance.cdp}/json`)).json();
const cdp = new WebSocket(targets.find((t) => t.type === 'page' && /^(http|file):/.test(t.url)).webSocketDebuggerUrl);
await new Promise((ok, no) => { cdp.on('open', ok); cdp.on('error', no); });
let seq = 1;
const waiting = new Map();
cdp.on('message', (raw) => { const m = JSON.parse(String(raw)); const w = waiting.get(m.id); if (!w) return; waiting.delete(m.id); m.error ? w.no(new Error(m.error.message)) : w.ok(m.result); });
const send = (method, params = {}) => new Promise((ok, no) => { const id = seq++; waiting.set(id, { ok, no }); cdp.send(JSON.stringify({ id, method, params })); });
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};

const bridgeInfo = JSON.parse(readFileSync(instance.info, 'utf8'));
const bridge = new WebSocket(`ws://127.0.0.1:${bridgeInfo.port}`);
await new Promise((ok, no) => { bridge.on('open', ok); bridge.on('error', no); });
if (bridgeInfo.token) bridge.send(JSON.stringify({ type: 'auth', token: bridgeInfo.token }));
const tool = (name, params) => new Promise((ok, no) => {
  const id = `f${seq++}`;
  const on = (raw) => { const m = JSON.parse(String(raw)); if (m.id !== id) return; bridge.off('message', on); m.error ? no(new Error(m.error)) : ok(m.result.text); };
  bridge.on('message', on);
  bridge.send(JSON.stringify({ id, tool: name, args: params }));
});

// ── La mesa: un beat entero y las tres ventanas de siempre ───────────────────
await ev(`(()=>{document.querySelectorAll('dialog[open]').forEach(d=>d.close());if(${JSON.stringify(theme)}!=='acrylic')document.documentElement.dataset.theme=${JSON.stringify(theme)}})()`);
if ((await ev('__orbitStore.project.channels ? Object.keys(__orbitStore.project.channels).length : 0')) < 6) await tool('compose_beat', { genre: 'trap', seed: 7, full: true });
await ev(`(()=>{const s=__orbitUi.getState();for(const w of ['playlist','mixer','channelRack'])s.openWindow(w)})()`);
await sleep(1500);
await ev(`(()=>{const s=__orbitUi.getState();const W=innerWidth,H=innerHeight;s.moveWindow('playlist',0,0);s.resizeWindow('playlist',W*.7,H*.5);s.moveWindow('mixer',0,H*.52);s.resizeWindow('mixer',W*.55,H*.4);s.moveWindow('channelRack',W*.56,H*.52);s.resizeWindow('channelRack',W*.28,H*.4)})()`);
await sleep(700);

if (opt('--antes')) { await ev(opt('--antes')); await sleep(600); }
const size = await ev('[innerWidth,innerHeight]');
const ratio = await ev(`new Promise(r=>{addEventListener('mousemove',e=>r(400/e.clientX),{once:true,capture:true});setTimeout(()=>r(1),1500);})`.replace('new Promise', 'window.__cal=new Promise') + ';0').then(async () => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 400, y: 400 });
  return ev('window.__cal');
});
const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x: x * ratio, y: y * ratio, button: 'none', ...extra });
const box = (sel, nth = 0) => ev(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(sel)})].filter(e=>e.getBoundingClientRect().width>0)[${nth}];if(!e)return null;const r=e.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()`);
/** Mueve el puntero al ritmo de un ratón de verdad: una vez por fotograma del monitor. */
const pace = 1000 / Number(opt('--ritmo') ?? 240);
const sweep = async (ms, at, extra) => {
  const t0 = performance.now();
  for (let next = 0; next < ms; next = Math.max(next + pace, performance.now() - t0)) {
    // setTimeout no baja de 15 ms en Windows: la espera corta va cediendo el turno.
    while (performance.now() - t0 < next) await new Promise((r) => setImmediate(r));
    const [x, y] = at(next / ms);
    await mouse('mouseMoved', x, y, extra);
  }
};
const play = (on) => ev(`(()=>{const p=__orbitUi.getState().playing;if(p!==${on})dispatchEvent(new KeyboardEvent('keydown',{key:' ',code:'Space',bubbles:true}))})()`);
const zigzag = (r, lines = 6) => (k) => { const row = Math.floor(k * lines); const f = k * lines - row; return [r.x + r.w * (row % 2 ? 1 - f : f), r.y + (r.h * (row + 0.5)) / lines]; };

const drag = async (sel, nth, dx, dy, ms = 2000) => {
  const r = await box(sel, nth);
  if (!r) throw new Error(`no está «${sel}»`);
  const x = r.x + r.w / 2; const y = r.y + r.h / 2;
  await mouse('mouseMoved', x, y);
  await mouse('mousePressed', x, y, { button: 'left', clickCount: 1 });
  await sweep(ms, (k) => [x + dx * Math.sin(k * 12), y + dy * Math.sin(k * 12)], { buttons: 1, button: 'left' });
  await mouse('mouseReleased', x, y, { button: 'left', clickCount: 1 });
};

const gestures = {
  'quieto': () => sleep(2500),
  'raton por toda la app': () => sweep(3000, zigzag({ x: 0, y: 0, w: size[0], h: size[1] }, 9)),
  'raton por el navegador': async () => sweep(2500, zigzag((await box('.browser, .browser-panel')) ?? { x: 0, y: 100, w: 240, h: 800 }, 14)),
  'raton por la barra': () => sweep(2000, zigzag({ x: 0, y: 5, w: size[0], h: 80 }, 4)),
  'arrastrar una ventana': () => drag('.iw-title', 1, 200, 60),
  'fader del mixer': () => drag('.strip input[type=range], .strip [role=slider]', 3, 0, 40),
  'perilla del rack': () => drag('.rack-row [role=slider], .rack-row .knob-svg', 2, 0, 40),
  'rueda en el navegador': async () => { const r = (await box('.browser-list, .browser')) ?? { x: 0, y: 200, w: 200, h: 600 }; for (let i = 0; i < 50; i++) { await mouse('mouseWheel', r.x + r.w / 2, r.y + r.h / 2, { deltaX: 0, deltaY: i % 20 < 10 ? 120 : -120 }); await sleep(30); } },
  'rueda en la playlist': async () => { const r = await box('.pl-canvas, .playlist canvas'); for (let i = 0; i < 50; i++) { await mouse('mouseWheel', r.x + r.w / 2, r.y + r.h / 2, { deltaX: 0, deltaY: i % 20 < 10 ? 120 : -120 }); await sleep(30); } },
  'pasos del rack': async () => { for (let i = 0; i < 24; i++) { const r = await box('.rack-row button.step, .rack-step, .step', i % 12); if (!r) throw new Error('sin pasos'); const x = r.x + r.w / 2; const y = r.y + r.h / 2; await mouse('mousePressed', x, y, { button: 'left', clickCount: 1 }); await mouse('mouseReleased', x, y, { button: 'left', clickCount: 1 }); await sleep(60); } },
  'abrir y cerrar ventanas': async () => { for (const w of ['pianoRoll', 'settings', 'composer', 'pianoRoll', 'settings', 'composer']) { await ev(`__orbitUi.getState().openWindow('${w}')`); await sleep(250); await ev(`__orbitUi.getState().closeWindow('${w}')`); await sleep(100); } },
  'menus de la barra': async () => { const n = await ev(`document.querySelectorAll('.menu-btn').length`); for (let k = 0; k < 3; k++) { for (let i = 0; i < Math.min(n, 6); i++) { const r = await box('.menu-btn', i); if (!r) throw new Error('sin menús'); const x = r.x + r.w / 2; const y = r.y + r.h / 2; await mouse('mouseMoved', x, y); if (i === 0) { await mouse('mousePressed', x, y, { button: 'left', clickCount: 1 }); await mouse('mouseReleased', x, y, { button: 'left', clickCount: 1 }); } await sleep(60); await sweep(100, (f) => [x + 20, y + 40 + f * 200]); } await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(100); } },
  'estirar una ventana': () => drag('.iw-resize, .iw-grip, .iw [class*=resize]', 0, 120, 60),
  'todo abierto, sonando': async () => { await ev(`(()=>{for(const w of ['pianoRoll','scope','prompter','lfo'])__orbitUi.getState().openWindow(w)})()`); await play(true); await sleep(3500); await ev(`(()=>{for(const w of ['pianoRoll','scope','prompter','lfo'])__orbitUi.getState().closeWindow(w)})()`); },
  'sonando': async () => { await play(true); await sleep(4000); },
  'sonando + raton': async () => { await play(true); await sweep(3000, zigzag({ x: 0, y: 0, w: size[0], h: size[1] }, 9)); },
};

await send('Performance.enable', { timeDomain: 'timeTicks' });
const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${instance.cdp}/json/version`)).json();
const whole = new WebSocket(webSocketDebuggerUrl);
await new Promise((ok, no) => { whole.on('open', ok); whole.on('error', no); });
/** Segundos de procesador gastados por el proceso que pinta (GPU). */
const gpu = () => new Promise((ok) => { const id = seq++; const on = (raw) => { const m = JSON.parse(String(raw)); if (m.id !== id) return; whole.off('message', on); ok(m.result.processInfo.filter((p) => p.type === 'GPU').reduce((n, p) => n + p.cpuTime, 0)); }; whole.on('message', on); whole.send(JSON.stringify({ id, method: 'SystemInfo.getProcessInfo' })); });
/** Traza de Chromium: qué tareas se llevan el tiempo, por proceso, sin contar dos veces lo anidado. */
const trace = async (run) => {
  const events = [];
  let done;
  const over = new Promise((r) => { done = r; });
  const on = (raw) => { const m = JSON.parse(String(raw)); if (m.method === 'Tracing.dataCollected') events.push(...m.params.value); if (m.method === 'Tracing.tracingComplete') done(); };
  whole.on('message', on);
  whole.send(JSON.stringify({ id: seq++, method: 'Tracing.start', params: { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'blink', 'cc', 'viz', 'gpu', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.invalidationTracking'], excludedCategories: ['*'] } } }));
  await sleep(300);
  await run();
  whole.send(JSON.stringify({ id: seq++, method: 'Tracing.end' }));
  await over;
  whole.off('message', on);
  const names = new Map(events.filter((e) => e.name === 'thread_name').map((e) => [`${e.pid}/${e.tid}`, e.args.name]));
  const threads = new Map();
  for (const e of events) if (e.ph === 'X' && e.dur) { const k = `${e.pid}/${e.tid}`; if (!threads.has(k)) threads.set(k, []); threads.get(k).push(e); }
  const self = new Map();
  for (const [k, list] of threads) {
    list.sort((a, b) => a.ts - b.ts || b.dur - a.dur);
    const stack = [];
    for (const e of list) {
      while (stack.length && stack.at(-1).ts + stack.at(-1).dur <= e.ts) stack.pop();
      const add = (name, ms) => self.set(name, (self.get(name) ?? 0) + ms);
      if (stack.length) add(stack.at(-1).label, -e.dur / 1000);
      e.label = `${(names.get(k) ?? k).padEnd(26)} ${e.name}`;
      add(e.label, e.dur / 1000);
      stack.push(e);
    }
  }
  // Quién obliga a recalcular estilos, y a cuántos elementos llega cada vez.
  const why = new Map();
  for (const e of events) {
    const d = e.args?.data;
    if (e.name === 'StyleRecalcInvalidationTracking' || e.name === 'ScheduleStyleInvalidationTracking') {
      const key = `${d.reason ?? d.invalidationSet ?? ''} ${d.extraData ?? d.changedClass ?? d.changedAttribute ?? d.changedPseudo ?? ''} · ${d.nodeName}`;
      why.set(key, (why.get(key) ?? 0) + 1);
    }
  }
  const counts = events.filter((e) => e.name === 'UpdateLayoutTree' && e.args.elementCount).map((e) => e.args.elementCount).sort((a, b) => a - b);
  console.log(`    recálculos de estilo: ${counts.length}, elementos por recálculo: mediana ${counts[counts.length >> 1] ?? 0}, máximo ${counts.at(-1) ?? 0}`);
  for (const [key, times] of [...why].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log('   ', String(times).padStart(6), key.slice(0, 150));
  return [...self].sort((a, b) => b[1] - a[1]).slice(0, 28);
};
const metrics = async () => Object.fromEntries((await send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
console.log('gesto'.padEnd(26), 'total', '   js', 'estilo', 'colocar', '  gpu', ' hueco p50/p95', 'largas');
for (const [name, run] of Object.entries(gestures)) {
  if (only && !new RegExp(only, 'i').test(name)) continue;
  await play(name.includes('sonando'));
  await sleep(name.includes('sonando') ? 1500 : 500);
  if (name.includes('sonando') && !(await ev('__orbitUi.getState().playing'))) console.log('OJO: no está sonando');
  await ev(`(()=>{const f=window.__f={gaps:[],long:0,on:true};let last=performance.now();const t=n=>{if(!f.on)return;f.gaps.push(n-last);last=n;requestAnimationFrame(t)};requestAnimationFrame(t);f.o=new PerformanceObserver(l=>f.long+=l.getEntries().length);f.o.observe({entryTypes:['longtask']})})()`);
  if (profile) { await send('Profiler.enable'); await send('Profiler.setSamplingInterval', { interval: 200 }); await send('Profiler.start'); }
  const g0 = await gpu();
  const a = await metrics();
  const t0 = performance.now();
  let error = '';
  let parts = null;
  try { if (traced) parts = await trace(run); else await run(); } catch (e) { error = `  FALLO ${e.message}`; }
  const secs = (performance.now() - t0) / 1000;
  const b = await metrics();
  const g1 = await gpu();
  const prof = profile ? (await send('Profiler.stop')).profile : null;
  const f = await ev(`(()=>{const f=window.__f;f.on=false;f.o.disconnect();const g=f.gaps.slice(1).sort((a,b)=>a-b);return{p50:g[g.length>>1],p95:g[Math.floor(g.length*.95)],long:f.long}})()`);
  const per = (key) => String(Math.round(((b[key] - a[key]) * 1000) / secs)).padStart(5);
  console.log(name.padEnd(26), per('TaskDuration'), per('ScriptDuration'), per('RecalcStyleDuration'), '', per('LayoutDuration'), String(Math.round(((g1 - g0) * 1000) / secs)).padStart(7), `   ${f.p50?.toFixed(1)}/${f.p95?.toFixed(1)}`.padEnd(16), f.long, error);
  for (const [label, ms] of parts ?? []) console.log('   ', (ms / secs).toFixed(1).padStart(7), label);
  if (prof) {
    const self = new Map();
    const byId = new Map(prof.nodes.map((n) => [n.id, n]));
    prof.samples.forEach((id, i) => { const c = byId.get(id).callFrame; const key = `${c.functionName || '(anónima)'} ${c.url.split('/').slice(-2).join('/').split('?')[0]}:${c.lineNumber + 1}`; self.set(key, (self.get(key) ?? 0) + prof.timeDeltas[i] / 1000); });
    for (const [key, ms] of [...self].sort((x, y) => y[1] - x[1]).slice(0, 25)) console.log('   ', (ms / secs).toFixed(1).padStart(7), key);
  }
}
await play(false);
bridge.close();
whole.close();
cdp.close();
process.exit(0);
