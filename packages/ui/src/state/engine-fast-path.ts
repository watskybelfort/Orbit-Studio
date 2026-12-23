/**
 * Camino LIGERO del store al motor: ¿este cambio se puede llevar al kernel con
 * un mensaje directo, sin recompilar el proyecto entero?
 *
 * Por qué existe: cada cambio del store manda un snapshot completo al kernel
 * (`app.ts`, con debounce de 40 ms y tope de 120 ms). Para una perilla de efecto
 * eso es recompilar TODO el proyecto 8-25 veces por segundo mientras se
 * arrastra, y el barrido se oye a saltos de hasta 120 ms. El kernel ya sabe
 * aplicar una perilla suelta (`effectParam`, `effectState` y sus gemelos de
 * entrada y de canal): aquí se decide cuándo es seguro usarlos.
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
 * 3. El comando es una perilla pura: `setEffectParam` y `patchEffect` solo con
 *    `enabled`/`mix`, sus iguales de los efectos de un canal, y
 *    `setInputEffectParam` o `patchInputEffect` solo con `enabled`/`mix`/`params`.
 *    Ni `dropKey` (el inverso que borra una clave), ni `sidechainSource` o
 *    `midiSource` (hay que resolverlos al compilar). Un `batch` vale si TODO lo
 *    que lleva valdría suelto: es la «Fuerza» del Autotune, que mueve varias
 *    perillas en un gesto, o un preajuste, que pone todas y la mezcla.
 * 4. Un insert o un efecto de canal con un LFO encima va por snapshot: el LFO
 *    oscila alrededor del valor del proyecto (`baseNorm`), que se calcula AL
 *    COMPILAR.
 * 5. Faders y panoramas (v3.23): `patchMixerTrack` solo con
 *    `volume`/`pan`/`stereoWidth`/`eqLow`/`eqMid`/`eqHigh` → `mixerParam`, y
 *    `patchChannel` solo con `volume`/`pan` → `channelMix` (con el `audible`
 *    resuelto igual que al compilar: solo/mute del canal y de su carpeta). El
 *    fader del Mixer llegaba al motor por snapshot, con 40–120 ms de retardo y
 *    a escalones mientras se arrastraba. Lo mismo que con los inserts: un LFO
 *    sobre ese parámetro, snapshot. Nombre, color, mute, solo, rutas o el
 *    canal de mixer de un canal cambian la disposición: snapshot.
 *
 * 6. Las perillas de un instrumento (v4): `setChannelParam` → `channelParam`, y
 *    la nota que ya suena la obedece (`Voice.setLive`). Una macro de Prisma
 *    mueve varias a la vez desde su valor guardado: snapshot. Con un LFO encima,
 *    snapshot, como las demás.
 *
 * Los valores se leen del proyecto YA aplicado, no del comando: es la verdad
 * que el siguiente snapshot va a mandar. Por eso undo y redo valen igual —el
 * store emite el inverso, que es otro `setEffectParam` con el valor resultante—.
 *
 * Módulo puro: sin DOM, sin motor, sin React. Lo prueba
 * `test/engine-fast-path.test.ts`.
 */

import { anyChannelSoloOn, channelAudible, CHANNEL_SWING, isSlotCommand, liveRef, slotOfCommand, type Command, type EffectSlot, type ParamRef, type Project } from '@orbit/core';
import type { ToKernel } from '@orbit/engine';

/** Los mensajes que admite el camino ligero. */
export type FastPathMessage = Extract<
  ToKernel,
  {
    type:
      | 'effectParam'
      | 'effectState'
      | 'channelEffectParam'
      | 'channelEffectState'
      | 'inputEffectParam'
      | 'inputEffectState'
      | 'inputEffectParams'
      | 'mixerParam'
      | 'channelMix'
      | 'channelParam';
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
export function fastPathMessages(given: Command, project: Project): FastPathMessage[] | null {
  let cmd = given;
  if (isSlotCommand(cmd)) {
    // En el hueco en el que el efecto está ahora: el que trae el comando puede ser
    // de antes de que alguien lo moviera.
    const place = slotOfCommand(project, cmd);
    if (!place) return null;
    cmd = { ...cmd, slotIndex: place.slotIndex };
  }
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
    case 'setChannelParam': {
      // El swing mueve las notas: eso lo hace el compilador.
      if (cmd.dropKey || cmd.key === CHANNEL_SWING) return null;
      const channel = project.channels[cmd.channelId];
      const channelIndex = project.channelOrder.indexOf(cmd.channelId);
      const value = channel?.params[cmd.key];
      if (!channel || channelIndex < 0 || typeof value !== 'number' || !Number.isFinite(value)) return null;
      // Una macro de Prisma: el motor guarda aparte su valor en reposo, y ese lo pone el compilador.
      if (channel.kind === 'prisma' && cmd.key.startsWith('macro')) return null;
      if (hasLfoOn(project, (t) => t.kind === 'channel' && t.channelId === cmd.channelId && t.param === cmd.key)) return null;
      return [{ type: 'channelParam', channelIndex, key: cmd.key, value }];
    }
    case 'setChannelEffectParam': {
      if (cmd.dropKey) return null;
      const at = channelEffect(project, cmd.channelId, cmd.slotIndex);
      const value = at?.slot.params[cmd.key];
      if (!at || typeof value !== 'number' || !Number.isFinite(value)) return null;
      return [
        { type: 'channelEffectParam', channelIndex: at.channelIndex, slotIndex: cmd.slotIndex, key: cmd.key, value },
      ];
    }
    case 'patchChannelEffect': {
      if (!onlyKeys(cmd.patch, STATE_KEYS)) return null;
      const at = channelEffect(project, cmd.channelId, cmd.slotIndex);
      if (!at || !validState(at.slot.enabled, at.slot.mix)) return null;
      return [
        {
          type: 'channelEffectState',
          channelIndex: at.channelIndex,
          slotIndex: cmd.slotIndex,
          enabled: at.slot.enabled,
          mix: at.slot.mix,
        },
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

/**
 * ¿Algún LFO encendido apunta a un destino que cumpla `match`? Los de un efecto,
 * con el hueco en el que está ahora: el que guardan puede ser viejo.
 */
function hasLfoOn(project: Project, match: (target: ParamRef) => boolean): boolean {
  for (const lfo of Object.values(project.lfos ?? {})) {
    const target = lfo?.enabled ? liveRef(lfo.target, project) : null;
    if (target && match(target)) return true;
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
  return hasLfoOn(project, (t) => t.kind === 'effect' && t.trackIndex === trackIndex && t.slotIndex === slotIndex);
}

/**
 * Un efecto propio de un canal, con el índice por el que el kernel conoce al
 * canal (su posición en `channelOrder`, la del compilador). Null si no existe o
 * si un LFO encendido lo mueve.
 */
function channelEffect(
  project: Project,
  channelId: string,
  slotIndex: number,
): { slot: EffectSlot; channelIndex: number } | null {
  const channelIndex = project.channelOrder.indexOf(channelId);
  const slot = project.channels[channelId]?.fx?.[slotIndex];
  if (channelIndex < 0 || !slot) return null;
  if (hasLfoOn(project, (t) => t.kind === 'channelFx' && t.channelId === channelId && t.slotIndex === slotIndex)) return null;
  return { slot, channelIndex };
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
