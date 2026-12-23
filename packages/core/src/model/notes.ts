/** Utilidades de notas: nombre ↔ MIDI, dB ↔ lineal, escalas. */

import { getLocale, tr } from '../i18n';

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const NAME_TO_SEMITONE: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6,
  G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};

/**
 * Nombre → MIDI. Convención FL: C5 = 60.
 * Acepta "F2", "A#4", "Bb3".
 */
export function noteToMidi(name: string): number {
  const m = /^([A-Ga-g][#b]?)(-?\d+)$/.exec(name.trim());
  const help = 'usa un nombre como "F2", "A#4" o "Bb3"';
  if (!m) throw new Error(`Nota inválida: "${name}" (${help})`);
  const pitch = m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1);
  const semitone = NAME_TO_SEMITONE[pitch];
  if (semitone === undefined) throw new Error(`Nota inválida: "${name}" (${help})`);
  const octave = parseInt(m[2]!, 10);
  const midi = semitone + octave * 12; // C5=60: octava 5 → 60
  // El rango MIDI es 0..127: fuera de él la tecla se pierde o revienta más
  // tarde al compilar. Mejor decirlo con el número que salió que dejar pasar
  // un "C99" como si fuera una nota.
  if (midi < 0 || midi > 127) {
    throw new Error(`Nota inválida: "${name}" (MIDI ${midi} fuera de 0..127)`);
  }
  return midi;
}

/**
 * Nombres de nota de la INTERFAZ, en español; índice = clase de altura (0 = Do).
 * Es la única lista: la tonalidad («Re menor»), el selector de tónica del Piano
 * Roll, el teclado, el Autotune y los avisos salen de aquí. Los nombres con
 * letra (`midiToNote`, «C5») quedan para lo que se escribe y se lee como dato
 * —la API de Claude, los tags de librería, el MIDI—, no para leer en pantalla.
 * La decisión está escrita en `packages/ui/src/shell/glossary.ts`.
 */
const KEY_ROOT_NAMES_ES = ['Do', 'Do#', 'Re', 'Mib', 'Mi', 'Fa', 'Fa#', 'Sol', 'Lab', 'La', 'Sib', 'Si'] as const;
/** En inglés, las letras de siempre (con bemoles donde el español los usa). */
const KEY_ROOT_NAMES_EN = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;
/**
 * En el idioma de la interfaz (se fija al arrancar, ver `i18n.ts`). Son
 * etiquetas: nada se guarda ni se compara por este nombre, el dato es el índice.
 */
export const KEY_ROOT_NAMES: readonly string[] = getLocale() === 'en' ? KEY_ROOT_NAMES_EN : KEY_ROOT_NAMES_ES;

/** «Re», «Sib»: la tónica por su clase de altura (cualquier entero, se pliega a 0..11). */
export function keyRootName(root: number): string {
  return KEY_ROOT_NAMES[((Math.round(root) % 12) + 12) % 12]!;
}

/**
 * La tecla de esa nota más cercana al do central (54 a 65): ahí un sample sonaba tal cual antes de saber su nota, así
 * que ponérsela lo mueve lo menos posible.
 */
export function keyNearMiddle(note: number): number {
  return 60 + ((((note + 6) % 12) + 12) % 12) - 6;
}

/** «Re menor», «Sib mayor»: una tonalidad detectada (tónica + modo) como se lee en la interfaz. */
export function spanishKeyName(root: number, mode: 'major' | 'minor'): string {
  return `${keyRootName(root)} ${mode === 'minor' ? tr('menor', 'minor') : tr('mayor', 'major')}`;
}

/** MIDI → nombre en español para la interfaz, con la octava de FL (60 = Do5). */
export function midiNoteName(midi: number): string {
  return `${keyRootName(midi)}${Math.floor(midi / 12)}`;
}

/** MIDI → nombre (convención FL: 60 = C5). Para datos; en pantalla, `midiNoteName`. */
export function midiToNote(midi: number): string {
  const semitone = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12);
  return `${NAMES[semitone]}${octave}`;
}

/**
 * MIDI → frecuencia. El número MIDI es estándar (60 = do central = 261.63 Hz);
 * la convención FL solo cambia el *nombre* (a 60 lo llama C5).
 */
export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** dB → ganancia lineal. */
export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

/** Ganancia lineal → dB (floor -96). */
export function gainToDb(gain: number): number {
  return gain <= 0.0000158 ? -96 : 20 * Math.log10(gain);
}

// ── Escalas (resaltado del piano roll) ───────────────────────────────────────

export const SCALES: Record<string, number[]> = {
  'Mayor': [0, 2, 4, 5, 7, 9, 11],
  'Menor natural': [0, 2, 3, 5, 7, 8, 10],
  'Menor armónica': [0, 2, 3, 5, 7, 8, 11],
  'Menor melódica': [0, 2, 3, 5, 7, 9, 11],
  'Dórico': [0, 2, 3, 5, 7, 9, 10],
  'Frigio': [0, 1, 3, 5, 7, 8, 10],
  'Mixolidio': [0, 2, 4, 5, 7, 9, 10],
  'Pent. menor': [0, 3, 5, 7, 10],
  'Pent. mayor': [0, 2, 4, 7, 9],
  'Blues': [0, 3, 5, 6, 7, 10],
};

/**
 * Nombre de una escala para PINTARLO. La clave de `SCALES` es el dato (se
 * guarda en el proyecto y en los parámetros) y se queda en español; esto solo
 * traduce lo que se lee.
 */
const SCALE_NAMES_EN: Readonly<Record<string, string>> = {
  'Mayor': 'Major',
  'Menor natural': 'Natural minor',
  'Menor armónica': 'Harmonic minor',
  'Menor melódica': 'Melodic minor',
  'Dórico': 'Dorian',
  'Frigio': 'Phrygian',
  'Mixolidio': 'Mixolydian',
  'Pent. menor': 'Minor pent.',
  'Pent. mayor': 'Major pent.',
  'Blues': 'Blues',
  'Cromática': 'Chromatic',
};

export function scaleLabel(name: string): string {
  return getLocale() === 'en' ? (SCALE_NAMES_EN[name] ?? name) : name;
}

/** ¿Pertenece `midi` a la escala (root en semitono 0..11)? */
export function inScale(midi: number, root: number, scale: number[]): boolean {
  const rel = (((midi - root) % 12) + 12) % 12;
  return scale.includes(rel);
}
