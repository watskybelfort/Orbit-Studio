/**
 * Camino LIGERO del store al motor: ¿este cambio se puede llevar al kernel con
 * un mensaje directo, sin recompilar el proyecto entero?
 *
 * Por qué existe: cada cambio del store manda un snapshot completo al kernel
 * (`app.ts`, con debounce de 40 ms y tope de 120 ms). Para una perilla de efecto
 * eso es recompilar TODO el proyecto 8-25 veces por segundo mientras se
 * arrastra, y el barrido se oye a saltos de hasta 120 ms. El kernel ya sabe
 * aplicar una perilla suelta (`effectParam`, `effectState` y sus gemelos de
 * entrada): aquí se decide cuándo es seguro usarlos.
 *
 * La regla es «en cualquier duda, snapshot». El camino ligero solo vale si se
 * cumple TODO esto:
 *
 * 1. Se sabe exactamente qué comando produjo ESTE cambio (el último comando
 *    emitido lleva la misma `version` que el aviso) y no ha pasado nada
 *    después. Un aviso sin comando (cargar un archivo, unirse a una sala,
 *    podar ramas) o dos cambios en el mismo tick van por snapshot.
 * 2. No hay un snapshot pendiente ni el motor está congelado: el mensaje
 *    ligero indexa por pista y hueco contra lo que el kernel TIENE puesto, y si
 *    hay una recompilación en cola la disposición puede no ser la misma.
 * 3. El comando es una perilla pura: `setEffectParam`, `patchEffect` solo con
 *    `enabled`/`mix`, `setInputEffectParam` o `patchInputEffect` solo con
 *    `enabled`/`mix`/`params`. Ni `dropKey` (el inverso que borra una clave),
 *    ni `sidechainSource`/`midiSource` (hay que resolverlos al compilar). Un
 *    `batch` solo vale si TODO lo que lleva son `setEffectParam` /
 *    `setInputEffectParam` que valdrían sueltos: es la «Fuerza» del Autotune,
 *    que mueve varias perillas en un gesto.
 * 4. Un insert con un LFO encima va por snapshot: el LFO oscila alrededor del
 *    valor del proyecto (`baseNorm`), que se calcula AL COMPILAR.
 * 5. Faders y panoramas (v3.23): `patchMixerTrack` solo con
 *    `volume`/`pan`/`stereoWidth`/`eqLow`/`eqMid`/`eqHigh` → `mixerParam`, y
 *    `patchChannel` solo con `volume`/`pan` → `channelMix` (con el `audible`
 *    resuelto igual que al compilar: solo/mute del canal y de su carpeta). El
 *    fader del Mixer llegaba al motor por snapshot, con 40–120 ms de retardo y
 *    a escalones mientras se arrastraba. Lo mismo que con los inserts: un LFO
 *    sobre ese parámetro, snapshot. Nombre, color, mute, solo, rutas o el
 *    canal de mixer de un canal cambian la disposición: snapshot.
 *
 * Los valores se leen del proyecto YA aplicado, no del comando: es la verdad
 * que el siguiente snapshot va a mandar. Por eso undo y redo valen igual —el
 * store emite el inverso, que es otro `setEffectParam` con el valor resultante—.
 *
 * Módulo puro: sin DOM, sin motor, sin React. Lo prueba
 * `test/engine-fast-path.test.ts`.
 */

import { anyChannelSoloOn, channelAudible, type Command, type Project } from '@orbit/core';
import type { ToKernel } from '@orbit/engine';

/** Los mensajes que admite el camino ligero. */
export type FastPathMessage = Extract<
  ToKernel,
  {
    type:
      | 'effectParam'
      | 'effectState'
      | 'inputEffectParam'
      | 'inputEffectState'
      | 'inputEffectParams'
      | 'mixerParam'
      | 'channelMix';
  }
>;

/** Lo que `mixerParam` sabe llevar (y lo que el compilador copia tal cual, `eq*` con `?? 0`). */
const MIXER_KEYS = ['volume', 'pan', 'stereoWidth', 'eqLow', 'eqMid', 'eqHigh'] as const;
type MixerKey = (typeof MIXER_KEYS)[number];
const MIXER_KEY_SET: ReadonlySet<string> = new Set(MIXER_KEYS);
const CHANNEL_MIX_KEYS: ReadonlySet<string> = new Set(['volume', 'pan']);

