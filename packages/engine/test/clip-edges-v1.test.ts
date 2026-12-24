/**
 * Cortar audio sin clic (91 §2.2): se funde solo el borde que queda suelto, y dos trozos que encajan suenan
 * exactamente igual que el entero.
 */

import { describe, expect, it } from 'vitest';
import { applyCommand, createEmptyProject, type Clip, type Project } from '@orbit/core';
import { compileProject } from '../src/compile';
import { renderProject } from '../src/render/offline';

const SR = 44100;
const SECONDS = 8;
const HZ = 110;

/** A 120, un beat es medio segundo. El archivo dura 8 s: 16 beats. */
function project(clips: Partial<Clip>[], tempo = 120): Project {
  const p = createEmptyProject('Cortes');
  p.tempo = tempo;
  const track = Object.values(p.playlistTracks).find((t) => t.arrangementId === p.activeArrangementId)!.id;
  applyCommand(p, { type: 'registerSample', sample: { id: 's', name: 's', path: 'qa:s', hash: 'x', duration: SECONDS } });
  applyCommand(p, {
    type: 'addClips',
    clips: clips.map((c, i) => ({ id: `c${i}`, kind: 'audio' as const, playlistTrackId: track, start: 0, length: 2, muted: false, sampleId: 's', ...c })),
  });
  return p;
}

function render(p: Project, clipIds?: string[]): Float32Array {
  const left = new Float32Array(SR * SECONDS);
  for (let i = 0; i < left.length; i++) left[i] = 0.4 * Math.cos((2 * Math.PI * HZ * i) / SR);
  const samples = new Map([['s', { left, right: left.slice(), rate: SR }]]);
  return renderProject(compileProject(p, { mode: 'song', ...(clipIds ? { clipIds } : {}) }), { sampleRate: SR, tailSeconds: 0.1, samples }).left;
}

/** El mayor salto entre dos muestras seguidas, contra el mayor que da la propia onda. */
function jump(x: Float32Array, from: number, to: number): number {
  let max = 0;
  for (let i = Math.max(1, Math.round(from * SR)); i < Math.round(to * SR); i++) max = Math.max(max, Math.abs(x[i]! - x[i - 1]!));
  return max / (0.4 * 2 * Math.sin((Math.PI * HZ) / SR));
}

const edges = (p: Project) => compileProject(p, { mode: 'song' }).audioClips.map((c) => [c.fadeIn ?? 0, c.fadeOut ?? 0].map((b) => Math.round((b * 60_000) / p.tempo)));

const HEAD = { length: 2, audioSourceLength: 1 };
const TAIL = { start: 2, length: 2, audioOffset: 1, audioSourceLength: 1 };

describe('cortar audio sin clic', () => {
  it('dos trozos en su sitio suenan muestra a muestra como el entero', () => {
    const whole = render(project([{ length: 4, audioSourceLength: 2 }]));
    const cut = render(project([HEAD, TAIL]));
    expect(edges(project([HEAD, TAIL]))).toEqual([[0, 0], [0, 5]]);
    let diff = 0;
    for (let i = 0; i < SR * 2; i++) diff = Math.max(diff, Math.abs(whole[i]! - cut[i]!));
    expect(diff).toBe(0);
  });

  it('si la cola se mueve, 5 ms al salir y 2 al entrar, y no hay salto en ningún borde', () => {
    const p = project([HEAD, { ...TAIL, start: 3 }]);
    expect(edges(p)).toEqual([[0, 5], [2, 5]]);
    const x = render(p);
    for (const at of [1, 1.5, 2.5]) expect(jump(x, at - 0.01, at + 0.01), `a ${at} s`).toBeLessThan(2);
    // Sin el arreglo, el mismo borde da un salto de verdad: la medida muerde.
    const raw = compileProject(p, { mode: 'song' });
    for (const c of raw.audioClips) { delete c.fadeIn; delete c.fadeOut; }
    const left = Float32Array.from({ length: SR * SECONDS }, (_, i) => 0.4 * Math.cos((2 * Math.PI * HZ * i) / SR));
    const bare = renderProject(raw, { sampleRate: SR, tailSeconds: 0.1, samples: new Map([['s', { left, right: left.slice(), rate: SR }]]) }).left;
    expect(jump(bare, 0.99, 1.01)).toBeGreaterThan(20);
  });

  it('silenciar o borrar el de al lado deja el borde suelto', () => {
    expect(edges(project([HEAD, { ...TAIL, muted: true }]))).toEqual([[0, 5]]);
    expect(edges(project([HEAD]))).toEqual([[0, 5]]);
  });

  it('un clip que acaba con su archivo, o con fundido propio, se queda como estaba', () => {
    expect(edges(project([{ length: 16 }]))).toEqual([[0, 0]]);
    expect(edges(project([{ length: 40 }]))).toEqual([[0, 0]]);
    expect(edges(project([{ length: 6, audioStretch: true }]))).toEqual([[0, 0]]);
    expect(edges(project([{ ...TAIL, fadeIn: 0.5, fadeOut: 0.25 }]))).toEqual([[250, 125]]);
  });

  it('estirado también, y con otro tempo los milisegundos son los mismos', () => {
    const stretched = (start: number) => [
      { ...HEAD, audioStretch: true }, { ...TAIL, start, audioStretch: true },
    ];
    expect(edges(project(stretched(2), 90))).toEqual([[0, 0], [0, 5]]);
    expect(edges(project(stretched(5), 90))).toEqual([[0, 5], [2, 5]]);
  });

  it('al consolidar un trozo solo, el borde que encajaba sigue encajando', () => {
    const p = project([HEAD, TAIL]);
    const only = compileProject(p, { mode: 'song', clipIds: ['c0'] }).audioClips;
    expect(only).toHaveLength(1);
    expect(only[0]!.fadeOut).toBeUndefined();
  });

  it('un trozo cortísimo no se queda en nada', () => {
    const c = compileProject(project([{ ...TAIL, length: 0.004, audioSourceLength: 0.002 }]), { mode: 'song' }).audioClips[0]!;
    expect(c.fadeIn! + c.fadeOut!).toBeLessThanOrEqual(0.002);
  });
});
