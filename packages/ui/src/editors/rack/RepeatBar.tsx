import { beatsInBar, tr, type Id } from '@orbit/core';
import { store } from '../../state/app';
import { useProjectParts } from '../../state/project-parts';
import { canRepeatBar, repeatBarCommand } from './repeat-bar';

/**
 * «Repetir» el compás 1: el botón de la barra o la fila del menú del patrón. Aparte
 * del rack porque lee las notas y el compás del tema, y el rack no se repinta con ellos.
 */
export function RepeatBar({ patternId, onDone }: { patternId: Id; /** En el menú: lo cierra. */ onDone?: () => void }) {
  const project = useProjectParts('Repetir el compás 1', ['song', 'patterns:shape', `pattern:${patternId}`]);
  const pattern = project.patterns[patternId];
  const bar = beatsInBar(project.timeSig);
  if (!pattern || pattern.length <= bar) return null;
  const label = tr('Repetir el compás 1', 'Repeat bar 1');
  const ready = canRepeatBar(pattern, bar);
  const run = () => {
    const command = repeatBarCommand(pattern, bar, label);
    if (command) store.dispatch(command, { label });
    onDone?.();
  };
  return (
    <button
      className={onDone ? 'menu-item' : 'rack-len wide'}
      onClick={run}
      disabled={!ready}
      title={
        ready
          ? tr('Copia el compás 1 en los demás compases del patrón, en vez de lo que haya', 'Copies bar 1 into the pattern’s other bars, replacing what is there')
          : tr('El compás 1 está vacío', 'Bar 1 is empty')
      }
    >
      {onDone ? label : tr('Repetir', 'Repeat')}
    </button>
  );
}
