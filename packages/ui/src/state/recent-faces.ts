/**
 * La cara de un proyecto reciente: su arreglo en miniatura, los BPM y la tonalidad.
 *
 * Se saca del proyecto al guardarlo o al abrirlo y se queda en los ajustes, junto a su
 * ruta: así Inicio la enseña sin abrir ningún archivo. De un proyecto del que no se sabe
 * nada no se dibuja nada, y uno sin clips no tiene dibujo.
 */

import { SCALES, projectKeyLabel, type Project } from '@orbit/core';

/** Clave de settings.json. */
export const FACES_KEY = 'recentFaces';
const ROWS = 6;
const BARS = 60;

/** Un clip: en qué fila, dónde empieza y cuánto ocupa (de 0 a 100), y su color ('' = el acento). */
export type FaceBar = [row: number, x: number, width: number, color: string];

export interface Face {
  tempo: number;
  key?: { root: number; scale: string };
  bars: FaceBar[];
}

const COLOR = /^#[0-9a-f]{3,8}$/i;
const round = (v: number): number => Math.round(v * 10) / 10;

export function projectFace(project: Project): Face {
  const clips = Object.values(project.clips).filter((c) => project.playlistTracks[c.playlistTrackId]);
  const used = new Set(clips.map((c) => c.playlistTrackId));
  const tracks = Object.values(project.playlistTracks)
    .filter((t) => used.has(t.id) && t.arrangementId === project.activeArrangementId)
    .sort((a, b) => a.order - b.order)
    .slice(0, ROWS);
  const shown = new Set(tracks.map((t) => t.id));
  const end = Math.max(1, ...clips.filter((c) => shown.has(c.playlistTrackId)).map((c) => c.start + c.length));
  const bars: FaceBar[] = [];
  tracks.forEach((track, row) => {
    const own = clips.filter((c) => c.playlistTrackId === track.id).sort((a, b) => a.start - b.start);
    let last: FaceBar | undefined;
    for (const clip of own) {
      const color = [clip.color, track.color, clip.patternId ? project.patterns[clip.patternId]?.color : undefined].find((c) => c && COLOR.test(c)) ?? '';
      const x = round((clip.start / end) * 100);
      const width = round((clip.length / end) * 100);
      // Pegado al anterior y del mismo color: a este tamaño es la misma barra.
      if (last && last[3] === color && x - (last[1] + last[2]) < 0.6) last[2] = round(Math.max(last[1] + last[2], x + width) - last[1]);
      else bars.push((last = [row, x, width, color]));
    }
  });
  return {
    tempo: Math.round(project.tempo),
    ...(project.key ? { key: { root: project.key.root, scale: project.key.scale } } : null),
    bars: bars.slice(0, BARS),
  };
}

const num = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && v >= min && v <= max;

/** Lo guardado, con lo que se entienda. */
export function parseFaces(raw: unknown): Record<string, Face> {
  const out: Record<string, Face> = {};
  if (typeof raw !== 'object' || raw === null) return out;
  for (const [path, value] of Object.entries(raw)) {
    const face = value as Partial<Face> | null;
    if (!face || !num(face.tempo, 1, 999) || !Array.isArray(face.bars)) continue;
    const bars = face.bars.filter(
      (b): b is FaceBar => Array.isArray(b) && num(b[0], 0, ROWS - 1) && num(b[1], 0, 100) && num(b[2], 0, 100) && (b[3] === '' || COLOR.test(String(b[3]))),
    );
    const key = face.key && num(face.key.root, 0, 11) && face.key.scale in SCALES ? { key: face.key } : null;
    out[path] = { tempo: face.tempo, bars, ...key };
  }
  return out;
}

/** Las que se guardan: algo más que la lista de recientes. */
const KEEP = 12;

/** Con la cara de `path` la última, y sin las más viejas. */
export function withFace(faces: Record<string, Face>, path: string, face: Face): Record<string, Face> {
  const rest = Object.entries(faces).filter(([p]) => p !== path);
  return Object.fromEntries([...rest, [path, face] as const].slice(-KEEP));
}

/** «142 BPM · La menor natural». */
export function faceLabel(face: Face): string {
  return [`${face.tempo} BPM`, face.key && projectKeyLabel({ ...face.key, source: 'manual' })].filter(Boolean).join(' · ');
}
