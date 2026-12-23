// ¿Qué cambia en pantalla al tocar los .css? La respuesta, elemento a elemento.
//
//   node tools/qa/orbit-qa.mjs start 3
//   node tools/qa/css-volcado.mjs foto antes 3       el DOM con TODAS las ventanas abiertas y el CSS puesto
//   …se cambian los .css…
//   node tools/qa/css-volcado.mjs foto despues 3 --recarga
//   node tools/qa/css-volcado.mjs compara antes despues [oscuro claro acrilico clasico…]
//
// `compara` monta el DOM de la PRIMERA foto en una página vacía y sin ventana, le
// pone un CSS y luego el otro, y compara el estilo calculado de cada elemento y de
// sus pseudoelementos: en reposo, bajo el puntero, pulsado y con el foco. Después
// fotografía las ventanas una debajo de otra y cuenta los píxeles que cambian: es
// lo único que ve el pomo de un deslizador, que el estilo calculado no enseña.
// Sale con 1 si algo cambia, y deja el detalle y las dos fotos en out/css-volcado/.
//
// Sirve para mover reglas sin mover nada de sitio: `@layer`, partir una hoja,
// llevar un trozo de `theme/suave/` a su módulo. Si lo que cambia es el DOM, no.
//
//   --recarga       recarga la página antes de la foto. Hace falta si has movido
//                   `import`: en caliente, Vite añade la hoja nueva al final
//   --tal-cual      la foto, sin abrir nada: para menús y diálogos, que se abren
//                   antes con orbit-drive.mjs
//   --sin-probar    lista las reglas que ningún elemento de la foto ha probado
//   --sin-pixeles   solo el estilo calculado
//
// La instancia es la de orbit-qa.mjs, o un puerto CDP. Conviene un proyecto con
// canales de Nova y Prisma, efectos y automatización: sin ellos hay paneles vacíos.
// Es pesado: `node tools/qa/carril.mjs turno node tools/qa/css-volcado.mjs compara …`
/* global document, getComputedStyle, innerWidth, innerHeight -- los tres trozos que corren dentro de la página */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const self = fileURLToPath(import.meta.url);
const root = resolve(dirname(self), '..', '..');
const folder = join(root, 'out', 'css-volcado');

/** Los tres temas en los dos acabados, los dos interruptores que también son CSS y «menos movimiento» de Windows. */
export const LOOKS = {
  oscuro: { 'data-theme': 'dark', 'data-style': 'soft' },
  claro: { 'data-theme': 'light', 'data-style': 'soft' },
  acrilico: { 'data-theme': 'acrylic', 'data-style': 'soft' },
  clasico: { 'data-theme': 'dark', 'data-style': 'classic' },
  'clasico-claro': { 'data-theme': 'light', 'data-style': 'classic' },
  'clasico-acrilico': { 'data-theme': 'acrylic', 'data-style': 'classic' },
  cristal: { 'data-theme': 'dark', 'data-style': 'soft', 'data-glass-menus': 'on' },
  quieto: { 'data-theme': 'dark', 'data-style': 'soft', 'data-motion': 'off' },
  reducido: { 'data-theme': 'dark', 'data-style': 'soft' },
};

/**
 * `:hover` pasa a valer también para `[data-qa~='hover']`, con la misma
 * especificidad: así se prueba sin ratón, en todos los elementos a la vez. Lo que
 * va detrás de un `::pseudo` se deja: ahí un `:is()` invalidaría la regla entera.
 */
export function withStates(css) {
  return css.replace(
    /(::[\w-]+(?:\([^)]*\))?(?::[\w-]+(?:\([^)]*\))?)*)|:(hover|active|focus-visible|focus-within|focus)(?![\w-])/g,
    (all, pseudo, state) => (pseudo ? all : `:is(:${state},[data-qa~='${state}'])`),
  );
}

/** Los selectores de una lista. Las comas de dentro de `:is(…)` y `:not(…)` no separan. */
export function splitList(text) {
  const out = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i <= text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') depth--;
    else if (i === text.length || (text[i] === ',' && depth === 0)) {
      out.push(text.slice(from, i).trim());
      from = i + 1;
    }
  }
  return out;
}

