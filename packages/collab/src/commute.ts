/**
 * Un comando que llega TARDE: en el log va antes de otros que aquí ya están
 * aplicados. ¿Se puede aplicar ahora y que quede lo mismo?
 *
 * Qué campos escribe cada comando lo dice la tabla de core
 * (`core/src/command-writes.ts`); aquí solo se decide con ella. Lo que no esté en
 * la tabla no conmuta con nada: se re-deriva el proyecto, que siempre es
 * correcto, pero le cuesta su Deshacer a esa persona.
 */

import { commandWrites, withMacroKnobs, withoutWrites, WriteIndex, type Command, type Project } from '@orbit/core';

export class LateCommands {
  /** Lo escrito por lo que va DETRÁS en el log y aquí ya está aplicado. */
  private readonly later = new WriteIndex();
  /** Con lo que contaban para valer lo que valieron: si uno que llega tarde lo cambia, ya no se sabe. */
  private readonly needed = new WriteIndex();
  /** Lo que han quitado los que han ido llegando tarde: volver a ponerlo lo crearía. */
  private readonly dropped = new WriteIndex();

  constructor(private readonly project: Project) {}

  /**
   * Apunta uno de los de detrás, con lo que echó en falta al aplicarse
   * (`missedPlaces`). false = no se sabe qué escribe: hay que re-derivar.
   */
  addLater(cmd: Command, missed: readonly string[] = []): boolean {
    const writes = commandWrites(this.project, withMacroKnobs(this.project, cmd));
    if (writes === null) return false;
    this.later.add(writes);
    this.needed.addPlaces([...missed, ...writes.flatMap(({ needs }) => needs ?? [])]);
    return true;
  }

  /**
   * Lo que hay que aplicar de `cmd`: entero, solo los campos que nadie ha
   * escrito después (la última del log gana en los demás), o `'covered'` si no
   * queda ninguno. null = hay que re-derivar.
   */
  fit(given: Command): Command | 'covered' | null {
    // Una macro de una v3.24 mueve también sus perillas: cuentan.
    const cmd = withMacroKnobs(this.project, given);
    const writes = commandWrites(this.project, cmd);
    if (writes === null) return null;
    const covered = new Set<string>();
    let orderMatters = false;
    for (const { path, kind, movable, needs } of writes) {
      const after = this.later.look(path);
      if (kind === 'none') {
        // Ese efecto ya no está en su cadena: da igual… salvo que uno de los de detrás
        // se lo llevara a otra, porque entonces este giro iba dentro.
        if (after === null || after === 'drop' || after === 'set') continue;
        return null;
      }
      if (!movable || this.needed.look(path) !== null || this.dropped.look(path) !== null) return null;
      if (needs !== undefined && this.later.look(needs) !== null) orderMatters = true;
      if (after === null) continue;
      // Lo que se quita se va con lo que le hayan cambiado por dentro.
      if (kind === 'drop' && after === 'inside') continue;
      if (after !== 'set' || kind !== 'set') return null;
      covered.add(path);
    }
    this.dropped.add(writes.filter((w) => w.kind === 'drop'));
    if (writes.length > 0 && writes.every((w) => covered.has(w.path))) return 'covered';
    if (orderMatters) return null;
    return covered.size === 0 ? cmd : withoutWrites(this.project, cmd, covered);
  }
}
