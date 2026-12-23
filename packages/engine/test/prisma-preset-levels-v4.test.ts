/**
 * Los preajustes de Prisma entran a un nivel parecido: el mismo acorde de cuatro notas
 * no pasa de -3 dBFS (de -1 en bajos y baterías), con 1 dB de margen. Antes «Rhodes
 * Nocturno», el que trae un canal nuevo, saturaba el máster él solo.
 */

import { describe, expect, it } from 'vitest';
import {
  applyCommand, createChannel, createEmptyProject, createPattern, findPrismaPreset, parseProject, PRISMA_CATEGORIES,
  prismaPresetParams, prismaPresetRawParams, prismaPresetsOf, serializeProject, type PrismaPreset,
} from '@orbit/core';
import { compileProject } from '../src/compile';
import { renderProject } from '../src/render/offline';

const CHORD = [60, 63, 67, 70];

/** El pico del acorde, en dBFS, como sale del máster. */
function chordPeak(preset: PrismaPreset, params: Record<string, number>, sampleRate = 44100): number {
  const project = createEmptyProject('Nivel');
  project.tempo = 120;
  const channel = { ...createChannel('prisma', 0), prismaPreset: preset.id, params };
  applyCommand(project, { type: 'addChannel', channel });
  const pattern = { ...createPattern(0), length: 6 };
  applyCommand(project, { type: 'addPattern', pattern });
  const notes = CHORD.map((key) => ({ id: `n${key}`, start: 0, duration: 4, key, velocity: 0.8, pan: 0, slide: false }));
  applyCommand(project, { type: 'addNotes', patternId: pattern.id, channelId: channel.id, notes });
  const { left, right } = renderProject(compileProject(project, { mode: 'pattern', patternId: pattern.id }), { sampleRate, tailSeconds: 0 });
  let peak = 0;
  for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i]!), Math.abs(right[i]!));
  return 20 * Math.log10(peak);
}

describe('nivel de los preajustes de Prisma', () => {
  // Doce renders de tres segundos por categoría: con el PC cargado no caben en los 5 s de fábrica.
  it.each([...PRISMA_CATEGORIES])('%s: ninguno satura con un acorde', (category) => {
    const ceiling = category === 'bass' || category === 'drums' ? -1 : -3;
    const loud = prismaPresetsOf(category)
      .map((p) => [p.id, chordPeak(p, prismaPresetParams(p))] as const)
      .filter(([, db]) => !(db <= ceiling + 1.05))
      .map(([id, db]) => `${id}: ${db.toFixed(1)} dBFS`);
    expect(loud).toEqual([]);
  }, 60_000);

  it('solo baja la perilla «Nivel», y un proyecto guardado conserva la suya', () => {
    const preset = findPrismaPreset('keys/rhodes-nocturno')!;
    const raw = prismaPresetRawParams(preset);
    const now = prismaPresetParams(preset);
    expect(now['level']).toBeLessThan(raw['level']!);
    expect({ ...now, level: raw['level'] }).toEqual(raw);
    // Lo que cargó el Orbit de antes vuelve igual, y suena como sonaba.
    const project = createEmptyProject('Viejo');
    const channel = { ...createChannel('prisma', 0), params: raw };
    applyCommand(project, { type: 'addChannel', channel });
    const opened = parseProject(serializeProject(project)).channels[channel.id]!;
    expect(opened.params).toEqual(raw);
    expect(chordPeak(preset, opened.params)).toBeGreaterThan(1);
  }, 30_000);
});
