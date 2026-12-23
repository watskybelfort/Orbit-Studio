/**
 * Apariencia "a mi manera": escala de la interfaz, familia tipográfica, radio
 * de esquinas y el carácter visual (estilo suave/clásico, animaciones y menús
 * translúcidos). Funciona igual que el tema — se aplica en caliente por tokens
 * CSS + atributos de <html> y se persiste en `settings.json` del userData:
 *
 *   uiScale      0.8 … 1.5   → `zoom` de <html> (ver ui-scale.ts)
 *   uiFont       id de UI_FONTS → token `--font-ui`
 *   uiRadius     0 … 16 px   → token `--radius`
 *   uiStyle      'soft' | 'classic' → atributo data-style
 *   uiMotion     booleano     → atributo data-motion (animaciones/transiciones)
 *   uiGlassMenus booleano     → atributo data-glass-menus (menús translúcidos)
 *   uiLook       4            → con qué Orbit se guardó lo de arriba
 *
 * Se guarda LO QUE CADA UNO ELIGE, y nada más: lo que no ha tocado va a `null` y
 * vale lo de fábrica de su acabado (`factoryAppearance`). Hasta la v3.24, tocar un
 * ajuste guardaba los seis, así que mucha gente tiene escrita la letra de Windows y
 * los menús opacos sin haberlos elegido: `savedChoice` los reconoce y los suelta.
 *
 * Ni una sola regla de color/geometría se escribe fuera de estos tokens: los
 * componentes siguen leyendo `var(--radius)` y `var(--font-ui)` como siempre.
 * Los canvas leen `getComputedStyle(canvas).fontFamily`, así que también
 * heredan la tipografía elegida sin tocar los editores.
 *
 * El estilo, el movimiento y el cristal van por ATRIBUTOS y no por variables
 * porque en CSS no hay forma limpia de condicionar un bloque entero de reglas a
 * una custom property (`@supports` no evalúa valores de runtime).
 */

import { tr } from '@orbit/core';
import { autoUiScale, type WindowSize } from '../shell/compact-layout';
import { applyUiScale, clampUiScale, currentUiScale, themedWindows, UI_SCALE_DEFAULT } from './ui-scale';

/** Familias tipográficas ofrecidas: Inter, que viene dentro de la app, y las del
 *  sistema (nada que descargar, nada que falle sin conexión). */
export type UiFontId = 'inter' | 'system' | 'segoe' | 'helvetica' | 'verdana' | 'georgia' | 'mono';

export interface UiFont {
  id: UiFontId;
  label: string;
  /** Pila CSS completa, con respaldos para cuando la primera no esté. */
  stack: string;
}

export const UI_FONTS: readonly UiFont[] = [
  {
    id: 'inter',
    label: 'Inter',
    stack: "'Inter Variable', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif",
  },
  {
    id: 'system',
    label: tr('Segoe UI Variable (la de Windows)', 'Segoe UI Variable (the Windows one)'),
    stack: "'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif",
  },
  { id: 'segoe', label: 'Segoe UI', stack: "'Segoe UI', Tahoma, Geneva, sans-serif" },
  {
    id: 'helvetica',
    label: 'Helvetica · Arial',
    stack: "'Helvetica Neue', Helvetica, Arial, sans-serif",
  },
  { id: 'verdana', label: 'Verdana', stack: 'Verdana, Geneva, Tahoma, sans-serif' },
  { id: 'georgia', label: 'Georgia', stack: "Georgia, 'Times New Roman', Times, serif" },
  {
    id: 'mono',
    label: tr('Monoespaciada', 'Monospaced'),
    stack: "'Cascadia Code', Consolas, 'SF Mono', ui-monospace, monospace",
  },
];

export const UI_RADIUS_MIN = 0;
export const UI_RADIUS_MAX = 16;

/**
 * Carácter de la interfaz. 'soft' es el de fábrica desde la v3.15 y el que lleva
 * todo lo nuevo; 'classic' es el aspecto anterior, sin un solo píxel de
 * diferencia.
 */
export type UiStyle = 'classic' | 'soft';

export function isUiStyle(value: unknown): value is UiStyle {
  return value === 'classic' || value === 'soft';
}

export interface Appearance {
  /** Escala global de la UI (1 = 100 %). */
  scale: number;
  font: UiFontId;
  /** Radio de esquinas en px. */
  radius: number;
  /** 'soft' = el de ahora; 'classic' = el original. */
  style: UiStyle;
  /** Animaciones y transiciones. false las apaga de verdad (duración 0). */
  motion: boolean;
  /** Menús, popovers y avisos de cristal. false quita el desenfoque de verdad. */
  glassMenus: boolean;
}

