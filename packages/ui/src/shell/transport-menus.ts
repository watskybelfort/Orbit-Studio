/**
 * Las entradas de los dos desplegables nuevos del transporte, como DATOS:
 *
 * - El menú del botón de grabar (la flecha del botón partido): modo, rejilla,
 *   cuenta, clic, recorte de silencio y los otros grabadores (voz, MIDI,
 *   perillas).
 * - El selector de tonalidad del tema.
 *
 * Módulo puro, sin React ni stores: `RecordMenu.tsx` le pasa el estado y las
 * acciones, y el test (`transport-menus.test.ts`) comprueba qué sale marcado y
 * qué hace cada entrada sin montar nada (convención del repo).
 */

import { KEY_ROOT_NAMES, projectKeyLabel, type ProjectKey } from '@orbit/core';
import type { MenuItem } from './menu-model';
import {
  RECORD_GRID_LABELS,
  RECORD_GRIDS,
  RECORD_MODE_LABELS,
  RECORD_MODES,
  type RecordGrid,
  type RecordMode,
  type RecordPrefs,
} from '../state/record-plan';

// ── Botón de grabar ─────────────────────────────────────────────────────────

export interface RecordMenuState extends RecordPrefs {
  /** ¿Se puede cambiar algo? (no, mientras hay una toma en marcha). */
  idle: boolean;
  /** ¿Hay una selección de tiempo en la Playlist? (cambia el texto de «encima»). */
  hasSelection: boolean;
  midiArmed: boolean;
  paramArmed: boolean;
  /**
   * «Grabar con autotune» (v3.20), leído del PROYECTO por quien pinta el menú
   * (`recordAutotuneState`): ¿hay un Autotune encendido en la entrada del canal
   * por el que entra la grabación? Ausente = la entrada no sale.
   */
  autotune?: {
    on: boolean;
    /** Por qué no se puede tocar ahora; null si se puede. */
    blocked: string | null;
    /** Canal de mixer por el que entra la voz. */
    trackName: string;
    /** El monitor de entrada está apagado: no se va a oír el autotune al cantar. */
    monitorOff: boolean;
  };
}

export interface RecordMenuActions {
  setMode: (mode: RecordMode) => void;
  setGrid: (grid: RecordGrid) => void;
  setCountIn: (bars: number) => void;
  setClick: (on: boolean) => void;
  setTrim: (on: boolean) => void;
  /** Prepara la pista «Voz» y graba (`recordVoiceTake`). */
  recordVoice: () => void;
  toggleMidi: () => void;
  toggleParam: () => void;
  /** Enciende o apaga «Grabar con autotune» (un paso de undo). */
  toggleAutotune?: () => void;
  /** Enciende el monitor de entrada (la salida del aviso «no te vas a oír»). */
  turnOnMonitor?: () => void;
}

/** El texto de la entrada del interruptor, para el menú, la paleta y el glosario. */
export const RECORD_AUTOTUNE_LABEL = 'Grabar con autotune';

/** Aviso cuando el interruptor está puesto y el monitor apagado. */
export const RECORD_AUTOTUNE_MONITOR_WARNING = 'Monitor apagado: no te vas a oír con el autotune';

/** «Sin cuenta», «1 compás», «2 compases». */
export function countInLabel(bars: number): string {
  if (bars <= 0) return 'Sin cuenta';
  return bars === 1 ? '1 compás' : `${bars} compases`;
}

