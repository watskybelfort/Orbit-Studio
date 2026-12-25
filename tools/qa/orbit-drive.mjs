// Conduce una instancia de Orbit: muchas acciones por UNA sola conexión.
//
//   node tools/qa/orbit-drive.mjs <pasos.json | -> [carpetaCapturas] [instancia|puertoCDP]
//
// La instancia es el número de tools/qa/orbit-qa.mjs (0..19); con un número de
// cuatro cifras se conecta a ese puerto CDP, que es como se conduce la web
// (tools/qa/web-qa.mjs). «-» lee los pasos de stdin.
//
// Pasos (un array; imprime una línea por paso y sale con 1 si alguno falla):
//   {"tool":"add_effect","args":{...}}        una tool del puente de Claude
//   {"tools":[["set_bpm",{...}],...]}         varias a la vez
//   {"js":"expresión"}                         en el renderer, con gesto de usuario
//   {"click":"sel","text":"regex","nth":0,"button":"right","double":true}   ratón de verdad
//   {"hover":"sel"} {"drag":"sel","dx":0,"dy":-40} {"key":"Escape","ctrl":true} {"type":"texto"}
//   {"wheel":"sel","dy":-100,"alt":true}      un clic de rueda encima; click, drag y wheel admiten alt, ctrl y shift
//   {"until":"expresión","ms":4000}            espera a que sea cierta (mejor que un wait fijo)
//   {"wait":300} {"shot":"x.png"} {"shot":"x.png","sel":".iw.is-active","scale":1.5} {"shot":"x.png","full":true}
//   {"window":"^Mixer"}                        sigue en la ventana suelta con ese título; "" vuelve a la principal
//   {"cdp":"Emulation.setDeviceMetricsOverride","params":{...}}   tamaño, tema, sin movimiento, sin
//                                              JavaScript… Lo emulado dura lo que esta conexión.
// En window: __orbitStore (proyecto), __orbitUi (ventanas: getState().openWindow('mixer')), __orbitEngine.
import { createRequire } from 'module';
import { existsSync, readFileSync, utimesSync, writeFileSync, mkdirSync } from 'fs';
import { homedir, tmpdir } from 'os';
import { join } from 'path';
const require = createRequire(import.meta.url);
const WebSocket = require('ws');

const src = process.argv[2] === '-' || !process.argv[2] ? readFileSync(0, 'utf8') : readFileSync(process.argv[2], 'utf8');
const steps = JSON.parse(src);
const outDir = process.argv[3] ?? '.';
const target = process.argv[4] ?? '0';
const stateFile = join(tmpdir(), 'orbit-qa', `${target}.json`);
const instance = /^\d{1,2}$/.test(target) && existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : null;
const port = instance?.cdp ?? Number(target);
if (instance) utimesSync(stateFile, new Date(), new Date()); // «en uso»: orbit-qa cierra las olvidadas si falta memoria
mkdirSync(outDir, { recursive: true });

const hardStop = setTimeout(() => { console.error('TIEMPO AGOTADO (100 s)'); process.exit(1); }, 100000);

