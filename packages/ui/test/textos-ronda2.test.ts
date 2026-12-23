/**
 * Restos de idioma e incoherencias de texto del crítico, ronda 2 (N-03, N-09).
 *
 * N-03, en inglés: las partes del Compositor («Bombo», «Caja · Verso»), las
 * tomas («Voz · toma 1») y las marcas del Mixer seguían en español. En
 * español: el clip de automatización decía «Auto · volume», el Compositor
 * «D Menor natural» (el transporte, «Re menor natural»), Orbit Sampler
 * hablaba «del Browser» y la cabecera del rack decía «Velocity».
 *
 * N-09: el Compositor contaba «Half-time a 142» con el beat a 140, y la
 * Automatización decía «Inicio 0.00 B» sin explicar la «B».
 *
 * Módulos puros y lectura de fuente; sin jsdom.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createEmptyProject, newId, setLocale, type Clip, type Project } from '@orbit/core';
import { composeBeat, describePlan, GENRE_PRESETS } from '@orbit/sound-library';
import { clipLabel } from '../src/editors/playlist/clip-label';
import { instrumentMenuItems } from '../src/editors/rack/instrument-menu';
import { genreDescription } from '../src/composer/composer-form';
import { barBeatLength, barBeatPosition, beatUnit } from '../src/editors/automation/beat-units';
import { readSource } from './read-source';

afterEach(() => setLocale('es'));

function projectWith(): { project: Project; trackId: string } {
  const project = createEmptyProject();
  const trackId = Object.keys(project.playlistTracks)[0]!;
  return { project, trackId };
}

function clip(extra: Partial<Clip>, trackId: string): Clip {
  return { id: newId(), kind: 'pattern', playlistTrackId: trackId, start: 0, length: 4, muted: false, ...extra } as Clip;
}

describe('N-03 · etiquetas de clip en el idioma de la interfaz', () => {
  it('el clip de un patrón del Compositor sale en inglés', () => {
    const { project, trackId } = projectWith();
    const pid = project.patternOrder[0]!;
    project.patterns[pid]!.name = 'Caja · Verso';
    setLocale('en');
    expect(clipLabel(clip({ kind: 'pattern', patternId: pid }, trackId), project)).toBe('Snare · Verse');
  });

  it('el clip de una toma de voz sale en inglés', () => {
    const { project, trackId } = projectWith();
    project.samples['s1'] = { id: 's1', name: 'Voz · toma 1', path: 'x.wav', hash: 'h', duration: 1 } as Project['samples'][string];
    setLocale('en');
    expect(clipLabel(clip({ kind: 'audio', sampleId: 's1' }, trackId), project)).toBe('Vocals · take 1');
    // Un archivo importado con su nombre sale tal cual.
    project.samples['s1']!.name = 'mi beat final';
    expect(clipLabel(clip({ kind: 'audio', sampleId: 's1' }, trackId), project)).toBe('mi beat final');
  });

  it('el clip de automatización nombra el parámetro, no su clave cruda', () => {
    const { project, trackId } = projectWith();
    const auto = clip({ kind: 'automation', target: { kind: 'mixer', trackIndex: 0, param: 'volume' }, points: [] }, trackId);
    expect(clipLabel(auto, project)).toBe('Auto · Volumen');
    setLocale('en');
    expect(clipLabel(auto, project)).toBe('Auto · Volume');
  });
});

describe('N-03 · textos sueltos', () => {
  it('Orbit Sampler habla del Navegador, como se llama el panel', () => {
    const sampler = instrumentMenuItems(['sampler'])[0]!;
    expect(sampler.blurb).toContain('Navegador');
    expect(sampler.blurb).not.toContain('Browser');
  });

  it('la cabecera del rack no dice «Velocity» en español, y el nombre del canal se traduce al pintarlo', () => {
    const src = readSource('editors/rack/ChannelRack.tsx');
    expect(src).toContain("{tr('Fuerza', 'Velocity')}");
    expect(src).not.toMatch(/>\s*Velocity\s*</);
    expect(src).toContain('{localizedDefaultName(channel.name)}');
  });

  it('el resumen del Compositor escribe la tonalidad como el transporte', () => {
    const plan = composeBeat({ genre: 'trap', seed: 7, keyRoot: 2, scale: 'Menor natural', bpm: 140 });
    expect(describePlan(plan)).toContain('Re menor natural');
    expect(describePlan(plan)).not.toContain('D Menor');
    // La tónica la fija el idioma al arrancar (`KEY_ROOT_NAMES`); la escala y
    // el resto se leen en cada llamada.
    setLocale('en');
    expect(describePlan(plan)).toContain('natural minor');
    expect(describePlan(plan)).toContain('bars');
  });
});

describe('N-09 · el Compositor cuenta el tempo que va a salir', () => {
  const form = { genre: 'trap' as const, variant: null, bpm: null, keyRoot: null, scale: null };

  it('con «Auto» sobre un proyecto a 140, la descripción dice 140', () => {
    const typical = GENRE_PRESETS.trap.bpm.default;
    expect(GENRE_PRESETS.trap.description).toContain(String(typical));
    const text = genreDescription(form, { tempo: 140, key: undefined, hasContent: true });
    expect(text).toContain('140');
    expect(text).not.toContain(String(typical));
  });

  it('sin proyecto que mande, o con un tempo fijado, o con referencia', () => {
    expect(genreDescription(form, { tempo: 140, key: undefined, hasContent: false })).toBe(GENRE_PRESETS.trap.description);
    expect(genreDescription({ ...form, bpm: 150 }, null)).toContain('150');
    expect(genreDescription(form, { tempo: 140, key: undefined, hasContent: true }, true)).toBe(GENRE_PRESETS.trap.description);
  });
});

describe('N-09 · la unidad de la Automatización se entiende', () => {
  it('el número dice «tiempos» y al lado va en compases', () => {
    expect(beatUnit()).toBe('tiempos');
    expect(barBeatPosition(0, 4)).toBe('compás 1 · tiempo 1');
    expect(barBeatPosition(6, 4)).toBe('compás 2 · tiempo 3');
    expect(barBeatPosition(4.5, 4)).toBe('compás 2 · tiempo 1,5');
    expect(barBeatLength(4, 4)).toBe('1 compás');
    expect(barBeatLength(9, 4)).toBe('2 compases y 1 tiempo');
    expect(barBeatLength(2, 4)).toBe('2 tiempos');
    expect(barBeatLength(3, 3)).toBe('1 compás');
  });

  it('en inglés', () => {
    setLocale('en');
    expect(beatUnit()).toBe('beats');
    expect(barBeatPosition(6, 4)).toBe('bar 2 · beat 3');
    expect(barBeatLength(10, 4)).toBe('2 bars and 2 beats');
    expect(barBeatPosition(4.5, 4)).toBe('bar 2 · beat 1.5');
  });

  it('el editor ya no enseña la «b» suelta', () => {
    const src = readSource('editors/automation/AutomationEditor.tsx');
    expect(src).not.toContain('suffix="b"');
    expect(src.match(/suffix=\{beatUnit\(\)\}/g)).toHaveLength(4);
  });
});