/**
 * Los mensajes del camino ligero para `cmd`, leyendo el resultado en `project`
 * (ya aplicado), o `null` si el cambio necesita un snapshot.
 */
export function fastPathMessages(cmd: Command, project: Project): FastPathMessage[] | null {
  switch (cmd.type) {
    case 'setEffectParam': {
      if (cmd.dropKey) return null;
      const slot = project.mixer[cmd.trackIndex]?.slots[cmd.slotIndex];
      if (!slot || hasLfoOnInsert(project, cmd.trackIndex, cmd.slotIndex)) return null;
      const value = slot.params[cmd.key];
      if (typeof value !== 'number' || !Number.isFinite(value)) return null;
      return [{ type: 'effectParam', trackIndex: cmd.trackIndex, slotIndex: cmd.slotIndex, key: cmd.key, value }];
    }
    case 'patchEffect': {
      if (!onlyKeys(cmd.patch, STATE_KEYS)) return null;
      const slot = project.mixer[cmd.trackIndex]?.slots[cmd.slotIndex];
      if (!slot || hasLfoOnInsert(project, cmd.trackIndex, cmd.slotIndex)) return null;
      if (!validState(slot.enabled, slot.mix)) return null;
      return [
        { type: 'effectState', trackIndex: cmd.trackIndex, slotIndex: cmd.slotIndex, enabled: slot.enabled, mix: slot.mix },
      ];
    }
    case 'setInputEffectParam': {
      if (cmd.dropKey) return null;
      const slot = project.mixer[cmd.trackIndex]?.inputSlots?.[cmd.slotIndex];
      if (!slot) return null;
      const value = slot.params[cmd.key];
      if (typeof value !== 'number' || !Number.isFinite(value)) return null;
      return [
        { type: 'inputEffectParam', trackIndex: cmd.trackIndex, slotIndex: cmd.slotIndex, key: cmd.key, value },
      ];
    }
    case 'patchInputEffect': {
      if (!onlyKeys(cmd.patch, INPUT_PATCH_KEYS)) return null;
      const slot = project.mixer[cmd.trackIndex]?.inputSlots?.[cmd.slotIndex];
      if (!slot) return null;
      const out: FastPathMessage[] = [];
      if ('params' in cmd.patch) {
        // `params` se reemplaza ENTERO: viaja entero, copiado (el modelo sigue
        // cambiando y el mensaje no puede compartir su objeto).
        const params: Record<string, number> = {};
        for (const [k, v] of Object.entries(slot.params)) {
          if (typeof v !== 'number' || !Number.isFinite(v)) return null;
          params[k] = v;
        }
        out.push({ type: 'inputEffectParams', trackIndex: cmd.trackIndex, slotIndex: cmd.slotIndex, params });
      }
      if ('enabled' in cmd.patch || 'mix' in cmd.patch) {
        if (!validState(slot.enabled, slot.mix)) return null;
        out.push({
          type: 'inputEffectState',
          trackIndex: cmd.trackIndex,
          slotIndex: cmd.slotIndex,
          enabled: slot.enabled,
          mix: slot.mix,
        });
      }
      return out.length > 0 ? out : null;
    }
    case 'patchMixerTrack': {
      if (!onlyKeys(cmd.patch, MIXER_KEY_SET)) return null;
      const track = project.mixer[cmd.trackIndex];
      if (!track) return null;
      const out: FastPathMessage[] = [];
      for (const key of Object.keys(cmd.patch) as MixerKey[]) {
        if (hasLfoOn(project, (t) => t.kind === 'mixer' && t.trackIndex === cmd.trackIndex && t.param === key)) return null;
        const raw = key === 'eqLow' || key === 'eqMid' || key === 'eqHigh' ? (track[key] ?? 0) : track[key];
        if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
        out.push({ type: 'mixerParam', trackIndex: cmd.trackIndex, key, value: raw });
      }
      return out.length > 0 ? out : null;
    }
    case 'patchChannel': {
      if (!onlyKeys(cmd.patch, CHANNEL_MIX_KEYS)) return null;
      const channel = project.channels[cmd.channelId];
      // El kernel indexa los canales por su posición en `channelOrder` (la
      // misma que usa el compilador).
      const channelIndex = project.channelOrder.indexOf(cmd.channelId);
      if (!channel || channelIndex < 0) return null;
      if (
        hasLfoOn(
          project,
          (t) => t.kind === 'channelMix' && t.channelId === cmd.channelId && (t.param === 'volume' || t.param === 'pan'),
        )
      ) {
        return null;
      }
      if (!Number.isFinite(channel.volume) || !Number.isFinite(channel.pan)) return null;
      return [
        {
          type: 'channelMix',
          channelIndex,
          volume: channel.volume,
          pan: channel.pan,
          audible: channelAudible(project, channel, anyChannelSoloOn(project)),
        },
      ];
    }
    case 'batch': {
      const out: FastPathMessage[] = [];
      for (const inner of cmd.commands) {
        if (inner.type !== 'setEffectParam' && inner.type !== 'setInputEffectParam') return null;
        const messages = fastPathMessages(inner, project);
        if (!messages) return null;
        out.push(...messages);
      }
      return out.length > 0 ? out : null;
    }
    default:
      return null;
  }
}

