import { describe, expect, it } from 'vitest';
import type { HistoryItem } from '@orbit/core';
import { changeIcon, groupByTime, tidyCount, whenGroup } from '../src/editors/history/history-rows';

const MIN = 60_000;
const NOW = 100 * 3_600_000;

describe('las filas del Historial', () => {
  it('el rato, a saltos', () => {
    expect([0, 1, 4, 9, 25, 40].map((m) => whenGroup(NOW - m * MIN, NOW))).toEqual(['Ahora', 'Ahora', 'Hace 5 min', 'Hace 10 min', 'Hace 30 min', 'Hace 45 min']);
    expect(whenGroup(NOW - 58 * MIN, NOW)).toBe('Hace 1 h');
    expect(whenGroup(NOW - 170 * MIN, NOW)).toBe('Hace 3 h');
  });

  it('agrupa sin cambiar el orden, aunque la hora salte', () => {
    const at = (id: string, min: number): HistoryItem => ({ id, label: id, origin: 'local', at: NOW - min * MIN, done: true, type: 'setTempo' });
    const groups = groupByTime([at('a', 9), at('b', 0), at('c', 9), at('d', 0), at('e', 1)], NOW);
    expect(groups.map((g) => g.items.map((i) => i.id).join(''))).toEqual(['a', 'b', 'c', 'de']);
  });

  it('las cuentas, sin paréntesis', () => {
    expect(tidyCount('1 clip(s)')).toBe('1 clip');
    expect(tidyCount('Borrar 3 nota(s)')).toBe('Borrar 3 notas');
    expect(tidyCount('Editar 2 sección(es)')).toBe('Editar 2 secciones');
    expect(tidyCount('EQ en Bombo')).toBe('EQ en Bombo');
  });

  it('cada clase de cambio, su dibujo', () => {
    expect(changeIcon('addNotes')).toBe('notes');
    expect(changeIcon('patchClips')).toBe('clip');
    expect(changeIcon('addClips', 'Volumen de Bajo, automatizado')).toBe('automation');
    expect(changeIcon('setChannelEffectParam')).toBe('effect');
    expect(changeIcon('patchMixerTrack')).toBe('mixer');
    expect(changeIcon('patchPlaylistTrack')).toBe('track');
    expect(changeIcon('setMeta')).toBe('project');
    expect(changeIcon('batch', 'Componer beat')).toBe('several');
  });
});
