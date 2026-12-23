/**
 * Las plantillas de proyecto suenan donde están escritas (PLG-01).
 *
 * Salían con la reverb y el delay a mezcla 1: el órgano del reggaetón, escrito
 * a contratiempo (0,5 · 1,5 · 2,5 · 3,5), sonaba en 1 · 2 · 3 · 4, y una voz
 * grabada en el tiempo 0 se oía en el tiempo 1, con silencio digital en su
 * sitio. Quien estrenaba Orbit con «Voz sobre beat» creía que era su latencia.
 */

import { describe, expect, it } from 'vitest';
import { createProjectFromTemplate, newId, PROJECT_TEMPLATES, type Project } from '@orbit/core';
import { compileProject } from '../src/compile';
import { renderProject, trackStemProject, type RenderResult } from '../src/render/offline';
import type { SampleData } from '../src/dsp/voices';

const SR = 44100;

/** La plantilla sin su limitador de master, para medir cada pista a su nivel. */
function plantilla(id: string): Project {
  const project = createProjectFromTemplate(id);
  project.mixer[0]!.slots.fill(null);
  return project;
}

/** El patrón de la plantilla con una sola pista de mixer sonando. */
function pista(project: Project, trackIndex: number): RenderResult {
  const compiled = compileProject(project, { mode: 'pattern', patternId: project.patternOrder[0]! });
  return renderProject(trackStemProject(compiled, trackIndex), { sampleRate: SR, tailSeconds: 0.5 });
}

function pico(x: Float32Array, desde = 0, hasta = x.length): number {
  let p = 0;
  for (let i = Math.max(0, Math.floor(desde)); i < Math.min(x.length, hasta); i++) p = Math.max(p, Math.abs(x[i]!));
  return p;
}

const dB = (v: number): number => 20 * Math.log10(v + 1e-12);

/** Primer instante (en muestras) en el que la pista pasa del 5 % de su pico dentro de un tramo. */
function primerAtaque(x: Float32Array, desde = 0, hasta = x.length): number {
  const umbral = pico(x, desde, hasta) * 0.05;
  for (let i = Math.max(0, Math.floor(desde)); i < Math.min(x.length, hasta); i++) if (Math.abs(x[i]!) > umbral) return i;
  return -1;
}

/** Una palmada de verdad para la pista de voz: 60 ms de ruido que cae. */
function palmada(): SampleData {
  const out = new Float32Array(SR);
  let semilla = 7;
  for (let i = 0; i < SR * 0.06; i++) {
    semilla = (semilla * 16807) % 2147483647;
    out[i] = ((semilla / 2147483647) * 2 - 1) * 0.6 * Math.exp(-i / (SR * 0.012));
  }
  return { left: out, right: out, rate: SR };
}

describe('las plantillas suenan donde están escritas', () => {
  const melodicas = PROJECT_TEMPLATES.flatMap((t) => {
    const project = createProjectFromTemplate(t.id);
    return project.channelOrder
      .map((id) => project.channels[id]!)
      .filter((c) => c.kind !== 'drums')
      .map((c) => ({ plantilla: t.id, canal: c.name }));
  });

  it('hay pistas melódicas que medir en las tres plantillas de beat', () => {
    expect(new Set(melodicas.map((m) => m.plantilla))).toEqual(new Set(['trap', 'boombap', 'reggaeton']));
  });

  it.each(melodicas)('$plantilla · $canal: el primer ataque cae a menos de 10 ms de su nota', ({ plantilla: id, canal }) => {
    const project = plantilla(id);
    const channelId = project.channelOrder.find((c) => project.channels[c]!.name === canal)!;
    const notas = project.patterns[project.patternOrder[0]!]!.notes[channelId]!;
    const beat = (60 / project.tempo) * SR;
    const escrita = Math.min(...notas.map((n) => n.start)) * beat;
    const { left } = pista(project, project.channels[channelId]!.mixerTrack);
    expect(Math.abs(primerAtaque(left) - escrita) / SR).toBeLessThan(0.01);
  });

  /** Cuánto queda del sonido original en la pista con sus efectos (1 = idéntica, 0 = nada). */
  function parecidoConLaSeca(id: string, canal: string): number {
    const project = plantilla(id);
    const { mixerTrack } = Object.values(project.channels).find((c) => c.name === canal)!;
    const con = pista(project, mixerTrack).left;
    for (const slot of project.mixer[mixerTrack]!.slots) if (slot) slot.enabled = false;
    const seca = pista(project, mixerTrack).left;
    let xy = 0, xx = 0, yy = 0;
    for (let i = 0; i < Math.min(con.length, seca.length); i++) {
      xy += con[i]! * seca[i]!;
      xx += con[i]! ** 2;
      yy += seca[i]! ** 2;
    }
    return xy / Math.sqrt(xx * yy);
  }

  it.each([
    ['reggaeton', 'Órgano'],
    ['trap', 'Campana'],
  ])('%s · %s: el instrumento manda y su efecto va detrás', (id, canal) => {
    const parecido = parecidoConLaSeca(id, canal);
    expect(parecido).toBeGreaterThan(0.9);
    // Y el efecto se sigue oyendo: no son la misma señal.
    expect(parecido).toBeLessThan(0.9999);
  });

  it('una voz grabada en el tiempo 0 se oye en el tiempo 0, no un tiempo después', () => {
    const project = plantilla('voz-sobre-beat');
    const voz = Object.values(project.playlistTracks).find((t) => t.name === 'Voz')!;
    const sampleId = newId();
    const clipId = newId();
    project.clips[clipId] = {
      id: clipId, kind: 'audio', playlistTrackId: voz.id, start: 0, length: 2, muted: false, sampleId, audioGain: 1,
    };
    const { left } = renderProject(compileProject(project, { mode: 'song' }), {
      sampleRate: SR, tailSeconds: 1, samples: new Map([[sampleId, palmada()]]),
    });
    const beat = (60 / project.tempo) * SR;
    expect(primerAtaque(left) / SR).toBeLessThan(0.01);
    const enSuSitio = dB(pico(left, 0, beat * 0.5));
    const eco = dB(pico(left, beat, beat * 1.5));
    expect(enSuSitio).toBeGreaterThan(-12);
    expect(enSuSitio - eco).toBeGreaterThan(10);
  });

  it('una reverb o un delay a mezcla 1 solo está donde la señal llega por envío', () => {
    for (const t of PROJECT_TEMPLATES) {
      const project = createProjectFromTemplate(t.id);
      const conSonido = new Set([
        ...Object.values(project.channels).map((c) => c.mixerTrack),
        ...Object.values(project.playlistTracks).map((p) => p.mixerTrack ?? 0),
      ]);
      const recibeEnvios = new Set(project.mixer.flatMap((m) => m.sends.map((s) => s.target)));
      project.mixer.forEach((track, i) => {
        for (const slot of track.slots) {
          if (!slot || !['reverb', 'delay', 'convolver', 'chorus'].includes(slot.kind) || slot.mix < 1) continue;
          expect(recibeEnvios.has(i) && !conSonido.has(i), `${t.id}: ${slot.kind} a 1 en la pista ${i}`).toBe(true);
        }
      });
    }
  });
});
