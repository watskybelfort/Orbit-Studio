/** El compositor de la página: qué beats salen, qué hay que bajar para oírlos y qué se dibuja de ellos. */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compileProject, renderProject } from '@orbit/engine';
import { describe, expect, it } from 'vitest';
import { leerCompas } from '../src/anillo/compas';
import { componer, conComando, otraMelodia } from '../src/compositor/componer';
import { FILAS, LARGO, trazoDe } from '../src/compositor/filas';
import { hornear } from '../src/compositor/hornear';
import { GENEROS, golpesDeFabrica, urlDeSonido } from '../src/compositor/kits';
import { beatDePortada, pistaDeVoz, sinVoz } from '../src/estudio/beat';
import { conVoz } from '../src/voz/pista';

const SEMILLAS = Array.from({ length: 60 }, (_, i) => i * 7919);
const horneados = new Map(hornear((archivo) => readFileSync(resolve(import.meta.dirname, '../../../packages/sound-library/factory', archivo))).map((h) => [h.ruta, h.bytes]));

describe.each(GENEROS)('%s', (genero) => {
  const beats = SEMILLAS.map((s) => componer(genero, s, genero, 'es').beat);

  it('todo lo que pide está en la web, y un kit pesa menos que una foto', () => {
    for (const { muestras, proyecto } of beats) {
      expect(muestras.map((m) => m.url).filter((u) => !horneados.has(u))).toEqual([]);
      expect(Object.keys(proyecto.samples).sort()).toEqual(muestras.map((m) => m.id).sort());
      expect(muestras.reduce((n, m) => n + horneados.get(m.url)!.length, 0)).toBeLessThan(160_000);
    }
  });

  it('cuatro compases con batería, bajo, acordes y melodía, y la pista de voz libre', () => {
    for (const { proyecto, partes, largo } of beats) {
      expect(largo).toBe(LARGO);
      expect(Math.max(...Object.values(proyecto.clips).map((c) => c.start + c.length))).toBe(LARGO);
      for (const papel of ['bombo', 'caja', 'hats', 'bajo', 'acordes', 'melodia'] as const) expect(trazoDe(proyecto, partes, papel, largo), papel).not.toBe('');
      expect(leerCompas(proyecto, partes, 0).golpes[0]!.some((v) => v > 0)).toBe(true);
      const voz = pistaDeVoz(proyecto);
      expect(proyecto.channelOrder.some((id) => proyecto.channels[id]!.mixerTrack === voz)).toBe(false);
      expect(proyecto.key).toBeDefined();
    }
  });

  it('otra melodía cambia la melodía, y nada más', () => {
    const c = componer(genero, 7, genero, 'es');
    const { proyecto, partes } = c.beat;
    const trazos = () => FILAS.map(({ papel }) => trazoDe(proyecto, partes, papel, LARGO));
    const antes = trazos();
    const canales = JSON.stringify(proyecto.channels);
    // Una semilla puede dar la misma frase; tres seguidas, no. El comando se aplica sobre este mismo proyecto.
    for (const s of [101, 202, 303]) if (trazos().at(-1) === antes.at(-1)) conComando(c.beat, otraMelodia(c, proyecto, s)!);
    const despues = trazos();
    expect(FILAS.filter((_, i) => antes[i] !== despues[i]).map((f) => f.papel)).toEqual(['melodia']);
    expect(JSON.stringify(proyecto.channels)).toBe(canales);
  });
});

it('los que no llevan grabaciones suenan sin bajar nada', () => {
  for (const genero of ['techno', 'rave'] as const) {
    const { beat } = componer(genero, 3, genero, 'es');
    expect(beat.muestras).toEqual([]);
    const { left } = renderProject(compileProject(beat.proyecto, beat.modo), { sampleRate: 48000, tailSeconds: 0 });
    const media = Math.sqrt(left.reduce((n, v) => n + v * v, 0) / left.length);
    expect(media, genero).toBeGreaterThan(0.03);
    expect(left.every((v) => Math.abs(v) <= 1), genero).toBe(true);
  }
}, 30_000);

it('las baterías viajan en FLAC, por la mitad de lo que pesan', () => {
  const golpes = golpesDeFabrica();
  expect(horneados.size).toBe(golpes.length);
  let wav = 0;
  let flac = 0;
  for (const { id, archivo } of golpes) {
    const b = horneados.get(urlDeSonido(id))!;
    expect(String.fromCharCode(...b.subarray(0, 4)), id).toBe('fLaC');
    flac += b.length;
    wav += readFileSync(resolve(import.meta.dirname, '../../../packages/sound-library/factory', archivo)).length;
  }
  expect(flac / wav).toBeLessThan(0.7);
});

it('un beat de un compás se dibuja cuatro veces', () => {
  const { proyecto, partes, largo } = beatDePortada();
  const golpes = (de: number) => trazoDe(proyecto, partes, 'caja', de).match(/M/g)!.length;
  expect(golpes(largo)).toBe(leerCompas(proyecto, partes).golpes[1]!.filter(Boolean).length * 4);
  expect(trazoDe(proyecto, partes, 'melodia', largo)).toBe('');
});

it('sin la voz, el proyecto queda como antes de abrir el micro', () => {
  const { proyecto } = conVoz(beatDePortada(), { fuerza: 100, afinado: true });
  const puesta = JSON.stringify(proyecto.mixer);
  expect(puesta).toContain('autotune');
  const pista = sinVoz(proyecto).mixer[pistaDeVoz(proyecto)]!;
  expect([...pista.slots, ...pista.inputSlots!].filter(Boolean)).toEqual([]);
  // Y el que está sonando, con su voz, ni se entera.
  expect(JSON.stringify(proyecto.mixer)).toBe(puesta);
});