/** Lo que cada uno ha elegido a mano. Lo que no está, vale lo de fábrica. */
export type AppearanceChoice = Partial<Appearance>;

/** Lo de fábrica de cada acabado: «Clásico» conserva también su letra y sus menús opacos. */
export function factoryAppearance(style: UiStyle = 'soft'): Appearance {
  const soft = style === 'soft';
  return { scale: UI_SCALE_DEFAULT, font: soft ? 'inter' : 'system', radius: 8, style, motion: true, glassMenus: soft };
}

export const DEFAULT_APPEARANCE: Appearance = factoryAppearance();

export function isUiFontId(value: unknown): value is UiFontId {
  return UI_FONTS.some((f) => f.id === value);
}

export function fontStack(id: UiFontId): string {
  return (UI_FONTS.find((f) => f.id === id) ?? UI_FONTS[0]!).stack;
}

export function clampRadius(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return DEFAULT_APPEARANCE.radius;
  return Math.min(UI_RADIUS_MAX, Math.max(UI_RADIUS_MIN, Math.round(n)));
}

/** Lo que vale de cualquier cosa: un archivo importado, unos ajustes de otra versión. */
export function parseChoice(raw: unknown): AppearanceChoice {
  if (typeof raw !== 'object' || raw === null) return {};
  const r = raw as Record<string, unknown>;
  const out: AppearanceChoice = {};
  if (r['scale'] !== undefined && r['scale'] !== null) out.scale = clampUiScale(r['scale']);
  if (isUiFontId(r['font'])) out.font = r['font'];
  if (r['radius'] !== undefined && r['radius'] !== null) out.radius = clampRadius(r['radius']);
  if (isUiStyle(r['style'])) out.style = r['style'];
  // Un booleano persistido como string ("true") NO se acepta: viene de un
  // archivo editado a mano y adivinar la intención es peor que lo de fábrica.
  if (typeof r['motion'] === 'boolean') out.motion = r['motion'];
  if (typeof r['glassMenus'] === 'boolean') out.glassMenus = r['glassMenus'];
  return out;
}

/** La apariencia entera: lo elegido, y lo de fábrica en lo demás. `scale`, si no la ha elegido. */
export function resolveAppearance(choice: AppearanceChoice, scale: number = UI_SCALE_DEFAULT): Appearance {
  const factory = factoryAppearance(choice.style);
  return {
    scale: choice.scale ?? scale,
    font: choice.font ?? factory.font,
    radius: choice.radius ?? factory.radius,
    style: factory.style,
    motion: choice.motion ?? factory.motion,
    glassMenus: choice.glassMenus ?? factory.glassMenus,
  };
}

/** Normaliza cualquier cosa a una apariencia entera. */
export function normalizeAppearance(raw: unknown): Appearance {
  return resolveAppearance(parseChoice(raw));
}

/** Lo de fábrica de la v3.24, en sus dos acabados. */
const V3_FACTORY: AppearanceChoice = { font: 'system', radius: 8, style: 'soft', motion: true, glassMenus: false };

/** Quita lo que coincide con lo de fábrica. El tamaño se queda: el 100 % también se elige. */
function without(choice: AppearanceChoice, factory: AppearanceChoice): AppearanceChoice {
  return Object.fromEntries(
    Object.entries(choice).filter(([field, value]) => field === 'scale' || value !== factory[field as keyof Appearance]),
  );
}

/**
 * Lo que hay de elegido en un aspecto: lo que no viene de fábrica con su acabado.
 * Así, pasar de «Suave» a «Clásico» trae la letra y los menús de «Clásico», y no
 * los que se estaban viendo.
 */
export function chosen(choice: AppearanceChoice): AppearanceChoice {
  return without(choice, { ...factoryAppearance(choice.style), style: DEFAULT_APPEARANCE.style });
}

/** Con qué Orbit se guardó un aspecto. Sin esta marca, es de la v3. */
export const LOOK_VERSION = 4;

/**
 * Lo elegido en un aspecto guardado. En uno de la v3 no se distingue de lo que se
 * guardó de rebote, así que lo que vale lo de fábrica de entonces se da por no
 * elegido y pasa a lo de ahora. Lo demás se respeta, y el tamaño siempre: es el que
 * se está viendo.
 */
