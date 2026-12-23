/** El menú de cualquier clip, el solo de pista y dónde va la cápsula de lo elegido. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectStore, createEmptyProject, newId, type Clip, type Id } from '@orbit/core';
import { clipMenu, clipMenuFacts, sameClips } from '../src/editors/playlist/clip-menu';
import { isTrackSolo, toggleTrackSolo } from '../src/editors/playlist/track-solo';
import { dockSide } from '../src/editors/canvas/SelectionBar';

let store: ProjectStore;
let tracks: Id[];
const clip = (id: string, extra: Partial<Clip> = {}): Clip => ({
  id, kind: 'pattern', patternId: store.project.patternOrder[0]!, playlistTrackId: tracks[0]!, start: 0, length: 4, muted: false, ...extra,
});
const solo = (id: Id) => store.dispatch({ type: 'batch', commands: toggleTrackSolo(store.project, id) });
const muted = () => tracks.map((t) => store.project.playlistTracks[t]!.muted);

beforeEach(() => {
  store = new ProjectStore(createEmptyProject());
  tracks = Object.values(store.project.playlistTracks).sort((a, b) => a.order - b.order).map((t) => t.id);
  for (const extra of tracks.splice(3)) store.dispatch({ type: 'removePlaylistTrack', trackId: extra });
});

describe('menú del clip', () => {
  const labels = (c: Clip, ids: Id[], playhead: number) =>
    clipMenu(clipMenuFacts(store.project, c, ids, playhead), [{ label: 'Abrir' }], {
      unique: vi.fn(), selectTwins: vi.fn(), split: vi.fn(), toggleMute: vi.fn(), color: vi.fn(), remove: vi.fn(),
    }).map((i) => (i.separator ? '—' : i.label));

  it('un patrón suelto no ofrece lo que no se puede: ni único, ni iguales, ni dividir', () => {
    store.dispatch({ type: 'addClips', clips: [clip('a')] });
    expect(labels(store.project.clips['a']!, ['a'], 9)).toEqual(['Abrir', '—', 'Silenciar el clip', 'Color…', '—', 'Borrar']);
  });

  it('repetido y con el cursor encima, los ofrece; con varios elegidos dice cuántos', () => {
    store.dispatch({ type: 'addClips', clips: [clip('a'), clip('b', { start: 4 }), clip('c', { start: 8 })] });
    expect(labels(store.project.clips['a']!, ['a'], 2)).toEqual([
      'Abrir', '—', 'Hacer único', 'Seleccionar los 3 iguales', 'Dividir en el cursor', '—', 'Silenciar el clip', 'Color…', '—', 'Borrar',
    ]);
    expect(labels(store.project.clips['a']!, ['a', 'b'], 0)).toContain('Borrar 2 clips');
    // Elegidos todos, ya no hay de quién separarlos.
    expect(labels(store.project.clips['a']!, ['a', 'b', 'c'], 0)).not.toContain('Hacer únicos');
  });

  it('los iguales son los de este arreglo', () => {
    const arrangement = { id: newId(), name: 'B' };
    const other = { ...store.project.playlistTracks[tracks[0]!]!, id: newId(), arrangementId: arrangement.id };
    store.dispatch({ type: 'addArrangement', arrangement });
    store.dispatch({ type: 'addPlaylistTrack', track: other });
    store.dispatch({ type: 'addClips', clips: [clip('a'), clip('b', { playlistTrackId: tracks[1]! }), clip('z', { playlistTrackId: other.id })] });
    expect(sameClips(store.project, store.project.clips['a']!)).toEqual(['a', 'b']);
  });
});

describe('solo de pista', () => {
  it('calla las demás y, al quitarlo, vuelven como estaban', () => {
    store.dispatch({ type: 'patchPlaylistTrack', trackId: tracks[2]!, patch: { muted: true } });
    solo(tracks[0]!);
    expect(muted()).toEqual([false, true, true]);
    expect(isTrackSolo(store.project, tracks[0]!)).toBe(true);
    solo(tracks[0]!);
    expect(muted()).toEqual([false, false, true]);
  });

  it('pasar el solo a otra no olvida lo de antes del primero, y es un deshacer', () => {
    solo(tracks[0]!);
    solo(tracks[1]!);
    expect(muted()).toEqual([true, false, true]);
    store.undo();
    expect(muted()).toEqual([false, true, true]);
    store.redo();
    solo(tracks[1]!);
    expect(muted()).toEqual([false, false, false]);
  });
});

it('la cápsula va abajo, y sube solo si ahí taparía algo elegido y arriba no', () => {
  expect(dockSide([{ top: 100, bottom: 150 }], 26, 600)).toBe('bottom');
  expect(dockSide([{ top: 560, bottom: 590 }], 26, 600)).toBe('top');
  expect(dockSide([{ top: 30, bottom: 60 }, { top: 560, bottom: 590 }], 26, 600)).toBe('bottom');
});
