/**
 * Qué campos escribe cada comando de «poner un valor». La única tabla del repo.
 *
 * La lee la sala (`collab/src/command-log.ts`): con dos personas editando a la
 * vez los comandos se cruzan en la red, y al cliente le llega uno que en el log
 * va ANTES de otro que él ya aplicó. La salida general es re-derivar el proyecto
 * entero desde el snapshot, y eso le cuesta su Deshacer… por cada comando
 * cruzado. Pero dos perillas DISTINTAS dan lo mismo en los dos órdenes, y de la
 * misma gana la última del log.
 *
 * **Dar de alta un comando nuevo.** Si solo pone valores en campos que ya
 * existen, una línea en `collect` y ya conmuta y se agrupa. Si crea, borra o
 * reordena, no va aquí: su sitio en el orden importa.
 */

import type { Command } from './commands';
import { TEMPO_MAX, TEMPO_MIN } from './model/paramref';
import type { Project } from './model/types';
import { esUnset } from './model/unset';

/** Un campo del proyecto que un comando escribe. */
export interface FieldWrite {
  /** Camino desde la raíz. Dos escrituras chocan si uno es el otro o su principio. */
  path: string;
  /**
   * `set` deja un valor que no depende del anterior, así que otra escritura
   * posterior lo tapa entero. `drop` quita el campo. `edit` cambia lo que haya
   * (las notas de un patrón): nada la tapa.
   */
  kind: 'set' | 'drop' | 'edit';
  /**
   * ¿Da igual CUÁNDO se aplique, mientras nadie más toque ese campo? No si lo
   * crea —el objeto quedaría con las claves en otro orden que en los demás
   * clientes— ni si puede fallar según lo que haya en el proyecto.
   */
  movable: boolean;
}

/** Entre los tramos de un camino. Un id que lo lleve dentro se escapa: no puede hacerse pasar por otro. */
const SEP = '\u0000';

function at(...keys: (string | number)[]): string {
  return keys.map((key) => (String(key).includes(SEP) ? JSON.stringify(key) : String(key))).join(SEP);
}

/** Anota en `out` lo que escribe `cmd`. Devuelve false si no es un comando de poner valores. */
function collect(project: Project, cmd: Command, out: FieldWrite[]): boolean {
  const field = (path: string, owner: object | null | undefined, key: string, value: unknown, fixed = false): true => {
    out.push({
      path: `${path}${SEP}${at(key)}`,
      kind: value === undefined || esUnset(value) ? 'drop' : 'set',
      movable: !fixed && owner != null && Object.hasOwn(owner, key),
    });
    return true;
  };
  /** Un parche: cada clave es un campo. `fixed`, las que pueden fallar según el proyecto. */
  const patch = (path: string, owner: object | null | undefined, values: object, fixed: readonly string[] = []): true => {
    for (const [key, value] of Object.entries(values)) field(path, owner, key, value, fixed.includes(key));
    return true;
  };
  const param = (path: string, params: object | undefined, c: { key: string; value: number; dropKey?: boolean }): true =>
    field(`${path}${SEP}params`, params, c.key, c.dropKey ? undefined : c.value);

  switch (cmd.type) {
    case 'setTempo':
      return field('', project, 'tempo', cmd.tempo, !(cmd.tempo >= TEMPO_MIN && cmd.tempo <= TEMPO_MAX));
    case 'setSwing':
      return field('', project, 'swing', cmd.swing, !(cmd.swing >= 0 && cmd.swing <= 1));

    case 'patchChannel':
      return patch(at('channels', cmd.channelId), project.channels[cmd.channelId], cmd.patch, ['fx']);
    case 'setChannelParam':
      return param(at('channels', cmd.channelId), project.channels[cmd.channelId]?.params, cmd);
    case 'patchChannelEffect':
      return patch(at('channels', cmd.channelId, 'fx', cmd.slotIndex), project.channels[cmd.channelId]?.fx?.[cmd.slotIndex], cmd.patch);
    case 'setChannelEffectParam':
      return param(at('channels', cmd.channelId, 'fx', cmd.slotIndex), project.channels[cmd.channelId]?.fx?.[cmd.slotIndex]?.params, cmd);

    case 'addNotes':
    case 'removeNotes':
    case 'patchNotes': {
      const notes = project.patterns[cmd.patternId]?.notes;
      out.push({
        path: at('patterns', cmd.patternId, 'notes', cmd.channelId),
        kind: 'edit',
        movable: notes !== undefined && Object.hasOwn(notes, cmd.channelId),
      });
      return true;
    }
    case 'patchClips':
      for (const { id, ...values } of cmd.patches) patch(at('clips', id), project.clips[id], values);
      return true;

    case 'patchMixerTrack':
      return patch(at('mixer', cmd.trackIndex), project.mixer[cmd.trackIndex], cmd.patch, ['routeTo']);
    case 'patchEffect':
      return patch(at('mixer', cmd.trackIndex, 'slots', cmd.slotIndex), project.mixer[cmd.trackIndex]?.slots[cmd.slotIndex], cmd.patch);
    case 'setEffectParam':
      return param(at('mixer', cmd.trackIndex, 'slots', cmd.slotIndex), project.mixer[cmd.trackIndex]?.slots[cmd.slotIndex]?.params, cmd);
    case 'patchInputEffect':
      return patch(at('mixer', cmd.trackIndex, 'inputSlots', cmd.slotIndex), project.mixer[cmd.trackIndex]?.inputSlots?.[cmd.slotIndex], cmd.patch);
    case 'setInputEffectParam':
      return param(at('mixer', cmd.trackIndex, 'inputSlots', cmd.slotIndex), project.mixer[cmd.trackIndex]?.inputSlots?.[cmd.slotIndex]?.params, cmd);

    case 'patchSend':
    case 'setSend': {
      const path = at('mixer', cmd.trackIndex, 'sends', cmd.target);
      const send = project.mixer[cmd.trackIndex]?.sends.find((s) => s.target === cmd.target);
      if (cmd.type === 'patchSend') return patch(path, send, cmd.patch);
      if (cmd.level !== null && !cmd.send) return field(path, send, 'level', cmd.level);
      // Quitarlo o reponerlo entero cambia por dónde va la señal: decide qué rutas valen después.
      out.push({ path, kind: cmd.send ? 'set' : 'drop', movable: false });
      return true;
    }

    // Un lote escribe lo que escriban todos sus hijos… si se sabe de todos.
    case 'batch':
      return cmd.commands.every((sub) => collect(project, sub, out));

    default:
      return false;
  }
}

