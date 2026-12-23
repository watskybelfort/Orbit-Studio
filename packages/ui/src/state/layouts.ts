/**
 * Layouts de ventanas: la disposición del escritorio, guardada CON el proyecto.
 *
 * El modelo ya tiene el hueco (`Project.layouts`: nombre → ventana → caja) y el
 * comando `setLayout` con su inverso, así que guardar y borrar layouts pasa por
 * el bus como cualquier otra edición: entra en el undo y viaja por collab.
 *
 * Lo que NO va al modelo es el estado vivo de las ventanas — ese vive en
 * `useUiStore` (es UI, no proyecto). Aquí se hace el puente en los dos
 * sentidos: `captureLayout()` fotografía el escritorio y `applyLayoutWindows()`
 * lo vuelve a montar con `useUiStore.setState`.
 *
 * Dos detalles de contrato:
 * 1. Un layout describe el escritorio ENTERO: lo que no menciona se cierra
 *    (conservando su geometría para la próxima vez que se abra). Así aplicar
 *    "Mezclar" da siempre el mismo escritorio, vengas de donde vengas.
 *    La excepción es lo que vive en su propia ventana: el escritorio de dentro
 *    no lo cierra ni lo mueve, y un predefinido no le guarda sitio.
 * 2. Además de las ventanas, el layout guarda dos claves "pseudo-ventana" para
 *    los paneles fijos del shell (navegador y panel de Claude), que no son
 *    ventanas pero sí forman parte de la disposición. El modelo solo transporta
 *    las claves: es la UI la que decide cuáles usa.
 */

import { patternInUse, tr, type LayoutWindow, type Project } from '@orbit/core';
import { store } from './app';
import { rackHeightFor, rackLines } from '../editors/rack/rack-fit';
import { isMelodic } from '../editors/rack/steps';
import { uiStyle } from '../kit/use-ui-style';
import { closeLayoutGap, PRESET_EDITOR_MINIMUMS } from '../shell/window-bounds';
import { detachedIds } from './detached';
import { windowName } from '../shell/window-catalog';
import { dismissToastByKey, toast } from './toasts';
import { useUiStore, type WindowId, type WindowState } from './ui';
import { clearWindowRestore, isMarkedMaximized, markPlaced, peekWindowBox, rememberWindowBox } from './window-restore';

/** Paneles fijos del shell dentro del layout (no son ventanas internas). */
export const BROWSER_KEY = 'browser';
export const CLAUDE_KEY = 'claudePanel';

/**
 * Avisos de los layouts («Espacio reducido: …»). Van por la cola de avisos
 * (`toast`) con una clave propia: aplicar otra disposición retira el de la
 * anterior, y uno nuevo pisa al viejo en vez de apilarse.
 */
export const LAYOUT_TOAST_KEY = 'layout';

/** Publica (o, con null, retira) el aviso del layout. */
export function showLayoutNotice(text: string | null): void {
  if (text === null) dismissToastByKey(LAYOUT_TOAST_KEY);
  else toast({ text, kind: 'info', dedupeKey: LAYOUT_TOAST_KEY, ttlMs: 7000 });
}

/** Margen del escritorio para los predefinidos. */
const GAP = 12;
/**
 * Hueco ENTRE dos ventanas de un predefinido: ninguno, se tocan. Con 12 px
 * entre el rack y el Piano Roll asomaba por la rendija la ventana de detrás
 * (un clip de la Playlist, C-15 del crítico): una rendija entre paneles es
 * una ventana a lo que haya debajo, no aire. El margen con el borde del
 * escritorio sí se queda (ahí detrás solo está el fondo).
 */
const SEAM = 0;

/** Mínimos de una ventana interna (los de InternalWindow). */
const MIN_W = 320;
const MIN_H = 200;
/** Píxeles de ventana que se garantizan dentro del escritorio al recortar. */
const KEEP_VISIBLE = 80;

/**
 * Mete la caja dentro del escritorio de AHORA.
 *
 * Un layout del proyecto no sabe qué monitores tienes: se guardó en una sesión
 * que podía tener dos pantallas (x = 2400), y aplicarlo en un portátil sin
 * ellas deja la ventana existiendo en el store pero invisible — se puede
 * arrastrar a ciegas, no se puede agarrar. Se garantiza que quedan
 * KEEP_VISIBLE píxeles suyos dentro (incluida la barra de título, que es de
 * donde se arrastra).
 *
 * Vive aquí, y no en `workspace-memory.ts` —que la usó primero para lo de
 * settings.json—, porque los dos caminos (settings y layout del proyecto)
 * tienen que recortar con la MISMA regla: dos copias divergen, y la que se
 * quede vieja deja ventanas fuera sin que nadie lo note.
 */
export function fitToArea(box: LayoutWindow, area: LayoutArea): LayoutWindow {
  const w = Math.max(MIN_W, Math.min(box.w, Math.max(MIN_W, area.w)));
  const h = Math.max(MIN_H, Math.min(box.h, Math.max(MIN_H, area.h)));
  return {
    open: box.open,
    w,
    h,
    x: Math.max(0, Math.min(box.x, Math.max(0, area.w - KEEP_VISIBLE))),
    y: Math.max(0, Math.min(box.y, Math.max(0, area.h - KEEP_VISIBLE / 2))),
  };
}

