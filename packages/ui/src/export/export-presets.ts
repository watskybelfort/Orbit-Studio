/**
 * Preajustes de exportación por DESTINO, y el aviso de loudness previo.
 *
 * El panel era una lista plana de siete casillas con «Normalizar a -14 LUFS»
 * apagada, que olvidaba lo elegido en cada apertura. El flujo para el que se
 * diseña Orbit (CLAUDE.md, «Contexto de producto») tiene tres salidas claras:
 *
 *   · Streaming: master a -14 LUFS (WAV 24 bits) y un MP3 de cortesía.
 *   · Seguir en FL: WAV sin normalizar pero con margen (pico a −6 dBFS, ver
 *     `headroom.ts`), MIDI multipista y stems, para mezclar allí.
 *   · Demo: un MP3 para pasar (con su WAV, que es la salida base del render),
 *     ya a -14 para que suene a nivel en el móvil.
 *
 * Un preajuste solo RELLENA opciones; siguen visibles y editables en
 * «Opciones avanzadas». `matchPreset` dice qué tarjeta marcar, y devuelve
 * `null` en cuanto se toca algo que la tarjeta fija. Nada de esto cambia el
 * render ni la normalización: los golden no se mueven.
 *
 * Módulo puro (sin React ni store), probado en `test/export-presets.test.ts`.
 */

import { formatUnit, tr } from '@orbit/core';
import { isMeasuredLoudness } from '../state/loudness-gate';
import { DEFAULT_EXPORT_OPTIONS, TARGET_LUFS, type ExportOptions, type LastExport } from './run-export';

export type ExportPresetId = 'streaming' | 'fl' | 'demo';

/** Los campos que fija un preajuste (los de formato; no la fuente ni la cola). */
type PresetFields = Pick<
  ExportOptions,
  'normalize' | 'headroom' | 'stems' | 'midi' | 'mp3' | 'flac' | 'ogg' | 'opus' | 'depth'
>;

export interface ExportPreset {
  id: ExportPresetId;
  title: string;
  /** Lo que sale, en su tarjeta. */
  result: string;
  description: string;
  fields: PresetFields;
}

export const EXPORT_PRESETS: readonly ExportPreset[] = [
  {
    id: 'streaming',
    title: tr('Para streaming', 'For streaming'),
    result: tr('WAV de 24 bits y MP3, a −14 LUFS', '24-bit WAV and MP3, at −14 LUFS'),
    description: tr('Master a −14 LUFS en WAV de 24 bits, y un MP3 de cortesía.', 'Master at −14 LUFS as a 24-bit WAV, plus a courtesy MP3.'),
    fields: { normalize: true, headroom: false, stems: false, midi: false, mp3: true, flac: false, ogg: false, opus: false, depth: 24 },
  },
  {
    id: 'fl',
    title: tr('Para seguir en FL', 'To continue in FL'),
    result: tr('WAV con margen, MIDI y stems', 'WAV with headroom, MIDI and stems'),
    description: tr(
      'WAV de 24 bits con margen para mezclar (pico a −6 dBFS), .mid multipista y un WAV por pista (stems). El .mid incluye el glide del 808 como pitch bend: el rango va declarado por RPN 0 (el salto mayor, hasta 24 semitonos). Si tu plugin en FL no lee RPN, pon su rango de pitch a ese valor.',
      '24-bit WAV with mixing headroom (peak at −6 dBFS), multitrack .mid and one WAV per track (stems). The .mid includes the 808 glide as pitch bend, with the range declared via RPN 0 (the largest jump, up to 24 semitones). If your FL plugin ignores RPN, set its pitch range to that value.',
    ),
    fields: { normalize: false, headroom: true, stems: true, midi: true, mp3: false, flac: false, ogg: false, opus: false, depth: 24 },
  },
  {
    id: 'demo',
    title: 'Demo MP3',
    result: tr('MP3 a 192 kbps y su WAV, a −14 LUFS', '192 kbps MP3 and its WAV, at −14 LUFS'),
    description: tr('Un MP3 a 192 kbps para pasar, ya a −14 LUFS. Al lado queda el WAV de 16 bits del que sale.', 'A 192 kbps MP3 for sharing, already at −14 LUFS. The 16-bit WAV it is made from stays next to it.'),
    fields: { normalize: true, headroom: false, stems: false, midi: false, mp3: true, flac: false, ogg: false, opus: false, depth: 16 },
  },
];