/** Lo que escribe `cmd`, o null si no se sabe (y entonces no conmuta con nada). */
export function commandWrites(project: Project, cmd: Command): FieldWrite[] | null {
  const out: FieldWrite[] = [];
  return collect(project, cmd, out) ? out : null;
}

/** ¿`b` pone exactamente los mismos campos que `a`, y por tanto lo tapa entero? */
export function sameWrites(a: readonly FieldWrite[], b: readonly FieldWrite[]): boolean {
  return a.length === b.length && a.every((w, i) => w.kind === 'set' && b[i]!.kind === 'set' && w.path === b[i]!.path);
}

/**
 * `cmd` sin los campos de `gone`, o null si no queda nada. Es lo que hay que
 * aplicar de un comando que llega tarde cuando parte de lo suyo ya la tapó algo
 * posterior.
 */
export function withoutWrites(project: Project, cmd: Command, gone: ReadonlySet<string>): Command | null {
  if (cmd.type === 'batch') {
    const commands = cmd.commands.flatMap((sub) => withoutWrites(project, sub, gone) ?? []);
    return commands.length === 0 ? null : { ...cmd, commands };
  }
  const writes = commandWrites(project, cmd) ?? [];
  const keep = writes.map((w) => !gone.has(w.path));
  if (!keep.includes(false)) return cmd;
  if (!keep.includes(true)) return null;
  // Más de un campo solo lo escriben los parches, y en el orden de sus claves.
  let i = 0;
  const thin = (values: object): object => Object.fromEntries(Object.entries(values).filter(() => keep[i++]));
  if ('patches' in cmd) {
    const patches = cmd.patches.map(({ id, ...values }) => ({ id, ...thin(values) }));
    return { ...cmd, patches: patches.filter((p) => Object.keys(p).length > 1) } as Command;
  }
  return { ...cmd, patch: thin((cmd as { patch: object }).patch) } as Command;
}

/** Lo que ya se escribió, para preguntar por un campo: ¿alguien tocó ese, o lo que lo contiene? */
export class WriteIndex {
  private readonly last = new Map<string, FieldWrite['kind'] | 'inside'>();

  add(writes: readonly FieldWrite[]): void {
    for (const { path, kind } of writes) {
      this.last.set(path, kind);
      for (let cut = path.lastIndexOf(SEP); cut > 0; cut = path.lastIndexOf(SEP, cut - 1)) {
        const up = path.slice(0, cut);
        if (!this.last.has(up)) this.last.set(up, 'inside');
      }
    }
  }

  /**
   * Qué le hizo el último que lo tocó, a ese campo o a algo que lo contiene.
   * `inside` = solo se tocó algo de dentro. null = nadie.
   */
  look(path: string): FieldWrite['kind'] | 'inside' | null {
    const own = this.last.get(path) ?? null;
    if (own !== null && own !== 'inside') return own;
    for (let cut = path.lastIndexOf(SEP); cut > 0; cut = path.lastIndexOf(SEP, cut - 1)) {
      const up = this.last.get(path.slice(0, cut));
      if (up !== undefined && up !== 'inside') return up;
    }
    return own;
  }
}
