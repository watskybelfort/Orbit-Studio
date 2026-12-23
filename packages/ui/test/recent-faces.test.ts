import { createProjectFromTemplate } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { faceLabel, parseFaces, projectFace, withFace, type Face } from '../src/state/recent-faces';

const project = () => {
  const p = structuredClone(createProjectFromTemplate('trap'));
  const [a, b] = Object.values(p.playlistTracks).sort((x, y) => x.order - y.order);
  a!.color = '#ff0000';
  b!.color = 'rgb(1,2,3)';
  const clip = (id: string, playlistTrackId: string, start: number, length: number) => ({ id, kind: 'pattern' as const, playlistTrackId, start, length, muted: false });
  p.clips = Object.fromEntries([clip('1', a!.id, 0, 16), clip('2', a!.id, 16, 16), clip('3', a!.id, 48, 16), clip('4', b!.id, 32, 32)].map((c) => [c.id, c]));
  p.tempo = 141.7;
  p.key = { root: 9, scale: 'Menor natural', source: 'manual' };
  return p;
};

describe('la cara de un reciente', () => {
  it('sale de sus clips: los seguidos se juntan y cada uno lleva su color', () => {
    const face = projectFace(project());
    expect(face.bars).toEqual([[0, 0, 50, '#ff0000'], [0, 75, 25, '#ff0000'], [1, 50, 50, '']]);
    expect(faceLabel(face)).toMatch(/^142 BPM · La/);
  });

  it('sin clips no se inventa un dibujo', () => {
    const p = project();
    p.clips = {};
    expect(projectFace(p).bars).toEqual([]);
  });

  it('va y vuelve de los ajustes, y lo que no se entiende se queda fuera', () => {
    const face = projectFace(project());
    const raw = JSON.parse(JSON.stringify({ a: face, b: null, c: { tempo: 'x', bars: [] }, d: { tempo: 90, key: { root: 3, scale: 'no' }, bars: [[0, 0, 9, 'url(x)'], [9, 0, 1, '']] } }));
    expect(parseFaces(raw)).toEqual({ a: face, d: { tempo: 90, bars: [] } });
    expect(parseFaces('nada')).toEqual({});
  });

  it('guarda la última y suelta las más viejas', () => {
    const face: Face = { tempo: 90, bars: [] };
    const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`p${i}`, face]));
    const paths = Object.keys(withFace(many, 'p3', face));
    expect(paths).toHaveLength(12);
    expect(paths.at(-1)).toBe('p3');
    expect(Object.keys(withFace(many, 'nuevo', face))).not.toContain('p0');
  });
});