// ── CDP ──────────────────────────────────────────────────────────────────────
const pages = async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.type === 'page');
const targets = await pages();
const page = targets.find((t) => /^(http:\/\/(localhost|127\.0\.0\.1):|file:)/.test(t.url));
if (!page) { console.error('Sin página del renderer', targets.map((t) => t.url)); process.exit(1); }
let cdp = null;
let seq = 1; const waiting = new Map(); const logs = [];
const onMessage = (raw) => {
  const m = JSON.parse(String(raw));
  if (m.method === 'Runtime.exceptionThrown') logs.push('EXC ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 300));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') logs.push('ERR ' + m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300));
  if (m.id && waiting.has(m.id)) { const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w.no(new Error(m.error.message)) : w.ok(m.result); }
};
const send = (method, params = {}) => new Promise((ok, no) => { const id = seq++; waiting.set(id, { ok, no }); cdp.send(JSON.stringify({ id, method, params })); });
let ZF = 1; // de las coordenadas de la página a las del ratón de Chromium
let zoomed = 1; // la escala de la interfaz con la que se midió ZF
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const ZOOM = 'Number(getComputedStyle(document.documentElement).zoom)||1';
// Un movimiento real a (400,400) y lo que la página dice que fue. Sin respuesta, la escala.
const calibrate = async (zoom) => {
  await ev("(()=>{window.__cal=null;window.addEventListener('mousemove',e=>{window.__cal=[e.clientX,e.clientY]},{once:true,capture:true})})()");
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 400, y: 400, button: 'none' });
  const cal = await ev("new Promise(r=>{let k=0;const t=setInterval(()=>{if(window.__cal||k++>40){clearInterval(t);r(window.__cal)}},10)})");
  ZF = cal ? 400 / cal[0] : zoom;
  zoomed = zoom;
};
// Una conexión cada vez: la ventana principal, o una suelta si un paso la pide.
const attach = async (target) => {
  cdp?.close();
  cdp = new WebSocket(target.webSocketDebuggerUrl);
  cdp.on('message', onMessage);
  await new Promise((ok, no) => { cdp.on('open', ok); cdp.on('error', no); });
  await send('Runtime.enable');
  await calibrate(await ev(ZOOM));
};
await attach(page);
const settle = () => Promise.race([ev('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(r,80))))'), new Promise((r) => setTimeout(r, 700))]);
const rectOf = async (sel, text, nth = 0) => {
  const r = await ev(`(()=>{const re=${text ? `new RegExp(${JSON.stringify(text)},'i')` : 'null'};const l=[...document.querySelectorAll(${JSON.stringify(sel)})].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&(!re||re.test((e.getAttribute('aria-label')||'')+' '+(e.title||'')+' '+e.textContent))});const e=l[${nth}];if(!e)return null;e.scrollIntoView({block:'nearest',inline:'nearest'});const r=e.getBoundingClientRect();const z=${ZOOM};return {x:r.x,y:r.y,w:r.width,h:r.height,z,n:l.length,t:e.textContent.trim().slice(0,50)}})()`);
  if (!r) throw new Error(`no encuentro «${sel}»${text ? ` con /${text}/` : ''}`);
  // Un paso anterior ha cambiado la escala (o ha recargado con otra).
  if (r.z !== zoomed) await calibrate(r.z);
  return r;
};
const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x: x * ZF, y: y * ZF, button: 'left', clickCount: 1, ...extra });

// ── Puente (perezoso) ────────────────────────────────────────────────────────
let bridge = null; let opening = null; const calls = new Map();
const openBridge = () => (opening ??= (async () => {
  let info = { port: 7855, token: null };
  try { info = { ...info, ...JSON.parse(readFileSync(instance?.info ?? process.env.ORBIT_BRIDGE_INFO ?? join(homedir(), '.orbit', 'bridge.json'), 'utf8')) }; } catch { /* sin archivo: puerto y token de siempre */ }
  const ws = new WebSocket(`ws://127.0.0.1:${info.port}`);
  ws.on('message', (raw) => { const m = JSON.parse(String(raw)); const c = calls.get(m.id); if (!c) return; calls.delete(m.id); m.error ? c.no(new Error(m.error)) : c.ok(m.result.text); });
  await new Promise((ok, no) => { ws.on('open', ok); ws.on('error', no); });
  if (info.token) ws.send(JSON.stringify({ type: 'auth', token: info.token }));
  bridge = ws; return ws;
})());
let n = 0;
const tool = async (name, args = {}) => { const b = await openBridge(); const id = 'o' + n++; return new Promise((ok, no) => { calls.set(id, { ok, no }); b.send(JSON.stringify({ id, tool: name, args })); }); };