function savedChoice(raw: unknown, v3: boolean): AppearanceChoice {
  const choice = parseChoice(raw);
  return v3 ? without(choice, V3_FACTORY) : choice;
}

/** El aspecto de un tema guardado o importado. `look` es su marca, si la trae. */
export function appearanceFromTheme(raw: unknown, look: unknown): Appearance {
  return resolveAppearance(savedChoice(raw, look !== LOOK_VERSION));
}

/** Atributos de <html> que activan las reglas de tokens.css. */
export interface AppearanceAttributes {
  'data-style': UiStyle;
  'data-motion': 'on' | 'off';
  'data-glass-menus': 'on' | 'off';
}

/**
 * Mapa PURO de apariencia → atributos. Se exporta aparte de `applyAppearance`
 * para poder probar las ocho combinaciones sin DOM. El estilo se vuelve a
 * validar porque a un tema custom o importado de una versión vieja le puede
 * faltar el campo en runtime (los tipos no llegan al JSON).
 */
export function appearanceAttributes(a: Appearance): AppearanceAttributes {
  const style = isUiStyle(a.style) ? a.style : DEFAULT_APPEARANCE.style;
  return {
    'data-style': style,
    'data-motion': a.motion === false ? 'off' : 'on',
    'data-glass-menus': (a.glassMenus ?? factoryAppearance(style).glassMenus) ? 'on' : 'off',
  };
}

/** El puente del preload, si corremos dentro de Electron. */
function orbit(): OrbitApi | undefined {
  return typeof window !== 'undefined' ? window.orbit : undefined;
}

/** Aplica la apariencia EN CALIENTE (tokens + escala + atributos). */
export function applyAppearance(a: Appearance): void {
  if (typeof document === 'undefined') return;
  const attributes = appearanceAttributes(a);
  // También a los editores desacoplados: son otra ventana, pero la misma app.
  // DetachedWindow clona los atributos de <html> al abrir y los observa, así
  // que un cambio aquí llega a las dos ventanas por la vía normal.
  for (const w of themedWindows()) {
    const root = w.document.documentElement;
    root.style.setProperty('--font-ui', fontStack(a.font));
    root.style.setProperty('--radius', `${clampRadius(a.radius)}px`);
    for (const [name, value] of Object.entries(attributes)) {
      root.setAttribute(name, value);
    }
  }
  applyUiScale(a.scale);
}

/** Tamaño de la pantalla en px CSS (ya con la escala del sistema aplicada). */
export interface ScreenSize {
  width: number;
  height: number;
}

/**
 * Tamaño de interfaz de partida según la pantalla (C-19 del crítico).
 *
 * En un 3440×1440 al 100 % la letra de 11–12 px queda diminuta y nadie sabe
 * que existe Ajustes → Tamaño de interfaz. `screen` ya viene en px CSS, o sea
 * con la escala de Windows aplicada: un 4K al 150 % da 2560×1440 y aquí cuenta
 * como lo que es para el ojo. La referencia es la pantalla para la que se
 * diseñó la densidad (≈ 2200×1250 de px CSS útiles); se toma la menor de las
 * dos proporciones para que un ultrapanorámico no se agrande por ancho, y se
 * redondea a pasos de 5 %. Nunca baja de 100 %: en un portátil no se encoge.
 */
export function suggestedUiScale(screen: ScreenSize | null): number {
  if (!screen || !(screen.width > 0) || !(screen.height > 0)) return UI_SCALE_DEFAULT;
  const ratio = Math.min(screen.height / 1250, screen.width / 2200);
  return clampUiScale(Math.max(UI_SCALE_DEFAULT, Math.round(ratio * 20) / 20));
}

/**
 * Tamaño de la ventana en px CSS SIN la escala de la interfaz. `innerWidth`
 * pasa por el shim de ui-scale.ts (devuelve px de layout), así que se vuelve
 * a multiplicar por la escala aplicada.
 */
export function currentWindowSize(): WindowSize | null {
  if (typeof window === 'undefined' || !(window.innerWidth > 0)) return null;
  const scale = currentUiScale();
  return { width: window.innerWidth * scale, height: window.innerHeight * scale };
}

function currentScreen(): ScreenSize | null {
  if (typeof window === 'undefined' || !window.screen) return null;
  return { width: window.screen.width, height: window.screen.height };
}

