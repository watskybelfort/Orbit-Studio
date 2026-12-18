/**
 * C-30 (crítico externo): la línea roja discontinua de «próxima toma» salía
 * siempre en la Playlist, aunque fuera un proyecto de beat sin voz ni nada
 * armado. Sale con la MISMA regla que el aviso del transporte:
 * `recordingInView` (probada en record-plan.test.ts); aquí se mira que la
 * Playlist la use para la marca y no para el punto de armado.
 */

import { describe, expect, it } from 'vitest';
import { recordingInView } from '../src/state/record-plan';
import { readSource } from './read-source';

describe('la marca de próxima toma de la Playlist', () => {
  const src = readSource('editors/playlist/Playlist.tsx');

  it('se condiciona a recordingInView con el micro y la fase del grabador', () => {
    expect(src).toContain('recordingInView(project, { listening: recListening, phase: recPhase })');
    expect(src).toMatch(/recInView \? nextTakeMarker\(takePlan/);
  });

  it('el punto de armado de cada cabecera sigue con el plan (tiene que verse siempre)', () => {
    expect(src).toContain('arm={armState(r.track.id, takePlan, inputRoutes)}');
  });

  it('un proyecto de beat sin voz ni nada armado no la enseña', () => {
    const beat = {
      inputRoutes: {},
      activeArrangementId: 'a',
      playlistTracks: { t: { arrangementId: 'a', name: 'Bombo' } },
    } as unknown as Parameters<typeof recordingInView>[0];
    expect(recordingInView(beat, { listening: false, phase: 'idle' })).toBe(false);
    expect(recordingInView(beat, { listening: true, phase: 'idle' })).toBe(true);
  });
});