// ── Capturar / aplicar ───────────────────────────────────────────────────────

/**
 * Fotografía el escritorio actual (sin el z-order: se recalcula al aplicar).
 *
 * Una ventana maximizada se guarda con su caja de DESCANSO, no con la que ocupa:
 * el modelo de layout no tiene un campo «maximizado», así que guardar la caja
 * grande la haría volver, en el próximo arranque o al aplicar el layout, como una
 * ventana del tamaño del escritorio sin marca — el botón «Maximizar» queda
 * deshabilitado y no se puede mover, porque una caja que llena el área no tiene
 * adónde desplazarse (`fitWindowToWorkspace` la devuelve a 0,0). La marca tampoco
 * sobrevive al reinicio, así que la caja de descanso es la única que cuenta una
 * historia cierta.
 */
export function captureLayout(): Record<string, LayoutWindow> {
  const ui = useUiStore.getState();
  const out: Record<string, LayoutWindow> = {};
  for (const [id, w] of Object.entries(ui.windows) as [WindowId, WindowState][]) {
    const box = (isMarkedMaximized(id) ? peekWindowBox(id) : undefined) ?? w;
    out[id] = { open: w.open, x: box.x, y: box.y, w: box.w, h: box.h };
  }
  out[BROWSER_KEY] = panelFlag(ui.browserOpen);
  out[CLAUDE_KEY] = panelFlag(ui.claudePanelOpen);
  return out;
}

/**
 * Monta un layout en el escritorio. Las ventanas abiertas se apilan en el orden
 * en que aparecen en el layout, así que la última mandada queda al frente.
 *
 * `source` dice cómo se recoloca ese layout si después cambia el tamaño del
 * escritorio (ver `reflowWorkspace`). Sin ella, las propias cajas en el área
 * en la que se aplicaron.
 */
export function applyLayoutWindows(windows: Record<string, LayoutWindow>, source?: ReflowSource): void {
  showLayoutNotice(null);
  // Un layout describe el escritorio entero: las cajas de restauración de la
  // disposición anterior ya no apuntan a nada que el usuario reconozca.
  clearWindowRestore();
  const ui = useUiStore.getState();
  const next: Record<WindowId, WindowState> = { ...ui.windows };
  const area = workspaceArea(panelsOf(windows));
  const outside = new Set(detachedIds());
  let z = 0;

  for (const id of Object.keys(next) as WindowId[]) {
    // La del otro monitor no estorba a las de dentro: se queda como esté.
    if (outside.has(id)) continue;
    const box = windows[id];
    if (!box) {
      next[id] = { ...next[id], open: false };
      continue;
    }
    // El mismo recorte que el camino de settings: un layout guardado con otro
    // monitor no puede dejar ventanas fuera de la pantalla de ahora.
    const fitted = fitToArea(box, area);
    // Abierta por el layout = colocada: no se recoloca sola al volver a abrirla.
    if (fitted.open) markPlaced(id);
    next[id] = {
      ...next[id],
      open: fitted.open,
      x: fitted.x,
      y: fitted.y,
      w: fitted.w,
      h: fitted.h,
      // Solo se renumera lo visible; lo cerrado conserva su z (invisible da igual).
      z: fitted.open ? ++z : next[id].z,
    };
  }

  // Encima de las de dentro, para cuando vuelva a entrar.
  for (const id of outside) if (next[id].open) next[id] = { ...next[id], z: ++z };

  const browser = windows[BROWSER_KEY];
  const claude = windows[CLAUDE_KEY];
  useUiStore.setState({
    windows: next,
    topZ: Math.max(z, 1),
    ...(browser ? { browserOpen: browser.open } : null),
    ...(claude ? { claudePanelOpen: claude.open } : null),
  });
  setReflowSource(source ?? { kind: 'boxes', windows, area }, area);
}

// ── Recolocar al cambiar el tamaño del escritorio ────────────────────────────
//
// Al maximizar Orbit en un ultrawide, el escritorio pasaba de 1400 a 3200 px y
// las ventanas se quedaban con el tamaño de antes, apiñadas a la izquierda y
// con media pantalla vacía. Ahora el layout ACTIVO se recoloca para llenar el
// área nueva:
//
// - Un predefinido (Componer/Mezclar/Arreglar) o la disposición de arranque se
//   vuelven a CONSTRUIR para el área nueva, con su misma política.
// - Cualquier otra disposición (la restaurada, la de un layout del proyecto, la
//   que el usuario armó a mano) se ESCALA en proporción desde una referencia
//   fija: sus cajas en el área en la que se dejaron. Escalar siempre desde la
//   referencia, y no desde lo que hay ahora, hace que encoger y volver a
//   agrandar devuelva exactamente lo de antes (el recorte a los mínimos no se
//   acumula, que era el trinquete de la memoria del escritorio).
// - En cuanto el usuario mueve o redimensiona algo, lo suyo pasa a ser la
//   referencia, medida en el área en la que lo dejó.
//
// Las ventanas maximizadas por el usuario no se tocan: su caja la manda la
// marca (`refreshMaximizedWindow`); solo se escala su caja de vuelta.