export function recordMenuItems(state: RecordMenuState, act: RecordMenuActions): MenuItem[] {
  const locked = !state.idle;
  const lockedWhy = 'Hay una toma en marcha: para antes de cambiarlo';
  const items: MenuItem[] = [{ label: 'Dónde entra la toma', heading: true }];
  for (const mode of RECORD_MODES) {
    const text = RECORD_MODE_LABELS[mode];
    const hint = mode === 'toma' && state.hasSelection
      ? 'Graba otra versión de la selección en un carril aparte.'
      : text.hint;
    items.push({
      label: text.label,
      checked: state.mode === mode,
      title: locked ? lockedWhy : hint,
      disabled: locked,
      action: () => act.setMode(mode),
    });
  }
  items.push({
    label: 'Rejilla de entrada',
    title: 'A qué se redondea el inicio en «Seguir después de lo último»',
    disabled: locked,
    submenu: RECORD_GRIDS.map((grid) => ({
      label: RECORD_GRID_LABELS[grid],
      checked: state.grid === grid,
      action: () => act.setGrid(grid),
    })),
  });

  items.push({ label: 'Antes de grabar', heading: true });
  items.push({
    label: `Cuenta atrás: ${countInLabel(state.countInBars)}`,
    title: 'Compases que suenan antes de que entre la toma (lo que cantes ahí también se guarda)',
    disabled: locked,
    submenu: [0, 1, 2].map((bars) => ({
      label: countInLabel(bars),
      checked: state.countInBars === bars,
      action: () => act.setCountIn(bars),
    })),
  });
  items.push({
    label: 'Clic en la cuenta',
    checked: state.clickInCountIn,
    title: state.countInBars === 0
      ? 'Sin cuenta atrás no hay clic que poner'
      : 'Sin clic, la cuenta solo reproduce el tema. Desde el compás 1 el clic suena siempre: no hay beat que oír antes.',
    disabled: locked || state.countInBars === 0,
    action: () => act.setClick(!state.clickInCountIn),
  });
  items.push({
    label: 'Recortar silencio final',
    checked: state.trimSilence,
    title: 'La cola de silencio hasta que pulsas parar no cuenta como toma (no borra nada del WAV)',
    disabled: locked,
    action: () => act.setTrim(!state.trimSilence),
  });
  const tune = state.autotune;
  if (tune && act.toggleAutotune) {
    const where = tune.trackName ? ` en «${tune.trackName}»` : '';
    items.push({
      label: RECORD_AUTOTUNE_LABEL,
      checked: tune.on,
      title: locked
        ? lockedWhy
        : tune.blocked ??
          (tune.on
            ? `El Autotune está en la entrada${where}: te oyes afinado y la toma se graba afinada (la voz cruda se guarda aparte). Clic para devolverlo a los efectos.`
            : `Pone el Autotune en la entrada${where} (el que haya en sus efectos, o uno nuevo con la tonalidad del tema): te oyes afinado y la toma se graba afinada, con la cruda guardada aparte.`),
      disabled: locked || tune.blocked !== null,
      action: act.toggleAutotune,
    });
    if (tune.on && tune.monitorOff) {
      // El aviso, con la salida a un clic si quien pinta el menú la pasa.
      items.push({
        label: RECORD_AUTOTUNE_MONITOR_WARNING,
        title: act.turnOnMonitor
          ? 'La toma se graba afinada igual. Clic para encender el monitor de entrada y oírte al cantar.'
          : 'La toma se graba afinada igual, pero para oírte al cantar enciende «Oír entrada».',
        disabled: !act.turnOnMonitor,
        ...(act.turnOnMonitor ? { action: act.turnOnMonitor } : null),
      });
    }
  }

  items.push({ label: 'Otros grabadores', heading: true });
  items.push({
    label: 'Grabar en la pista «Voz»',
    title: 'Prepara la pista «Voz» con su canal y su entrada, y empieza la toma ahí',
    disabled: locked,
    action: act.recordVoice,
  });
  items.push({
    label: 'Grabar MIDI',
    checked: state.midiArmed,
    title: state.midiArmed
      ? 'Armada: lo que toques cae al patrón al parar. Clic para desarmar'
      : 'Toca con un teclado MIDI o con el del PC (fila Z/Q) y cae al patrón al parar',
    action: act.toggleMidi,
  });
  items.push({
    label: 'Grabar perillas',
    checked: state.paramArmed,
    title: state.paramArmed
      ? 'Armada: lo que muevas mientras suena cae como clips de automatización. Clic para desarmar'
      : 'Graba los movimientos de perillas como clips de automatización',
    action: act.toggleParam,
  });
  return items;
}

