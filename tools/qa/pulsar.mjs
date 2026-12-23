// ¿Responde en el acto todo lo que se pulsa? (92 §3.5)
//
//   node tools/qa/pulsar.mjs [instancia]      la de tools/qa/orbit-qa.mjs, abierta
//
// Abre las ventanas de una en una y, a un control de cada clase que se vea, le pone
// :hover y luego :hover:active desde el depurador, sin pulsarlo: no cambia el proyecto.
// Si nada de lo que pinta (él, sus ::before y ::after, su caja o lo de dentro) es
// distinto en ese mismo fotograma, sale en la lista. Termina con 1 si falta alguno.
import { createRequire } from 'module';
import { existsSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
const WebSocket = createRequire(import.meta.url)('ws');

const target = process.argv[2] ?? '0';
const file = join(tmpdir(), 'orbit-qa', `${target}.json`);
if (!existsSync(file)) { console.error(`la ${target} no está abierta: node tools/qa/orbit-qa.mjs start ${target}`); process.exit(1); }
const { cdp: port } = JSON.parse(readFileSync(file, 'utf8'));
const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page' && /^http:\/\/(localhost|127\.0\.0\.1):/.test(t.url));
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok, no) => { socket.on('open', ok); socket.on('error', no); });
let seq = 0;
const waiting = new Map();
socket.on('message', (raw) => {
  const m = JSON.parse(String(raw));
  const w = waiting.get(m.id);
  if (!w) return;
  waiting.delete(m.id);
  if (m.error) w.no(new Error(m.error.message)); else w.ok(m.result);
});
const send = (method, params = {}) => new Promise((ok, no) => { waiting.set(++seq, { ok, no }); socket.send(JSON.stringify({ id: seq, method, params })); });
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};

await send('DOM.enable');
await send('CSS.enable');
await ev(`(() => {
  const WHAT = 'button, summary, select, [role=button], [role^=menuitem], [role=option], [role=tab], [role=switch], [role=checkbox], [role=radio]';
  const PROPS = ['backgroundColor', 'backgroundImage', 'boxShadow', 'color', 'opacity', 'scale', 'transform', 'filter', 'borderTopColor', 'fill'];
  const look = (el, pseudo) => { const s = getComputedStyle(el, pseudo); return PROPS.map((p) => s[p]).join('|'); };
  window.__pulsar = {
    // Uno de cada clase y estado: hay cientos iguales.
    pick(seen) {
      return [...document.querySelectorAll(WHAT)].filter((el) => {
        if (el.matches(':disabled, [aria-disabled=true]') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
        const key = this.name(el);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    },
    name: (el) => el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : '')
      + ['role', 'data-look', 'data-size', 'aria-pressed', 'aria-checked', 'aria-selected'].map((a) => (el.hasAttribute(a) ? '[' + a + '=' + el.getAttribute(a) + ']' : '')).join('')
      + (el.className ? '' : ' en .' + (el.closest('[class]')?.className ?? '').toString().split(/\\s+/)[0]),
    look: (el) => [look(el), look(el, '::before'), look(el, '::after'), look(el.parentElement), look(el.parentElement, '::before'), ...[...el.children].slice(0, 3).map((c) => look(c))].join('\\n'),
    seen: new Set(),
  };
})()`);

const missing = [];
let looked = 0;
const check = async (where) => {
  const { result } = await send('Runtime.evaluate', { expression: '(window.__pulsar.now = window.__pulsar.pick(window.__pulsar.seen))' });
  const { root } = await send('DOM.getDocument', { depth: 0 });
  void root;
  const { result: props } = await send('Runtime.getProperties', { objectId: result.objectId, ownProperties: true });
  for (const p of props.filter((x) => /^\d+$/.test(x.name))) {
    const { nodeId } = await send('DOM.requestNode', { objectId: p.value.objectId });
    const read = async () => (await send('Runtime.callFunctionOn', { objectId: p.value.objectId, functionDeclaration: 'function () { return this.isConnected ? window.__pulsar.look(this) : null; }', returnByValue: true })).result.value;
    await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] });
    await read();
    await ev('Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => { try { a.finish(); } catch {} }))');
    const before = await read();
    await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover', 'active'] });
    const after = await read();
    await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
    if (before === null || after === null) continue;
    looked++;
    if (before === after) missing.push(`${where}: ${await ev(`window.__pulsar.name(window.__pulsar.now[${p.name}])`)}`);
  }
};

await check('la app');
const windows = await ev('Object.keys(window.__orbitUi.getState().windows)');
for (const id of windows) {
  const was = await ev(`window.__orbitUi.getState().windows['${id}'].open`);
  if (!was) await ev(`window.__orbitUi.getState().openWindow('${id}')`);
  await new Promise((r) => setTimeout(r, 500));
  await check(id);
  if (!was) await ev(`window.__orbitUi.getState().closeWindow('${id}')`);
}
socket.close();
for (const m of missing) console.log(m);
console.log(`${looked} clases de control, ${missing.length} sin responder al pulsar`);
process.exitCode = missing.length ? 1 : 0;
