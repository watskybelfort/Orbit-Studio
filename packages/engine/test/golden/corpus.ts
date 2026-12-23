/**
 * El corpus de la v3.24: proyectos guardados como los dejaba esa versión, para
 * comprobar que siguen abriendo y sonando igual.
 *
 * El banco de al lado (`fixtures.ts`) construye sus proyectos con el código de
 * hoy, así que no ve lo que le pasa a un archivo GUARDADO: un parámetro nuevo
 * que el archivo no trae, una migración de más, un valor por defecto que
 * cambia. Aquí los proyectos son archivos. Los escribió el código de la v3.24.0
 * y **no se regeneran nunca**: si uno deja de sonar igual, lo que cambió es
 * Orbit. Ver «El corpus de la v3.24» en `docs/GOLDEN.md`.
 *
 * Se abren como los abre la app (`parseProject`, con sus migraciones), se
 * compilan y se renderizan con el kernel de verdad, y la huella y las medidas
 * son las del golden (`fingerprint.ts`).
 */

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { parseProject, resolveInputRoutes, type Project } from '@orbit/core';
import { compileProject } from '../../src/compile';
import type { SampleData } from '../../src/dsp/voices';
import { KernelCore, MAX_BLOCK } from '../../src/kernel-core';
import { renderProject, type RenderResult } from '../../src/render/offline';
import { fingerprint, type Fingerprint } from './fingerprint';
import type { Baseline } from './run';

/** Vitest reparte el trabajo por archivos: un grupo, un `corpus-<grupo>.test.ts`. */
export type CorpusGroup = 'plantillas' | 'temas' | 'club' | 'curvas' | 'mezcla';

export interface CorpusEntry {
  name: string;
  /** El archivo, sin `.orbit`. Un proyecto puede dar dos huellas (reproducir y cantar encima). */
  file: string;
  /** Qué hay dentro: lo que se deja de vigilar si falta. */
  covers: string;
  group: CorpusGroup;
  /**
   * `pattern`: el primer patrón, en bucle de una vuelta. `song`: la canción, o
   * el tramo `beats`. `input`: el transporte parado y una voz entrando por la
   * ruta de entrada del proyecto, con «Escucharme» puesto.
   */
  play: 'pattern' | 'song' | 'input';
  beats?: readonly [from: number, to: number];
  tailSeconds: number;
  sampleRate?: number;
}

/** De los beats de los temas largos: el final del verso (o de la subida) y la entrada del hook (o del drop). */
const TO_THE_HOOK = [76, 96] as const;
const TO_THE_DROP = [28, 48] as const;