/** El texto corto del glifo del modo, para el botón y su aria-label. */
export function recordModeGlyph(mode: RecordMode): string {
  return mode === 'continuar' ? '→|' : mode === 'toma' ? '≡' : '|';
}

// ── Tonalidad del tema ──────────────────────────────────────────────────────

/** Escalas que ofrece el selector rápido (las demás siguen en el Piano Roll). */
export const KEY_SCALES = ['Menor natural', 'Mayor'] as const;

export interface KeyMenuActions {
  set: (key: ProjectKey | null) => void;
  detect: () => void;
  /**
   * «Leer del beat»: el mismo análisis que Afinar al tema (`readBeatKey` de
   * `state/flow-tune.ts`), que fija la tonalidad si el tema no tiene. Opcional
   * hasta que quien pinta el menú lo pase; sin él, la entrada no sale.
   */
  readBeat?: () => void;
}

/**
 * Qué hacer con una detección que pidió el usuario con «Detectar»:
 *
 * - `igual`: ya es la tonalidad del tema; solo se dice.
 * - `aplicar`: no había ninguna, o la que hay la dedujo una herramienta con
 *   menos confianza (`detectionMayReplaceKey`).
 * - `preguntar`: la que hay la eligió alguien (o una detección más segura):
 *   no se pisa sin un sí explícito.
 */
export function keyDetectionDecision(
  current: ProjectKey | undefined | null,
  detected: ProjectKey,
  mayReplace: (current: ProjectKey | undefined, detected: ProjectKey) => boolean,
): 'igual' | 'aplicar' | 'preguntar' {
  if (current && current.root === detected.root && current.scale === detected.scale) return 'igual';
  return mayReplace(current ?? undefined, detected) ? 'aplicar' : 'preguntar';
}

/** Lo que se lee en el botón: «La menor natural» o «Sin tonalidad». */
export function keyButtonLabel(key: ProjectKey | undefined | null): string {
  return key ? projectKeyLabel(key) : 'Sin tonalidad';
}

/**
 * Menú del selector: una lista por escala (las 12 tónicas), detectar y quitar.
 * Elegir a mano guarda la tonalidad como `manual`: una detección posterior ya
 * no la pisa sola (`detectionMayReplaceKey`).
 */
export function keyMenuItems(current: ProjectKey | undefined | null, act: KeyMenuActions): MenuItem[] {
  const items: MenuItem[] = [];
  for (const scale of KEY_SCALES) {
    items.push({
      label: scale === 'Mayor' ? 'Mayor' : 'Menor',
      checked: current?.scale === scale,
      submenu: KEY_ROOT_NAMES.map((name, root) => ({
        label: `${name} ${scale.toLowerCase()}`,
        checked: current?.scale === scale && current.root === root,
        action: () => act.set({ root, scale, source: 'manual' }),
      })),
    });
  }
  items.push({ separator: true, label: '' });
  if (act.readBeat) {
    items.push({
      label: 'Leer del beat',
      title: current
        ? 'El tema ya tiene tonalidad: quítala antes si quieres leerla otra vez del beat'
        : 'Lee la tonalidad de las notas y del audio del beat (lo mismo que Afinar al tema) y la guarda como la del tema',
      disabled: !!current,
      action: act.readBeat,
    });
  }
  items.push({
    label: 'Detectar desde las notas',
    title: 'Mira las notas MIDI que suenan en el arreglo y propone la tonalidad',
    action: act.detect,
  });
  items.push({
    label: 'Quitar la tonalidad',
    disabled: !current,
    title: 'El tema queda sin tonalidad: cada herramienta vuelve a preguntar la suya',
    action: () => act.set(null),
  });
  return items;
}
