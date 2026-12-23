/**
 * Qué color queda PINTADO: la cascada de verdad, sin navegador.
 *
 * Una prueba de contraste que lee una regla suelta puede seguir en verde con la
 * pantalla rota: `rack-step-contrast` medía el paso vacío de `rack.css` mientras
 * el acabado suave, que se carga después y pesa más, lo repintaba a 1,13:1.
 * Aquí se cargan TODAS las hojas, se decide quién gana (capa, especificidad,
 * orden), se resuelven las variables y las mezclas, y se componen los velos y las
 * opacidades unos sobre otros. Partir una hoja en dos o mover una regla de
 * archivo no cambia el resultado; cambiar lo que se ve, sí.
 *
 * El orden es doble. El tema va el último, menos en los paneles que se cargan
 * aparte (Prisma, Enrutado, Exportar…): su hoja llega cuando se abren, o sea
 * DESPUÉS del tema, y a igual peso gana ella. Los contrastes se miden de las dos
 * formas y vale el peor, así que nada puede depender de un empate.
 *
 * Contrastado con el navegador antes de fiarse: con el CSS de la v3.24 da los
 * mismos 1,18 / 1,34 / 1,00 / 1,67 que `getComputedStyle` en la app abierta.
 *
 * Lo que NO sabe, a propósito: `@media`, `@container` y `@supports` (se saltan,
 * es lo que vale sin condiciones), hermanos (`+`, `~`), `:has()` y degradados.
 * Si un color no se entiende, lanza: mejor un rojo que un número inventado.
 */

import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { readText } from './read-source';

export type Theme = 'dark' | 'light' | 'acrylic';
export const THEMES: readonly Theme[] = ['dark', 'light', 'acrylic'];

/** Un elemento del camino, escrito como selector: `'.pr-key.pr-lane:hover'`. El dibujo de
    un `::before` va detrás de su dueño: `['.rack-led', '.rack-led::before']`. */
export type Path = string[];
/** Color con alfa; los canales de 0 a 255 y sin redondear. */
export type Rgba = [number, number, number, number];

interface Compound { tag?: string; ids: string[]; cls: string[]; attrs: [string, string | null][]; starts: [string, string][]; pseudo: { name: string; args: string | null }[]; element: string | null }
interface Selector { parts: { compound: Compound; child: boolean }[]; weight: number }
interface Rule { selectors: Selector[]; decls: Map<string, { value: string; important: boolean }>; layer: number }
/** Quién declara cada propiedad, con su puesto en la carga. */
type Index = Map<string, { value: string; important: boolean; selectors: Selector[]; layer: number; order: number }[]>;
/** `theme`: el tema, el último. `panel`: la hoja del panel, después del tema. */
type LastSheet = 'theme' | 'panel';

// ── Leer las hojas ──────────────────────────────────────────────────────────

