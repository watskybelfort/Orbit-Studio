/**
 * Definición de las tools MCP de Orbit Studio.
 *
 * Este archivo es DATOS puros (nombre + descripción + JSON Schema): lo consume
 * el servidor MCP stdio (node/mcp-stdio.ts) para anunciar las tools, y sirve
 * de contrato para el ToolExecutor del renderer. Sin dependencias de Node ni
 * del SDK — browser-safe. La tabla de `docs/CLAUDE-INTEGRATION.md` tiene que
 * nombrar las mismas (lo comprueba `test/tools-docs.test.ts`).
 *
 * Convenciones que las descripciones enseñan al modelo:
 * - Tiempos en beats (negra = 1). Un patrón de 4 beats = 1 compás de 4/4.
 * - Notas como número MIDI (`key`, convención FL: C5 = 60) o nombre (`note`,
 *   "F2", "A#4"...). Velocity 0..1, pan -1..1.
 * - Ganancias: `volume` lineal 0..2 (1 = 0 dB) o `volumeDb` en dB.
 * - Los ids de patrón/canal se obtienen con get_project; las tools también
 *   aceptan el nombre exacto ("Patrón 1", "Orbit Sub").
 */

import {
  EFFECT_PARAMS,
  INSTRUMENT_PARAMS,
  MAX_REPEAT_HITS,
  MAX_REPEAT_PITCH,
  NOVA_PRESETS,
  PRISMA_PRESETS,
  SCALES,
  defaultEffectMix,
  hearsSidechain,
  type EffectKind,
  type InstrumentKind,
} from '@orbit/core';
import {
  COMPOSER_GENRES,
  COMPOSER_MOODS,
  COMPOSER_ROLES,
  MAX_PACK_SOUNDS,
  MAX_STRUCTURED_BEATS,
  PACK_FAMILIES,
  PACK_STYLES,
  PACK_STYLE_ALIASES,
} from '@orbit/sound-library';
import { MAX_LEARN_SAMPLES as MAX_LEARN } from './composer-tools';

/** JSON Schema (draft-07 compatible) del input de una tool. */
export interface ToolInputSchema {
  type: 'object';
  properties?: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
  [extra: string]: unknown;
}

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: ToolInputSchema;
}

// ── Fragmentos de descripción generados del registro de parámetros de core ──
// (una sola fuente de verdad: si un efecto/instrumento gana parámetros, la
// descripción de la tool se actualiza sola).

const instrumentParamsHelp = Object.entries(INSTRUMENT_PARAMS)
  .map(([kind, specs]) => `${kind}: ${specs.map((s) => s.key).join(',')}`)
  .join(' · ');

const effectParamsHelp = Object.entries(EFFECT_PARAMS)
  .map(([kind, specs]) => `${kind}: ${specs.map((s) => s.key).join(',') || '(sin parámetros)'}`)
  .join(' · ');

const EFFECT_KINDS = (Object.keys(EFFECT_PARAMS) as EffectKind[]).filter((k) => k !== 'plugin');

/** Con qué mezcla entra cada uno, sacado de la regla: escrito aparte acabaría diciendo otra cosa. */
const effectMixHelp =
  'Dry/wet del slot. Por defecto 1, salvo los que se suman al sonido: ' +
  `${EFFECT_KINDS.filter((k) => defaultEffectMix(k) < 1).map((k) => `${k} ${defaultEffectMix(k)}`).join(', ')}. ` +
  'En una pista de retorno (solo recibe envíos), también 1.';

const INSTRUMENT_KINDS = Object.keys(INSTRUMENT_PARAMS);

/**
 * Qué es cada instrumento, una línea por kind. Tipado con `InstrumentKind`: si
 * core gana un instrumento, esto no compila hasta que se explique —antes la
 * descripción de add_channel contaba 6 de 10 y Prisma, Nova, Vox y Slicer
 * salían en el enum sin decir qué eran—.
 */
const INSTRUMENT_HELP: Record<InstrumentKind, string> = {
  sub808: 'bajo 808 con glide y drive',
  synth: 'sustractivo',
  supersaw: 'pads/leads anchos',
  fm: 'bells/keys FM',
  drums: 'kit por drum map: kick=36 rim=37 snare=38 clap=39 hat=42 openhat=46 tom=45 conga=48 crash=49 shaker=70',
  sampler: 'reproduce un sample del proyecto (`sample`) o un multisample (set_keymap)',
  nova: `sinte de presets por capas (${NOVA_PRESETS.length} presets: \`preset\`)`,
  prisma: `sinte de presets con perillas absolutas, el de la v3.22 (${PRISMA_PRESETS.length} presets: \`preset\`)`,
  vox: 'sinte de voz por formantes (vocales A/E/I/O/U, aire, vibrato); no necesita audio',
  slicer: 'trocea un sample del proyecto (`sample`) y toca un trozo por tecla',
};

const instrumentKindsHelp = (Object.keys(INSTRUMENT_HELP) as InstrumentKind[])
  .map((kind) => `${kind} (${INSTRUMENT_HELP[kind]})`)
  .join(', ');

// ── Sub-esquemas reutilizados ────────────────────────────────────────────────

const noteInputSchema = {
  type: 'object',
  properties: {
    start: { type: 'number', minimum: 0, description: 'Inicio en beats, relativo al patrón.' },
    duration: { type: 'number', exclusiveMinimum: 0, description: 'Duración en beats.' },
    key: {
      type: 'integer',
      minimum: 0,
      maximum: 127,
      description: 'Altura MIDI (convención FL: C5 = 60). Alternativa a `note`.',
    },
    note: {
      type: 'string',
      description: 'Nombre de nota estilo FL: "F2", "A#4", "Bb3". Alternativa a `key`.',
    },
    velocity: { type: 'number', minimum: 0, maximum: 1, description: 'Velocity 0..1 (por defecto 0.9).' },
    pan: { type: 'number', minimum: -1, maximum: 1, description: 'Pan -1..1 (por defecto 0).' },
    slide: {
      type: 'boolean',
      description: 'Nota slide: la voz activa hace glide hasta esta altura (típico en 808).',
    },
    repeat: {
      type: 'object',
      description:
        'Redoble: la nota da `hits` golpes iguales en lo que dura (hats de trap). Tresillo de 1/16: hits 3, duration 0.5. ' +
        'Una nota con slide no redobla.',
      properties: {
        hits: { type: 'integer', minimum: 2, maximum: MAX_REPEAT_HITS, description: 'Golpes.' },
        ramp: { type: 'number', minimum: -1, maximum: 1, description: 'Fuerza: 1 = sube desde cero hasta velocity; -1 = baja desde ella.' },
        pitch: { type: 'number', minimum: -MAX_REPEAT_PITCH, maximum: MAX_REPEAT_PITCH, description: 'Semitonos del primer golpe al último.' },
      },
      required: ['hits'],
    },
  },
  required: ['start', 'duration'],
} as const;

