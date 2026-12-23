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

import { KEY_ROOT_NAMES, projectKeyLabel, scaleLabel, tr, type ProjectKey } from '@orbit/core';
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
    /** Por esa pista ya suena otra parte del beat: la frase que lo dice (`sharedTrackNote`). */
    shared?: string | null;
  };
}

export interface RecordMenuActions {
  setMode: (mode: RecordMode) => void;
  setGrid: (grid: RecordGrid) => void;
  setCountIn: (bars: number) => void;
  setClick: (on: boolean) => void;
  setTrim: (on: boolean) => void;
  /**
   * «Preparar la voz…»: abre el panel de preparación (`openVoicePrep`); la
   * toma sale de su botón. El nombre del campo se conserva por compatibilidad
   * con `RecordMenu`, que lo cablea.
   */
  recordVoice: () => void;
  toggleMidi: () => void;
  toggleParam: () => void;
  /** Enciende o apaga «Grabar con autotune» (un paso de undo). */
  toggleAutotune?: () => void;
  /** Enciende el monitor de entrada (la salida del aviso «no te vas a oír»). */
  turnOnMonitor?: () => void;
}

/** El texto de la entrada del interruptor, para el menú, la paleta y el glosario. */
export const RECORD_AUTOTUNE_LABEL = tr('Grabar con Orbit Tune', 'Record with Orbit Tune');

/** Aviso cuando el interruptor está puesto y el monitor apagado. */
export const RECORD_AUTOTUNE_MONITOR_WARNING = tr('Monitor apagado: no te vas a oír con Orbit Tune', "Monitor off: you won't hear yourself with Orbit Tune");

/** «Sin cuenta», «1 compás», «2 compases». */
export function countInLabel(bars: number): string {
  if (bars <= 0) return tr('Sin cuenta', 'No count-in');
  return bars === 1 ? tr('1 compás', '1 bar') : tr(`${bars} compases`, `${bars} bars`);
}

