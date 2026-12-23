/** Lo que se le dice a quien hizo un cambio que la sala no pudo aplicar (`onLost` en `@orbit/collab`). */

import { describeCommand, tr, type Command } from '@orbit/core';

export function lostNotice(commands: readonly Command[]): string {
  const names = [...new Set(commands.map((cmd) => (cmd.type === 'batch' && cmd.label) || describeCommand(cmd)))];
  if (names.length === 1) {
    return tr(
      `«${names[0]}» no se ha quedado: otra persona de la sala borró antes algo de lo que tocaba. Vuelve a hacerlo si aún hace falta.`,
      `“${names[0]}” didn’t stick: someone in the room had already deleted something it used. Do it again if you still need it.`,
    );
  }
  const some = names.slice(0, 3).map((name) => tr(`«${name}»`, `“${name}”`)).join(', ') + (names.length > 3 ? '…' : '');
  return tr(
    `${names.length} cambios tuyos no se han quedado (${some}): otra persona de la sala borró antes algo de lo que tocaban. Vuelve a hacerlos si aún hacen falta.`,
    `${names.length} of your changes didn’t stick (${some}): someone in the room had already deleted something they used. Do them again if you still need them.`,
  );
}