/** De dónde sale el layout activo cuando hay que recolocarlo. */
export type ReflowSource =
  | { kind: 'build'; build: (area: LayoutArea) => Record<string, LayoutWindow> }
  | { kind: 'boxes'; windows: Record<string, LayoutWindow>; area: LayoutArea };

let reflowSource: ReflowSource | null = null;
/** Huella de las cajas tras la última escritura nuestra (para notar al usuario). */
let reflowKey = '';
/** Área en la que están pensadas las cajas de ahora. */
let reflowArea: LayoutArea | null = null;

/**
 * Escala un layout de un área a otra, en proporción. Las claves de los paneles
 * del shell pasan tal cual (solo son un flag). Puro: no toca el store.
 */
export function scaleLayout(
  windows: Record<string, LayoutWindow>,
  from: LayoutArea,
  to: LayoutArea,
): Record<string, LayoutWindow> {
  const out: Record<string, LayoutWindow> = {};
  const sx = from.w > 0 ? to.w / from.w : 1;
  const sy = from.h > 0 ? to.h / from.h : 1;
  for (const [id, b] of Object.entries(windows)) {
    if (id === BROWSER_KEY || id === CLAUDE_KEY) {
      out[id] = b;
      continue;
    }
    out[id] = {
      open: b.open,
      x: Math.round(b.x * sx),
      y: Math.round(b.y * sy),
      w: Math.round(b.w * sx),
      h: Math.round(b.h * sy),
    };
  }
  return out;
}

/**
 * Huella de la geometría que el usuario puede cambiar: sin z (enfocar no es
 * reordenar) y sin la caja de las maximizadas (la reescribe su marca cada vez
 * que cambia el área, y eso no es una decisión del usuario).
 */
function boxesKey(): string {
  const parts: string[] = [];
  for (const [id, w] of Object.entries(useUiStore.getState().windows) as [WindowId, WindowState][]) {
    parts.push(isMarkedMaximized(id)
      ? `${id}:${w.open ? 1 : 0}:max`
      : `${id}:${w.open ? 1 : 0}:${w.x},${w.y},${w.w},${w.h}`);
  }
  return parts.join('|');
}

/** Fija la referencia del layout activo, pensada para `area`. */
export function setReflowSource(source: ReflowSource | null, area: LayoutArea): void {
  reflowSource = source;
  reflowArea = { w: area.w, h: area.h };
  reflowKey = boxesKey();
}

/**
 * Lo que acaba de cambiar no lo hizo el usuario (p. ej. volver a marcar una
 * maximizada al restaurar): la huella se pone al día sin cambiar la referencia.
 */
export function syncReflowKey(): void {
  reflowKey = boxesKey();
}

/**
 * El escritorio cambió de tamaño: recoloca el layout activo para llenarlo.
 * La llama `WorkspaceArea` con cada medida; devuelve si movió algo.
 */
export function reflowWorkspace(area: LayoutArea): boolean {
  if (area.w <= 0 || area.h <= 0) return false;
  const previous = reflowArea;
  reflowArea = { w: area.w, h: area.h };
  if (!reflowSource || !previous) return false;
  if (Math.abs(previous.w - area.w) < 1 && Math.abs(previous.h - area.h) < 1) return false;
  if (boxesKey() !== reflowKey) {
    // El usuario tocó algo desde la última recolocación: lo suyo manda.
    reflowSource = { kind: 'boxes', windows: captureLayout(), area: previous };
  }
  const source: ReflowSource = reflowSource;
  const build = source.kind === 'build';
  const target = source.kind === 'build'
    ? source.build(area)
    : scaleLayout(source.windows, source.area, area);
  writeReflow(target, area, build);
  reflowKey = boxesKey();
  return true;
}

/**
 * Escribe la recolocación: solo geometría (y, si el layout se reconstruye,
 * qué ventanas abre), sin tocar paneles ni marcas de maximizado. Tocar los
 * paneles cambiaría el área otra vez y recolocaría en bucle.
 */
function writeReflow(target: Record<string, LayoutWindow>, area: LayoutArea, build: boolean): void {
  const ui = useUiStore.getState();
  const next: Record<WindowId, WindowState> = { ...ui.windows };
  let topZ = ui.topZ;
  let changed = false;
  const outside = new Set(detachedIds());
  for (const id of Object.keys(next) as WindowId[]) {
    if (outside.has(id)) continue;
    const current = next[id];
    const box = target[id];
    if (!box) {
      if (build && current.open) {
        next[id] = { ...current, open: false };
        changed = true;
      }
      continue;
    }
    const fitted = fitToArea(box, area);
    if (isMarkedMaximized(id)) {
      // La caja visible es la de la marca; la de vuelta sí sigue al área.
      rememberWindowBox(id, fitted);
      continue;
    }
    const open = build ? fitted.open : current.open;
    if (build && fitted.open) markPlaced(id);
    if (
      current.open === open
      && current.x === fitted.x
      && current.y === fitted.y
      && current.w === fitted.w
      && current.h === fitted.h
    ) continue;
    next[id] = {
      ...current,
      open,
      x: fitted.x,
      y: fitted.y,
      w: fitted.w,
      h: fitted.h,
      z: open && !current.open ? ++topZ : current.z,
    };
    changed = true;
  }
  if (changed) useUiStore.setState({ windows: next, topZ });
}

