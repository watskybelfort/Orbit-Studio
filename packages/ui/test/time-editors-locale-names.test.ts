/**
 * C-14 (crítico externo), parte Playlist y Piano Roll: los nombres de fábrica
 * del proyecto («Pista 1», «Patrón 1», «Arreglo 1») salían en el idioma con
 * que se crearon. Se PINTAN con `localizedDefaultName` sin tocar el proyecto;
 * al renombrar se edita el nombre crudo. (La traducción en sí se prueba en
 * default-names.test.ts.)
 */

import { describe, expect, it } from 'vitest';
import { readSource } from './read-source';

describe('nombres de fábrica en el idioma de la interfaz', () => {
  const pl = readSource('editors/playlist/Playlist.tsx');
  const pr = readSource('editors/pianoroll/PianoRoll.tsx');

  it('Playlist: cabecera de pista, clips de patrón, arreglos y patrón activo', () => {
    expect(pl).toContain('{localizedDefaultName(track.name)}');
    // La etiqueta del clip vive en su módulo puro (`clip-label.ts`, ronda 2 N-03).
    expect(pl).toContain("import { clipLabel, missingClipLabel } from './clip-label';");
    expect(readSource('editors/playlist/clip-label.ts')).toContain('return name ? localizedDefaultName(name) : tr(');
    expect(pl).toContain('label: localizedDefaultName(project.arrangements[id]?.name ?? id)');
    expect(pl).toContain('label: localizedDefaultName(project.patterns[id]?.name ?? id)');
  });

  it('Playlist: renombrar parte del nombre crudo', () => {
    expect(pl).toContain('defaultValue={track.name}');
  });

  it('Piano Roll: el selector de patrón', () => {
    expect(pr).toContain('label: localizedDefaultName(project.patterns[pid]?.name ?? pid)');
  });

  it('Piano Roll: «Fantasma» y «Máquina de riffs» pasan por tr', () => {
    expect(pr).toContain("{tr('Fantasma', 'Ghost')}");
    expect(readSource('editors/pianoroll/RiffDialog.tsx')).toContain("{tr('Máquina de riffs', 'Riff machine')}");
  });
});
