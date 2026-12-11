/**
 * Navegador: qué es un loop (doble clic → Playlist con cuadre) y la insignia
 * de tonalidad con su modo («Fam», no «Fa» para un loop en Fm).
 */
import { describe, expect, it } from 'vitest';
import { isLoopEntry, keyBadgeLabel, keyFromName, keyTagLabel, userKeyRoot } from '../src/browser/filters';
import { readSource } from './read-source';

describe('insignia de tonalidad en corto', () => {
  it('menor lleva «m» a la española; mayor o sin modo, la tónica sola', () => {
    expect(keyBadgeLabel('Fm')).toBe('Fam');
    expect(keyBadgeLabel('Am')).toBe('Lam');
    expect(keyBadgeLabel('Cm')).toBe('Dom');
    expect(keyBadgeLabel('C#min')).toBe('Do#m');
    expect(keyBadgeLabel('F')).toBe('Fa');
    expect(keyBadgeLabel('Bb major')).toBe('Sib');
    expect(keyBadgeLabel('raro')).toBe('raro');
    // El texto largo sigue en el title.
    expect(keyTagLabel('Fm')).toBe('Fa menor');
  });
});

describe('tonalidad del nombre del archivo', () => {
  it('lee «Fm», «C#min», «Bb Maj» y no confunde letras dentro de palabras', () => {
    expect(keyFromName('Trap Loop 140 Fm')).toEqual({ root: 5, mode: 'minor' });
    expect(keyFromName('melody_C#min_90')).toEqual({ root: 1, mode: 'minor' });
    expect(keyFromName('Pad Bb Maj')).toEqual({ root: 10, mode: 'major' });
    expect(keyFromName('Bass 808 F')).toEqual({ root: 5 });
    expect(keyFromName('Dark Bells Groove')).toBeNull();
  });

  it('userKeyRoot añade el modo: del nombre si nombra la misma tónica, si no del análisis', () => {
    expect(userKeyRoot('F', undefined, 'Trap Loop 140 Fm')).toBe('Fm');
    expect(userKeyRoot('F', 'major', 'Trap Loop 140 Fm')).toBe('Fm');
    expect(userKeyRoot('F', 'minor', 'loop sin tono')).toBe('Fm');
    expect(userKeyRoot('F', 'major', 'Loop Am')).toBe('F major');
    expect(userKeyRoot('F', undefined, 'loop')).toBe('F');
    expect(userKeyRoot('Am', 'major', 'x')).toBe('Am');
    expect(keyBadgeLabel(userKeyRoot('F', undefined, 'Trap Loop 140 Fm'))).toBe('Fam');
  });

  it('el Navegador guarda el modo en la entrada y pinta la insignia corta', () => {
    const src = readSource('browser/Browser.tsx');
    expect(src).toContain('entry.keyRoot = userKeyRoot(a.keyRoot, a.mode, f.name)');
    expect(src).toContain('{keyBadgeLabel(entry.keyRoot)}');
  });
});

describe('doble clic: loop a la Playlist, one-shot al Channel Rack', () => {
  const e = (over: Partial<Parameters<typeof isLoopEntry>[0]>) => ({
    name: 'x',
    category: 'fx' as const,
    durationSec: 0,
    ...over,
  });

  it('es loop con BPM, con la categoría de loops o si el nombre lo dice', () => {
    expect(isLoopEntry(e({ name: 'Trap Loop 140 Fm' }))).toBe(true);
    expect(isLoopEntry(e({ bpm: 140, durationSec: 6.9 }))).toBe(true);
    expect(isLoopEntry(e({ category: 'melodic-loops' }))).toBe(true);
    expect(isLoopEntry(e({ name: 'amen_break' }))).toBe(true);
  });

  it('un golpe suelto no es loop aunque se le haya medido un pulso', () => {
    expect(isLoopEntry(e({ name: 'Kick 01', category: 'drums', durationSec: 0.4 }))).toBe(false);
    expect(isLoopEntry(e({ name: 'Snare', bpm: 120, durationSec: 0.6 }))).toBe(false);
    expect(isLoopEntry(e({ name: 'Bloop' }))).toBe(false);
  });

  it('el Navegador manda el loop por placeInPlaylist y avisa del one-shot', () => {
    const src = readSource('browser/Browser.tsx');
    expect(src).toMatch(/if \(isLoopEntry\(entry\)\) \{\s*await toPlaylist\(\);/);
    expect(src).toContain("añadido al $" + "{windowName('channelRack')}");
    expect(src).toContain("label: tr(`Llevar a la $" + "{windowName('playlist')}`");
    const actions = readSource('browser/sound-actions.ts');
    // Misma tubería que soltar en la Playlist (cuadre incluido) y un solo deshacer.
    expect(actions).toContain('await addAudioClips([entry], plan.trackId, plan.startBeat, plan.setup)');
    expect(actions).toContain('const currentCommands = [...setup, ...commands.filter(keepNewRegistration)]');
  });
});