const PRESET_KEYS = Object.keys(EXPORT_PRESETS[0]!.fields) as (keyof PresetFields)[];

/** El preajuste por id. */
export function exportPreset(id: ExportPresetId): ExportPreset {
  return EXPORT_PRESETS.find((p) => p.id === id) ?? EXPORT_PRESETS[0]!;
}

/**
 * Las opciones de `base` con los campos del preajuste encima. La fuente, el
 * patrón, la región, la frecuencia, la cola y el bitrate de Opus no son del
 * destino: se conservan.
 */
export function presetOptions(id: ExportPresetId, base: ExportOptions = DEFAULT_EXPORT_OPTIONS): ExportOptions {
  return { ...base, ...exportPreset(id).fields };
}

/** Qué tarjeta coincide con estas opciones, o `null` si ninguna. */
export function matchPreset(opts: ExportOptions): ExportPresetId | null {
  for (const preset of EXPORT_PRESETS) {
    if (PRESET_KEYS.every((key) => opts[key] === preset.fields[key])) return preset.id;
  }
  return null;
}

/** De fábrica, sin export previo: el destino que el flujo pide (-14 LUFS). */
export const FACTORY_PRESET: ExportPresetId = 'streaming';

/**
 * Con qué arranca el panel: lo del último export (ya saneado campo a campo
 * por `parseLastExport`, que rellena con los de fábrica lo que falte) o, sin
 * export previo, el preajuste de fábrica. La región no se arrastra: la
 * selección se toma viva de la playlist al exportar.
 */
export function initialExportOptions(last: LastExport | null): ExportOptions {
  if (!last) return presetOptions(FACTORY_PRESET, DEFAULT_EXPORT_OPTIONS);
  return { ...DEFAULT_EXPORT_OPTIONS, ...last.opts, region: null };
}

// ── Aviso de loudness antes de renderizar ────────────────────────────────────

export type LoudnessLevel = 'unknown' | 'ok' | 'low' | 'high';

export interface LoudnessHint {
  level: LoudnessLevel;
  text: string;
}

/** Margen alrededor del objetivo que se da por bueno (±1 LU). */
export const LOUDNESS_TOLERANCE_LU = 1;

/**
 * La última medida del master (`useLiveLoudness().lastMeasured`) SOLO si es
 * del proyecto abierto ahora (`store.historyEpoch`) y tal como está ahora
 * (`store.version`); `null` si sonó otro proyecto, si se ha editado desde
 * entonces o si no hay medida.
 */
export function measurementFor(
  last: { integrated: number; truePeak: number; epoch: number; version: number } | null,
  epoch: number,
  version: number,
): { integrated: number; truePeak: number } | null {
  return last && last.epoch === epoch && last.version === version ? last : null;
}

export interface ShownMeasurement {
  integrated: number;
  truePeak: number;
  /** Sale de lo que se ha escuchado, que puede ser un trozo: no es el volumen del tema. */
  partial: boolean;
}

/**
 * Qué medida enseña Exportar: la del render offline del tema (lo que de verdad
 * va a salir) si la hay; si no, la última del medidor en vivo. Cualquiera de
 * las dos solo cuenta si es audio por encima de la puerta absoluta (−70 LUFS):
 * el suelo del silencio no es una medida.
 */
export function pickMeasurement(
  offline: { integrated: number; truePeak: number } | null,
  live: { integrated: number; truePeak: number } | null,
): ShownMeasurement | null {
  if (offline && isMeasuredLoudness(offline.integrated)) return { ...offline, partial: false };
  if (live && isMeasuredLoudness(live.integrated)) return { ...live, partial: true };
  return null;
}

/** Dónde cae en la barra (0 a 1), de −36 a 0 LUFS. Sin medida, vacía. */
export function loudnessPosition(lufs: number | null): number {
  return lufs === null ? 0 : Math.min(1, Math.max(0, (lufs + 36) / 36));
}

const lufsText = (n: number): string => formatUnit(n, 'LUFS', 1);
const dbText = (n: number): string => formatUnit(n, 'dB', 1);

