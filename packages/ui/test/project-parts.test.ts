/** Una pantalla que lee algo que no pidió se queda vieja sin fallar: en desarrollo, avisa (REN-02). */
import { describe, expect, it, vi } from 'vitest';
import { createEmptyProject } from '@orbit/core';
import { covers, watched } from '../src/state/project-parts';
import { readSource } from './read-source';

describe('leer sin pedir', () => {
  it('avisa una vez, con la pantalla y el campo, y da el valor igual', () => {
    const project = createEmptyProject();
    const warn = vi.fn();
    const view = watched(project, ['clips'], 'Prueba', warn);
    expect(view.clips).toBe(project.clips);
    expect(warn).not.toHaveBeenCalled();
    expect(view.tempo).toBe(project.tempo);
    expect(view.tempo).toBe(project.tempo);
    expect(warn.mock.calls).toEqual([[expect.stringContaining('Prueba lee project.tempo')]]);
  });

  it('se puede clonar y repartir, como el proyecto de verdad', () => {
    const project = createEmptyProject();
    const view = watched(project, ['song'], 'Clonar', () => {});
    expect(structuredClone(view)).toEqual(project);
    expect({ ...view }).toEqual(project);
  });

  it('una parte de un canal vale para leer los canales, y no el mixer', () => {
    for (const part of ['channels', 'channels:shape', 'channel:x']) {
      expect(covers([part], 'channels')).toBe(true);
      expect(covers([part], 'mixer')).toBe(false);
    }
    expect(covers(['notes:p:c'], 'patterns')).toBe(true);
    // Crear y borrar avisa a todos: el orden no hay que pedirlo.
    expect(covers([], 'channelOrder')).toBe(true);
  });
});

it('las cuatro pantallas de edición no escuchan el proyecto entero', () => {
  for (const file of ['rack/ChannelRack', 'pianoroll/PianoRoll', 'playlist/Playlist', 'automation/AutomationEditor']) {
    expect(readSource(`editors/${file}.tsx`), file).not.toMatch(/useProject\(\)|useProjectVersion\(\)/);
  }
});
