/**
 * Un comando que llega TARDE: en el log va antes de otros que aquí ya están
 * aplicados. ¿Se puede aplicar ahora y que quede lo mismo?
 *
 * Qué campos escribe cada comando lo dice la tabla de core
 * (`core/src/command-writes.ts`); aquí solo se decide con ella. Lo que no esté en
 * la tabla no conmuta con nada: se re-deriva el proyecto, que siempre es
 * correcto, pero le cuesta su Deshacer a esa persona.
 */

import { commandWrites, withoutWrites, WriteIndex, type Command, type Project } from '@orbit/core';

export class LateCommands {
  /** Lo escrito por lo que va DETRÁS en el log y aquí ya está aplicado. */
  private readonly later = new WriteIndex();
  /** Lo que han quitado los que han ido llegando tarde: volver a ponerlo lo crearía. */
  private readonly dropped = new WriteIndex();

  constructor(private readonly project: Project) {}

  /** Apunta uno de los de detrás. false = no se sabe qué escribe: hay que re-derivar. */
  addLater(cmd: Command): boolean {
    const writes = commandWrites(this.project, cmd);
    if (writes === null) return false;
    this.later.add(writes);
    return true;
  }

  /**
   * Lo que hay que aplicar de `cmd`: entero, solo los campos que nadie ha
   * escrito después (la última del log gana en los demás), o `'covered'` si no
   * queda ninguno. null = hay que re-derivar.
   */
  fit(cmd: Command): Command | 'covered' | null {
    const writes = commandWrites(this.project, cmd);
    if (writes === null) return null;
    const covered = new Set<string>();
    let orderMatters = false;
    for (const { path, kind, movable, needs } of writes) {
      if (!movable || this.dropped.look(path) !== null) return null;
      if (needs !== undefined && this.later.look(needs) !== null) orderMatters = true;
      const after = this.later.look(path);
      if (after === null) continue;
      if (after !== 'set' || kind !== 'set') return null;
      covered.add(path);
    }
    this.dropped.add(writes.filter((w) => w.kind === 'drop'));
    if (writes.length > 0 && writes.every((w) => covered.has(w.path))) return 'covered';
    if (orderMatters) return null;
    return covered.size === 0 ? cmd : withoutWrites(this.project, cmd, covered);
  }
}