/** Trocea por un separador de primer nivel, sin partir dentro de paréntesis. */
function splitTop(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(' || text[i] === '[') depth++;
    else if (text[i] === ')' || text[i] === ']') depth--;
    else if (depth === 0 && text[i] === sep) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out.map((s) => s.trim()).filter((s) => s !== '');
}

function parseCompound(text: string): Compound {
  const c: Compound = { ids: [], cls: [], attrs: [], starts: [], pseudo: [], element: null };
  const token = /^(?:([a-z][a-z0-9-]*|\*)|\.([\w-]+)|\[([\w-]+)(?:(\^?)=['"]?([^'"\]]*)['"]?)?\]|::([\w-]+(?:\([^)]*\))?)|:([\w-]+)|#([\w-]+))/i;
  let rest = text;
  while (rest !== '') {
    const m = token.exec(rest);
    if (!m) throw new Error(`selector que no entiendo: «${text}»`);
    rest = rest.slice(m[0].length);
    if (m[1]) c.tag = m[1];
    else if (m[2]) c.cls.push(m[2]);
    else if (m[3] && m[4]) c.starts.push([m[3], m[5]!]);
    else if (m[3]) c.attrs.push([m[3], m[5] ?? null]);
    else if (m[6]) c.element = m[6];
    else if (m[8]) c.ids.push(m[8]);
    else {
      let args: string | null = null;
      if (rest.startsWith('(')) {
        let depth = 0;
        let end = 0;
        for (; end < rest.length; end++) {
          if (rest[end] === '(') depth++;
          else if (rest[end] === ')' && --depth === 0) break;
        }
        args = rest.slice(1, end);
        rest = rest.slice(end + 1);
      }
      c.pseudo.push({ name: m[7]!, args });
    }
  }
  return c;
}

function weightOf(c: Compound): number {
  let w = (c.tag && c.tag !== '*' ? 1 : 0) + (c.element ? 1 : 0) + 1000 * (c.cls.length + c.attrs.length + c.starts.length) + 1e6 * c.ids.length;
  for (const p of c.pseudo) {
    if (p.name === 'where') continue;
    if (p.args !== null && ['not', 'is', 'has'].includes(p.name)) w += Math.max(...splitTop(p.args, ',').map((s) => parseSelector(s).weight));
    else w += 1000;
  }
  return w;
}

function parseSelector(text: string): Selector {
  const parts: Selector['parts'] = [];
  let child = false;
  for (const piece of splitTop(text.replace(/\s*([>+~])\s*(?![^(]*\))/g, ' $1 '), ' ')) {
    if (piece === '>') child = true;
    else if (piece === '+' || piece === '~') parts.push({ compound: parseCompound('[hermano=si]'), child: false });
    else {
      parts.push({ compound: parseCompound(piece), child });
      child = false;
    }
  }
  return { parts, weight: parts.reduce((s, p) => s + weightOf(p.compound), 0) };
}

/** Lo que vale una variable registrada (`@property`) si nadie la pone. */
const INITIAL: Record<string, string> = {};

const layers: string[] = [];
const NO_LAYER = Number.MAX_SAFE_INTEGER;

function layerIndex(name: string): number {
  if (!layers.includes(name)) layers.push(name);
  return layers.indexOf(name);
}

function parseSheet(css: string, layer: number, rules: Rule[]): void {
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    const semi = css.indexOf(';', i);
    if (semi >= 0 && (open < 0 || semi < open)) {
      const statement = css.slice(i, semi).trim();
      if (statement.startsWith('@layer')) splitTop(statement.slice(6), ',').forEach(layerIndex);
      i = semi + 1;
      continue;
    }
    if (open < 0) return;
    let depth = 0;
    let close = open;
    for (; close < css.length; close++) {
      if (css[close] === '{') depth++;
      else if (css[close] === '}' && --depth === 0) break;
    }
    const prelude = css.slice(i, open).trim();
    const body = css.slice(open + 1, close);
    i = close + 1;
    if (prelude.startsWith('@layer')) parseSheet(body, layerIndex(prelude.slice(6).trim()), rules);
    const registered = prelude.startsWith('@property') && /initial-value:\s*([^;]+)/.exec(body)?.[1]?.trim();
    if (registered) INITIAL[prelude.slice(9).trim()] = registered;
    if (prelude.startsWith('@')) continue;
    parseRule(splitTop(prelude, ','), body, layer, rules);
  }
}

/** Una regla y las que lleva anidadas, que valen lo mismo que escritas enteras. */
function parseRule(preludes: string[], body: string, layer: number, rules: Rule[]): void {
  let own = body;
  const nested: [string, string][] = [];
  for (let open = own.indexOf('{'); open >= 0; open = own.indexOf('{')) {
    const from = Math.max(own.lastIndexOf(';', open), own.lastIndexOf('}', open)) + 1;
    let depth = 0;
    let close = open;
    for (; close < own.length; close++) {
      if (own[close] === '{') depth++;
      else if (own[close] === '}' && --depth === 0) break;
    }
    nested.push([own.slice(from, open).trim(), own.slice(open + 1, close)]);
    own = own.slice(0, from) + own.slice(close + 1);
  }
  const decls: Rule['decls'] = new Map();
  for (const decl of splitTop(own, ';')) {
    const colon = decl.indexOf(':');
    if (colon < 0) continue;
    const raw = decl.slice(colon + 1).trim().replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')');
    decls.set(decl.slice(0, colon).trim(), { value: raw.replace(/\s*!important$/, ''), important: /!important$/.test(raw) });
  }
  rules.push({ selectors: preludes.map(parseSelector), decls, layer });
  for (const [prelude, inner] of nested) {
    if (prelude.startsWith('@')) continue;
    const full = splitTop(prelude, ',').flatMap((child) =>
      preludes.map((parent) => (child.includes('&') ? child.replaceAll('&', parent) : `${parent} ${child}`)),
    );
    parseRule(full, inner, layer, rules);
  }
}

const SRC = join(__dirname, '../src');

function indexOf(rules: Rule[]): Index {
  const index: Index = new Map();
  rules.forEach(({ selectors, decls, layer }, order) => {
    for (const [name, decl] of decls) {
      if (!index.has(name)) index.set(name, []);
      index.get(name)!.push({ ...decl, selectors, layer, order });
    }
  });
  return index;
}