export const CORPUS: readonly CorpusEntry[] = [
  { name: 'plantilla-trap', file: 'plantilla-trap', covers: 'plantilla de fábrica: 808 con slide, batería y Nova con reverb', group: 'plantillas', play: 'pattern', tailSeconds: 1.5 },
  { name: 'plantilla-boombap', file: 'plantilla-boombap', covers: 'plantilla de fábrica: batería, Rhodes con EQ y bajo', group: 'plantillas', play: 'pattern', tailSeconds: 1 },
  { name: 'plantilla-reggaeton', file: 'plantilla-reggaeton', covers: 'plantilla de fábrica: dembow, sub y órgano con delay', group: 'plantillas', play: 'pattern', tailSeconds: 1.5 },
  { name: 'plantilla-voz-sobre-beat', file: 'plantilla-voz-sobre-beat', covers: 'plantilla de fábrica: la voz entra por el micro a su cadena, con la reverb por envío', group: 'plantillas', play: 'input', tailSeconds: 1.5 },

  { name: 'genero-trap', file: 'genero-trap', covers: 'tema del compositor: trap, verso y hook', group: 'temas', play: 'song', beats: TO_THE_HOOK, tailSeconds: 1 },
  { name: 'genero-reggaeton', file: 'genero-reggaeton', covers: 'tema del compositor: reggaetón, verso y hook, a 48 kHz', group: 'temas', play: 'song', beats: TO_THE_HOOK, tailSeconds: 1, sampleRate: 48000 },
  { name: 'genero-neoperreo', file: 'genero-neoperreo', covers: 'tema del compositor: neoperreo, verso y hook', group: 'temas', play: 'song', beats: TO_THE_HOOK, tailSeconds: 1 },
  { name: 'genero-boombap', file: 'genero-boombap', covers: 'tema del compositor: boom bap, verso y hook', group: 'temas', play: 'song', beats: TO_THE_HOOK, tailSeconds: 1 },
  { name: 'genero-techno', file: 'genero-techno', covers: 'tema del compositor: techno, subida y drop', group: 'club', play: 'song', beats: TO_THE_DROP, tailSeconds: 1 },
  { name: 'genero-rave', file: 'genero-rave', covers: 'tema del compositor: rave, subida y drop, a 48 kHz', group: 'club', play: 'song', beats: TO_THE_DROP, tailSeconds: 1, sampleRate: 48000 },

  { name: 'curvas-instrumentos', file: 'curvas-instrumentos', covers: 'curvas y LFO sobre instrumentos: Prisma con macros, Nova, sinte, sierras, FM, voz, sub, batería, sampler, multisample y Slicer; volumen, pan y rueda del canal; el tempo', group: 'curvas', play: 'song', tailSeconds: 1 },
  { name: 'curvas-efectos', file: 'curvas-efectos', covers: 'curvas y LFO sobre 13 efectos (en pistas y en canales) y sobre la mesa: volumen, pan, ancho y EQ', group: 'curvas', play: 'song', tailSeconds: 1 },
  { name: 'curvas-ganancias', file: 'curvas-ganancias', covers: 'curvas y LFO sobre las ganancias: makeup, drive y salida del Drive, ganancia y ancho del Stereo, ganancia del limitador', group: 'curvas', play: 'song', tailSeconds: 0.5 },

  { name: 'todos-los-efectos', file: 'todos-los-efectos', covers: 'los 17 efectos con valores que no son los de fábrica y mezcla parcial; envíos de todas las formas, sidechain, bus de carpeta y cadena de master', group: 'mezcla', play: 'song', tailSeconds: 1.5 },
  { name: 'slides-y-kits', file: 'slides-y-kits', covers: 'slides y legato, multisample con capas, kit por teclas, Slicer con cortes, recortes del sampler, clips de audio estirados y transpuestos, swing y marcador de tempo', group: 'mezcla', play: 'song', tailSeconds: 1 },
  { name: 'voz-autotune', file: 'voz-autotune', covers: 'voz sintética con Autotune como efecto: Directo, Formantes con mezcla parcial y modo MIDI con la velocidad automatizada', group: 'mezcla', play: 'song', tailSeconds: 1 },
  { name: 'voz-autotune-entrada', file: 'voz-autotune', covers: 'la misma voz por el micro, con EQ, Autotune y compresor en la entrada', group: 'mezcla', play: 'input', tailSeconds: 1 },
];

/** La línea base del corpus: la del golden, más la huella de cada archivo y el porqué de cada cambio aceptado. */
export interface CorpusBaseline extends Omit<Baseline, 'opus' | 'fixtures'> {
  files: Record<string, string>;
  fixtures: Record<string, Baseline['fixtures'][string] & { changes?: { version: string; reason: string }[] }>;
}

const CORPUS_URL = new URL('./corpus/', import.meta.url);
export const CORPUS_BASELINE_URL = new URL('baseline.json', CORPUS_URL);
const FACTORY_URL = new URL('../../../sound-library/factory/', import.meta.url);
export const CORPUS_VOICE = 'voz-sintetica.wav';
const CORPUS_SR = 44100;

/** Un WAV PCM de 16 bits a float, como lo deja `decodeAudioData`. Mono va a los dos lados. */
function readWav(url: URL): SampleData {
  const b = readFileSync(url);
  let channels = 1;
  let rate = CORPUS_SR;
  for (let at = 12; at + 8 <= b.length; ) {
    const id = b.toString('latin1', at, at + 4);
    const size = b.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === 'fmt ') {
      if (b.readUInt16LE(body) !== 1 || b.readUInt16LE(body + 14) !== 16) throw new Error(`${url.pathname}: no es PCM de 16 bits`);
      channels = b.readUInt16LE(body + 2);
      rate = b.readUInt32LE(body + 4);
    } else if (id === 'data') {
      const frames = Math.floor(Math.min(size, b.length - body) / 2 / channels);
      const left = new Float32Array(frames);
      const right = channels > 1 ? new Float32Array(frames) : left;
      for (let i = 0; i < frames; i++) {
        left[i] = b.readInt16LE(body + i * 2 * channels) / 32768;
        if (channels > 1) right[i] = b.readInt16LE(body + i * 2 * channels + 2) / 32768;
      }
      return { left, right, rate };
    }
    at = body + size + (size & 1);
  }
  throw new Error(`${url.pathname}: WAV sin datos`);
}