/**
 * Qué decirle al usuario del loudness del master ANTES de renderizar.
 *
 * `lufs`/`truePeak` son la última lectura en vivo (`state/live-loudness.ts`);
 * `null` si nunca sonó con el medidor abierto. `normalize` es la casilla del
 * panel: con ella puesta, se explica qué hará la normalización — incluido el
 * límite real de `gainToTarget`, que no sube más de lo que deja el pico
 * (techo 0 dBFS), para no prometer un -14 que no va a llegar.
 */
export function loudnessHint(
  lufs: number | null,
  truePeak: number | null,
  normalize: boolean,
  measuring = false,
  partial = false,
): LoudnessHint {
  // Por debajo de −70 LUFS no hay música medida, solo el suelo del silencio
  // (el medidor con la canción parada da ≈ −120,7): eso no se presenta como
  // «El master mide …».
  if (!isMeasuredLoudness(lufs)) {
    return {
      level: 'unknown',
      text: measuring
        ? tr('Midiendo el volumen del tema…', 'Measuring the song’s loudness…')
        : tr(
            'Dale play al tema para medir el volumen: con el Mixer o este panel abiertos, aquí verás sus LUFS antes de exportar.',
            'Play the song to measure its loudness: with the Mixer or this panel open, you will see its LUFS here before exporting.',
          ),
    };
  }
  // Una escucha puede ser solo la intro: ni se compara con −14 ni se promete nada con ella.
  if (partial) {
    return {
      level: 'unknown',
      text: measuring
        ? tr('Es solo lo que has escuchado. Midiendo el tema entero…', 'This is only what you listened to. Measuring the whole song…')
        : tr('Es solo lo que has escuchado, no el tema entero.', 'This is only what you listened to, not the whole song.'),
    };
  }
  const diff = lufs - TARGET_LUFS;
  const measured = tr(`El master mide ${lufsText(lufs)}`, `The master measures ${lufsText(lufs)}`);
  if (Math.abs(diff) <= LOUDNESS_TOLERANCE_LU) {
    return { level: 'ok', text: tr(`${measured}: ya está en el objetivo de streaming (−14).`, `${measured}: already at the streaming target (−14).`) };
  }
  if (diff > 0) {
    return {
      level: 'high',
      text: normalize
        ? tr(
            `${measured}, ${dbText(diff)} por encima de −14: al normalizar se bajará a −14.`,
            `${measured}, ${dbText(diff)} above −14: normalizing will bring it down to −14.`,
          )
        : tr(
            `${measured}, ${dbText(diff)} por encima de −14: las plataformas lo bajarán. Activa «Normalizar a −14 LUFS» para entregarlo ya a nivel.`,
            `${measured}, ${dbText(diff)} above −14: platforms will turn it down. Turn on “Normalize to −14 LUFS” to deliver it at level.`,
          ),
    };
  }
  const missing = -diff;
  if (!normalize) {
    return {
      level: 'low',
      text: tr(
        `${measured}, ${dbText(missing)} por debajo de −14: sonará más bajo que el resto. Activa «Normalizar a −14 LUFS».`,
        `${measured}, ${dbText(missing)} below −14: it will sound quieter than everything else. Turn on “Normalize to −14 LUFS”.`,
      ),
    };
  }
  const headroom = truePeak !== null && Number.isFinite(truePeak) ? -truePeak : Infinity;
  if (headroom < missing) {
    return {
      level: 'low',
      text: tr(
        `${measured}: al normalizar subirá solo ${dbText(Math.max(0, headroom))} (lo que deja el pico) y quedará en ${lufsText(lufs + Math.max(0, headroom))}. Para llegar a −14 hace falta un limitador en el master.`,
        `${measured}: normalizing will only raise it ${dbText(Math.max(0, headroom))} (what the peak allows) and it will end up at ${lufsText(lufs + Math.max(0, headroom))}. Reaching −14 needs a limiter on the master.`,
      ),
    };
  }
  return {
    level: 'low',
    text: tr(
      `${measured}, ${dbText(missing)} por debajo de −14: al normalizar se subirá a −14.`,
      `${measured}, ${dbText(missing)} below −14: normalizing will bring it up to −14.`,
    ),
  };
}
