/**
 * La cadena vocal del Mixer, por estilo y con vista previa.
 *
 * Antes era un botón que metía cinco efectos sin decir cuáles ni por qué, sin
 * afinación y sin distinguir el trap del reggaetón (queja de la auditoría).
 * Ahora la cadena es un PLAN que se enseña antes de insertar —qué efecto, en
 * qué slot, con qué ajuste y para qué— y empieza por Orbit Autotune a la
 * tonalidad del proyecto, con la velocidad de cada estilo:
 *
 * - **Trap**: afinación dura (0 ms, el salto de nota a nota), presencia
 *   arriba, compresión firme, delay 1/4 corto y reverb pequeña.
 * - **Reggaetón**: afinación rápida pero no robótica (15 ms), brillo y aire,
 *   delay 1/8 con puntillo y una reverb algo más grande.
 * - **Boom bap**: afinación suave y parcial (60 ms, 60 %): la voz suena a voz;
 *   cuerpo en los medios, saturación más presente y casi sin cola.
 *
 * Módulo PURO: el componente pinta el plan y despacha `vocalChainCommand`
 * (un batch, un paso de undo).
 */

import {
  AUTOTUNE_SCALES,
  EFFECT_LABELS,
  KEY_ROOT_NAMES,
  autotuneKeyParams,
  defaultEffectParams,
  type Command,
  type EffectKind,
  type EffectSlot,
  type MixerTrack,
  type Project,
} from '@orbit/core';

export type VocalStyle = 'trap' | 'reggaeton' | 'boombap';

export const VOCAL_STYLES: readonly { id: VocalStyle; label: string }[] = [
  { id: 'trap', label: 'Trap' },
  { id: 'reggaeton', label: 'Reggaetón' },
  { id: 'boombap', label: 'Boom bap' },
];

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
export const UNKNOWN_KEY_LABEL = 'la tonalidad del tema';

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
  const label = fromProject ? `${KEY_ROOT_NAMES[root]} ${AUTOTUNE_SCALES[scale]!.toLowerCase()}` : UNKNOWN_KEY_LABEL;
  return { root, scale, label, fromProject };
}

/**
 * Perillas de un efecto recién insertado a mano (menú «+» del Mixer y del
 * Editor de canal): las de fábrica, salvo el Autotune, que entra ya en la
 * tonalidad del tema —la misma que le daría la Cadena vocal—, no en La menor.
 */
export function insertEffectParams(kind: EffectKind, project: Pick<Project, 'key'>): Record<string, number> {
  const params = defaultEffectParams(kind);
  if (kind !== 'autotune') return params;
  const { root, scale } = autotuneKeyParams(project.key);
  return { ...params, root, scale };
}

function item(kind: EffectKind, why: string, overrides: Record<string, number>, mix = 1): VocalChainItem {
  return { kind, label: EFFECT_LABELS[kind], why, params: { ...defaultEffectParams(kind), ...overrides }, mix };
}

/** El plan de un estilo para el proyecto dado. */
export function vocalChainPlan(style: VocalStyle, project: Pick<Project, 'key'>): VocalChainPlan {
  const key = autotuneKeyOf(project);
  const tune = (speed: number, amount: number, why: string) =>
    item('autotune', why, { root: key.root, scale: key.scale, speed, amount });
  let items: VocalChainItem[];
  switch (style) {
    case 'trap':
      items = [
        tune(0, 1, `Afinación dura a ${key.label}: el salto de nota a nota del trap`),
        item('eq', 'Limpia graves bajo 100 Hz, quita caja en 250 Hz y da presencia en 3 kHz', {
          hpFreq: 100, lowGain: -2.5, lowFreq: 250, midGain: 3, midFreq: 3200, midQ: 0.9, highGain: 2.5, highFreq: 11000,
        }),
        item('compressor', 'Compresión firme (4:1): la voz siempre delante', {
          threshold: -20, ratio: 4, attack: 0.005, release: 0.1, knee: 6, makeup: 5,
        }),
        item('delay', 'Delay a 1/4, corto y filtrado, para rellenar entre frases', {
          time: 5, feedback: 0.25, pingpong: 1, filter: 3200,
        }, 0.14),
        item('reverb', 'Reverb pequeña: espacio sin alejar la voz', { size: 0.45, damp: 0.55, width: 1, predelay: 0.025 }, 0.12),
      ];
      break;
    case 'reggaeton':
      items = [
        tune(15, 1, `Afinación rápida a ${key.label}, sin sonar robótica`),
        item('eq', 'Graves fuera bajo 110 Hz, brillo en 4 kHz y aire arriba', {
          hpFreq: 110, lowGain: -2, lowFreq: 300, midGain: 2.5, midFreq: 4000, midQ: 0.8, highGain: 3.5, highFreq: 12000,
        }),
        item('compressor', 'Compresión media (3:1), ataque rápido', {
          threshold: -18, ratio: 3, attack: 0.004, release: 0.12, knee: 6, makeup: 4,
        }),
        item('delay', 'Delay a 1/8 con puntillo, el rebote del perreo', {
          time: 4, feedback: 0.3, pingpong: 1, filter: 4000,
        }, 0.16),
        item('reverb', 'Reverb media y brillante', { size: 0.6, damp: 0.4, width: 1, predelay: 0.03 }, 0.18),
      ];
      break;
    case 'boombap':
      items = [
        tune(60, 0.6, `Afinación suave y parcial a ${key.label}: la voz sigue sonando a voz`),
        item('eq', 'Cuerpo en los medios y sin exceso de brillo', {
          hpFreq: 80, lowGain: 1, lowFreq: 200, midGain: 2, midFreq: 1800, midQ: 1, highGain: 0.5, highFreq: 9000,
        }),
        item('compressor', 'Compresión con pegada (4:1), ataque algo más lento', {
          threshold: -19, ratio: 4, attack: 0.012, release: 0.15, knee: 4, makeup: 4,
        }),
        item('distortion', 'Saturación suave: el grano de una cadena analógica', {
          drive: 0.25, tone: 4500, mode: 0, output: 1,
        }, 0.3),
        item('reverb', 'Casi sin cola: la voz seca, delante del loop', { size: 0.35, damp: 0.6, width: 0.8, predelay: 0.015 }, 0.08),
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

/**
 * La cadena como UN comando (un paso de undo), en los primeros slots libres y
 * en el orden del plan. `null` si no caben.
 */
export function vocalChainCommand(
  plan: VocalChainPlan,
  track: Pick<MixerTrack, 'slots' | 'name'>,
  trackIndex: number,
  newId: () => string,
): Command | null {
  const free = freeSlots(track);
  if (free.length < plan.items.length) return null;
  const style = VOCAL_STYLES.find((s) => s.id === plan.style)?.label ?? plan.style;
  const label = `Cadena vocal ${style} en «${track.name}»`;
  return {
    type: 'batch',
    label,
    commands: plan.items.map((it, i): Command => {
      const slot: EffectSlot = { id: newId(), kind: it.kind, enabled: true, mix: it.mix, params: { ...it.params } };
      return { type: 'setEffect', trackIndex, slotIndex: free[i]!, slot };
    }),
  };
}