// ── Layouts guardados en el proyecto ─────────────────────────────────────────

/** Los nombres que tiene guardados el proyecto, en orden alfabético. */
export function listLayouts(project: Project = store.project): string[] {
  return Object.keys(project.layouts ?? {}).sort((a, b) => a.localeCompare(b, 'es'));
}

/** Guarda (o pisa) un layout con el escritorio de ahora mismo. */
export function saveLayout(name: string): boolean {
  const clean = name.trim();
  if (clean === '') return false;
  store.dispatch({ type: 'setLayout', name: clean, windows: captureLayout() });
  return true;
}

/** Aplica un layout guardado del proyecto. false si ese nombre no existe. */
export function applyLayout(name: string): boolean {
  const windows = store.project.layouts?.[name];
  if (!windows) return false;
  // Sin fuente propia: se recoloca escalando desde sus cajas en el área en la
  // que se aplicó (la de por defecto de applyLayoutWindows).
  applyLayoutWindows(windows);
  return true;
}

// ── Predefinidos ─────────────────────────────────────────────────────────────

/** Tamaño útil del escritorio (`.workspace`), en píxeles. */
export interface LayoutArea {
  w: number;
  h: number;
}

export interface LayoutPanels {
  browserOpen: boolean;
  claudePanelOpen: boolean;
  compact: boolean;
}

/** Píxeles de layout, ya sin zoom: los paneles son hermanos del workspace. */
export function areaAfterPanels(
  columns: LayoutArea,
  widths: { browser: number; claude: number },
  panels: LayoutPanels,
): LayoutArea {
  return {
    w: Math.max(0, columns.w
      - (!panels.compact && panels.browserOpen ? widths.browser : 0)
      - (!panels.compact && panels.claudePanelOpen ? widths.claude : 0)),
    h: columns.h,
  };
}

/**
 * El escritorio que TENDRÁ ese layout una vez aplicado (con sus paneles y el
 * modo enfoque del store), sin esperar al render de React. Para medir antes
 * de aplicar: el `.workspace` del DOM aún tiene los paneles de antes.
 */
export function areaForLayout(windows: Record<string, LayoutWindow>): LayoutArea {
  return workspaceArea(panelsOf(windows));
}

/** Un layout antiguo puede no declarar paneles: conserva esos flags actuales. */
function panelsOf(windows: Record<string, LayoutWindow>): LayoutPanels {
  const ui = useUiStore.getState();
  return {
    browserOpen: windows[BROWSER_KEY]?.open ?? ui.browserOpen,
    claudePanelOpen: windows[CLAUDE_KEY]?.open ?? ui.claudePanelOpen,
    compact: ui.compact,
  };
}

export interface LayoutPreset {
  id: string;
  name: string;
  hint: string;
  /**
   * Se construye con el tamaño real del escritorio: un predefinido con píxeles
   * fijos se ve ridículo en una pantalla grande y se sale en una pequeña.
   */
  build: (area: LayoutArea) => Record<string, LayoutWindow>;
  /** Variante de otro: sale en «Organizar», no en el inicio. */
  variant?: boolean;
}

/** Id del escritorio para grabar voz (lo usan la pantalla de inicio y la guía). */
export const GRABAR_VOZ_PRESET = 'grabar-voz';

/** Ancho de la columna del Teleprompter en «Grabar voz». */
const PROMPTER_MIN_W = 360;
const PROMPTER_MIN_H = 280;

/**
 * Cuatro arranques que cubren el flujo real: componer la idea, arreglar el
 * tema, grabar la voz encima y mezclarlo. No hace falta haber guardado nada
 * para usarlos.
 */