/** Un selector, en el elemento al que hay que preguntarle y su `::pseudo` (o null). */
export function splitPseudo(selector) {
  const at = selector.indexOf('::');
  if (at < 0) return { host: selector, pseudo: null };
  const host = selector.slice(0, at);
  return { host: /(^|[\s>+~])$/.test(host) ? `${host}*`.trim() : host, pseudo: selector.slice(at).match(/^::[\w-]+(?:\([^)]*\))?/)[0] };
}

// ─── La foto ─────────────────────────────────────────────────────────────────

/** Una conexión CDP con la página de la app. */
async function connect(target) {
  const state = join(tmpdir(), 'orbit-qa', `${target}.json`);
  const port = existsSync(state) ? JSON.parse(readFileSync(state, 'utf8')).cdp : Number(target);
  const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = pages.find((t) => t.type === 'page' && /^(https?:\/\/(localhost|127\.0\.0\.1):|file:)/.test(t.url));
  if (!page) throw new Error(`no hay página de Orbit en el puerto ${port}`);
  const ws = new globalThis.WebSocket(page.webSocketDebuggerUrl);
  const waiting = new Map();
  let id = 0;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w.no(new Error(m.error.message));
    else w.ok(m.result);
  };
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  const send = (method, params = {}) => new Promise((ok, no) => { waiting.set(++id, { ok, no }); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (fn, ...args) => {
    const expression = `(${fn})(...${JSON.stringify(args)})`;
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  return { send, run, close: () => ws.close() };
}

/* Corre en la app. Abre las ventanas DE UNA EN UNA: el CSS de cada panel llega con
   él, y pedidos a la vez llegarían en un orden distinto cada vez. */
async function openEverything() {
  const ui = globalThis.__orbitUi;
  const project = globalThis.__orbitStore.project;
  const channel = (kind) => Object.values(project.channels).find((c) => c.kind === kind)?.id ?? null;
  const clip = (kind) => Object.values(project.clips).find((c) => c.kind === kind)?.id ?? null;
  const any = Object.keys(project.channels)[0] ?? null;
  const s = ui.getState();
  ui.setState({
    novaChannelId: s.novaChannelId ?? channel('nova'),
    prismaChannelId: s.prismaChannelId ?? channel('prisma'),
    pianoRollChannelId: s.pianoRollChannelId ?? channel('prisma') ?? any,
    channelEditorId: s.channelEditorId ?? any,
    automationClipId: s.automationClipId ?? clip('automation'),
    audioClipId: s.audioClipId ?? clip('audio'),
  });
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const closed = Object.keys(s.windows).filter((id) => !s.windows[id].open);
  for (const id of closed) {
    const styles = document.head.childElementCount;
    ui.getState().openWindow(id);
    const body = () => document.querySelector(`[aria-controls='editor-guide-${id}']`)?.closest('.iw')?.querySelector('.iw-body');
    for (let i = 0; i < 400 && !body()?.childElementCount; i++) await wait(25);
    if (!body()?.childElementCount) throw new Error(`la ventana «${id}» no llegó a pintarse`);
    if (document.head.childElementCount !== styles) await wait(50);
  }
  await wait(1200); // que acaben las entradas y lleguen los tamaños
  return closed;
}

/* Corre en la app: el DOM, con lo marcado y lo elegido puesto como atributo. */
function takeDom() {
  const from = [...document.body.querySelectorAll('input, option')];
  const body = document.body.cloneNode(true);
  body.querySelectorAll('input, option').forEach((el, i) => {
    el.toggleAttribute('checked', from[i].checked === true);
    el.toggleAttribute('selected', from[i].selected === true);
    if (typeof from[i].value === 'string') el.setAttribute('value', from[i].value);
  });
  for (const el of body.querySelectorAll('script, iframe')) el.remove();
  const name = (s) => (s.ownerNode.getAttribute('data-vite-dev-id') ?? s.href ?? 'suelta').replaceAll('\\', '/').split('?')[0].replace(/^.*\/(?=(src|assets)\/)/, '');
  return {
    attrs: Object.fromEntries([...document.documentElement.attributes].map((a) => [a.name, a.value])),
    bodyClass: document.body.className,
    body: body.innerHTML,
    css: [...document.styleSheets].map((s) => ({ name: name(s), href: s.href, text: s.href ? '' : s.ownerNode.textContent })),
    base: document.baseURI,
    w: innerWidth,
    h: innerHeight,
  };
}

async function photo(name, target, flags) {
  const app = await connect(target);
  if (flags.includes('--recarga')) {
    await app.send('Page.reload');
    await new Promise((done) => setTimeout(done, 1500));
    const ready = () => app.run(() => document.querySelectorAll('#root button').length > 5).catch(() => false);
    for (let i = 0; i < 240 && !(await ready()); i++) await new Promise((done) => setTimeout(done, 250));
  }
  const opened = flags.includes('--tal-cual') ? [] : await app.run(openEverything);
  const dom = await app.run(takeDom);
  // En producción son <link>: el texto se lee de fuera, que la página no puede pedir un file:.
  for (const sheet of dom.css) if (sheet.href) sheet.text = sheet.href.startsWith('file:') ? readFileSync(fileURLToPath(sheet.href), 'utf8') : await (await fetch(sheet.href)).text();
  await app.run((ids) => { for (const id of ids) globalThis.__orbitUi.getState().closeWindow(id); }, opened);
  app.close();
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${name}.json`), JSON.stringify(dom));
  const windows = dom.body.split('aria-controls="editor-guide-').length - 1;
  console.log(`${name}: ${windows} ventanas, ${dom.css.length} hojas, ${Math.round(dom.css.reduce((n, s) => n + s.text.length, 0) / 1024)} KB de CSS`);
}

// ─── La comparación ──────────────────────────────────────────────────────────

/* Corre en la página vacía. Deja `__css` listo para que lo llamen desde fuera. */
function comparator({ dom, before, after, beforeStates, afterStates }, list, split) {
  const H = document.documentElement;
  for (const [k, v] of Object.entries(dom.attrs)) H.setAttribute(k, v);
  document.body.className = dom.bodyClass;
  document.body.innerHTML = dom.body;
  const base = Object.assign(document.createElement('base'), { href: dom.base });
  const STILL = '*,*::before,*::after{transition:none!important;animation:none!important}';
  /* Las ventanas, una debajo de otra: superpuestas, la foto solo vería la de encima. */
  const COLUMN = `${STILL} .iw{position:relative!important;left:0!important;top:0!important} :is(html,body,#root,.app-shell,.app-main){height:auto!important;overflow:visible!important}`;
  const put = (sheets, extra = '') => document.head.replaceChildren(base, ...[...sheets, extra].map((t) => Object.assign(document.createElement('style'), { textContent: t })));
  const all = [H, document.body, ...document.body.querySelectorAll('*')];
  const here = new Set(all); // sin lo del <head>, que se cambia con cada CSS
  const find = (selector) => { try { return [...document.querySelectorAll(selector)].filter((el) => here.has(el)); } catch { return []; } };
  const label = (el) => {
    const win = el.closest('.iw')?.querySelector('.iw-title-text')?.textContent;
    const cls = el.getAttribute('class')?.trim().split(/\s+/).slice(0, 3).join('.');
    return `${win ? `${win} › ` : ''}${el.localName}${cls ? `.${cls}` : ''}`;
  };

  put(before, STILL);
  const names = [...getComputedStyle(document.body)].filter((p) => !p.startsWith('--'));
  const moving = names.filter((p) => /^(transition|animation)/.test(p));
  const still = names.filter((p) => !/^(transition|animation)/.test(p));
  /* Solo las que están en los dos: una variable que nace no es una diferencia, y si
     alguien la usa, sale en la propiedad que pinta con ella. */
  const declared = (sheets) => new Set(sheets.join('\n').match(/--[\w-]+(?=\s*:)/g));
  const custom = [...declared(before).intersection(declared(after))];
  /* Repiten a otra: no se cuentan dos veces en el resumen. */
  const echo = /^(perspective|transform)-origin|inline-size|block-size|^(inset|margin|padding|border|scroll-margin|scroll-padding)-(block|inline)/;

  /** Todas las reglas de estilo puestas, también las de dentro de @layer, @media y @container. */
  const rules = () => {
    const out = [];
    const walk = (list) => { for (const r of list) { if (r.selectorText) out.push(r); if (r.cssRules?.length) walk(r.cssRules); } };
    for (const s of document.styleSheets) walk(s.cssRules);
    return out;
  };
  const selectors = (rule) => list(rule.selectorText);
  /** A quién hay que mirar: cada elemento (y su pseudo) al que apunta un selector que cumpla `wanted`. */
  const targets = (wanted) => {
    const out = new Map();
    for (const selector of rules().flatMap(selectors).filter(wanted)) {
      const { host, pseudo } = split(selector);
      for (const el of find(host)) {
        if (pseudo?.startsWith('::-webkit-scrollbar') && !/auto|scroll/.test(getComputedStyle(el).overflow)) continue;
        if (!out.has(el)) out.set(el, new Set());
        out.get(el).add(pseudo);
      }
    }
    return [...out].flatMap(([el, pseudos]) => [...pseudos].map((p) => [el, p]));
  };

  let result;
  const read = (pairs, props) => pairs.map(([el, pseudo]) => {
    const c = getComputedStyle(el, pseudo);
    if ((pseudo === '::before' || pseudo === '::after') && (c.content === 'none' || c.content === 'normal')) return '';
    let s = '';
    // De una variable se lee su texto tal cual: que cambie el salto de línea no es un cambio.
    for (const p of props) s += `${p.startsWith('--') ? c.getPropertyValue(p).replace(/\s+/g, ' ').replace(/\( /g, '(') : c.getPropertyValue(p)}\u0001`;
    return s;
  });
  const diff = (when, pairs, props, a, b) => pairs.forEach(([el, pseudo], i) => {
    if (a[i] === b[i]) return;
    result.changed.add(el);
    const x = a[i].split('\u0001');
    const y = b[i].split('\u0001');
    const ink = props.indexOf('color');
    props.forEach((p, k) => {
      if (x[k] === y[k] || echo.test(p)) return;
      if (k !== ink && x[k] === x[ink] && y[k] === y[ink]) return; // sigue a `color`
      const change = `${p}: ${x[k] || '—'} → ${y[k] || '—'}`;
      // Lo que ya cambia en reposo no se repite en cada estado.
      const known = result.known.get(el) ?? result.known.set(el, new Set()).get(el);
      if (known.has(pseudo + change)) return;
      if (!when) known.add(pseudo + change);
      const g = (result.groups[`${when ? `(${when}) ` : ''}${change}`] ??= { n: 0, who: [] });
      g.n++;
      const who = label(el) + (pseudo ?? '');
      if (g.who.length < 4 && !g.who.includes(who)) g.who.push(who);
    });
  });
  /** Lee con un CSS, lee con el otro y apunta lo que no coincide. */
  const compare = (when, pairsOf, props, a, b, extra) => {
    put(a, extra);
    const pairs = [...pairsOf()];
    const seen = new Map();
    for (const [el, p] of pairs) seen.set(el, (seen.get(el) ?? new Set()).add(p));
    put(b, extra);
    for (const [el, p] of pairsOf()) if (!seen.get(el)?.has(p)) pairs.push([el, p]);
    const y = read(pairs, props);
    put(a, extra);
    diff(when, pairs, props, read(pairs, props), y);
  };

  globalThis.__css = {
    look(attrs) {
      for (const [k, v] of Object.entries({ 'data-glass-menus': 'off', 'data-motion': 'on', ...attrs })) H.setAttribute(k, v);
      result = { elements: all.length, changed: new Set(), known: new Map(), groups: {} };
      const everything = all.flatMap((el) => [[el, null], [el, '::before'], [el, '::after']]);
      compare('', () => everything, still, before, after, STILL);
      compare('', () => everything, moving, before, after);
      // Las variables se heredan: basta mirar donde alguna regla las declara, y en <html>.
      const declare = () => {
        const names = new Set(rules().filter((r) => /--[\w-]+\s*:/.test(r.style?.cssText ?? '')).flatMap(selectors));
        return [[H, null], ...targets((x) => names.has(x)).filter(([el, p]) => el !== H && !p)];
      };
      compare('', declare, custom, before, after, STILL);
      // Los demás pseudoelementos (barras, selección, marcadores…), donde alguna regla los nombra.
      compare('', () => targets((x) => x.includes('::') && !/::(before|after)\b/.test(x)), still, before, after, STILL);
      return result.changed.size;
    },
    state(name, on) {
      for (const el of all) el.setAttribute('data-qa', on);
      compare(name, () => targets((x) => x.includes('data-qa')), still, beforeStates, afterStates, STILL);
      compare(name, () => targets((x) => x.includes('data-qa')), moving, beforeStates, afterStates);
      for (const el of all) el.removeAttribute('data-qa');
      return result.changed.size;
    },
    /** Qué reglas de la primera foto tienen a alguien delante en este aspecto. */
    coverage() {
      for (const el of all) el.setAttribute('data-qa', 'hover active focus focus-visible focus-within');
      put(beforeStates);
      const hit = [];
      const texts = rules().map((r, i) => {
        if (selectors(r).some((x) => find(split(x).host).length)) hit.push(i);
        return r.selectorText.replace(/:is\((:[\w-]+),\s*\[data-qa~=["'][\w-]+["']\]\)/g, '$1');
      });
      for (const el of all) el.removeAttribute('data-qa');
      return { hit, texts };
    },
    column(which) { put(which === 'a' ? before : after, COLUMN); return Math.min(16000, H.scrollHeight); },
    result: () => ({ elements: result.elements, changed: result.changed.size, groups: result.groups }),
  };
}

/** El proceso de Electron: sin ventana y sin sonido, y se cierra solo. */
async function paint({ app, BrowserWindow, nativeImage }, job) {
  const { a, b, looks, pixels } = job;
  const open = () => new BrowserWindow({ show: false, width: a.w, height: a.h, useContentSize: true, webPreferences: { offscreen: true } });
  let w = open();
  // Con el PC al límite, Windows a veces no deja nacer el proceso de la página: se repite.
  for (let i = 0; i < 4; i++) {
    try {
      await w.loadURL('about:blank');
      break;
    } catch (e) {
      if (i === 3) throw e;
      w.destroy();
      await new Promise((done) => setTimeout(done, 2000));
      w = open();
    }
  }
  w.webContents.setAudioMuted(true);
  const run = (code) => w.webContents.executeJavaScript(code);
  const text = (photo) => photo.css.map((s) => s.text);
  const data = { dom: a, before: text(a), after: text(b), beforeStates: text(a).map(withStates), afterStates: text(b).map(withStates) };
  await run(`(${comparator})(${JSON.stringify(data)}, ${splitList}, ${splitPseudo});0`);
  w.webContents.debugger.attach();
  const shot = async (which) => {
    const height = await run(`__css.column('${which}')`);
    const clip = { x: 0, y: 0, width: a.w, height, scale: 1 };
    const { data: png } = await w.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: true });
    return Buffer.from(png, 'base64');
  };
  const out = { looks: {}, rules: [], hit: [] };
  const hit = new Set();
  for (const look of looks) {
    const t0 = Date.now();
    // Dicho siempre: si no, lo que saliera dependería de cómo tenga Windows quien lo lanza.
    const features = [{ name: 'prefers-reduced-motion', value: look === 'reducido' ? 'reduce' : 'no-preference' }];
    await w.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features });
    await run(`__css.look(${JSON.stringify(LOOKS[look])})`);
    await run(`__css.state('puntero', 'hover')`);
    await run(`__css.state('pulsado', 'hover active')`);
    await run(`__css.state('foco', 'focus focus-visible focus-within')`);
    const c = await run('__css.coverage()');
    c.hit.forEach((i) => hit.add(i));
    out.rules = c.texts;
    const r = await run('__css.result()');
    if (pixels) {
      let [x, y] = [await shot('a'), await shot('b')];
      // La primera foto tras tanto cambio a veces trae una letra corrida un cuarto de píxel, sin que
      // cambie nada: se repiten las dos y cuenta lo que siga ahí.
      if (!x.equals(y)) [x, y] = [await shot('a'), await shot('b')];
      r.pixels = 0;
      if (!x.equals(y)) {
        writeFileSync(join(folder, `${look}-antes.png`), x);
        writeFileSync(join(folder, `${look}-despues.png`), y);
        const [p, q] = [x, y].map((png) => nativeImage.createFromBuffer(png).toBitmap());
        if (p.length !== q.length) r.pixels = -1;
        else for (let i = 0; i < p.length; i += 4) if (p[i] !== q[i] || p[i + 1] !== q[i + 1] || p[i + 2] !== q[i + 2] || p[i + 3] !== q[i + 3]) r.pixels++;
      }
    }
    r.seconds = Math.round((Date.now() - t0) / 100) / 10;
    out.looks[look] = r;
    print(look, r);
  }
  out.hit = [...hit];
  writeFileSync(join(folder, 'diferencias.json'), JSON.stringify({ ...out, rules: undefined, hit: undefined, sinProbar: out.rules.filter((_, i) => !hit.has(i)) }, null, 1));
  console.log(`reglas probadas: ${hit.size} de ${out.rules.length}`);
  app.exit(Object.values(out.looks).some((r) => r.changed || r.pixels) ? 1 : 0);
}

function print(look, r) {
  const pixels = r.pixels === undefined ? '' : r.pixels < 0 ? ', la foto cambia de alto' : `, ${r.pixels} píxeles`;
  console.log(`${look.padEnd(17)} ${r.changed} de ${r.elements} elementos cambian${pixels} (${r.seconds} s)`);
  for (const [key, g] of Object.entries(r.groups).sort((x, y) => y[1].n - x[1].n).slice(0, 12)) console.log(`   ${String(g.n).padStart(4)} × ${key.slice(0, 150)}\n          ${g.who.join(' | ')}`);
}

function load(name) {
  const file = join(folder, `${name}.json`);
  if (!existsSync(file)) throw new Error(`no hay foto «${name}»: hazla con «foto ${name} <instancia>»`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

async function main(args) {
  const flags = args.filter((a) => a.startsWith('--'));
  const [command, first, second, ...rest] = args.filter((a) => !a.startsWith('--'));
  if (command === 'foto') return photo(first ?? 'antes', second ?? '0', flags);
  if (command !== 'compara') throw new Error('uso: foto <nombre> <instancia> | compara <antes> <despues> [aspecto…]');
  const looks = rest.length ? rest : Object.keys(LOOKS);
  const unknown = looks.filter((l) => !LOOKS[l]);
  if (unknown.length) throw new Error(`no conozco «${unknown.join(', ')}». Hay: ${Object.keys(LOOKS).join(', ')}`);
  if (process.versions.electron) {
    const electron = await import('electron');
    electron.app.setPath('userData', join(folder, 'perfil')); // siempre el mismo: uno nuevo por comparación llenaba la carpeta temporal
    electron.app.disableHardwareAcceleration();
    electron.app.on('window-all-closed', () => undefined); // el reintento cierra la única ventana
    setTimeout(() => { console.error('TIEMPO AGOTADO (9 min)'); electron.app.exit(2); }, 540_000);
    // Sin `await`: Electron no da «ready» hasta que este módulo termina de evaluarse.
    electron.app.whenReady().then(() => paint(electron, { a: load(first), b: load(second), looks, pixels: !flags.includes('--sin-pixeles') })).catch((e) => { console.error(`FALLO: ${e.stack}`); electron.app.exit(2); });
    return undefined;
  }
  load(first);
  load(second);
  const run = spawnSync(createRequire(import.meta.url)('electron'), [self, ...args], { cwd: root, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
  if (flags.includes('--sin-probar')) console.log(JSON.parse(readFileSync(join(folder, 'diferencias.json'), 'utf8')).sinProbar.join('\n'));
  process.exitCode = run.status ?? 2;
  return undefined;
}

if (process.versions.electron || (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) {
  main(process.argv.slice(2)).catch((e) => { console.error(`FALLO: ${e.message}`); process.exit(1); });
}
