/**
 * Qué diario de toma se ofrece como «toma sin guardar» (`state/take-journal.ts`).
 *
 * El fallo: al pulsar «Detener la grabación» salía «Se cerró la app durante
 * una toma…» con la app abierta, porque el diario de una toma que YA estaba en
 * el proyecto seguía en disco. Se fija:
 *
 *  1. Un diario cuya toma está en el proyecto no se ofrece (va a `stale`).
 *  2. El diario vivo de este renderer no se ofrece nunca.
 *  3. Uno que se está escribiendo ahora (otra ventana) espera a la 2.ª mirada.
 *  4. La duración no sale «0:60».
 */

import { createEmptyProject } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import {
  JOURNAL_LIVE_MS,
  formatTakeDuration,
  journalInProject,
  journalSampleId,
  pickRecoveryOffer,
} from '../src/state/take-journal';

const NOW = 1_000_000_000;

function journal(id: string, ageMs: number, frames = 48_000) {
  return { id, modifiedAt: NOW - ageMs, frames };
}

describe('pickRecoveryOffer', () => {
  it('un diario de una toma que ya está en el proyecto no se ofrece: se borra en silencio', () => {
    const project = createEmptyProject('A');
    const sampleId = journalSampleId('diario-1', 0);
    project.samples[sampleId] = { id: sampleId, name: 'Voz · toma 1', path: 'recording:x.wav', hash: 'h', duration: 1 };
    expect(journalInProject(project, 'diario-1')).toBe(true);
    const pick = pickRecoveryOffer([journal('diario-1', 60_000)], { activeId: null, project, now: NOW });
    expect(pick.offer).toBeNull();
    expect(pick.stale.map((j) => j.id)).toEqual(['diario-1']);
  });

  it('el diario que este renderer está escribiendo no se ofrece nunca', () => {
    const project = createEmptyProject('A');
    const pick = pickRecoveryOffer([journal('vivo-0001', 60_000)], { activeId: 'vivo-0001', project, now: NOW });
    expect(pick).toEqual({ offer: null, fresh: [], stale: [] });
  });

  it('un diario huérfano de verdad (viejo, fuera del proyecto) sí se ofrece; el más reciente primero', () => {
    const project = createEmptyProject('A');
    const list = [journal('nuevo-001', 10_000), journal('viejo-001', 90_000)];
    expect(pickRecoveryOffer(list, { activeId: null, project, now: NOW }).offer?.id).toBe('nuevo-001');
  });

  it('uno que se está escribiendo ahora (otra ventana grabando) espera a la segunda mirada', () => {
    const project = createEmptyProject('A');
    const pick = pickRecoveryOffer([journal('fresco-01', JOURNAL_LIVE_MS - 1)], { activeId: null, project, now: NOW });
    expect(pick.offer).toBeNull();
    expect(pick.fresh.map((j) => j.id)).toEqual(['fresco-01']);
  });

  it('un diario vacío no es una toma', () => {
    const project = createEmptyProject('A');
    expect(pickRecoveryOffer([journal('vacio-001', 60_000, 0)], { activeId: null, project, now: NOW }).offer).toBeNull();
  });

  it('journalInProject no confunde ids que solo empiezan igual', () => {
    const project = createEmptyProject('A');
    project.samples['diario-1x-r0'] = { id: 'diario-1x-r0', name: 'x', path: 'recording:x.wav', hash: 'h', duration: 1 };
    project.samples['diario-1-rx'] = { id: 'diario-1-rx', name: 'x', path: 'recording:x.wav', hash: 'h', duration: 1 };
    expect(journalInProject(project, 'diario-1')).toBe(false);
  });
});

describe('formatTakeDuration', () => {
  it('minutos y segundos, sin «0:60»', () => {
    expect(formatTakeDuration(16 * 48_000, 48_000)).toBe('0:16');
    expect(formatTakeDuration(59.7 * 48_000, 48_000)).toBe('1:00');
    expect(formatTakeDuration(125 * 44_100, 44_100)).toBe('2:05');
    expect(formatTakeDuration(0, 0)).toBe('0:00');
  });
});