export const LAYOUT_PRESETS: LayoutPreset[] = [
  {
    id: 'componer',
    name: tr('Componer', 'Compose'),
    hint: tr(
      `${windowName('channelRack')} con el patrón entero y ${windowName('pianoRoll')} al lado (o debajo, si no caben); en espacios reducidos empieza por ${windowName('channelRack')}.`,
      `${windowName('channelRack')} showing the whole pattern with the ${windowName('pianoRoll')} beside it (or below, if they don't fit); in tight spaces it starts with the ${windowName('channelRack')}.`,
    ),
    // Lee el proyecto en cada construcción: al redimensionar, el reparto se
    // rehace con el patrón y los canales de AHORA (ver `composeContent`).
    build: (area) => buildComposeLayout(area, composeContent()),
  },
  {
    id: 'componer-sonido',
    name: tr('Componer con el sonido debajo', 'Compose with the sound below'),
    hint: tr(
      `Como Componer, con el ${windowName('channelEditor')} del canal elegido en el hueco de debajo del ${windowName('channelRack')}.`,
      `Like Compose, with the ${windowName('channelEditor')} of the selected channel in the gap below the ${windowName('channelRack')}.`,
    ),
    variant: true,
    build: (area) => withChannelEditorBelow(buildComposeLayout(area, composeContent()), area),
  },
  {
    id: 'mezclar',
    name: tr('Mezclar', 'Mix'),
    hint: tr(
      `${windowName('playlist')} arriba y ${windowName('mixer')} abajo; en espacios reducidos prioriza el ${windowName('mixer')}.`,
      `${windowName('playlist')} on top and ${windowName('mixer')} below; in tight spaces the ${windowName('mixer')} comes first.`,
    ),
    build: (area): Record<string, LayoutWindow> => {
      const w = area.w - GAP * 2;
      const { playlist, mixer } = PRESET_EDITOR_MINIMUMS;
      if (area.h < playlist.h + mixer.h + GAP * 2 + SEAM || w < Math.max(playlist.w, mixer.w)) {
        return {
          mixer: box(GAP, GAP, w, area.h - GAP * 2),
          [BROWSER_KEY]: panelFlag(false),
          [CLAUDE_KEY]: panelFlag(false),
        };
      }
      const topH = clamp(Math.round((area.h - GAP * 2 - SEAM) * 0.46), playlist.h, area.h - GAP * 2 - SEAM - mixer.h);
      return {
        playlist: box(GAP, GAP, w, topH),
        mixer: box(GAP, GAP + topH + SEAM, w, area.h - topH - GAP * 2 - SEAM),
        // Sin navegador: el mixer agradece cada píxel de ancho.
        [BROWSER_KEY]: panelFlag(false),
        [CLAUDE_KEY]: panelFlag(false),
      };
    },
  },
  {
    id: 'arreglar',
    name: tr('Arreglar', 'Arrange'),
    hint: tr(
      `${windowName('playlist')} a pantalla completa con el Navegador de samples.`,
      `${windowName('playlist')} full screen with the sample Browser.`,
    ),
    build: (area) => ({
      playlist: box(GAP, GAP, area.w - GAP * 2, area.h - GAP * 2),
      [BROWSER_KEY]: panelFlag(true),
      [CLAUDE_KEY]: panelFlag(false),
    }),
  },
  {
    /*
     * Grabar voz sobre un beat: la Playlist arriba a lo ancho (ahí se ve dónde
     * cae la toma), el Teleprompter a su derecha con la letra y el Mixer abajo
     * para el nivel de la voz. Sin Browser: grabando no se buscan samples, y el
     * ancho es para la Playlist. En estrecho, el Teleprompter es lo primero que
     * sobra; en bajo, el Mixer (la toma se ve en la Playlist).
     */
    id: GRABAR_VOZ_PRESET,
    name: tr('Grabar voz', 'Record vocals'),
    hint: tr(
      `${windowName('playlist')} arriba con el ${windowName('prompter')} al lado y el ${windowName('mixer')} abajo; en espacios reducidos, solo la ${windowName('playlist')}.`,
      `${windowName('playlist')} on top with the ${windowName('prompter')} beside it and the ${windowName('mixer')} below; in tight spaces, only the ${windowName('playlist')}.`,
    ),
    build: (area): Record<string, LayoutWindow> => {
      const { playlist, mixer } = PRESET_EDITOR_MINIMUMS;
      const w = area.w - GAP * 2;
      const panels = { [BROWSER_KEY]: panelFlag(false), [CLAUDE_KEY]: panelFlag(false) };
      if (area.h < playlist.h + mixer.h + GAP * 2 + SEAM || w < Math.max(playlist.w, mixer.w)) {
        return { playlist: box(GAP, GAP, w, area.h - GAP * 2), ...panels };
      }
      const topH = clamp(Math.round((area.h - GAP * 2 - SEAM) * 0.58), playlist.h, area.h - GAP * 2 - SEAM - mixer.h);
      const mixerBox = box(GAP, GAP + topH + SEAM, w, area.h - topH - GAP * 2 - SEAM);
      const prompterW = clamp(Math.round(area.w * 0.24), PROMPTER_MIN_W, 460);
      if (w - SEAM - prompterW >= playlist.w && topH >= PROMPTER_MIN_H) {
        return {
          playlist: box(GAP, GAP, w - SEAM - prompterW, topH),
          prompter: box(GAP + (w - SEAM - prompterW) + SEAM, GAP, prompterW, topH),
          mixer: mixerBox,
          ...panels,
        };
      }
      return { playlist: box(GAP, GAP, w, topH), mixer: mixerBox, ...panels };
    },
  },
];

// ── Componer: el rack con el patrón entero ──────────────────────────────────

/**
 * Medidas de una fila del Channel Rack, espejo de `editors/rack/rack.css`
 * (`--rack-lead`, `--rack-step-gap`, `--rack-group-gap`, los `padding` de
 * `.rack-rows` y `.rack-row`). `layouts-compose.test.ts` las lee del CSS y
 * falla si se separan: el reparto de «Componer» depende de ellas.
 */
export const RACK_ROW_METRICS = {
  /** LED + dos perillas + nombre + pista + ranura de vista + 6 huecos. */
  lead: 302,
  stepGap: 3,
  groupGap: 8,
  /** `.rack-rows` (10+10) + `.rack-row` (6+6). */
  padding: 32,
} as const;

/**
 * Ancho de paso con el que se reparte: el CSS deja 16 px de mínimo, pero a 16
 * cuesta acertar con el ratón; 20 es lo que se ve como un rack de FL.
 */
const RACK_STEP_COMFORT = 20;
/** Borde de la ventana interna y la barra de desplazamiento vertical del rack. */
const RACK_CHROME = 14;