const KEYS = { Escape: 27, Enter: 13, Tab: 9, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, Delete: 46, Backspace: 8, ' ': 32 };
let failed = 0;
for (const [i, s] of steps.entries()) {
  const t0 = performance.now(); let out = '';
  try {
    if (s.tool) out = String(await tool(s.tool, s.args)).split('\n').slice(0, s.lines ?? 2).join(' / ');
    else if (s.tools) out = (await Promise.all(s.tools.map(([a, b]) => tool(a, b)))).map((x) => String(x).split('\n')[0]).join(' / ');
    else if (s.js) out = JSON.stringify(await ev(s.js));
    else if (s.window !== undefined) {
      const found = s.window === '' ? page : (await pages()).find((t) => t.id !== page.id && new RegExp(s.window, 'i').test(t.title));
      if (!found) throw new Error(`no hay ninguna ventana suelta con /${s.window}/`);
      await attach(found); cdp.suelta = found !== page; out = found.title;
    }
    else if (s.click || s.hover || s.drag || s.wheel) {
      const modifiers = (s.alt ? 1 : 0) | (s.ctrl ? 2 : 0) | (s.shift ? 8 : 0);
      const r = await rectOf(s.click ?? s.hover ?? s.drag ?? s.wheel, s.text, s.nth); const x = r.x + (s.ox ?? r.w / 2); const y = r.y + (s.oy ?? r.h / 2);
      await mouse('mouseMoved', x, y, { button: 'none', modifiers });
      if (s.wheel) await mouse('mouseWheel', x, y, { button: 'none', deltaX: s.dx ?? 0, deltaY: s.dy ?? 0, modifiers });
      if (s.click) {
        const button = s.button ?? 'left';
        await mouse('mousePressed', x, y, { button, modifiers }); await mouse('mouseReleased', x, y, { button, modifiers });
        if (s.double) { await mouse('mousePressed', x, y, { button, clickCount: 2, modifiers }); await mouse('mouseReleased', x, y, { button, clickCount: 2, modifiers }); }
      } else if (s.drag) {
        await mouse('mousePressed', x, y, { modifiers }); const k = s.steps ?? 8;
        for (let j = 1; j <= k; j++) await mouse('mouseMoved', x + ((s.dx ?? 0) * j) / k, y + ((s.dy ?? 0) * j) / k, { buttons: 1, modifiers });
        await mouse('mouseReleased', x + (s.dx ?? 0), y + (s.dy ?? 0), { modifiers });
      }
      out = `«${r.t}» (${r.n} coinciden)`; await settle();
    } else if (s.key) {
      const vk = KEYS[s.key] ?? s.key.toUpperCase().charCodeAt(0); const mods = (s.alt ? 1 : 0) | (s.ctrl ? 2 : 0) | (s.shift ? 8 : 0);
      const base = { key: s.key, code: s.code ?? (s.key.length === 1 && /[a-z]/i.test(s.key) ? 'Key' + s.key.toUpperCase() : s.key), windowsVirtualKeyCode: vk, modifiers: mods };
      // Intro lleva su texto: sin él Chromium no emite keypress, y con el foco en un botón no pulsaba nada.
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(s.key === 'Enter' ? { text: '\r' } : {}) }); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }); await settle(); out = s.key;
    } else if (s.type) { await send('Input.insertText', { text: s.type }); await settle(); out = s.type; }
    else if (s.until) {
      const end = performance.now() + (s.ms ?? 4000); let ok = false;
      while (!(ok = Boolean(await ev(s.until))) && performance.now() < end) await new Promise((r) => setTimeout(r, 40));
      if (!ok) throw new Error(`no se cumplió: ${s.until}`); out = 'cumplido';
    } else if (s.cdp) out = JSON.stringify(await send(s.cdp, s.params));
    else if (s.wait) await new Promise((r) => setTimeout(r, s.wait));
    else if (s.shot) {
      // Una ventana suelta va oculta y no llega a pintarse: se mide con js.
      if (cdp.suelta) throw new Error('las ventanas sueltas no se fotografían en modo de prueba: mídela con js');
      await send('Page.bringToFront').catch(() => {}); await settle();
      let clip; if (s.sel) { const r = await rectOf(s.sel, s.text, s.nth); const p = s.pad ?? 8; clip = { x: Math.max(0, r.x - p) * ZF, y: Math.max(0, r.y - p) * ZF, width: (r.w + 2 * p) * ZF, height: (r.h + 2 * p) * ZF, scale: s.scale ?? 1 }; }
      if (s.full) { const { cssContentSize: c } = await send('Page.getLayoutMetrics'); clip = { x: 0, y: 0, width: c.width, height: c.height, scale: s.scale ?? 1 }; }
      const r = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}), ...(s.full ? { captureBeyondViewport: true } : {}) }); const f = join(outDir, s.shot); writeFileSync(f, Buffer.from(r.data, 'base64')); out = f;
    }
  } catch (e) { failed++; out = 'FALLO ' + e.message.slice(0, 400); }
  console.log(`${i} ${Object.keys(s)[0]} ${Math.round(performance.now() - t0)}ms ${out}`.slice(0, s.max ?? 700));
}
if (logs.length) console.log('--- consola:\n' + [...new Set(logs)].slice(0, 12).join('\n'));
clearTimeout(hardStop); bridge?.close(); cdp.close(); process.exit(failed ? 1 : 0);
