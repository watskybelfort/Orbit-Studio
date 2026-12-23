/**
 * Grabar con la Playlist delante: que la vista siga a la toma, que la marca
 * «Próxima toma» se lea encima de los clips, que avise si cae tras el final
 * del beat, y que ninguna ayuda diga «R» a secas (el atajo es Alt+R).
 */

import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { applyCommand, createEmptyProject, resolveInputRoutes, type Project } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { followRecording, nextTakeMarker, PAST_BEAT_SUFFIX } from '../src/editors/playlist/take-marker';
import { DEFAULT_RECORD_PREFS, nextTakeCaption, planNextTake, takeStartWarning } from '../src/state/record-plan';
import { planVocalSetup } from '../src/state/vocal';
import { styleOf, THEMES } from './painted';
import { readSource } from './read-source';

describe('followRecording: la Playlist sigue a la toma', () => {
  it('si el cursor se ve, no toca el scroll', () => {
    expect(followRecording(0, 40, 10)).toBe(0);
    expect(followRecording(100, 40, 135)).toBe(100);
  });

  it('la toma en el compás 109 con la vista en 1–10: salta a ella, con margen a la izquierda', () => {
    expect(followRecording(0, 40, 432)).toBe(428);
  });

  it('pasa página al llegar al 90 % del ancho, y nunca a beats negativos', () => {
    expect(followRecording(0, 40, 37)).toBe(33);
    expect(followRecording(50, 40, 1)).toBe(0);
  });

  it('sin ancho medido no mueve nada', () => {
    expect(followRecording(12, 0, 400)).toBe(12);
  });
});

function beatProject(): { p: Project; vozId: string } {
  const p = createEmptyProject('Beat');
  for (const cmd of planVocalSetup(p).commands) applyCommand(p, cmd);
  const tracks = Object.values(p.playlistTracks).sort((a, b) => a.order - b.order);
  const voz = tracks.find((t) => t.name === 'Voz')!;
  const beat = tracks.find((t) => t.id !== voz.id)!;
  // El beat: 120 compases de 4/4 en otra pista.
  p.clips['beat'] = { id: 'beat', kind: 'audio', playlistTrackId: beat.id, start: 0, length: 480, muted: false, sampleId: 'b' };
  // Las tomas llegan hasta el final del beat.
  p.clips['t1'] = { id: 't1', kind: 'audio', playlistTrackId: voz.id, start: 432, length: 48, muted: false, sampleId: 's1' };
  return { p, vozId: voz.id };
}

describe('aviso: la próxima toma cae después del final del beat', () => {
  it('«Seguir después de lo último» tras el compás 120 avisa, con la salida «Desde el cursor»', () => {
    const { p, vozId } = beatProject();
    const warning = takeStartWarning(p, { start: 480, reason: 'tras-lo-ultimo' }, 'continuar', p.activeArrangementId, vozId);
    expect(warning).toMatch(/después del final del beat/);
    expect(warning).toMatch(/compás 120/);
    expect(warning).toMatch(/«Desde el cursor»/);
  });

  it('dentro del beat, en vivo, con loop o en modo cursor no avisa', () => {
    const { p, vozId } = beatProject();
    const arr = p.activeArrangementId;
    expect(takeStartWarning(p, { start: 400, reason: 'tras-lo-ultimo' }, 'continuar', arr, vozId)).toBeNull();
    expect(takeStartWarning(p, { start: 480, reason: 'vivo' }, 'continuar', arr, vozId)).toBeNull();
    expect(takeStartWarning(p, { start: 480, reason: 'loop' }, 'continuar', arr, vozId)).toBeNull();
    expect(takeStartWarning(p, { start: 480, reason: 'cursor' }, 'cursor', arr, vozId)).toBeNull();
  });

  it('sin beat en otras pistas no hay nada que avisar (la propia pista no cuenta)', () => {
    const { p, vozId } = beatProject();
    delete p.clips['beat'];
    expect(takeStartWarning(p, { start: 480, reason: 'tras-lo-ultimo' }, 'continuar', p.activeArrangementId, vozId)).toBeNull();
  });

  it('el plan lo lleva: el rótulo de la Playlist y la línea del botón lo dicen', () => {
    const { p, vozId } = beatProject();
    const plan = planNextTake({
      project: p,
      armed: [{ index: 0, route: resolveInputRoutes(p)[0]! }],
      memory: new Map(),
      vocalPlan: planVocalSetup,
      prefs: DEFAULT_RECORD_PREFS,
      caret: 0,
      playing: false,
    })!;
    expect(plan.target.trackId).toBe(vozId);
    expect(plan.start).toBe(480);
    expect(plan.warning).toMatch(/después del final del beat/);
    const mark = nextTakeMarker(plan, { playing: false, idle: true })!;
    expect(mark.label).toBe(`Próxima toma · compás 121 · ${PAST_BEAT_SUFFIX}`);
    expect(mark.pastBeat).toBe(true);
    expect(nextTakeCaption(plan)).toMatch(/después del final del beat$/);
  });
});