/** Ancho de ventana con el que el Channel Rack enseña `steps` pasos sin desplazarse. */
export function rackWidthForSteps(steps: number): number {
  const n = Math.max(1, Math.round(steps));
  const groups = Math.ceil(n / 4) - 1;
  const { lead, stepGap, groupGap, padding } = RACK_ROW_METRICS;
  return lead + n * RACK_STEP_COMFORT + (n - 1) * stepGap + groups * groupGap + padding + RACK_CHROME;
}

/** Lo que el reparto de «Componer» necesita saber del proyecto. */
export interface ComposeContent {
  /** Pasos del patrón activo (16 en un patrón de un compás). */
  steps: number;
  /** ¿Hay algo que se edite en el Piano Roll (un instrumento melódico o notas largas)? */
  melodic: boolean;
  /** Alto con el que el rack lo enseña todo. Sin él, llena su hueco («Clásico»). */
  rackH?: number;
}

/** Instrumentos que se tocan en el Piano Roll y no en los pasos. */
const MELODIC_KINDS: ReadonlySet<string> = new Set(['sub808', 'synth', 'supersaw', 'fm', 'nova', 'prisma']);

/**
 * Lee el contenido del proyecto (pura sobre sus argumentos). Una nota que no
 * cabe en un paso —larga o fuera de la rejilla de semicorcheas— también
 * cuenta como melodía: un 808 cargado como sample se toca así.
 */
export function composeContentOf(project: Project, activePatternId: string | null): ComposeContent {
  const patternId = patternInUse(project, activePatternId);
  const pattern = patternId !== undefined ? project.patterns[patternId] : undefined;
  const steps = pattern ? Math.max(1, Math.round(pattern.length * 4)) : 16;
  let melodic = Object.values(project.channels).some((c) => MELODIC_KINDS.has(c.kind));
  if (!melodic) {
    for (const p of Object.values(project.patterns)) {
      for (const notes of Object.values(p.notes)) {
        if (notes.some(isMelodic)) {
          melodic = true;
          break;
        }
      }
      if (melodic) break;
    }
  }
  return { steps, melodic };
}

function composeContent(): ComposeContent {
  return {
    ...composeContentOf(store.project, useUiStore.getState().activePatternId),
    ...(uiStyle() === 'soft' ? { rackH: rackHeightFor(rackLines(store.project)) } : null),
  };
}

/** Alto mínimo con el que el Editor de canal enseña algo útil debajo del rack. */
const EDITOR_BELOW_MIN_H = 320;

/** El Editor de canal en el hueco que deja el rack; si no cabe, el mismo reparto. */
function withChannelEditorBelow(windows: Record<string, LayoutWindow>, area: LayoutArea): Record<string, LayoutWindow> {
  const rack = windows['channelRack'];
  const piano = windows['pianoRoll'];
  if (!rack || (piano && piano.y > rack.y)) return windows;
  // Con muchos canales el rack cede: su lista se desplaza, el editor no.
  const rackH = Math.min(rack.h, area.h - GAP * 2 - SEAM - EDITOR_BELOW_MIN_H);
  if (rackH < PRESET_EDITOR_MINIMUMS.channelRack.h) return windows;
  return {
    ...windows,
    channelRack: { ...rack, h: rackH },
    channelEditor: box(rack.x, rack.y + rackH + SEAM, rack.w, area.h - GAP * 2 - rackH - SEAM),
  };
}

/** Alto mínimo del Piano Roll cuando va debajo del rack: su barra y unas octavas. */
const STACKED_PIANO_MIN_H = 260;

/**
 * Reparto de «Componer» (puro). En orden de preferencia:
 * 1. Lado a lado con el patrón ENTERO en el rack. El Piano Roll se queda con
 *    el resto, pero sin melodía en el proyecto no se lleva más de la mitad:
 *    con solo baterías lo que se trabaja es el rack.
 * 2. Apilados: el rack arriba a todo el ancho (patrón entero) y el Piano Roll
 *    debajo. Es lo que cabe en un portátil, donde el lado a lado dejaba el
 *    rack con 7 pasos visibles.
 * 3. Lado a lado con el rack en su mínimo (el reparto de antes).
 * 4. Solo el rack, con el aviso de cómo abrir el Piano Roll.
 */