/** El proyecto, abierto como en la app, y el audio que nombra. */
export function openCorpus(file: string): { project: Project; samples: Map<string, SampleData> } {
  const project = parseProject(readFileSync(new URL(`${file}.orbit`, CORPUS_URL), 'utf8'));
  const samples = new Map<string, SampleData>();
  for (const ref of Object.values(project.samples)) {
    const [scheme, path] = [ref.path.slice(0, ref.path.indexOf(':')), ref.path.slice(ref.path.indexOf(':') + 1)];
    if (scheme !== 'factory' && scheme !== 'qa') throw new Error(`${file}: el sample "${ref.id}" no es de fábrica ni del corpus`);
    samples.set(ref.id, readWav(new URL(path, scheme === 'factory' ? FACTORY_URL : CORPUS_URL)));
  }
  return { project, samples };
}

/** La voz del corpus entrando por la ruta de entrada del proyecto, con el monitor puesto y el transporte parado. */
function singInto(project: Project, tailSeconds: number, sampleRate: number): RenderResult {
  const voice = readWav(new URL(CORPUS_VOICE, CORPUS_URL)).left;
  const core = new KernelCore(sampleRate);
  core.handleMessage({ type: 'snapshot', project: compileProject(project, { mode: 'song' }) });
  core.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 1, gain: 1 });
  core.handleMessage({
    type: 'setInputRoutes',
    routes: resolveInputRoutes(project, { channelCount: 1 }).map((r) => ({ srcL: r.srcL, srcR: r.srcR, mixerTrack: r.mixerTrack, gain: r.gain, monitor: true })),
  });
  const blocks = Math.ceil((voice.length + tailSeconds * sampleRate) / MAX_BLOCK);
  const left = new Float32Array(blocks * MAX_BLOCK);
  const right = new Float32Array(blocks * MAX_BLOCK);
  const mic = new Float32Array(MAX_BLOCK);
  for (let b = 0; b < blocks; b++) {
    const at = b * MAX_BLOCK;
    for (let i = 0; i < MAX_BLOCK; i++) mic[i] = voice[at + i] ?? 0;
    core.process(left.subarray(at, at + MAX_BLOCK), right.subarray(at, at + MAX_BLOCK), MAX_BLOCK, [mic]);
  }
  core.dispose();
  return { left, right, sampleRate };
}

export function renderCorpus(entry: CorpusEntry): RenderResult {
  const { project, samples } = openCorpus(entry.file);
  const sampleRate = entry.sampleRate ?? CORPUS_SR;
  if (entry.play === 'input') return singInto(project, entry.tailSeconds, sampleRate);
  const compiled = compileProject(
    project,
    entry.play === 'pattern' ? { mode: 'pattern', patternId: project.patternOrder[0]! } : { mode: 'song' },
  );
  return renderProject(compiled, {
    sampleRate,
    tailSeconds: entry.tailSeconds,
    samples,
    ...(entry.beats ? { startBeat: entry.beats[0], endBeat: entry.beats[1] } : null),
  });
}

export function corpusFingerprint(entry: CorpusEntry): Fingerprint {
  const res = renderCorpus(entry);
  return fingerprint(res.left, res.right, res.sampleRate);
}

/**
 * sha256 de cada archivo del corpus, por nombre: es lo que delata que alguien
 * lo tocó. En los `.orbit` se mira el texto con fines de línea de Unix, que
 * git los cambia al sacarlos en Windows.
 */
export function corpusFiles(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of readdirSync(CORPUS_URL).sort()) {
    if (name === 'baseline.json') continue;
    const bytes = readFileSync(new URL(name, CORPUS_URL));
    const data = name.endsWith('.orbit') ? bytes.toString('utf8').replace(/\r\n/g, '\n') : bytes;
    out[name] = createHash('sha256').update(data).digest('hex');
  }
  return out;
}