/** ¿Algún LFO encendido apunta a un destino que cumpla `match`? */
function hasLfoOn(project: Project, match: (target: NonNullable<Project['lfos']>[string]['target']) => boolean): boolean {
  for (const lfo of Object.values(project.lfos ?? {})) {
    if (lfo && lfo.enabled && match(lfo.target)) return true;
  }
  return false;
}

const STATE_KEYS: ReadonlySet<string> = new Set(['enabled', 'mix']);
const INPUT_PATCH_KEYS: ReadonlySet<string> = new Set(['enabled', 'mix', 'params']);

function onlyKeys(patch: object, allowed: ReadonlySet<string>): boolean {
  const keys = Object.keys(patch);
  return keys.length > 0 && keys.every((k) => allowed.has(k));
}

function validState(enabled: unknown, mix: unknown): boolean {
  return typeof enabled === 'boolean' && typeof mix === 'number' && Number.isFinite(mix);
}

/** ¿Algún LFO encendido apunta a este insert (a cualquiera de sus params o a su mix)? */
function hasLfoOnInsert(project: Project, trackIndex: number, slotIndex: number): boolean {
  for (const lfo of Object.values(project.lfos ?? {})) {
    if (!lfo || !lfo.enabled) continue;
    const t = lfo.target;
    if (t.kind === 'effect' && t.trackIndex === trackIndex && t.slotIndex === slotIndex) return true;
  }
  return false;
}

/** Lo que `app.ts` sabe en el momento de decidir. */
export interface SyncContext {
  /** `store.version` del aviso que se está decidiendo. */
  version: number;
  /**
   * `store.version` AHORA. Si no coincide con `version`, después de este aviso
   * pasó algo más (otro comando, un proyecto nuevo) y el resultado que se leería
   * de `project` ya no es el de este cambio: snapshot.
   */
  currentVersion: number;
  /** El último comando que emitió el store y la versión en que lo hizo (null = ninguno). */
  lastCommand: { cmd: Command; version: number } | null;
  project: Project;
  /** El kernel ya recibió algún snapshot (si no, no tiene nada que ajustar). */
  syncedOnce: boolean;
  /** Hay un snapshot en cola: la disposición del kernel puede ir por detrás. */
  snapshotPending: boolean;
  /** El motor está congelado (no recibe cambios nuevos). */
  frozen: boolean;
}

export type SyncDecision = { kind: 'fast'; messages: FastPathMessage[] } | { kind: 'snapshot' };

/** ¿Camino ligero o snapshot para este aviso del store? */
export function decideSync(ctx: SyncContext): SyncDecision {
  if (!ctx.syncedOnce || ctx.snapshotPending || ctx.frozen) return { kind: 'snapshot' };
  if (ctx.currentVersion !== ctx.version) return { kind: 'snapshot' };
  const last = ctx.lastCommand;
  if (!last || last.version !== ctx.version) return { kind: 'snapshot' };
  const messages = fastPathMessages(last.cmd, ctx.project);
  return messages ? { kind: 'fast', messages } : { kind: 'snapshot' };
}