export function buildComposeLayout(area: LayoutArea, content: ComposeContent): Record<string, LayoutWindow> {
  const { channelRack, pianoRoll } = PRESET_EDITOR_MINIMUMS;
  const panels = { [BROWSER_KEY]: panelFlag(true), [CLAUDE_KEY]: panelFlag(false) };
  const w = area.w - GAP * 2;
  const h = area.h - GAP * 2;
  const tallEnough = h >= Math.max(channelRack.h, pianoRoll.h);
  const rackNeed = rackWidthForSteps(content.steps);
  const sideH = Math.max(channelRack.h, Math.min(h, content.rackH ?? h));

  if (tallEnough && area.w >= rackNeed + pianoRoll.w + GAP * 2 + SEAM) {
    const share = content.melodic ? 0.3 : 0.5;
    const rackW = clamp(Math.round(area.w * share), rackNeed, area.w - pianoRoll.w - GAP * 2 - SEAM);
    return {
      channelRack: box(GAP, GAP, rackW, sideH),
      pianoRoll: box(GAP + rackW + SEAM, GAP, area.w - rackW - GAP * 2 - SEAM, h),
      ...panels,
    };
  }
  if (w >= Math.max(channelRack.w, pianoRoll.w) && h >= channelRack.h + STACKED_PIANO_MIN_H + SEAM) {
    const rackH = clamp(
      Math.min(content.rackH ?? Infinity, Math.round((h - SEAM) * (content.melodic ? 0.42 : 0.55))),
      channelRack.h,
      h - SEAM - STACKED_PIANO_MIN_H,
    );
    return {
      channelRack: box(GAP, GAP, w, rackH),
      pianoRoll: box(GAP, GAP + rackH + SEAM, w, h - rackH - SEAM),
      ...panels,
    };
  }
  if (tallEnough && area.w >= channelRack.w + pianoRoll.w + GAP * 2 + SEAM) {
    const rackW = clamp(Math.round(area.w * 0.3), channelRack.w, area.w - pianoRoll.w - GAP * 2 - SEAM);
    return {
      channelRack: box(GAP, GAP, rackW, sideH),
      pianoRoll: box(GAP + rackW + SEAM, GAP, area.w - rackW - GAP * 2 - SEAM, h),
      ...panels,
    };
  }
  return { channelRack: box(GAP, GAP, w, h), ...panels };
}

/**
 * Disposición de primer arranque, adaptada al ancho real.
 *
 * Los predefinidos de la bienvenida («Componer», «Mezclar», «Arreglar») son
 * para elegir; esto es lo que hay antes de elegir nada. En pantalla ancha,
 * Rack y Playlist lado a lado; en una de 1280 (o al 150 %) se apilan, porque
 * las cajas por defecto se solapaban: la Playlist tapaba 260 px del Rack y al
 * 150 % lo tapaba entero.
 */
export function applyStartupLayout(): void {
  const { windows, notice } = buildStartupLayout(workspaceArea());
  // Se reconstruye con la misma regla si luego el escritorio crece (maximizar):
  // en estrecho apila, en ancho pone Rack y Playlist lado a lado.
  applyLayoutWindows(withoutOutside(windows), { kind: 'build', build: (area) => withoutOutside(buildStartupLayout(area).windows) });
  if (notice) showLayoutNotice(notice);
}

/** La disposición de arranque para un área, sin aplicarla (pura). */
export function buildStartupLayout(area: LayoutArea): { windows: Record<string, LayoutWindow>; notice: string | null } {
  const wide = area.w >= 1180;
  const w = Math.max(320, area.w - GAP * 2);
  const h = Math.max(200, area.h - GAP * 2);
  if (wide) {
    // El rack enseña el patrón entero (C-01 del crítico: a 0,38 del ancho
    // salían 7 de 16 pasos en cuanto el escritorio era algo estrecho).
    const content = composeContent();
    const rackNeed = rackWidthForSteps(content.steps);
    const rackW = clamp(Math.max(Math.round(area.w * 0.38), rackNeed), 320, Math.max(320, area.w - 480 - GAP * 2 - SEAM));
    return {
      windows: {
        channelRack: box(GAP, GAP, rackW, Math.max(MIN_H, Math.min(h, content.rackH ?? h))),
        playlist: box(GAP + rackW + SEAM, GAP, Math.max(480, area.w - rackW - GAP * 2 - SEAM), h),
        [BROWSER_KEY]: panelFlag(true),
        [CLAUDE_KEY]: panelFlag(false),
      },
      notice: null,
    };
  }
  const rackH = clamp(Math.round(h * 0.45), 200, Math.max(200, h - 200 - SEAM));
  /*
   * Con menos de dos mínimos + márgenes no hay reparto que valga: el render
   * sube cada caja a su mínimo (`fitWindowToWorkspace`), así que pedir 200 y
   * 200 en 330 px no deja «dos cajas chicas», deja la Playlist ENCIMA del Rack
   * (medido a 1280×720 al 150 %: 82 px de solape). Mejor abrir solo Arreglo —la
   * vista de la canción— y decir cómo se abre el otro, que es la misma política
   * que ya usan los predefinidos.
   */
  if (h < MIN_H * 2 + SEAM) {
    return {
      windows: {
        playlist: box(GAP, GAP, w, h),
        [BROWSER_KEY]: panelFlag(true),
        [CLAUDE_KEY]: panelFlag(false),
      },
      notice: tr(
        `Espacio reducido: ${windowName('playlist')} ocupa el escritorio. Abre ${windowName('channelRack')} desde la barra para programar el beat.`,
        `Tight space: ${windowName('playlist')} fills the workspace. Open the ${windowName('channelRack')} from the toolbar to program the beat.`,
      ),
    };
  }
  return {
    windows: {
      channelRack: box(GAP, GAP, w, rackH),
      playlist: box(GAP, GAP + rackH + SEAM, w, Math.max(200, h - rackH - SEAM)),
      [BROWSER_KEY]: panelFlag(true),
      [CLAUDE_KEY]: panelFlag(false),
    },
    notice: null,
  };
}