/**
 * `chain` de las tools de efectos (v3.20): los inserts suenan al reproducir; la
 * ENTRADA (4 huecos) se aplica a la voz al grabarla y queda impresa en la toma.
 */
const chainSchema = {
  type: 'string',
  enum: ['insert', 'input'],
  description:
    'Cadena: "insert" (por defecto; slots 0..9, suenan al reproducir) o "input" (entrada, slots 0..3: ' +
    'se aplican a la voz AL GRABAR y quedan impresos en la toma —p. ej. grabar con el autotune puesto—; ' +
    'no suenan al reproducir).',
} as const;

const midiSourceSchema = {
  type: ['string', 'null'],
  description:
    'Canal (id o nombre exacto) cuyas notas oye: en autotune, su modo MIDI (con midi=1); en pump, lo que lo dispara (con trigger=1); ' +
    'null lo quita.',
} as const;

const paramsObjectSchema = (help: string) =>
  ({
    type: 'object',
    additionalProperties: { type: 'number' },
    description: `Parámetros por clave (valores reales, se ajustan al rango válido). ${help}`,
  }) as const;

// ── Tools ────────────────────────────────────────────────────────────────────

/**
 * «Afinar al tema» por MCP. Llama al mismo módulo que el editor de audio
 * (`tuneToSong` de `@orbit/engine`, en el worker de afinación): deduce la
 * tonalidad y el acorde de cada compás de las notas MIDI del proyecto (o del
 * beat sin voz) y afina la voz del clip nota a nota contra ellos.
 *
 * Va antes de `TOOLS` porque la lista la nombra (un `const` no existe antes de
 * su línea). La ejecuta `executor.ts` (`case 'tune_to_song'`) a través del host
 * que cablea la app: la misma operación que el botón «Afinar al tema» del Editor
 * de audio, en worker y en un solo paso de undo de Claude.
 */
export const TUNE_TO_SONG_TOOL: ToolDef = {
  name: 'tune_to_song',
  description:
    'Afina una toma de voz para que encaje en el tema: lee la tonalidad del proyecto (o la deduce de las ' +
    'notas MIDI de patrones, acordes y 808; sin MIDI, del audio del beat) y el acorde de cada compás, ' +
    'parte la voz en notas y lleva cada una a la nota de la escala o del acorde más cercana, conservando ' +
    'vibrato y portamentos. Estilos: "natural" (corrige el centro, voz intacta), "moderno" (pop actual) y ' +
    '"duro" (el efecto autotune de trap/reggaetón: recto y con escalones). Es no destructiva: guarda las ' +
    'notas y destinos en el proyecto (editables) y cambia el audio del clip por la toma afinada en un solo ' +
    'paso de undo. Devuelve la tonalidad usada, las notas detectadas con su destino y el error medio en ' +
    'cents antes y después.',
  inputSchema: {
    type: 'object',
    properties: {
      clipId: { type: 'string', description: 'Id del clip de audio con la voz (get_project lo lista).' },
      style: {
        type: 'string',
        enum: ['natural', 'moderno', 'duro'],
        description: 'Carácter de la afinación (por defecto "natural").',
      },
      retuneMs: { type: 'number', minimum: 0, maximum: 1000, description: 'Tiempo de llegada a la nota, ms (0 = escalón).' },
      humanize: { type: 'number', minimum: 0, maximum: 1, description: 'Retune más lento en notas largas (0..1).' },
      keepVariation: { type: 'number', minimum: 0, maximum: 1, description: 'Cuánto vibrato se conserva (1 = todo).' },
      strength: { type: 'number', minimum: 0, maximum: 1, description: 'Cuánto se lleva el centro al destino (0..1).' },
      key: { type: 'string', description: 'Tónica a forzar ("A", "F#"…); si falta, la del proyecto o la detectada.' },
      scale: { type: 'string', description: `Escala a forzar con \`key\`: ${Object.keys(SCALES).join(', ')}.` },
    },
    required: ['clipId'],
  },
};

