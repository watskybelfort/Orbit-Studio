/**
 * La cadena vocal del Mixer, por estilo y con vista previa.
 *
 * Antes era un botón que metía cinco efectos sin decir cuáles ni por qué, sin
 * afinación y sin distinguir el trap del reggaetón (queja de la auditoría).
 * Ahora la cadena es un PLAN que se enseña antes de insertar —qué efecto, en
 * qué slot, con qué ajuste y para qué— y empieza por Orbit Autotune a la
 * tonalidad del proyecto, con el PRESET de cada estilo (`AUTOTUNE_PRESETS` de
 * core: los mismos que ofrece el panel del Autotune, sin valores duplicados):
 *
 * - **Trap**: «Trap duro» (salto instantáneo, sin vibrato), presencia
 *   arriba, compresión firme, delay 1/4 corto y reverb pequeña.
 * - **Reggaetón**: «Reggaetón» (rápido pero no robótico), brillo y aire,
 *   delay 1/8 con puntillo y una reverb algo más grande.
 * - **Boom bap**: «Boom bap suave» (lento y parcial): la voz suena a voz;
 *   cuerpo en los medios, saturación más presente y casi sin cola.
 *
 * **Imprimir el autotune al grabar** (v3.20, docs/AUTOTUNE.md §3.4): con la
 * opción puesta, el Autotune va a la cadena de ENTRADA de la pista en vez de
 * al slot 1 de inserts. Se oye al cantar y queda grabado en la toma (con la
 * cruda guardada aparte); entra en modo Directo, el de poca latencia para
 * cantar escuchándose.
 *
 * Módulo PURO: el componente pinta el plan y despacha `vocalChainCommand`
 * (un batch, un paso de undo).
 */

import {
  AUTOTUNE_SCALES,
  EFFECT_LABELS,
  EFFECT_PARAMS,
  INPUT_SLOTS,
  KEY_ROOT_NAMES,
  applyAutotunePreset,
  autotuneKeyParams,
  defaultEffectParams,
  findAutotunePreset,
  firstFreeSlot,
  freshEffectParams,
  scaleLabel,
  type ChainRef,
  type Command,
  type EffectKind,
  type EffectSlot,
  type MixerTrack,
  tr,
  type Project,
} from '@orbit/core';

export type VocalStyle = 'trap' | 'reggaeton' | 'boombap';

export const VOCAL_STYLES: readonly { id: VocalStyle; label: string }[] = [
  { id: 'trap', label: 'Trap' },
  { id: 'reggaeton', label: tr('Reggaetón', 'Reggaeton') },
  { id: 'boombap', label: 'Boom bap' },
];

/** El preset del Autotune de cada estilo (ids de `AUTOTUNE_PRESETS`). */
export const VOCAL_STYLE_PRESET: Readonly<Record<VocalStyle, string>> = {
  trap: 'trap-duro',
  reggaeton: 'reggaeton',
  boombap: 'boom-bap-suave',
};

/** ¿Tiene el Autotune el modo Formantes/Directo? (`mode`: 0 Formantes, 1 Directo). */
export function autotuneHasMode(): boolean {
  return EFFECT_PARAMS.autotune.some((spec) => spec.key === 'mode');
}

/** Valor de `mode` para cantar escuchándose: Directo (poca latencia). */
export const AUTOTUNE_MODE_LIVE = 1;

/**
 * Las perillas de un Autotune nuevo: tonalidad del tema, el preset pedido y,
 * con `live`, modo Directo (si el efecto tiene el parámetro): es el que se
 * pone en la ENTRADA para grabar oyéndose, donde la latencia del modo Formantes
 * se notaría en el monitor.
 */
export function autotuneParams(
  project: Pick<Project, 'key'>,
  presetId: string,
  opts: { live?: boolean } = {},
): Record<string, number> {
  const params = applyAutotunePreset(insertEffectParams('autotune', project), presetId);
  if (opts.live && autotuneHasMode()) params['mode'] = AUTOTUNE_MODE_LIVE;
  return params;
}

export interface VocalChainItem {
  kind: EffectKind;
  /** Nombre del efecto, como en el menú de inserts. */
  label: string;
  /** Qué hace, en una frase (la vista previa). */
  why: string;
  params: Record<string, number>;
  mix: number;
}

export interface VocalChainPlan {
  style: VocalStyle;
  items: VocalChainItem[];
  /**
   * La tonalidad a la que afina el Autotune, en texto («La menor natural»).
   * Sin tonalidad del tema, «la tonalidad del tema»: la vista previa ofrece
   * leerla del beat en vez de afirmar una que nadie eligió.
   */
  keyLabel: string;
  /** true si la tonalidad sale del proyecto; false si todavía no hay ninguna. */
  keyFromProject: boolean;
}

/** Lo que se dice cuando el tema aún no tiene tonalidad. */
export const UNKNOWN_KEY_LABEL = tr('la tonalidad del tema', 'the song key');