/** Aplica un predefinido por su id. false si ese id no existe. */
export function applyPreset(id: string): boolean {
  const preset = LAYOUT_PRESETS.find((p) => p.id === id);
  if (!preset) return false;
  const windows = buildPresetForWorkspace(preset);
  // Al cambiar el escritorio de tamaño se reconstruye el MISMO predefinido.
  applyLayoutWindows(withoutOutside(windows), { kind: 'build', build: (area) => withoutOutside(preset.build(area)) });
  const notice = presetNotice(id, windows);
  if (notice) showLayoutNotice(notice);
  return true;
}

/** El escritorio sin las ventanas que viven fuera: su sitio se lo quedan las de al lado. */
function withoutOutside(windows: Record<string, LayoutWindow>): Record<string, LayoutWindow> {
  return detachedIds().reduce(closeLayoutGap, windows);
}

/**
 * Qué decir cuando un predefinido no cabe entero y deja fuera alguna ventana
 * (pura: la prueban los tests sin escritorio). null si cabe todo.
 */
export function presetNotice(id: string, windows: Record<string, LayoutWindow>): string | null {
  const reduced = (shown: WindowId, missing: WindowId, purpose: string): string =>
    tr(
      `Espacio reducido: ${windowName(shown)} ocupa el escritorio. Abre ${windowName(missing)} desde la barra para ${purpose}.`,
      `Tight space: ${windowName(shown)} fills the workspace. Open ${windowName(missing)} from the toolbar to ${purpose}.`,
    );
  if (id === 'componer' && !windows['pianoRoll']?.open) {
    return reduced('channelRack', 'pianoRoll', tr('editar melodías', 'edit melodies'));
  }
  if (id === 'mezclar' && !windows['playlist']?.open) {
    return reduced('mixer', 'playlist', tr('organizar la canción', 'arrange the song'));
  }
  if (id === GRABAR_VOZ_PRESET && !windows['mixer']?.open) {
    return reduced('playlist', 'mixer', tr('ajustar el nivel de la voz', 'set the vocal level'));
  }
  return null;
}

/** Guarda un predefinido en el proyecto con su nombre (para retocarlo luego). */
export function savePresetAs(id: string, name?: string): boolean {
  const preset = LAYOUT_PRESETS.find((p) => p.id === id);
  if (!preset) return false;
  store.dispatch({
    type: 'setLayout',
    name: (name ?? preset.name).trim(),
    windows: buildPresetForWorkspace(preset),
  });
  return true;
}

// ── Utilidades ───────────────────────────────────────────────────────────────

/**
 * Los flags salen del propio preset, sin duplicar su política de paneles.
 * Construir es puro: la primera pasada descubre esa política y la segunda
 * distribuye las ventanas en el área que TENDRÁ. Guardar un preset usa este
 * mismo camino sin abrir/cerrar paneles ni esperar un render de React.
 */
function buildPresetForWorkspace(preset: LayoutPreset): Record<string, LayoutWindow> {
  const draft = preset.build(workspaceArea());
  return preset.build(workspaceArea(panelsOf(draft)));
}

/**
 * El escritorio real; con `panels`, proyecta el área para esos flags usando
 * el contenedor de columnas y los anchos CSS. No usa innerWidth ni el área
 * anterior a un cambio de paneles. clientWidth/getComputedStyle ya hablan
 * en píxeles de layout con el zoom global, así que no se divide otra vez.
 * Antes del primer render (o en tests sin DOM) cae a un
 * tamaño de portátil razonable: mejor un layout algo apretado que uno a cero.
 */
export function workspaceArea(panels?: LayoutPanels): LayoutArea {
  if (typeof document !== 'undefined') {
    const view = document.defaultView;
    if (panels && view) {
      const columns = document.querySelector('.app-columns');
      if (columns instanceof HTMLElement && columns.clientWidth > 0 && columns.clientHeight > 0) {
        const style = view.getComputedStyle(columns);
        const panelWidth = (selector: string, token: string): number | null => {
          const panel = document.querySelector(selector);
          // Respeta un ancho vigente personalizado si el panel está montado.
          const live = panel instanceof HTMLElement ? Number.parseFloat(view.getComputedStyle(panel).width) : NaN;
          if (Number.isFinite(live) && live >= 0) return live;
          // Panel desmontado: el token compartido con CSS evita repetir 240/280.
          const configured = Number.parseFloat(style.getPropertyValue(token));
          return Number.isFinite(configured) && configured >= 0 ? configured : null;
        };
        const browser = panels.compact || !panels.browserOpen ? 0 : panelWidth('.app-columns > .sidebar', '--sidebar-width');
        const claude = panels.compact || !panels.claudePanelOpen ? 0 : panelWidth('.app-columns > .claude-panel', '--assistant-width');
        if (browser !== null && claude !== null) {
          return areaAfterPanels(
            { w: columns.clientWidth, h: columns.clientHeight },
            { browser, claude },
            panels,
          );
        }
      }
    }
    const el = document.querySelector('.workspace');
    if (el instanceof HTMLElement && el.clientWidth > 0 && el.clientHeight > 0) {
      return { w: el.clientWidth, h: el.clientHeight };
    }
  }
  return { w: 1400, h: 780 };
}

function box(x: number, y: number, w: number, h: number): LayoutWindow {
  return { open: true, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/** Pseudo-ventana: de los paneles del shell solo importa si están abiertos. */
function panelFlag(open: boolean): LayoutWindow {
  return { open, x: 0, y: 0, w: 0, h: 0 };
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}
