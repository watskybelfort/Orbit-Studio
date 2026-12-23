import { describe, expect, it } from 'vitest';
import { createEmptyProject, type Channel, type Pattern, type Project } from '@orbit/core';
import { liveColumns, loopProgress } from '../src/editors/live/live-grid';

function song(scenes: [name: string, channels: string[], start?: number][]): Project {
  const project = createEmptyProject();
  const base = Object.values(project.channels)[0];
  const names = ['Bombo', 'Caja', 'Bajo'];
  const channels = Object.fromEntries(names.map((name) => [name, { ...base, id: name, name } as Channel]));
  const patterns = Object.fromEntries(
    scenes.map(([name, on], i) => [
      `p${i}`,
      { id: `p${i}`, name, color: '', length: 4, notes: Object.fromEntries(on.map((c) => [c, [{}]])) } as unknown as Pattern,
    ]),
  );
  const clips = Object.fromEntries(
    scenes.flatMap(([, , start], i) => (start === undefined ? [] : [[`c${i}`, { id: `c${i}`, kind: 'pattern', patternId: `p${i}`, start }]])),
  );
  return { ...project, channels, channelOrder: names, patterns, patternOrder: Object.keys(patterns), clips } as unknown as Project;
}

const table = (project: Project) =>
  liveColumns(project)?.map((c) => [c.channel?.name ?? null, ...c.cells.map((cell) => cell?.label ?? '')]);

describe('la rejilla de Live', () => {
  it('una columna por canal y una fila por parte, en el orden de la canción', () => {
    expect(
      table(
        song([
          ['Bombo · Hook', ['Bombo'], 32],
          ['Bombo · Verso', ['Bombo'], 64],
          ['Caja · Intro', ['Caja'], 0],
          ['Caja · Hook', ['Caja'], 32],
        ]),
      ),
    ).toEqual([
      ['Bombo', '', 'Hook', 'Verso'],
      ['Caja', 'Intro', 'Hook', ''],
    ]);
  });

  it('dos escenas con el mismo nombre se distinguen, y van seguidas', () => {
    expect(
      table(
        song([
          ['Bombo · Verso', ['Bombo'], 0],
          ['Bombo · Verso', ['Bombo'], 64],
          ['Bombo · Final', ['Bombo'], 32],
          ['Caja · Verso', ['Caja'], 0],
        ]),
      ),
    ).toEqual([
      ['Bombo', 'Verso', 'Verso 2', 'Final'],
      ['Caja', 'Verso', '', ''],
    ]);
  });

  it('las que tocan varios canales van en su columna, con el nombre entero', () => {
    expect(table(song([['Todo junto', ['Bombo', 'Caja']], ['Bombo solo', ['Bombo']], ['Caja sola', ['Caja']]]))).toEqual([
      [null, 'Todo junto'],
      ['Bombo', 'Bombo solo'],
      ['Caja', 'Caja sola'],
    ]);
  });

  it('ninguna escena se pierde', () => {
    const project = song([['A', ['Bombo']], ['A', ['Bombo']], ['Vacía', []], ['Caja · B', []], ['C', ['Caja', 'Bajo']], ['D', ['Bajo']]]);
    const shown = liveColumns(project)!.flatMap((c) => c.cells.flatMap((cell) => (cell ? [cell.pattern.id] : [])));
    expect(shown.sort()).toEqual([...project.patternOrder].sort());
  });

  it('si cada escena lo toca todo, no hay columnas', () => {
    expect(liveColumns(song([['Patrón 1', ['Bombo', 'Caja']], ['Patrón 2', ['Bombo', 'Caja']]]))).toBeNull();
  });
});

describe('el avance del bucle', () => {
  it('va de 0 a 1 y vuelve a empezar', () => {
    expect(loopProgress(2, 8)).toBe(0.25);
    expect(loopProgress(10, 8)).toBe(0.25);
    expect(loopProgress(8, 8)).toBe(0);
    expect(loopProgress(3, 0)).toBe(0);
  });
});
