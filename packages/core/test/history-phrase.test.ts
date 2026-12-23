import { describe, expect, it } from 'vitest';
import { ProjectStore, createChannel, createEmptyProject, type Command } from '../src';

/** Lo que queda escrito en el historial al hacer `cmd`. */
function said(...cmds: Command[]): string {
  const store = new ProjectStore(createEmptyProject());
  const bass = { ...createChannel('sampler', 0, 'Bajo'), id: 'bajo' };
  store.dispatch({ type: 'addChannel', channel: bass });
  store.dispatch({ type: 'patchMixerTrack', trackIndex: 2, patch: { name: 'Bombo' } });
  for (const cmd of cmds) store.dispatch(cmd);
  return store.historyView().entries.at(-1)!.label;
}

const eq = { id: 'e1', kind: 'eq' as const, enabled: true, mix: 1, params: {} };

describe('el historial dice a qué le tocó', () => {
  it('canales y pistas, por su nombre', () => {
    expect(said({ type: 'patchChannel', channelId: 'bajo', patch: { volume: 0.5 } })).toBe('Volumen de Bajo');
    expect(said({ type: 'patchMixerTrack', trackIndex: 2, patch: { mute: true } })).toBe('Silenciar Bombo');
    expect(said({ type: 'setChannelParam', channelId: 'bajo', key: 'attack', value: 0.2 })).toBe('Ataque de Bajo');
    expect(said({ type: 'removeChannel', channelId: 'bajo' })).toBe('Borrar canal "Bajo"');
  });

  it('efectos: poner, apagar, tocar y quitar', () => {
    const at = { trackIndex: 2, slotIndex: 0 };
    const put: Command = { type: 'setEffect', ...at, slot: eq };
    expect(said(put)).toBe('EQ en Bombo');
    expect(said(put, { type: 'patchEffect', ...at, patch: { enabled: false } })).toBe('Apagar EQ en Bombo');
    expect(said(put, { type: 'setEffect', ...at, slot: null })).toBe('Quitar EQ de Bombo');
  });

  it('una automatización', () => {
    const clip = {
      id: 'k', kind: 'automation' as const, playlistTrackId: '', start: 0, length: 4, muted: false,
      target: { kind: 'channelMix' as const, channelId: 'bajo', param: 'volume' as const },
      points: [{ id: 'p', time: 0, value: 0.5, tension: 0 }],
    };
    const project = createEmptyProject();
    clip.playlistTrackId = Object.keys(project.playlistTracks)[0]!;
    const store = new ProjectStore(project);
    store.dispatch({ type: 'addChannel', channel: { ...createChannel('sampler', 0, 'Bajo'), id: 'bajo' } });
    store.dispatch({ type: 'addClips', clips: [clip] });
    expect(store.historyView().entries.at(-1)!.label).toBe('Volumen de Bajo, automatizado');
  });
});
