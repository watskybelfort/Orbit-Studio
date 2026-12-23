import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '@orbit/core';
import { localizedDefaultName } from '../src/i18n/default-names';

afterEach(() => setLocale('es'));

describe('nombres de fábrica traducidos al vuelo (crítico C-14)', () => {
  it('un proyecto empezado en español, abierto en inglés', () => {
    const en = (n: string) => localizedDefaultName(n, 'en');
    expect(en('Patrón 1')).toBe('Pattern 1');
    expect(en('Pista 12')).toBe('Track 12');
    expect(en('Arreglo 1')).toBe('Arrangement 1');
    expect(en('Canal 4')).toBe('Insert 4');
    expect(en('Nuevo proyecto')).toBe('New project');
    expect(en('Voz')).toBe('Vocals');
    expect(en('Voz · toma 3')).toBe('Vocals · take 3');
    expect(en('Voz · toma 3 (cruda)')).toBe('Vocals · take 3 (raw)');
    expect(en('Dobles · toma recuperada')).toBe('Doubles · recovered take');
    expect(en('Patrón 1 (copia)')).toBe('Pattern 1 (copy)');
    expect(en('Mi idea (copia)')).toBe('Mi idea (copy)');
  });

  it('y al revés: empezado en inglés, abierto en español (también «Insert N» de antes)', () => {
    const es = (n: string) => localizedDefaultName(n, 'es');
    expect(es('Pattern 2')).toBe('Patrón 2');
    expect(es('Track 1')).toBe('Pista 1');
    expect(es('Insert 7')).toBe('Canal 7');
    expect(es('Vocals · take 1')).toBe('Voz · toma 1');
  });

  it('un nombre que puso el usuario sale tal cual', () => {
    for (const name of ['Patrón loco', 'Mi beat', 'Kick 01', '808', 'Track 1 bueno', 'Drums', 'Lead · toma x']) {
      expect(localizedDefaultName(name, 'en')).toBe(name);
      expect(localizedDefaultName(name, 'es')).toBe(name);
    }
    // Su propia base sí se respeta dentro de una toma: «Lead» no se toca.
    expect(localizedDefaultName('Lead · toma 2', 'en')).toBe('Lead · take 2');
  });

  it('lo que escribe el Compositor sale en inglés (crítico ronda 2, N-03)', () => {
    const en = (n: string) => localizedDefaultName(n, 'en');
    expect(en('Bombo')).toBe('Kick');
    expect(en('Caja')).toBe('Snare');
    expect(en('Acordes')).toBe('Chords');
    expect(en('Percusión')).toBe('Percussion');
    // Las etiquetas de los clips: parte · sección.
    expect(en('Caja · Verso')).toBe('Snare · Verse');
    expect(en('Bajo · Verso')).toBe('Bass · Verse');
    expect(en('Bombo · Hook')).toBe('Kick · Hook');
    expect(en('Melodía · Subida')).toBe('Melody · Build');
    expect(en('Hats · Final')).toBe('Hats · Outro');
    // El arreglo nuevo del Compositor.
    expect(en('Arreglo 2 · Trap')).toBe('Arrangement 2 · Trap');
    expect(localizedDefaultName('Arrangement 2 · Trap', 'es')).toBe('Arreglo 2 · Trap');
    expect(en('Caja · Verso (copia)')).toBe('Snare · Verse (copy)');
    expect(en('Caja · Verso (2)')).toBe('Snare · Verse (2)');
    // Las secciones de la Playlist, con número cuando se repiten.
    expect(en('Verso')).toBe('Verse');
    expect(en('Subida 2')).toBe('Build 2');
    expect(en('Drop 2')).toBe('Drop 2');
    expect(localizedDefaultName('Subida 2', 'es')).toBe('Subida 2');
  });

  it('en español no se tocan, y un nombre compuesto con algo del usuario sale tal cual', () => {
    const es = (n: string) => localizedDefaultName(n, 'es');
    expect(es('Caja · Verso')).toBe('Caja · Verso');
    // «Kick» o «Snare» también son nombres de sample: no se pasan al español.
    expect(es('Kick')).toBe('Kick');
    expect(es('Snare')).toBe('Snare');
    expect(localizedDefaultName('Bajo · mi idea', 'en')).toBe('Bajo · mi idea');
    expect(localizedDefaultName('Arreglo 2 · Remix de Ana', 'en')).toBe('Arreglo 2 · Remix de Ana');
  });

  it('sin idioma explícito usa el de la interfaz', () => {
    setLocale('en');
    expect(localizedDefaultName('Patrón 1')).toBe('Pattern 1');
    setLocale('es');
    expect(localizedDefaultName('Pattern 1')).toBe('Patrón 1');
  });
});

describe('dónde se usa', () => {
  it('el título de la ventana traduce el título de fábrica y ya no enseña la carpeta (C-23)', async () => {
    const { projectWindowTitle } = await import('../src/state/project-file');
    setLocale('en');
    expect(projectWindowTitle({ title: 'Nuevo proyecto', path: null, recovered: false, dirty: false })).toBe(
      'New project — Orbit Studio',
    );
    expect(projectWindowTitle({ title: 'x', path: 'C:\\Users\\alguien\\beats\\tema.orbit', recovered: false, dirty: false })).toBe(
      'tema — Orbit Studio',
    );
  });

  it('el monitor nombra la pista del mixer en el idioma de la interfaz', async () => {
    const { trackLabel } = await import('../src/monitor/monitor-model');
    setLocale('en');
    const { createEmptyProject } = await import('@orbit/core');
    const project = createEmptyProject('Nombres');
    project.mixer[1]!.name = 'Canal 1';
    expect(trackLabel(project, 1)).toBe('1 · Insert 1');
  });
});