/**
 * Tónica y escala del Autotune a partir de la tonalidad del proyecto.
 *
 * Sin tonalidad, las perillas quedan en las de fábrica (La menor natural) —el
 * efecto necesita un número—, pero el TEXTO no lo afirma: dice «la tonalidad
 * del tema». En cuanto se lee del beat (`setProjectKey`), ese Autotune la sigue
 * solo: `autotuneFollowsKey` lo reconoce como seguidor de la de fábrica.
 */
export function autotuneKeyOf(project: Pick<Project, 'key'>): { root: number; scale: number; label: string; fromProject: boolean } {
  // La traducción vive en core (`autotuneKeyParams`): es la misma que usa
  // `setProjectKey` para llevar los Autotune del mixer a la tonalidad nueva.
  const { root, scale } = autotuneKeyParams(project.key);
  const fromProject = !!project.key;
  const label = fromProject ? `${KEY_ROOT_NAMES[root]} ${scaleLabel(AUTOTUNE_SCALES[scale]!).toLowerCase()}` : UNKNOWN_KEY_LABEL;
  return { root, scale, label, fromProject };
}

/**
 * Perillas de un efecto recién insertado a mano (menú «+» del Mixer y del
 * Editor de canal): las de fábrica, salvo el Autotune, que entra ya en la
 * tonalidad del tema —la misma que le daría la Cadena vocal—, no en La menor.
 */
export function insertEffectParams(
  kind: EffectKind,
  project: Pick<Project, 'key'>,
  chain: ChainRef['chain'] = 'insert',
): Record<string, number> {
  const params = freshEffectParams(kind, chain);
  if (kind !== 'autotune') return params;
  const { root, scale } = autotuneKeyParams(project.key);
  return { ...params, root, scale };
}

function item(kind: EffectKind, why: string, overrides: Record<string, number>, mix = 1): VocalChainItem {
  return { kind, label: EFFECT_LABELS[kind], why, params: { ...defaultEffectParams(kind), ...overrides }, mix };
}

/**
 * El brillo del EQ y el compresor suben las eses unos 3 dB: esto las deja como en la toma (medido, a menos de 0,2 dB).
 * El boom bap no brilla y ya quedan donde estaban: no lo lleva.
 */
const DEESS = tr('Baja las eses que suben el EQ y el compresor', 'Turns down the esses that the EQ and compressor bring up');

/** El plan de un estilo para el proyecto dado. */
export function vocalChainPlan(style: VocalStyle, project: Pick<Project, 'key'>): VocalChainPlan {
  const key = autotuneKeyOf(project);
  // El Autotune sale del preset del estilo (core), encima de la tonalidad del
  // tema: los valores viven en UN sitio, el mismo que el panel del Autotune.
  const tune = (why: string): VocalChainItem => {
    const presetId = VOCAL_STYLE_PRESET[style];
    const label = findAutotunePreset(presetId)?.label ?? presetId;
    return {
      kind: 'autotune',
      label: EFFECT_LABELS.autotune,
      why: `${label}: ${why}`,
      params: autotuneParams(project, presetId),
      mix: 1,
    };
  };
  let items: VocalChainItem[];
  switch (style) {
    case 'trap':
      items = [
        tune(tr(`afinación dura a ${key.label}, el salto de nota a nota del trap`, `hard tuning to ${key.label}, the note-to-note jump of trap`)),
        item('eq', tr('Limpia graves bajo 100 Hz, quita caja en 250 Hz y da presencia en 3 kHz', 'Cleans lows below 100 Hz, removes boxiness at 250 Hz and adds presence at 3 kHz'), {
          hpFreq: 100, lowGain: -2.5, lowFreq: 250, midGain: 3, midFreq: 3200, midQ: 0.9, highGain: 2.5, highFreq: 11000,
        }),
        item('compressor', tr('Compresión firme (4:1): la voz siempre delante', 'Firm compression (4:1): the vocal always up front'), {
          threshold: -20, ratio: 4, attack: 0.005, release: 0.1, knee: 6, makeup: 5,
        }),
        item('deesser', DEESS, { cut: 6 }),
        item('delay', tr('Delay a 1/4, corto y filtrado, para rellenar entre frases', '1/4 delay, short and filtered, to fill between phrases'), {
          time: 5, feedback: 0.25, pingpong: 1, filter: 3200,
        }, 0.14),
        item('reverb', tr('Reverb pequeña: espacio sin alejar la voz', 'Small reverb: space without pushing the vocal back'), { size: 0.45, damp: 0.55, width: 1, predelay: 0.025 }, 0.12),
      ];
      break;
    case 'reggaeton':
      items = [
        tune(tr(`afinación rápida a ${key.label}, sin sonar robótica`, `fast tuning to ${key.label}, without sounding robotic`)),
        item('eq', tr('Graves fuera bajo 110 Hz, brillo en 4 kHz y aire arriba', 'Lows out below 110 Hz, brightness at 4 kHz and air on top'), {
          hpFreq: 110, lowGain: -2, lowFreq: 300, midGain: 2.5, midFreq: 4000, midQ: 0.8, highGain: 3.5, highFreq: 12000,
        }),
        item('compressor', tr('Compresión media (3:1), ataque rápido', 'Medium compression (3:1), fast attack'), {
          threshold: -18, ratio: 3, attack: 0.004, release: 0.12, knee: 6, makeup: 4,
        }),
        item('deesser', DEESS, { cut: 7 }),
        item('delay', tr('Delay a 1/8 con puntillo, el rebote del perreo', 'Dotted 1/8 delay, the perreo bounce'), {
          time: 4, feedback: 0.3, pingpong: 1, filter: 4000,
        }, 0.16),
        item('reverb', tr('Reverb media y brillante', 'Medium, bright reverb'), { size: 0.6, damp: 0.4, width: 1, predelay: 0.03 }, 0.18),
      ];
      break;
    case 'boombap':
      items = [
        tune(tr(`afinación suave y parcial a ${key.label}, la voz sigue sonando a voz`, `soft, partial tuning to ${key.label}, the vocal still sounds like a voice`)),
        item('eq', tr('Cuerpo en los medios y sin exceso de brillo', 'Body in the mids without too much brightness'), {
          hpFreq: 80, lowGain: 1, lowFreq: 200, midGain: 2, midFreq: 1800, midQ: 1, highGain: 0.5, highFreq: 9000,
        }),
        item('compressor', tr('Compresión con pegada (4:1), ataque algo más lento', 'Punchy compression (4:1), slightly slower attack'), {
          threshold: -19, ratio: 4, attack: 0.012, release: 0.15, knee: 4, makeup: 4,
        }),
        item('distortion', tr('Saturación suave: el grano de una cadena analógica', 'Gentle saturation: the grain of an analog chain'), {
          drive: 0.25, tone: 4500, mode: 0, output: 1,
        }, 0.3),
        item('reverb', tr('Casi sin cola: la voz seca, delante del loop', 'Almost no tail: a dry vocal, in front of the loop'), { size: 0.35, damp: 0.6, width: 0.8, predelay: 0.015 }, 0.08),
      ];
      break;
  }
  return { style, items, keyLabel: key.label, keyFromProject: key.fromProject };
}