describe('Playlist.tsx: lo que dibuja al grabar', () => {
  const src = readSource('editors/playlist/Playlist.tsx');

  it('la etiqueta «Próxima toma» se pinta DESPUÉS de los clips y con fondo propio', () => {
    const clips = src.indexOf('drawClip(c, y + lane * laneH');
    const ghosts = src.indexOf('if (paintGhost.current) {');
    const label = src.indexOf('ctx.fillText(takeMark.label');
    expect(clips).toBeGreaterThan(0);
    expect(label).toBeGreaterThan(clips);
    expect(label).toBeGreaterThan(ghosts);
    expect(src).toContain("col('--pl-rec-label-bg')");
    // Cada tema y cada estilo le da su color, y literal: el lienzo no resuelve `var()`.
    for (const theme of THEMES) {
      for (const style of ['soft', 'classic'] as const) {
        for (const name of ['--pl-rec-label-bg', '--pl-take-stack']) {
          expect(styleOf(theme, ['.playlist'], name, { style }), `${theme} ${style} ${name}`).toMatch(/^rgba\(/);
        }
      }
    }
  });

  it('sigue a la toma mientras se graba y rotula por pila', () => {
    expect(src).toMatch(/followRecording\(s, viewBeats, beat\)/);
    expect(src).toContain("if (recPhase === 'idle') return;");
    expect(src).toContain('takeStacks(clipsByTrack.get(r.track.id)');
    expect(src).not.toContain('lanes > 1 ? { lane, total: lanes } : undefined);\n      }');
  });

  it('el Apuntador de letras se llama así', () => {
    expect(src).not.toMatch(/teleprompter/i);
  });
});

describe('el atajo de grabar es Alt+R: ninguna ayuda dice «R» a secas', () => {
  const SRC = resolve(__dirname, '../src');
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
  /** Una «R» suelta (no «Alt+R», ni dentro de una palabra o un identificador). */
  const LONE_R = /(?<![\w+.\-/'"`])R(?![\w+.'"`])/;

  it('en los textos de la UI que hablan de grabar', () => {
    const offenders: string[] = [];
    for (const file of walk(SRC).filter((f) => /\.(ts|tsx)$/.test(f))) {
      const rel = file.slice(SRC.length + 1).replace(/\\/g, '/');
      readSource(rel).split('\n').forEach((line, i) => {
        const text = line.trim();
        // Comentarios fuera: explican el porqué («No R a secas…»).
        if (text.startsWith('*') || text.startsWith('//') || text.startsWith('/*')) return;
        if (!/grab/i.test(text) || !LONE_R.test(text)) return;
        // «la R sola es una nota del teclado del PC»: explica, no enseña el atajo.
        if (/la R sola/.test(text)) return;
        offenders.push(`${rel}:${i + 1}: ${text}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('la Playlist vacía enseña Alt+R', () => {
    const src = readSource('editors/playlist/Playlist.tsx');
    expect(src).toContain('Para grabar encima: Alt+R o el botón ● del transporte.');
  });
});
