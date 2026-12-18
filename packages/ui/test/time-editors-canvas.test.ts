/**
 * Los editores de tiempo que no habían pasado a `fitCanvas` (03-H6, 00-H1),
 * su cursor de reproducción (03-H12) y lo que el crítico externo pidió en el
 * Editor de audio y en Automatización (C-16, C-28).
 *
 * La aritmética (segundo de fuente bajo el cursor, marcas del eje, dB) se
 * prueba como función pura; el cableado de los lienzos, sobre el texto.
 */

import { describe, expect, it } from 'vitest';
import { sourceSecAtSongBeat, projectTempoMap } from '../src/editors/clip-slice';
import { timeAxisTicks } from '../src/editors/automation/curve-tools';
import { gainToDbLabel } from '@orbit/core';
import { readSource } from './read-source';

const MAP = projectTempoMap([], 120); // 0,5 s por beat

describe('sourceSecAtSongBeat: dónde va la canción dentro de un clip de audio', () => {
  const clip = { start: 4, length: 4, audioOffset: 1, audioSourceLength: undefined, audioStretch: false };

  it('fuera del clip no hay cursor', () => {
    expect(sourceSecAtSongBeat(clip, 3.99, 10, MAP, 120)).toBeNull();
    expect(sourceSecAtSongBeat(clip, 8, 10, MAP, 120)).toBeNull();
  });

  it('sin stretch, a tiempo real desde el offset', () => {
    expect(sourceSecAtSongBeat(clip, 4, 10, MAP, 120)).toBeCloseTo(1, 9);
    expect(sourceSecAtSongBeat(clip, 6, 10, MAP, 120)).toBeCloseTo(2, 9);
  });

  it('con stretch, la parte proporcional de la ventana de fuente', () => {
    const stretched = { ...clip, audioSourceLength: 4, audioStretch: true };
    // El clip dura 2 s y reparte 4 s de fuente: a mitad de clip, 2 s de fuente.
    expect(sourceSecAtSongBeat(stretched, 6, 10, MAP, 120)).toBeCloseTo(3, 9);
  });

  it('sin stretch y pasado el final del audio, nada', () => {
    const short = { ...clip, audioOffset: 9 };
    expect(sourceSecAtSongBeat(short, 7, 10, MAP, 120)).toBeNull();
  });
});

describe('eje de tiempo de la automatización alineado a la canción', () => {
  it('un clip de 4 beats en el compás 2 rotula «2» y sus beats, no un «0» suelto', () => {
    const ticks = timeAxisTicks(4, 4, 4, 60);
    expect(ticks.map((t) => t.label)).toEqual(['2', '2.2', '2.3', '2.4', '3']);
    expect(ticks[0]).toMatchObject({ time: 0, bar: true });
  });

  it('un clip que empieza a mitad de compás alinea sus marcas a los beats de la canción', () => {
    const ticks = timeAxisTicks(5.5, 3, 4, 60);
    expect(ticks.map((t) => t.time)).toEqual([0.5, 1.5, 2.5]);
    expect(ticks.map((t) => t.label)).toEqual(['2.3', '2.4', '3']);
  });

  it('con poco sitio, solo compases y sin rótulo de beat', () => {
    const ticks = timeAxisTicks(0, 32, 4, 6);
    expect(ticks.every((t) => t.bar)).toBe(true);
    expect(ticks.map((t) => t.label).slice(0, 3)).toEqual(['1', '2', '3']);
  });
});

describe('volumen en dB', () => {
  it('la unidad es 0 dB, la mitad -6, el doble +6 y el cero -∞', () => {
    expect(gainToDbLabel(1)).toBe('0.0 dB');
    expect(gainToDbLabel(0.5)).toBe('-6.0 dB');
    expect(gainToDbLabel(2)).toBe('+6.0 dB');
    expect(gainToDbLabel(0)).toBe('-∞ dB');
  });

  it('el editor de automatización deja el formato a formatParamRef de core (que da dB)', () => {
    const src = readSource('editors/automation/AutomationEditor.tsx');
    expect(src).toContain('return ref ? formatParamRef(ref, project, norm) : norm.toFixed(2);');
    expect(src).not.toContain('gainToDbLabel');
  });
});

describe('lienzos de Automatización, Audio y notas de voz', () => {
  const files = [
    'editors/automation/AutomationEditor.tsx',
    'editors/audio/AudioEditor.tsx',
    'editors/audio/VocalNotesView.tsx',
  ];

  for (const file of files) {
    it(`${file}: fitCanvas y sin el patrón de realojo por dibujo`, () => {
      const src = readSource(file);
      expect(src).toContain('fitCanvas(');
      expect(src).not.toMatch(/\.width !== [^;\n]*\* ?dpr/);
      expect(src).not.toMatch(/canvas\.width = [^;\n]*\* ?dpr/);
      expect(src).not.toContain('window.devicePixelRatio');
      expect(src).toContain('TokenCache');
      expect(src).toContain('watchCanvasEnvironment(');
    });
  }

  for (const file of ['editors/automation/AutomationEditor.tsx', 'editors/audio/AudioEditor.tsx']) {
    it(`${file}: capa del cursor de reproducción con su bucle`, () => {
      const src = readSource(file);
      expect(src).toContain('playheadSignature(');
      expect(src).toMatch(/if \(!playing \|\| playMode !== 'song'\) return;/);
      expect(src).toContain('cancelAnimationFrame(raf)');
    });
  }

  it('el lienzo de la onda y el de notas van posicionados (sin bucle de ResizeObserver, C-28)', () => {
    const ae = readSource('editors/audio/audio-editor.css');
    expect(ae).toMatch(/\.ae-wave,\s*\.ae-wave-overlay \{[^}]*position: absolute;/);
    expect(ae).toMatch(/\.ae-wave-wrap \{[^}]*min-height: 140px;/);
    const vn = readSource('editors/audio/vocal-notes.css');
    expect(vn).toMatch(/\.vt-canvas \{[^}]*position: absolute;/);
  });

  it('la barra del Editor de audio va en dos filas que no encogen sus botones (C-16)', () => {
    const ae = readSource('editors/audio/audio-editor.css');
    expect(ae).toMatch(/\.ae-toolbar-row > \* \{\s*flex: none;/);
    expect(ae).toMatch(/\.ae-toolbar-row \.tbtn \{\s*white-space: nowrap;/);
    const tsx = readSource('editors/audio/AudioEditor.tsx');
    expect(tsx.match(/className="ae-toolbar-row"/g)).toHaveLength(2);
  });
});