/** Slots libres de la pista, en orden. */
export function freeSlots(track: Pick<MixerTrack, 'slots'>): number[] {
  const out: number[] = [];
  track.slots.forEach((slot, i) => {
    if (!slot) out.push(i);
  });
  return out;
}

export interface VocalChainOptions {
  /**
   * «Imprimir el autotune al grabar»: el Autotune va a la cadena de ENTRADA
   * (en modo Directo) en vez de a inserts. Si la entrada está llena, se
   * queda en inserts como siempre.
   */
  print?: boolean;
}

/** ¿Va el Autotune a la entrada? Pide la opción y un hueco libre en la entrada. */
export function vocalChainPrints(
  plan: VocalChainPlan,
  track: Pick<MixerTrack, 'inputSlots'>,
  opts: VocalChainOptions = {},
): boolean {
  return !!opts.print && plan.items.some((it) => it.kind === 'autotune') &&
    firstFreeSlot(track.inputSlots, INPUT_SLOTS) >= 0;
}

/** Inserts libres que necesita la cadena (uno menos si el Autotune va a la entrada). */
export function vocalChainInsertsNeeded(
  plan: VocalChainPlan,
  track: Pick<MixerTrack, 'inputSlots'>,
  opts: VocalChainOptions = {},
): number {
  return plan.items.length - (vocalChainPrints(plan, track, opts) ? 1 : 0);
}

/**
 * La cadena como UN comando (un paso de undo), en los primeros slots libres y
 * en el orden del plan. `null` si no caben. Con `print`, el Autotune va al
 * primer hueco de la entrada y el resto a inserts.
 */
export function vocalChainCommand(
  plan: VocalChainPlan,
  track: Pick<MixerTrack, 'slots' | 'name' | 'inputSlots'>,
  trackIndex: number,
  newId: () => string,
  opts: VocalChainOptions = {},
): Command | null {
  const free = freeSlots(track);
  const prints = vocalChainPrints(plan, track, opts);
  if (free.length < vocalChainInsertsNeeded(plan, track, opts)) return null;
  const style = VOCAL_STYLES.find((s) => s.id === plan.style)?.label ?? plan.style;
  const label = tr(
    `Cadena vocal ${style} en «${track.name}»${prints ? ' (Orbit Tune impreso)' : ''}`,
    `${style} vocal chain on “${track.name}”${prints ? ' (printed Orbit Tune)' : ''}`,
  );
  const commands: Command[] = [];
  let next = 0;
  for (const it of plan.items) {
    const params = { ...it.params };
    if (prints && it.kind === 'autotune') {
      if (autotuneHasMode()) params['mode'] = AUTOTUNE_MODE_LIVE;
      const slot: EffectSlot = { id: newId(), kind: it.kind, enabled: true, mix: it.mix, params };
      commands.push({ type: 'setInputEffect', trackIndex, slotIndex: firstFreeSlot(track.inputSlots, INPUT_SLOTS), slot });
      continue;
    }
    const slot: EffectSlot = { id: newId(), kind: it.kind, enabled: true, mix: it.mix, params };
    commands.push({ type: 'setEffect', trackIndex, slotIndex: free[next++]!, slot });
  }
  return { type: 'batch', label, commands };
}