/** Las primeras hojas que importa `App.tsx`, en su orden. */
const FIRST = ['v4', 'compat', 'material', 'estados', 'letra', 'pulsar', 'base', 'tokens', 'marca'].map((name) => join('theme', `${name}.css`));

/**
 * Las hojas en tres tandas: los tokens, cada componente, y el tema. Con sus capas,
 * como las deja `tools/vite/capa-hoy.ts`: `v4.css` declara el orden y se queda sin
 * capa; en las demás, lo que no dice capa va en `hoy`.
 */
function loadRules(): Record<LastSheet, Index> {
  const base: Rule[] = [];
  const panels: Rule[] = [];
  const theme: Rule[] = [];
  const files = readdirSync(SRC, { withFileTypes: true, recursive: true })
    .filter((f) => f.isFile() && f.name.endsWith('.css'))
    .map((f) => relative(SRC, join(f.parentPath, f.name)))
    .filter((f) => !FIRST.includes(f))
    .sort();
  for (const f of [...FIRST, ...files]) {
    const into = FIRST.includes(f) ? base : /^theme[\\/]/.test(f) ? theme : panels;
    parseSheet(readText(join(SRC, f)).replace(/\/\*[\s\S]*?\*\//g, ''), f === FIRST[0] ? NO_LAYER : layerIndex('hoy'), into);
  }
  return { theme: indexOf([...base, ...panels, ...theme]), panel: indexOf([...base, ...theme, ...panels]) };
}

// Al importar y no en la primera medida: son 0,4 s de leer y trocear hojas, y con
// el PC cargado se los comía el límite de tiempo de la prueba que llegara primero.
const RULES = loadRules();

// ── Quién gana ──────────────────────────────────────────────────────────────

function matchesCompound(c: Compound, el: Compound): boolean {
  if (c.element !== el.element) return false;
  if (c.tag && c.tag !== '*' && c.tag !== el.tag) return false;
  if (!c.cls.every((k) => el.cls.includes(k)) || !c.ids.every((k) => el.ids.includes(k))) return false;
  if (!c.attrs.every(([n, v]) => el.attrs.some(([m, w]) => m === n && (v === null || v === w)))) return false;
  if (!c.starts.every(([n, v]) => el.attrs.some(([m, w]) => m === n && w !== null && w.startsWith(v)))) return false;
  return c.pseudo.every((p) => {
    if (p.name === 'root') return el.tag === 'html';
    if (p.name === 'has') return false;
    const any = () => splitTop(p.args ?? '', ',').some((s) => {
      const { parts } = parseSelector(s);
      return parts.length === 1 && matchesCompound(parts[0]!.compound, { ...el, element: null });
    });
    if (p.name === 'not') return !any();
    if (p.name === 'is' || p.name === 'where') return any();
    return el.pseudo.some((s) => s.name === p.name);
  });
}

function matches(sel: Selector, path: Compound[]): boolean {
  const go = (part: number, at: number): boolean => {
    if (part < 0) return true;
    const { child } = sel.parts[part + 1]!;
    for (let i = at; i >= 0; i--) {
      if (matchesCompound(sel.parts[part]!.compound, path[i]!) && go(part - 1, i - 1)) return true;
      if (child) return false;
    }
    return false;
  };
  const last = sel.parts.length - 1;
  return matchesCompound(sel.parts[last]!.compound, path[path.length - 1]!) && go(last - 1, path.length - 2);
}

/** Valor declarado que gana en el último elemento del camino, o null. */
function winner(rules: Index, path: Compound[], names: string[]): string | null {
  let best: { value: string; key: number[] } | null = null;
  for (const d of names.flatMap((name) => rules.get(name) ?? [])) {
    const weight = Math.max(-1, ...d.selectors.filter((s) => matches(s, path)).map((s) => s.weight));
    if (weight < 0) continue;
    // Con `!important` las capas van al revés: gana la de más abajo.
    const key = [d.important ? 1 : 0, d.important ? -d.layer : d.layer, weight, d.order];
    const diff = best ? key.map((k, i) => k - best!.key[i]!).find((x) => x !== 0) ?? 1 : 1;
    if (diff > 0) best = { value: d.value, key };
  }
  return best?.value ?? null;
}

// ── Resolver el valor ───────────────────────────────────────────────────────

type Vars = Record<string, string>;

/** Sustituye los `var()` con lo que valen EN ese elemento (o en quien lo hereda). */
function substitute(rules: Index, value: string, path: Compound[], vars: Vars, chosen: Vars = {}): string {
  let out = value;
  for (let guard = 0; out.includes('var(') && guard < 50; guard++) {
    const at = out.lastIndexOf('var(');
    const end = out.indexOf(')', at);
    const [name, ...fallback] = splitTop(out.slice(at + 4, end), ',');
    let found: string | null = chosen[name!] ?? null;
    for (let i = path.length; i > 0 && found === null; i--) {
      const declared = winner(rules, path.slice(0, i), [name!]);
      if (declared !== null) found = substitute(rules, declared, path.slice(0, i), vars, chosen);
    }
    found ??= vars[name!] ?? INITIAL[name!] ?? null;
    if (found === null && fallback.length === 0) throw new Error(`sin valor: ${name}`);
    out = out.slice(0, at) + (found ?? fallback.join(', ')) + out.slice(end + 1);
  }
  return out;
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** sRGB → OKLab y vuelta (Ottosson): lo que hace el navegador con `oklch(from …)`. */
function withLightness([r, g, b, a]: Rgba, change: (l: number) => number): Rgba {
  const [lr, lg, lb] = [r, g, b].map((v) => toLinear(v / 255)) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = change(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const l3 = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m3 = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s3 = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const back = [
    4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
    -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
    -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
  ].map((v) => Math.min(1, Math.max(0, toGamma(v))) * 255);
  return [back[0]!, back[1]!, back[2]!, a];
}

export function parseColor(text: string): Rgba {
  const t = text.trim();
  if (t === 'transparent' || t === 'none') return [0, 0, 0, 0];
  const hex = /^#([0-9a-f]{3,8})$/i.exec(t)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    const v = (full.match(/../g) ?? []).map((p) => parseInt(p, 16));
    return [v[0]!, v[1]!, v[2]!, (v[3] ?? 255) / 255];
  }
  const rgb = /^rgba?\((.*)\)$/i.exec(t)?.[1];
  if (rgb) {
    const v = rgb.split(/[\s,/]+/).filter(Boolean).map((p) => (p.endsWith('%') ? Number(p.slice(0, -1)) / 100 : Number(p)));
    return [v[0]!, v[1]!, v[2]!, v[3] ?? 1];
  }
  const mix = /^color-mix\(in srgb,(.*)\)$/i.exec(t)?.[1];
  if (mix) {
    const [first, second] = splitTop(mix, ',').map((side) => {
      const m = /^(.*?)\s+(?:([\d.]+)%|calc\(([\d.]+) \* ([\d.]+)%\))$/.exec(side);
      return { color: parseColor(m ? m[1]! : side), pct: m ? (m[2] ? Number(m[2]) : Number(m[3]) * Number(m[4])) / 100 : null };
    });
    const p = first!.pct ?? 1 - (second!.pct ?? 0.5);
    const [a, b] = [first!.color, second!.color];
    const alpha = a[3] * p + b[3] * (1 - p);
    const ch = (i: 0 | 1 | 2) => (alpha === 0 ? 0 : (a[i] * a[3] * p + b[i] * b[3] * (1 - p)) / alpha);
    return [ch(0), ch(1), ch(2), alpha];
  }
  const relative = /^oklch\(from (.*) (min|max)\(l, ?([\d.]+)\) c h\)$/i.exec(t);
  if (relative) {
    const limit = Number(relative[3]);
    return withLightness(parseColor(relative[1]!), (l) => (relative[2] === 'min' ? Math.min(l, limit) : Math.max(l, limit)));
  }
  throw new Error(`color que no entiendo: «${t}»`);
}

function backgroundColor(value: string): Rgba {
  if (value.includes('gradient(')) throw new Error(`fondo con degradado: «${value}»`);
  return parseColor(value);
}

/** El color de un `border` entero o de un `border-color`. */
function borderColor(value: string): Rgba {
  // `border: 0` no dice color: no hay borde.
  return parseColor(splitTop(value, ' ').filter((p) => !/^[\d.]+(px)?$|^(solid|dashed|dotted)$/.test(p)).join(' ') || 'none');
}

/** Un color sobre otro, como lo compone el navegador. */
export const over = (top: Rgba, bottom: Rgba): Rgba => {
  const a = top[3] + bottom[3] * (1 - top[3]);
  const ch = (i: 0 | 1 | 2) => (a === 0 ? 0 : (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / a);
  return [ch(0), ch(1), ch(2), a];
};

// ── Medir ───────────────────────────────────────────────────────────────────

const luminance = ([r, g, b]: Rgba) => {
  const [lr, lg, lb] = [r, g, b].map((v) => toLinear(v / 255)) as [number, number, number];
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
};

export function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Escritorio gris medio: lo que hay detrás de todo si nada lo tapa. */
const DESKTOP: Rgba = [128, 128, 128, 1];

export interface Painted {
  /** La letra del último elemento, ya compuesta. */
  ink: Rgba;
  /** Su relleno, ya compuesto. */
  fill: Rgba;
  /** Su borde, sobre lo que tiene alrededor. */
  edge: Rgba;
  /** Lo que se vería ahí sin él. */
  behind: Rgba;
}

export interface PaintOptions {
  style?: 'soft' | 'classic';
  /** Otros atributos de `<html>`: `{ 'data-glass-menus': 'off' }`. */
  root?: Record<string, string>;
  /** El acento que eligió quien usa la app: va en línea en `<html>` y gana a las hojas. */
  accent?: string;
  /** Lo demás que Ajustes escribe ahí: `{ '--radius': '14px' }`. */
  user?: Vars;
  /** Variables que el componente escribe en línea (el color de un canal). */
  vars?: Vars;
  last?: LastSheet;
}

function reader(theme: Theme, path: Path, { style = 'soft', root = {}, accent, user = {}, vars = {}, last: sheet = 'theme' }: PaintOptions) {
  const chosen: Vars = accent === undefined ? user : { ...user, '--accent': accent };
  const html = Object.entries({ 'data-theme': theme, 'data-style': style, ...root }).map(([name, value]) => `[${name}=${value}]`);
  const els = [`html${html.join('')}`, ...path].map(parseCompound);
  const rules = RULES[sheet];
  const read = (i: number, ...names: string[]): string | null => {
    const upTo = els.slice(0, i + 1);
    const value = winner(rules, upTo, names);
    return value === null ? null : substitute(rules, value, upTo, vars, chosen);
  };
  return { last: els.length - 1, read };
}

/** El valor que gana para una propiedad en el último elemento del camino. */
export function styleOf(theme: Theme, path: Path, property: string, options: PaintOptions = {}): string | null {
  const { last, read } = reader(theme, path, options);
  return read(last, property);
}

/** El color de una propiedad en el último elemento del camino, suelto y con su alfa. */
export function colorOf(theme: Theme, path: Path, property: string, options: PaintOptions = {}): Rgba {
  const value = styleOf(theme, path, property, options);
  if (value === null) throw new Error(`sin valor: ${property}`);
  return parseColor(value);
}

/** Un token de color tal como llega a la pantalla en un tema, con su alfa. */
export function token(theme: Theme, name: string, options: PaintOptions = {}): Rgba {
  return colorOf(theme, [], name, options);
}

/** Pinta un camino de elementos, de la ventana hacia dentro, en un tema. */
export function paint(theme: Theme, path: Path, options: PaintOptions = {}): Painted {
  const { last, read } = reader(theme, path, options);
  let ink: Rgba | null = null;
  for (let i = last; i >= 0 && ink === null; i--) {
    const value = read(i, 'color');
    if (value !== null && value !== 'inherit') ink = parseColor(value);
  }
  const border = read(last, 'border', 'border-color');
  const own = { ink: ink ?? parseColor('#000'), fill: parseColor('none'), edge: borderColor(border ?? 'none'), behind: parseColor('none') };
  for (let i = last; i >= 0; i--) {
    const bg = read(i, 'background', 'background-color');
    const fill = bg === null ? null : backgroundColor(bg);
    const alpha = Number(read(i, 'opacity') ?? 1);
    for (const k of ['ink', 'fill', 'edge', 'behind'] as const) {
      // El borde y lo de detrás no llevan debajo el relleno del propio elemento.
      const [r, g, b, a] = fill && (i < last || k === 'ink' || k === 'fill') ? over(own[k], fill) : own[k];
      own[k] = [r, g, b, a * alpha];
    }
  }
  return { ink: over(own.ink, DESKTOP), fill: over(own.fill, DESKTOP), edge: over(own.edge, DESKTOP), behind: over(own.behind, DESKTOP) };
}

const worst = (theme: Theme, path: Path, options: PaintOptions, of: (p: Painted) => number): number =>
  Math.min(...(['theme', 'panel'] as const).map((last) => of(paint(theme, path, { ...options, last }))));

/** Contraste de la letra contra su propio fondo. */
export function inkContrast(theme: Theme, path: Path, options: PaintOptions = {}): number {
  return worst(theme, path, options, (p) => contrast(p.ink, p.fill));
}

/** Lo que distingue un control de lo que tiene alrededor: su relleno o su borde. */
export function shapeContrast(theme: Theme, path: Path, options: PaintOptions = {}): number {
  return worst(theme, path, options, (p) => Math.max(contrast(p.fill, p.behind), contrast(p.edge, p.behind)));
}