/** La clave de cada ajuste en settings.json. */
const SETTINGS: Readonly<Record<keyof Appearance, string>> = {
  scale: 'uiScale',
  font: 'uiFont',
  radius: 'uiRadius',
  style: 'uiStyle',
  motion: 'uiMotion',
  glassMenus: 'uiGlassMenus',
};
const LOOK_SETTING = 'uiLook';
const FIELDS = Object.keys(SETTINGS) as (keyof Appearance)[];

/** Lo elegido, de unos settings ya cargados (claves planas). */
export function choiceFromSettings(settings: Record<string, unknown>): AppearanceChoice {
  // La v4 no escribe nunca lo de fábrica: un «soft» escrito, aun con la marca, es
  // que alguien volvió a la v3 y tocó algo.
  const v3 = settings[LOOK_SETTING] !== LOOK_VERSION || settings[SETTINGS.style] === 'soft';
  return savedChoice(Object.fromEntries(FIELDS.map((field) => [field, settings[SETTINGS[field]]])), v3);
}

/**
 * La apariencia de unos settings ya cargados. Si el usuario nunca tocó el tamaño
 * de interfaz (`uiScale` ausente), se propone uno según la pantalla —recortado
 * por el tamaño de la ventana, para que una ventana de 1280×720 en un monitor
 * grande no arranque al 115 % (C-18)— y NO se guarda: sigue adaptándose si cambia
 * de monitor o de tamaño de ventana (`followWindowScale`) hasta que lo elija él, y
 * entonces manda lo suyo.
 */
export function appearanceFromSettings(
  settings: Record<string, unknown>,
  screen: ScreenSize | null = currentScreen(),
  win: WindowSize | null = currentWindowSize(),
): Appearance {
  return resolveAppearance(choiceFromSettings(settings), autoUiScale(suggestedUiScale(screen), win));
}

/**
 * Persiste lo elegido. Van las seis claves, y lo no elegido a `null`: settings.json
 * se guarda mezclando, y callarse una dejaría lo que hubiera escrito la v3.
 */
export async function saveChoiceToSettings(choice: AppearanceChoice): Promise<void> {
  const api = orbit();
  if (!api) return;
  await api.settings.set({
    ...Object.fromEntries(FIELDS.map((field) => [SETTINGS[field], choice[field] ?? null])),
    [LOOK_SETTING]: LOOK_VERSION,
  });
}

// Las perillas de apariencia son sliders: arrastrarlas dispara decenas de
// cambios por segundo y cada guardado es un IPC + una escritura de settings.json.
// Se aplica al instante y se guarda cuando la mano se queda quieta.
const SAVE_DEBOUNCE_MS = 300;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** Aplica ya y persiste al soltar (para sliders y selectores). */
export function commitAppearance(choice: AppearanceChoice): void {
  if (choice.scale !== undefined) autoScale = false;
  applyAppearance(resolveAppearance(choice, currentUiScale()));
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void saveChoiceToSettings(choice);
  }, SAVE_DEBOUNCE_MS);
}

// ── Escala automática que sigue a la ventana (C-18) ─────────────────────────

/** Sigue viva mientras el usuario no haya elegido escala. */
let autoScale = false;
let autoScaleTimer: ReturnType<typeof setTimeout> | null = null;
let autoScaleListening = false;

/**
 * Mientras el usuario no elija tamaño de interfaz, la escala automática se
 * recalcula al redimensionar la ventana: maximizar en el monitor grande la
 * sube al 115 %, bajar la ventana a 1280×720 la deja al 100 %. Elegir una
 * escala en Ajustes (que la guarda) apaga esto para siempre.
 */
export function followWindowScale(settings: Record<string, unknown>): void {
  if (typeof window === 'undefined' || (settings['uiScale'] ?? null) !== null) return;
  autoScale = true;
  if (autoScaleListening) return;
  autoScaleListening = true;
  const follow = () => {
    if (!autoScale) return;
    if (autoScaleTimer) clearTimeout(autoScaleTimer);
    autoScaleTimer = setTimeout(() => {
      autoScaleTimer = null;
      if (!autoScale) return;
      const next = autoUiScale(suggestedUiScale(currentScreen()), currentWindowSize());
      if (Math.abs(next - currentUiScale()) < 1e-6) return;
      applyUiScale(next);
    }, 150);
  };
  window.addEventListener('resize', follow);
  // Los settings se leen asíncronos: si la ventana cambió de tamaño mientras
  // tanto (Electron la maximiza al abrir), ese resize ya pasó sin oyente.
  follow();
}
