/** «Hacer único» desde la Playlist: qué deja en uso, qué dice y por dónde se llega. */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyProject, createPattern, newId, type Clip } from '@orbit/core';
import { makeClipsUnique } from '../src/editors/playlist/unique-clips';
import { playlistPaletteCommands } from '../src/editors/playlist/palette-actions';
import { SHORTCUTS } from '../src/shell/shortcuts-catalog';
import { setActivePattern, store } from '../src/state/app';
import { useToasts } from '../src/state/toasts';
import { useUiStore } from '../src/state/ui';
import { readSource } from './read-source';

afterEach(() => vi.restoreAllMocks());

/** Dos clips del verso, uno del estribillo y uno de voz. */
function song() {
  const project = createEmptyProject('Únicos');
  const track = Object.values(project.playlistTracks)[0]!.id;
  const verse = project.patterns[project.patternOrder[0]!]!;
  const hook = createPattern(1);
  verse.name = 'Bombo · Verso';
  hook.name = 'Bombo · Hook';
  project.patterns[hook.id] = hook;
  project.patternOrder.push(hook.id);
  const add = (start: number, more: Partial<Clip>) => {
    const id = newId();
    project.clips[id] = { id, kind: 'pattern', playlistTrackId: track, start, length: 8, muted: false, ...more };
    return id;
  };
  const clips = {
    v1: add(0, { patternId: verse.id }),
    v2: add(8, { patternId: verse.id }),
    h1: add(16, { patternId: hook.id }),
    h2: add(24, { patternId: hook.id }),
    voice: add(32, { kind: 'audio', sampleId: 'voz' }),
  };
  store.replaceProject(project);
  return { ...clips, verse: verse.id, hook: hook.id };
}

const patternOf = (clipId: string) => store.project.clips[clipId]!.patternId!;
const active = () => useUiStore.getState().activePatternId;

describe('hacer único', () => {
  it('el patrón en uso pasa a ser la copia: el siguiente golpe cae en ella', () => {
    const { v2, verse, hook } = song();
    setActivePattern(hook);
    const steps = store.history.length;
    makeClipsUnique([v2]);
    expect(patternOf(v2)).not.toBe(verse);
    expect(active()).toBe(patternOf(v2));
    expect(store.history).toHaveLength(steps + 1);
    expect(store.history.at(-1)!.label).toContain('Bombo · Verso');
  });

  it('con varios patrones a la vez sigue en uso el que lo estaba, en su copia', () => {
    const { v2, h2, hook } = song();
    setActivePattern(hook);
    makeClipsUnique([v2, h2]);
    expect(active()).toBe(patternOf(h2));
  });

  it('si no hay nada que separar lo dice, y no deja un paso en el historial', () => {
    const { v2, voice } = song();
    makeClipsUnique([v2]);
    const steps = store.history.length;
    const said = () => useToasts.getState().toasts.at(-1)?.text;
    makeClipsUnique([v2]);
    expect(said()).toMatch(/Ya es único/);
    makeClipsUnique([voice]);
    expect(said()).toMatch(/clip de patrón/);
    expect(store.history).toHaveLength(steps);
  });

  it('se llega con Ctrl+Mayús+V y con Ctrl+K, y sale en la lista de atajos', () => {
    const run = vi.fn();
    const none = () => {};
    const act = { split: none, duplicate: none, toggleMute: none, remove: none, selectAll: none, clearSelection: none, unique: run };
    const command = playlistPaletteCommands(1, act).find((c) => c.id === 'playlist.unique')!;
    command.run();
    expect(run).toHaveBeenCalledOnce();
    expect(SHORTCUTS.find((g) => g.title === 'Playlist')!.rows.map((r) => r.keys)).toContain(command.shortcut);
    // Va con Ctrl+C, X y V: manda el editor que se está usando, y no el que tenga el ratón encima.
    expect(readSource('hooks/useShortcuts.ts')).toMatch(/e\.shiftKey && !e\.altKey && e\.code === 'KeyV'\) \{\s*const edit = activeEditActions\(\);/);
  });
});
