/** Los nombres de fábrica se reconocen en los dos idiomas (el proyecto guarda el suyo). */

import { afterEach, describe, expect, it } from 'vitest';
import { createEmptyProject, isDefaultPatternName, isDefaultPlaylistTrackName, setLocale, type Locale } from '../src';

afterEach(() => setLocale('es'));

describe('nombres de fábrica', () => {
  it.each<Locale>(['es', 'en'])('un proyecto nuevo en «%s» nace con todos los suyos reconocibles', (locale) => {
    setLocale(locale);
    const project = createEmptyProject();
    // Se preguntan con el otro idioma puesto: abrir el proyecto en inglés no lo cambia.
    setLocale(locale === 'es' ? 'en' : 'es');
    expect(Object.values(project.playlistTracks).filter((t) => !isDefaultPlaylistTrackName(t.name))).toEqual([]);
    expect(Object.values(project.patterns).filter((p) => !isDefaultPatternName(p.name))).toEqual([]);
  });

  it('un nombre puesto a mano no es de fábrica', () => {
    for (const name of ['Voz', 'Pista', 'Pista 2 dobles', 'Mi track 3', 'Patrón A', '']) {
      expect(isDefaultPlaylistTrackName(name), name).toBe(false);
      expect(isDefaultPatternName(name), name).toBe(false);
    }
  });
});
