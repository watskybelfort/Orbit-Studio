/**
 * Los renders que pide Claude (`render`, `analyze_mix`, `advise_mix`) y los
 * packs que genera van al worker de render, no al hilo de la UI.
 *
 * Auditoría 2026-12-17 (puente, hallazgos 1 y 5): `advise_mix` renderizaba el
 * tema entero con `renderProject` síncrono en el renderer —~13 s de ventana
 * congelada por consejo en un tema de tres minutos, y los plugins JS
 * ejecutándose en el hilo de la UI— y `generate_pack family=beats` congelaba
 * ~5 s por tema. El cableado vive en el cuerpo de los módulos, así que se
 * comprueba sobre la fuente (convención de CLAUDE.md: sin jsdom) y el camino
 * sin worker (Node) se ejercita de verdad.
 */
import { describe, expect, it } from 'vitest';
import { createChannel, createEmptyProject } from '@orbit/core';
import { compileProject, renderProject } from '@orbit/engine';
import { readSource } from './read-source';

describe('render de Claude fuera del hilo de la UI', () => {
  it('el executor recibe el render del worker', () => {
    const src = readSource('state/claude.ts');
    const ctor = src.slice(src.indexOf('new ToolExecutor('));
    expect(ctor.slice(0, ctor.indexOf('\n  );'))).toContain('renderForClaude');
    expect(src).toContain('renderProjectInWorker(compiled, opts, CLAUDE_RENDER_LANE)');
  });

  it('no usa el carril que cancela la medida de loudness', async () => {
    const { CLAUDE_RENDER_LANE } = await import('../src/state/claude');
    // El suyo: ni el de la medida de loudness, ni el del export, ni el de Consolidar.
    expect(CLAUDE_RENDER_LANE).toBe('claude');
  });

  it('sin worker (Node) cae al render directo y da lo mismo', async () => {
    const { renderForClaude } = await import('../src/state/claude');
    const project = createEmptyProject('t');
    const channel = createChannel('synth', 0);
    project.channels[channel.id] = channel;
    project.channelOrder.push(channel.id);
    const pid = project.patternOrder[0]!;
    project.patterns[pid]!.notes[channel.id] = [{ id: 'n', start: 0, duration: 1, key: 60, velocity: 1, pan: 0, slide: false }];
    const compiled = compileProject(project, { mode: 'pattern', patternId: pid });
    const opts = { sampleRate: 44100, tailSeconds: 0.5, samples: new Map(), plugins: new Map() };
    const a = await renderForClaude(compiled, opts);
    const b = renderProject(compiled, opts);
    expect(a.left.length).toBe(b.left.length);
    expect(a.left.some((v) => v !== 0)).toBe(true);
    expect(Array.from(a.left)).toEqual(Array.from(b.left));
  });

  it('los packs se renderizan en el worker cuando lo hay', () => {
    const src = readSource('browser/pack-generator.ts');
    const body = src.slice(src.indexOf('export async function renderPackPlan'));
    expect(body).toContain('canUseRenderWorker()');
    expect(body).toContain('renderProjectInWorker(spec.project, renderOpts, PACK_RENDER_LANE)');
    expect(src).toMatch(/PACK_RENDER_LANE: RenderLane = 'claude'/);
  });
});