export function recordMenuItems(state: RecordMenuState, act: RecordMenuActions): MenuItem[] {
  const locked = !state.idle;
  const lockedWhy = tr('Hay una toma en marcha: para antes de cambiarlo', 'A take is recording: stop before changing this');
  const items: MenuItem[] = [{ label: tr('Dónde entra la toma', 'Where the take goes'), heading: true }];
  for (const mode of RECORD_MODES) {
    const text = RECORD_MODE_LABELS[mode];
    const hint = mode === 'toma' && state.hasSelection
      ? tr('Graba otra versión de la selección en un carril aparte.', 'Records another version of the selection on a separate lane.')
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
    label: tr('Rejilla de entrada', 'Input grid'),
    title: tr('A qué se redondea el inicio en «Seguir después de lo último»', 'What the start snaps to in “Continue after the last one”'),
    disabled: locked,
    submenu: RECORD_GRIDS.map((grid) => ({
      label: RECORD_GRID_LABELS[grid],
      checked: state.grid === grid,
      action: () => act.setGrid(grid),
    })),
  });

  items.push({ label: tr('Antes de grabar', 'Before recording'), heading: true });
  items.push({
    label: tr(`Cuenta atrás: ${countInLabel(state.countInBars)}`, `Count-in: ${countInLabel(state.countInBars)}`),
    title: tr('Compases que suenan antes de que entre la toma (lo que cantes ahí también se guarda)', 'Bars that play before the take starts (whatever you sing there is kept too)'),
    disabled: locked,
    submenu: [0, 1, 2].map((bars) => ({
      label: countInLabel(bars),
      checked: state.countInBars === bars,
      action: () => act.setCountIn(bars),
    })),
  });
  items.push({
    label: tr('Clic en la cuenta', 'Click during count-in'),
    checked: state.clickInCountIn,
    title: state.countInBars === 0
      ? tr('Sin cuenta atrás no hay clic que poner', 'Without a count-in there is no click to add')
      : tr('Sin clic, la cuenta solo reproduce el tema. Desde el compás 1 el clic suena siempre: no hay beat que oír antes.', 'Without the click, the count-in just plays the song. From bar 1 the click always sounds: there is no beat to hear before it.'),
    disabled: locked || state.countInBars === 0,
    action: () => act.setClick(!state.clickInCountIn),
  });
  items.push({
    label: tr('Recortar silencio final', 'Trim trailing silence'),
    checked: state.trimSilence,
    title: tr('La cola de silencio hasta que pulsas parar no cuenta como toma (no borra nada del WAV)', "The silent tail until you press stop doesn't count as part of the take (nothing is deleted from the WAV)"),
    disabled: locked,
    action: () => act.setTrim(!state.trimSilence),
  });
  const tune = state.autotune;
  if (tune && act.toggleAutotune) {
    const where = tune.trackName ? tr(` en «${tune.trackName}»`, ` on “${tune.trackName}”`) : '';
    const shared = tune.shared ? ` ${tune.shared}` : '';
    items.push({
      label: RECORD_AUTOTUNE_LABEL,
      checked: tune.on,
      title: locked
        ? lockedWhy
        : tune.blocked ??
          (tune.on
            ? tr(
                `El Orbit Tune está en la entrada${where}: te oyes afinado y la toma se graba afinada (la voz cruda se guarda aparte). Clic para devolverlo a los efectos.${shared}`,
                `Orbit Tune is on the input${where}: you hear yourself tuned and the take is recorded tuned (the raw vocal is kept separately). Click to move it back to the effects.${shared}`,
              )
            : tr(
                `Pone el Orbit Tune en la entrada${where} (el que haya en sus efectos, o uno nuevo con la tonalidad del tema): te oyes afinado y la toma se graba afinada, con la cruda guardada aparte.${shared}`,
                `Puts Orbit Tune on the input${where} (the one in its effects, or a new one in the song key): you hear yourself tuned and the take is recorded tuned, with the raw one kept separately.${shared}`,
              )),
      disabled: locked || tune.blocked !== null,
      action: act.toggleAutotune,
    });
    if (tune.on && tune.monitorOff) {
      // El aviso, con la salida a un clic si quien pinta el menú la pasa.
      items.push({
        label: RECORD_AUTOTUNE_MONITOR_WARNING,
        title: act.turnOnMonitor
          ? tr('La toma se graba afinada igual. Clic para encender el monitor de entrada y oírte al cantar.', 'The take is still recorded tuned. Click to turn on input monitoring and hear yourself while singing.')
          : tr('La toma se graba afinada igual, pero para oírte al cantar enciende «Oír entrada».', 'The take is still recorded tuned, but to hear yourself while singing turn on “Monitor input”.'),
        disabled: !act.turnOnMonitor,
        ...(act.turnOnMonitor ? { action: act.turnOnMonitor } : null),
      });
    }
  }

  items.push({ label: tr('Otros grabadores', 'Other recorders'), heading: true });
  items.push({
    label: tr('Preparar la voz…', 'Set up vocals…'),
    title: tr('Elige la entrada, mira el nivel del micro, la pista «Voz» y la latencia, y graba desde ahí', 'Pick the input, check the mic level, the “Vocal” track and the latency, and record from there'),
    disabled: locked,
    action: act.recordVoice,
  });
  items.push({
    label: tr('Grabar MIDI', 'Record MIDI'),
    checked: state.midiArmed,
    title: state.midiArmed
      ? tr('Armada: lo que toques cae al patrón al parar. Clic para desarmar', 'Armed: what you play lands in the pattern when you stop. Click to disarm')
      : tr('Toca con un teclado MIDI o con el del PC (fila Z/Q) y cae al patrón al parar', 'Play a MIDI keyboard or the PC keyboard (Z/Q row) and it lands in the pattern when you stop'),
    action: act.toggleMidi,
  });
  items.push({
    label: tr('Grabar perillas', 'Record knobs'),
    checked: state.paramArmed,
    title: state.paramArmed
      ? tr('Armada: lo que muevas mientras suena cae como clips de automatización. Clic para desarmar', 'Armed: what you move during playback lands as automation clips. Click to disarm')
      : tr('Graba los movimientos de perillas como clips de automatización', 'Records knob movements as automation clips'),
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
  return key ? projectKeyLabel(key) : tr('Sin tonalidad', 'No key');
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
      label: scale === 'Mayor' ? tr('Mayor', 'Major') : tr('Menor', 'Minor'),
      checked: current?.scale === scale,
      submenu: KEY_ROOT_NAMES.map((name, root) => ({
        label: `${name} ${scaleLabel(scale).toLowerCase()}`,
        checked: current?.scale === scale && current.root === root,
        action: () => act.set({ root, scale, source: 'manual' }),
      })),
    });
  }
  items.push({ separator: true, label: '' });
  if (act.readBeat) {
    items.push({
      label: tr('Leer del beat', 'Read from the beat'),
      title: current
        ? tr('El tema ya tiene tonalidad: quítala antes si quieres leerla otra vez del beat', 'The song already has a key: clear it first if you want to read it from the beat again')
        : tr('Lee la tonalidad de las notas y del audio del beat (lo mismo que Afinar al tema) y la guarda como la del tema', "Reads the key from the beat's notes and audio (same as Tune to the song) and saves it as the song key"),
      disabled: !!current,
      action: act.readBeat,
    });
  }
  items.push({
    label: tr('Detectar desde las notas', 'Detect from the notes'),
    title: tr('Mira las notas MIDI que suenan en el arreglo y propone la tonalidad', 'Looks at the MIDI notes playing in the arrangement and suggests the key'),
    action: act.detect,
  });
  items.push({
    label: tr('Quitar la tonalidad', 'Clear the key'),
    disabled: !current,
    title: tr('El tema queda sin tonalidad: cada herramienta vuelve a preguntar la suya', 'The song is left without a key: each tool asks for its own again'),
    action: () => act.set(null),
  });
  return items;
}