export const TOOLS: ToolDef[] = [
  {
    name: 'get_project',
    description:
      'Devuelve el estado del proyecto de Orbit Studio. Con detail="summary" (por defecto) da un ' +
      'resumen legible: tempo, compás, swing, canales (instrumento, pista de mixer, ids), patrones ' +
      '(nº de notas por canal, ids), pistas de playlist con sus clips, y mixer con efectos. Con ' +
      'detail="full" devuelve el JSON completo del proyecto. Llama a esta tool primero para conocer ' +
      'los ids con los que trabajar.',
    inputSchema: {
      type: 'object',
      properties: {
        detail: {
          type: 'string',
          enum: ['summary', 'full'],
          description: 'Nivel de detalle (por defecto "summary").',
        },
      },
    },
  },
  {
    name: 'get_notes',
    description:
      'Lee las notas de un canal dentro de un patrón (piano roll). Devuelve cada nota con nombre ' +
      '("F2"), inicio y duración en beats, velocity, pan, si es slide y su redoble. patternId y channelId ' +
      'aceptan id o nombre exacto.',
    inputSchema: {
      type: 'object',
      properties: {
        patternId: { type: 'string', description: 'Id o nombre del patrón.' },
        channelId: { type: 'string', description: 'Id o nombre del canal.' },
      },
      required: ['patternId', 'channelId'],
    },
  },
  {
    name: 'set_notes',
    description:
      'Escribe notas en el piano roll de un canal dentro de un patrón. Cada nota lleva start y ' +
      'duration en beats y la altura como `key` (MIDI, C5=60) o `note` ("F2"). Con replace=true ' +
      'sustituye TODAS las notas previas de ese canal en el patrón; si no, añade. Para 808 con ' +
      'glide usa slide=true en la nota destino. Todo queda como UN solo paso de undo.',
    inputSchema: {
      type: 'object',
      properties: {
        patternId: { type: 'string', description: 'Id o nombre del patrón.' },
        channelId: { type: 'string', description: 'Id o nombre del canal.' },
        notes: {
          type: 'array',
          items: noteInputSchema,
          description: 'Notas a escribir.',
        },
        replace: {
          type: 'boolean',
          description: 'true = reemplaza las notas existentes del canal en ese patrón (por defecto false).',
        },
      },
      required: ['patternId', 'channelId', 'notes'],
    },
  },
  {
    name: 'add_channel',
    description:
      `Crea un canal (instrumento) en el channel rack. kinds: ${instrumentKindsHelp}. ` +
      '`preset` (solo nova/prisma): id o nombre del preset; sin él nace con el de por defecto. ' +
      '`sample` (solo sampler/slicer): id o nombre de un sample YA registrado en el proyecto (los de ' +
      'la librería se registran con load_sample). ' +
      `Parámetros opcionales por kind — ${instrumentParamsHelp}. Devuelve el id del canal creado.`,
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: INSTRUMENT_KINDS, description: 'Tipo de instrumento.' },
        name: { type: 'string', description: 'Nombre visible (por defecto el del instrumento).' },
        mixerTrack: {
          type: 'integer',
          minimum: 0,
          description: 'Pista de mixer destino (0 = Master, 1..N = inserts). Por defecto 0.',
        },
        preset: { type: 'string', description: 'Solo nova/prisma: id ("keys/rhodes-calido") o nombre del preset.' },
        sample: { type: 'string', description: 'Solo sampler/slicer: id o nombre de un sample del proyecto.' },
        params: paramsObjectSchema(''),
      },
      required: ['kind'],
    },
  },
  {
    name: 'set_channel',
    description:
      'Ajusta un canal existente: nombre, volumen (lineal 0..2 con `volume` o en dB con `volumeDb`), ' +
      'pan, mute, solo, pista de mixer, `sample` (sampler/slicer: un sample del proyecto) y parámetros ' +
      'del instrumento (merge, no reemplaza los demás). ' +
      'Un solo paso de undo.',
    inputSchema: {
      type: 'object',
      properties: {
        channelId: { type: 'string', description: 'Id o nombre del canal.' },
        patch: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            volume: { type: 'number', minimum: 0, maximum: 2, description: 'Ganancia lineal 0..2 (1 = 0 dB).' },
            volumeDb: { type: 'number', description: 'Ganancia en dB (alternativa a volume).' },
            pan: { type: 'number', minimum: -1, maximum: 1 },
            mute: { type: 'boolean' },
            solo: { type: 'boolean' },
            mixerTrack: { type: 'integer', minimum: 0 },
            sample: { type: 'string', description: 'Solo sampler/slicer: id o nombre de un sample del proyecto.' },
            params: paramsObjectSchema(instrumentParamsHelp),
          },
        },
      },
      required: ['channelId', 'patch'],
    },
  },
  {
    name: 'set_keymap',
    description:
      'Multisample: reparte varias muestras YA REGISTRADAS en el proyecto por el teclado de un ' +
      'canal de sampler, cada una sonando a su nota real en vez de estirar una sola. Las muestras ' +
      'se dan por id o por nombre (`samples`), y la nota de cada una se lee de su nombre de ' +
      'archivo (`Piano_C3.wav`); con `roots` se dan a mano, en el mismo orden. Los rangos de tecla ' +
      'se reparten solos entre las raíces. Con `velocityLayers` las muestras que caigan en la ' +
      'misma nota se reparten la velocidad (capas suave/fuerte) en vez de sonar a la vez. ' +
      '`samples` vacío quita el keymap y el canal vuelve a su único sample. Un paso de undo.',
    inputSchema: {
      type: 'object',
      properties: {
        channelId: { type: 'string', description: 'Id o nombre del canal (tiene que ser sampler).' },
        samples: {
          type: 'array',
          items: { type: 'string' },
          description: 'Ids o nombres de samples del proyecto. Vacío = quitar el keymap.',
        },
        roots: {
          type: 'array',
          items: { type: 'integer', minimum: 0, maximum: 127 },
          description:
            'Nota raíz de cada muestra (MIDI, C5=60), en el mismo orden que `samples`. Sin esto se ' +
            'lee del nombre del archivo.',
        },
        octaveOffset: {
          type: 'integer',
          minimum: -4,
          maximum: 4,
          description: 'Octavas que se le suman a lo leído del nombre (otra convención de octava).',
        },
        velocityLayers: {
          type: 'boolean',
          description: 'Repartir la velocidad entre las muestras que compartan nota. Por defecto sí.',
        },
      },
      required: ['channelId', 'samples'],
    },
  },
  {
    name: 'set_steps',

    description:
      'Programa el step sequencer de un canal en un patrón: un string donde cada carácter es un paso ' +
      'de 1/16 (0.25 beats). "x" o "X" = golpe (velocity 0.9), dígito 1-9 = golpe con velocity n/9, ' +
      '"-" o "." = silencio. Ej: "x---x---x---x---" = 4 golpes a negra. `key` elige la pieza/altura ' +
      '(por defecto 36 = kick del drum map). Reemplaza los pasos previos de ESA altura en ese canal.',
    inputSchema: {
      type: 'object',
      properties: {
        patternId: { type: 'string', description: 'Id o nombre del patrón.' },
        channelId: { type: 'string', description: 'Id o nombre del canal.' },
        steps: {
          type: 'string',
          description: 'Patrón de pasos, típicamente 16 chars (= 4 beats).',
        },
        key: {
          type: 'integer',
          minimum: 0,
          maximum: 127,
          description: 'Altura MIDI de los golpes (por defecto 36 = kick).',
        },
      },
      required: ['patternId', 'channelId', 'steps'],
    },
  },
  {
    name: 'add_pattern',
    description:
      'Crea un patrón nuevo. length en beats (por defecto 4 = 1 compás de 4/4). Devuelve su id.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Nombre (por defecto "Patrón N").' },
        length: { type: 'number', exclusiveMinimum: 0, description: 'Longitud en beats (por defecto 4).' },
      },
    },
  },
  {
    name: 'arrange_clip',
    description:
      'Gestiona clips de patrón en la playlist (modo song). action="add": coloca un patrón en una ' +
      'pista (trackIndex 0..N-1 del arrangement activo) en startBeat, con lengthBeats opcional (por ' +
      'defecto la longitud del patrón). action="move": cambia startBeat/trackIndex/lengthBeats de un ' +
      'clip existente (clipId). action="remove": borra el clip (clipId). Devuelve el id del clip.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'move', 'remove'] },
        clipId: { type: 'string', description: 'Id del clip (para move/remove).' },
        patternId: { type: 'string', description: 'Id o nombre del patrón (para add).' },
        trackIndex: { type: 'integer', minimum: 0, description: 'Índice de pista de playlist (0 arriba).' },
        startBeat: { type: 'number', minimum: 0, description: 'Inicio en beats absolutos de la canción.' },
        lengthBeats: { type: 'number', exclusiveMinimum: 0, description: 'Longitud en beats.' },
      },
      required: ['action'],
    },
  },
  {
    name: 'set_tempo',
    description: 'Cambia el tempo del proyecto en BPM (20..999).',
    inputSchema: {
      type: 'object',
      properties: {
        bpm: { type: 'number', minimum: 20, maximum: 999, description: 'Tempo en BPM.' },
      },
      required: ['bpm'],
    },
  },
  {
    name: 'set_swing',
    description:
      'Ajusta el swing 0..1 del tema, o de un solo canal con channelId (hats con swing y kick recto). Desplaza los ' +
      '1/16 impares: 0 = recto y amount = (MPC − 50) / 25, así que 58 % de MPC es 0.32 y 66 %, 0.64.',
    inputSchema: {
      type: 'object',
      properties: {
        amount: { type: 'number', minimum: 0, maximum: 1, description: 'Cantidad de swing 0..1. Obligatoria sin channelId; con él y sin amount, el canal vuelve a seguir al tema.' },
        channelId: { type: 'string', description: 'Id o nombre del canal que lleva su propio swing. Sin él, el del tema.' },
      },
    },
  },
  {
    name: 'set_mixer',
    description:
      'Ajusta una pista del mixer (0 = Master, 1..N = inserts): volumen (lineal `volume` 0..2 o ' +
      '`volumeDb` en dB), pan, mute, solo, nombre y `routeTo` (índice de la pista destino, null = ' +
      'desconectar; el master no se re-rutea).',
    inputSchema: {
      type: 'object',
      properties: {
        trackIndex: { type: 'integer', minimum: 0, description: 'Índice de pista de mixer.' },
        patch: {
          type: 'object',
          properties: {
            volume: { type: 'number', minimum: 0, maximum: 2, description: 'Ganancia lineal 0..2 (1 = 0 dB).' },
            volumeDb: { type: 'number', description: 'Ganancia en dB (alternativa a volume).' },
            pan: { type: 'number', minimum: -1, maximum: 1 },
            mute: { type: 'boolean' },
            solo: { type: 'boolean' },
            name: { type: 'string' },
            routeTo: {
              type: ['integer', 'null'],
              description: 'Pista destino del routing (null = ninguna).',
            },
          },
        },
      },
      required: ['trackIndex', 'patch'],
    },
  },
  {
    name: 'add_effect',
    description:
      'Inserta un efecto en un slot del mixer (slotIndex 0..9; con chain="input", en la ENTRADA 0..3, que ' +
      'se graba impresa en las tomas). kinds: ' +
      `${EFFECT_KINDS.join(', ')}. Parámetros por kind — ${effectParamsHelp}. ` +
      `mix = dry/wet 0..1. sidechainSource (solo ${EFFECT_KINDS.filter(hearsSidechain).join(', ')}) = índice de la pista que alimenta el detector.`,
    inputSchema: {
      type: 'object',
      properties: {
        trackIndex: { type: 'integer', minimum: 0, description: 'Pista de mixer.' },
        slotIndex: { type: 'integer', minimum: 0, maximum: 9, description: 'Slot 0..9 (entrada: 0..3).' },
        chain: chainSchema,
        midiSource: midiSourceSchema,
        kind: { type: 'string', enum: EFFECT_KINDS, description: 'Tipo de efecto.' },
        params: paramsObjectSchema(''),
        mix: { type: 'number', minimum: 0, maximum: 1, description: effectMixHelp },
        sidechainSource: {
          type: 'integer',
          minimum: 0,
          description: 'Pista de mixer que alimenta el detector (compressor, o pump con trigger=2).',
        },
      },
      required: ['trackIndex', 'slotIndex', 'kind'],
    },
  },
  {
    name: 'set_effect',
    description:
      'Ajusta un efecto ya insertado (de inserts o, con chain="input", de la entrada): parámetros (merge), ' +
      'enabled, mix y, en autotune y pump, midiSource. Un solo paso de undo. ' +
      `Parámetros por kind — ${effectParamsHelp}.`,
    inputSchema: {
      type: 'object',
      properties: {
        trackIndex: { type: 'integer', minimum: 0 },
        slotIndex: { type: 'integer', minimum: 0, maximum: 9 },
        chain: chainSchema,
        params: paramsObjectSchema(''),
        enabled: { type: 'boolean' },
        mix: { type: 'number', minimum: 0, maximum: 1 },
        midiSource: midiSourceSchema,
      },
      required: ['trackIndex', 'slotIndex'],
    },
  },
  {
    name: 'remove_effect',
    description: 'Quita el efecto de un slot del mixer (con chain="input", de la entrada).',
    inputSchema: {
      type: 'object',
      properties: {
        trackIndex: { type: 'integer', minimum: 0 },
        slotIndex: { type: 'integer', minimum: 0, maximum: 9 },
        chain: chainSchema,
      },
      required: ['trackIndex', 'slotIndex'],
    },
  },
  {
    name: 'move_effect',
    description:
      'Pasa un efecto de una pista entre inserts y ENTRADA, al primer hueco libre de la otra cadena, en un ' +
      'paso de undo. to="input" = grabar con él (la toma sale impresa, como se oye en el monitor: es lo que ' +
      'se hace con el autotune para grabar la voz ya afinada); to="insert" = devolverlo a la reproducción. ' +
      'slotIndex es el del efecto en su cadena de ORIGEN.',
    inputSchema: {
      type: 'object',
      properties: {
        trackIndex: { type: 'integer', minimum: 0 },
        slotIndex: { type: 'integer', minimum: 0, maximum: 9 },
        to: { type: 'string', enum: ['input', 'insert'] },
      },
      required: ['trackIndex', 'slotIndex', 'to'],
    },
  },
  {
    name: 'use_take',
    description:
      'En un clip de voz grabado con efectos de entrada (get_project lo marca como «toma impresa»), cambia ' +
      'qué toma suena: "raw" = la voz cruda del micro (si su pista no tiene ya un autotune en inserts, se le ' +
      'copia la cadena con la que se grabó, para que se siga oyendo igual pero editable); "printed" = la ' +
      'impresa, tal como se oyó al grabar (los inserts no se quitan solos). Un paso de undo.',
    inputSchema: {
      type: 'object',
      properties: {
        clipId: { type: 'string', description: 'Id del clip de audio (get_project lo lista).' },
        use: { type: 'string', enum: ['raw', 'printed'] },
      },
      required: ['clipId', 'use'],
    },
  },
  {
    name: 'set_automation',
    description:
      'Crea un clip de automatización en una pista de la playlist. `targetJson` es un ParamRef de ' +
      'core (objeto o string JSON): {"kind":"mixer","trackIndex":N,"param":"volume"|"pan"|"stereoWidth"} · ' +
      '{"kind":"channel","channelId":id,"param":clave} · {"kind":"channelMix","channelId":id,"param":"volume"|"pan"} · ' +
      '{"kind":"effect","trackIndex":N,"slotIndex":M,"param":clave} · {"kind":"transport","param":"tempo"}. ' +
      'Para ajustar el swing global usa set_swing; no admite curvas de automatización. ' +
      'points: time en beats relativos al clip (0..lengthBeats; fuera del clip es un error), value normalizado 0..1 (se desnormaliza al rango real ' +
      'del parámetro), tension -1..1 (curvatura hacia el siguiente punto; 0 = lineal).',
    inputSchema: {
      type: 'object',
      properties: {
        trackIndex: { type: 'integer', minimum: 0, description: 'Índice de pista de playlist.' },
        targetJson: {
          anyOf: [{ type: 'string' }, { type: 'object' }],
          description: 'ParamRef destino, como objeto o string JSON. Transporte: solo tempo; para swing global usa set_swing.',
        },
        startBeat: { type: 'number', minimum: 0, description: 'Inicio del clip en beats absolutos.' },
        lengthBeats: { type: 'number', exclusiveMinimum: 0, description: 'Longitud del clip en beats.' },
        points: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              time: { type: 'number', minimum: 0, description: 'Beats relativos al inicio del clip.' },
              value: { type: 'number', minimum: 0, maximum: 1, description: 'Valor normalizado 0..1.' },
              tension: { type: 'number', minimum: -1, maximum: 1, description: 'Curvatura (0 = lineal).' },
            },
            required: ['time', 'value'],
          },
        },
      },
      required: ['trackIndex', 'targetJson', 'startBeat', 'lengthBeats', 'points'],
    },
  },
  {
    name: 'render',
    description:
      'Renderiza el proyecto offline (motor real, determinista) y guarda un WAV 16-bit 44.1 kHz. ' +
      'mode="song" (por defecto, usa la playlist) o mode="pattern" (un patrón suelto, patternId ' +
      'opcional: por defecto el primero). `path` opcional: nombre o ruta sugerida del archivo. ' +
      'Devuelve la ruta final, duración, peak y LUFS integrado.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['song', 'pattern'], description: 'Qué renderizar (por defecto "song").' },
        patternId: { type: 'string', description: 'Id o nombre del patrón (solo mode="pattern").' },
        path: { type: 'string', description: 'Nombre o ruta sugerida para el WAV.' },
      },
    },
  },
  {
    name: 'analyze_mix',
    description:
      'Renderiza el proyecto en memoria y devuelve medidas reales de la mezcla: LUFS integrado ' +
      '(objetivo streaming: -14), peak dBFS, balance espectral por bandas (low <120 Hz, low-mid ' +
      '120-900, high-mid 900-6k, high >6k; en dB relativos al total) y correlación estéreo (-1..1; ' +
      '≈1 mono, <0 problemas de fase). Si la playlist está vacía analiza el primer patrón con notas.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'advise_mix',
    description:
      'Analiza la mezcla (mismo render y medidas que analyze_mix) y devuelve un DIAGNÓSTICO ' +
      'ACCIONABLE más una cadena de efectos concreta con valores reales. Dice qué banda sobra o ' +
      'falta (por la diferencia entre bandas, no por su valor absoluto), si hay problema de fase, y ' +
      'si el master pega o se queda corto para los -14 LUFS de streaming. Criterio de género: trap, ' +
      'boombap, reggaeton o generico. Con "auto" (por defecto) usa el del tema: el del último beat compuesto ' +
      'o el elegido en «Info del proyecto» (neo perreo = reggaeton; techno y rave aún no tienen perfil: genérico) y, si no hay, el tempo solo ' +
      'donde no es ambiguo (60-83 BPM); en 84-100 o 130-160 BPM usa el genérico y lo dice: pásale genre. ' +
      'La respuesta dice de dónde salió el criterio. Detecta sola la pista de voz, ' +
      'la del 808/sub y la del beat por su nombre; se pueden forzar con voiceTrack/lowTrack/beatTrack. ' +
      'Con apply=true aplica la cadena por el bus de comandos en UN solo paso de undo (inserta los ' +
      'efectos en slots libres, reajusta los que ya estén y mueve los faders propuestos); sin apply ' +
      'solo aconseja. La voz se trata para que mande por encima del beat y el grave se deja mono ' +
      'por debajo de 110 Hz.',
    inputSchema: {
      type: 'object',
      properties: {
        apply: {
          type: 'boolean',
          description: 'true = aplica la cadena propuesta (un paso de undo). Por defecto false.',
        },
        genre: {
          type: 'string',
          enum: ['trap', 'boombap', 'reggaeton', 'generico', 'auto'],
          description: 'Criterio de balance. "auto" (por defecto): el género del tema o, si no se sabe y el tempo no es ambiguo, el del tempo; si no, genérico.',
        },
        targetLufs: {
          type: 'number',
          minimum: -30,
          maximum: -6,
          description: 'LUFS objetivo (por defecto -14, streaming).',
        },
        voiceTrack: {
          type: 'integer',
          minimum: 1,
          description: 'Pista de mixer de la voz (si no, se busca por nombre).',
        },
        beatTrack: {
          type: 'integer',
          minimum: 1,
          description: 'Pista del beat/instrumental (para el sidechain de la voz).',
        },
        lowTrack: {
          type: 'integer',
          minimum: 1,
          description: 'Pista del 808/sub (si no, se busca por nombre).',
        },
      },
    },
  },
  {
    name: 'voice_over_beat',
    description:
      'La regla de la casa en un paso: la voz por encima del beat. En cada pista del beat pone un ' +
      'compresor con sidechain desde la pista de la voz (ratio 2, ataque 5 ms, release 150 ms: agacha ' +
      '2-3 dB mientras canta y nada en los huecos), un EQ que abre -2 dB en 2-4 kHz (donde se entiende ' +
      'la voz) y baja su fader 1,5 dB. Es lo mismo que el botón «Voz por encima del beat» del mixer. ' +
      'Detecta sola la voz (nombre «Voz», «Adlibs», «Coros», «Toma»…, un Orbit Tune o un canal Vox) y las ' +
      'pistas del beat (todo lo que suena por su insert y no es voz); se pueden forzar. Idempotente: una ' +
      'pista que ya se agacha con la voz no se toca otra vez. Un paso de undo.',
    inputSchema: {
      type: 'object',
      properties: {
        voiceTrack: { type: 'integer', minimum: 1, description: 'Pista de mixer de la voz (si no, se detecta).' },
        beatTracks: {
          type: 'array',
          items: { type: 'integer', minimum: 1 },
          maxItems: 16,
          description: 'Pistas de mixer del beat (si no, todas las que suenan y no son voz).',
        },
      },
    },
  },
  {
    name: 'list_library',
    description:
      'Lista los sonidos de la librería del browser: el pack de fábrica y los packs generados ' +
      '(sección "Packs generados"). Sin filtros los devuelve todos agrupados por pack. `busca` ' +
      'filtra por nombre, tags, categoría o pack (subcadena, sin acentos ni mayúsculas); `pack` ' +
      'se queda con uno solo; `categoria` con una categoría. Devuelve nombre, categoría, ' +
      'duración y, cuando aplica, BPM y nota raíz — que es lo que hace falta para decidir si un ' +
      'loop encaja con el tempo del proyecto. Los nombres que devuelve son los que acepta ' +
      '`load_sample`.',
    inputSchema: {
      type: 'object',
      properties: {
        busca: { type: 'string', description: 'Texto en nombre, tags, categoría o pack.' },
        pack: { type: 'string', description: 'Nombre o slug de un pack concreto.' },
        categoria: { type: 'string', description: 'Categoría del browser (drums, 808s, fx, melodic-loops…).' },
        limite: { type: 'integer', minimum: 1, description: 'Cuántos como mucho (por defecto 120).' },
      },
    },
  },
  {
    name: 'load_sample',
    description:
      'Mete sonidos de la librería en el proyecto como canales sampler, igual que arrastrarlos al ' +
      'channel rack: un canal por sonido, en UN solo paso de undo, con su multisample montado si ' +
      'lo trae. `sonidos` son nombres (exactos, o el único que coincida) o ids de `list_library`. ' +
      'Con `mixerTrack` los canales salen ya enrutados a esa pista. Devuelve el nombre y el id de ' +
      'cada canal creado, listos para `set_notes` y `set_steps`.',
    inputSchema: {
      type: 'object',
      properties: {
        sonidos: {
          type: 'array',
          minItems: 1,
          items: { type: 'string' },
          description: 'Nombres o ids de sonidos de la librería.',
        },
        mixerTrack: {
          type: 'integer',
          minimum: 0,
          description: 'Pista de mixer a la que van todos los canales creados.',
        },
      },
      required: ['sonidos'],
    },
  },
  {
    name: 'generate_pack',
    description:
      'Genera un pack de sonidos NUEVO por síntesis ("12 hats de drill") con el MISMO motor que ' +
      'suena en vivo y lo deja en la librería de la app (sección "Packs generados"), listo para ' +
      'arrastrar al rack o a la playlist. `family` manda (kicks, snares, claps, hats, openhats, ' +
      'percs, 808s, impacts, risers, downlifters), hay loops (melodic-loops, drum-loops, ' +
      'bass-loops) y está `beats`, que son TEMAS ENTEROS con estructura (intro, subida, drop, ' +
      'vuelta y cierre encadenados, con batería, 808 y melodía sonando a la vez). `style` le da el ' +
      'carácter (trap, drill, boombap, latin, house, techno, lofi; por defecto trap; también valen los ' +
      'géneros del compositor: reggaeton y neoperreo = latin, rave = techno). `count` 1..' +
      String(MAX_PACK_SOUNDS) +
      ' (por defecto 8): las variaciones recorren TODO el rango de la familia, de lo más oscuro a ' +
      'lo más brillante. OJO: `beats` tiene su propio tope de ' + String(MAX_STRUCTURED_BEATS) +
      ' (por defecto 2), porque cada uno dura entre medio minuto y minuto y medio (y generarlo lleva ' +
      'unos segundos por tema: si la llamada no responde a tiempo, repetirla IGUAL no duplica el pack, ' +
      'devuelve el mismo). `key` es la ' +
      'nota raíz de los 808s ("C", "F", "A#", "Bb"). `seed` cambia las variaciones sin cambiar nada más ' +
      '(mismo encargo + misma semilla = mismo pack, siempre). Con `addChannels` true, además mete ' +
      'cada sonido en un canal sampler del proyecto.',
    inputSchema: {
      type: 'object',
      properties: {
        family: {
          type: 'string',
          enum: [...PACK_FAMILIES],
          description: 'Qué familia de sonidos.',
        },
        style: {
          type: 'string',
          enum: [...PACK_STYLES, ...Object.keys(PACK_STYLE_ALIASES).filter((k) => /^[a-z]+$/.test(k))],
          description: 'Carácter del pack (por defecto "trap"). reggaeton/neoperreo = latin, rave = techno.',
        },
        count: {
          type: 'number',
          minimum: 1,
          maximum: MAX_PACK_SOUNDS,
          description: 'Cuántos sonidos (por defecto 8).',
        },
        name: { type: 'string', description: 'Nombre del pack (por defecto, familia + estilo).' },
        key: { type: 'string', description: 'Nota raíz de los 808s ("C", "D#", "F", "Bb"...; con sostenido o bemol).' },
        seed: { type: 'number', description: 'Semilla de las variaciones.' },
        addChannels: {
          type: 'boolean',
          description: 'Además de generarlo, mete cada sonido en un canal sampler.',
        },
      },
      required: ['family'],
    },
  },
  // ── Compositor de beats ─────────────────────────────────────────────────────
  {
    name: 'list_genres',
    description:
      'Lista los géneros del compositor (tempos, escalas, carácter), las partes que sabe generar, ' +
      'las escalas válidas, las formas de tema y los perfiles de estilo guardados. Llámala antes ' +
      'de compose_beat si no sabes qué pedir.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'compose_beat',
    description:
      'Compone un beat ENTERO con el compositor local de Orbit y lo monta en el proyecto con CADA ' +
      'PARTE POR SEPARADO: bombo, caja, hats, percusión, bajo/808, acordes, melodía y FX, cada uno ' +
      'en su canal (con su sonido e insertos), su pista de mixer, sus patrones (uno por tipo de ' +
      'sección) y su pista de playlist; más las secciones del arreglo y la cadena del master. Todo ' +
      'en UN paso de undo, detrás de lo que ya haya en la playlist. Es determinista: misma semilla ' +
      '+ mismos argumentos = mismo beat. Sin bpm, key o scale se usa lo que el tema ya tenga puesto; lo ' +
      'demás que no pases lo decide el género (o el perfil). ' +
      'Úsala para encargos concretos: "neo perreo en F# frigio a 98 con solo batería y bajo" es ' +
      'genre=neoperreo, key="F#", scale="Frigio", bpm=98, parts=["kick","snare","hats","perc","bass"]. ' +
      'Con dryRun describe el plan sin tocar el proyecto. Después, recompose_part cambia una parte.',
    inputSchema: {
      type: 'object',
      properties: {
        genre: { type: 'string', enum: [...COMPOSER_GENRES], description: 'Género (ver list_genres).' },
        variant: {
          type: 'string',
          maxLength: 40,
          description: 'Variante del género (ver list_genres): p. ej. trap "duro" o "crudo", reggaeton "moderno", neoperreo "oscuro". Sin ella, la de siempre.',
        },
        seed: { type: 'number', minimum: 0, description: 'Semilla (por defecto, al azar; se devuelve para repetir).' },
        bpm: { type: 'number', minimum: 40, maximum: 250, description: 'Tempo fijo (sin él, el del tema si alguien lo eligió; si no, el del género).' },
        key: { type: 'string', description: 'Tónica: "C", "F#", "Bb"… (sin ella, la del tema si la tiene; la puesta a mano no se cambia).' },
        scale: { type: 'string', description: `Escala: ${Object.keys(SCALES).join(', ')} (o "major"/"minor").` },
        shape: {
          description: '"song" (forma completa del género, por defecto), "loop" (un bucle) o 0..5: 0-2 de club (intro/subida/drop), 3-5 de canción de rap (versos de 16, hooks de 8; la 5 es larga, con breakdown).',
          oneOf: [{ type: 'string', enum: ['song', 'loop'] }, { type: 'integer', minimum: 0, maximum: 5 }],
        },
        loopBars: { type: 'integer', minimum: 1, maximum: 32, description: 'Compases del bucle (shape="loop"; por defecto 8).' },
        parts: {
          type: 'array',
          items: { type: 'string', enum: [...COMPOSER_ROLES] },
          description: 'Qué partes generar (por defecto todas).',
        },
        progression: {
          type: 'array',
          items: { type: 'integer', minimum: 0, maximum: 6 },
          maxItems: 16,
          description: 'Grados de la escala por compás (0 = tónica). P. ej. [0,5,3,4].',
        },
        profile: { type: 'string', description: 'Perfil de estilo (id o nombre) que empuja tempo, tonalidad, groove y sonido.' },
        influence: { type: 'number', minimum: 0, maximum: 1, description: 'Cuánto manda el perfil sobre el género (0.5).' },
        mood: { type: 'string', enum: [...COMPOSER_MOODS], description: 'Carácter: auto, oscuro, emotivo o energico.' },
        complexity: { type: 'number', minimum: 0, maximum: 1, description: 'Densidad de notas (0.5).' },
        soundVariation: {
          type: 'number',
          minimum: 0,
          maximum: 1,
          description: 'Cuánto se alejan los sonidos de sus presets: 0 = el preset tal cual, 1 = sonido nuevo (0.35).',
        },
        startBar: { type: 'number', minimum: 0, description: 'Compás de arranque (por defecto, al final de lo existente).' },
        setTempo: { type: 'boolean', description: 'Cambiar tempo y swing del proyecto a los del beat (por defecto true).' },
        dryRun: { type: 'boolean', description: 'Solo describir el plan, sin aplicarlo.' },
      },
      required: ['genre'],
    },
  },
  {
    name: 'recompose_part',
    description:
      'Vuelve a componer UNA parte del último beat de compose_beat (misma tonalidad, tempo, ' +
      'progresión y forma), sustituyendo sus notas en su sitio. Con newSound también le da otro ' +
      'sonido. Un paso de undo. Ejemplo: "otra melodía" = part="melody".',
    inputSchema: {
      type: 'object',
      properties: {
        part: { type: 'string', enum: [...COMPOSER_ROLES], description: 'Parte a recomponer.' },
        seed: { type: 'number', minimum: 0, description: 'Semilla nueva (por defecto, al azar).' },
        complexity: { type: 'number', minimum: 0, maximum: 1 },
        soundVariation: { type: 'number', minimum: 0, maximum: 1 },
        newSound: { type: 'boolean', description: 'Cambiar también el sonido (por defecto false).' },
      },
      required: ['part'],
    },
  },
  {
    name: 'list_style_profiles',
    description:
      'Perfiles de estilo guardados (lo que el compositor aprendió de los beats del usuario): por ' +
      'pista, tempo, tonalidad, swing, brillo, suciedad y a qué género suena.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'learn_style',
    description:
      'Entrena un perfil de estilo midiendo audios (samples del proyecto o sonidos de la librería, ' +
      'por id o nombre): tempo, tonalidad, groove por semicorchea en grave/medio/agudo, swing, ' +
      `brillo y suciedad. No guarda audio ni notas. De 1 a ${MAX_LEARN} audios; con \`profile\` ` +
      'amplía uno existente. Después: compose_beat profile="<nombre>".',
    inputSchema: {
      type: 'object',
      properties: {
        samples: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: MAX_LEARN },
        name: { type: 'string', description: 'Nombre del perfil nuevo (por defecto "Mi estilo").' },
        profile: { type: 'string', description: 'Perfil existente a ampliar (id o nombre).' },
      },
      required: ['samples'],
    },
  },
  {
    name: 'analyze_reference',
    description:
      'Mide una pista de referencia (sample del proyecto o de la librería) y cuenta su tempo, ' +
      'tonalidad, groove, swing, brillo y a qué género suena. No cambia nada.',
    inputSchema: {
      type: 'object',
      properties: { sample: { type: 'string', description: 'Id o nombre del sample.' } },
      required: ['sample'],
    },
  },
  {
    name: 'compose_from_reference',
    description:
      'Saca un beat NUEVO con la temática de una pista de referencia: la mide, elige el género que ' +
      'mejor le va (o el que pases) y compone con su tempo, tonalidad, groove y carácter de sonido ' +
      '(influencia 0.7 por defecto), sin copiar sus notas. Acepta los mismos ajustes que ' +
      'compose_beat. Monta el beat igual: partes separadas, un paso de undo.',
    inputSchema: {
      type: 'object',
      properties: {
        sample: { type: 'string', description: 'Id o nombre del sample de referencia.' },
        genre: { type: 'string', enum: [...COMPOSER_GENRES] },
        variant: { type: 'string', maxLength: 40, description: 'Variante del género (ver list_genres).' },
        seed: { type: 'number', minimum: 0 },
        bpm: { type: 'number', minimum: 40, maximum: 250 },
        key: { type: 'string' },
        scale: { type: 'string' },
        shape: { oneOf: [{ type: 'string', enum: ['song', 'loop'] }, { type: 'integer', minimum: 0, maximum: 5 }] },
        loopBars: { type: 'integer', minimum: 1, maximum: 32 },
        parts: { type: 'array', items: { type: 'string', enum: [...COMPOSER_ROLES] } },
        influence: { type: 'number', minimum: 0, maximum: 1 },
        mood: { type: 'string', enum: [...COMPOSER_MOODS], description: 'Carácter: auto, oscuro, emotivo o energico.' },
        complexity: { type: 'number', minimum: 0, maximum: 1 },
        soundVariation: { type: 'number', minimum: 0, maximum: 1 },
        startBar: { type: 'number', minimum: 0 },
        dryRun: { type: 'boolean' },
      },
      required: ['sample'],
    },
  },
  // ── Edición de notas, borrado y arreglo ─────────────────────────────────────
  {
    name: 'riff',
    description:
      'Genera un riff/melodía en la escala dentro de un patrón y canal (la "riff machine" del piano ' +
      'roll, Alt+G), determinista por semilla. Por defecto sustituye lo que había en ese canal.',
    inputSchema: {
      type: 'object',
      properties: {
        patternId: { type: 'string' },
        channelId: { type: 'string' },
        key: { type: 'string', description: 'Tónica ("A", "F#"…; por defecto C).' },
        scale: { type: 'string', description: 'Escala (por defecto "Menor natural").' },
        bars: { type: 'integer', minimum: 1, maximum: 64 },
        density: { type: 'number', minimum: 1, maximum: 32, description: 'Notas por compás (4).' },
        octave: { type: 'integer', minimum: 0, maximum: 9, description: 'Octava baja estilo FL (C5 = 60; por defecto 5).' },
        octaves: { type: 'integer', minimum: 1, maximum: 3 },
        character: { type: 'string', enum: ['sostenido', 'sincopado', 'puntillo'] },
        seed: { type: 'number', minimum: 0 },
        replace: { type: 'boolean', description: 'Sustituir las notas existentes (por defecto true).' },
      },
      required: ['patternId', 'channelId'],
    },
  },
  {
    name: 'transform_notes',
    description:
      'Transforma las notas de un canal en un patrón, en un paso de undo. op: humanize (amount = ' +
      'timing en beats, velocity), strum (amount = beats, direction up/down), arpeggiate (grid, mode, ' +
      'octaves), chop (grid), chordify (intervals en semitonos, o scale+key para acordes en escala), ' +
      'transpose (amount = semitonos, obligatorio), quantize (grid, amount = fuerza 0..1), velocity (amount = factor).',
    inputSchema: {
      type: 'object',
      properties: {
        patternId: { type: 'string' },
        channelId: { type: 'string' },
        op: { type: 'string', enum: ['humanize', 'strum', 'arpeggiate', 'chop', 'chordify', 'transpose', 'quantize', 'velocity'] },
        amount: { type: 'number' },
        velocity: { type: 'number', minimum: 0, maximum: 1 },
        grid: { type: 'number', minimum: 0.03125, maximum: 4, description: 'En beats (0.25 = semicorchea).' },
        mode: { type: 'string', enum: ['up', 'down', 'updown', 'downup', 'alternate', 'random', 'chord'] },
        octaves: { type: 'integer', minimum: 1, maximum: 4 },
        direction: { type: 'string', enum: ['up', 'down'] },
        intervals: { type: 'array', items: { type: 'integer', minimum: -24, maximum: 24 }, maxItems: 8 },
        scale: { type: 'string' },
        key: { type: 'string' },
        seed: { type: 'number', minimum: 0 },
      },
      required: ['patternId', 'channelId', 'op'],
    },
  },
  {
    name: 'delete_channel',
    description: 'Borra un canal del rack con todas sus notas (undo lo devuelve entero).',
    inputSchema: { type: 'object', properties: { channelId: { type: 'string' } }, required: ['channelId'] },
  },
  {
    name: 'delete_pattern',
    description: 'Borra un patrón y sus clips de la playlist (undo lo devuelve). No borra el último.',
    inputSchema: { type: 'object', properties: { patternId: { type: 'string' } }, required: ['patternId'] },
  },
  {
    name: 'sections',
    description:
      'Secciones del arreglo (intro, drop…) del arrangement activo: action=list las enumera, add ' +
      'añade una (name, startBar, bars, kind), remove quita una (sectionId o nombre; los clips se quedan).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add', 'remove'] },
        name: { type: 'string' },
        startBar: { type: 'number', minimum: 0 },
        bars: { type: 'number', exclusiveMinimum: 0 },
        kind: { type: 'string', enum: ['intro', 'build', 'drop', 'break', 'outro'] },
        sectionId: { type: 'string' },
      },
      required: ['action'],
    },
  },
  TUNE_TO_SONG_TOOL,
  {
    name: 'undo',
    description: 'Deshace el último cambio hecho por Claude (no toca los cambios del usuario).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'redo',
    description: 'Rehace el último cambio de Claude deshecho.',
    inputSchema: { type: 'object', properties: {} },
  },
];

/** Búsqueda rápida por nombre. */
export function findTool(name: string): ToolDef | undefined {
  return TOOLS.find((t) => t.name === name);
}
