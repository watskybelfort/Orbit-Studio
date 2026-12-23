/** Lo que se lleva quien visita: un `.orbit` que la app abre, un MIDI con las mismas notas y un enlace que no se cree nada. */

import { decodeMidi, parseProject, ProjectStore, newId } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { comandoDeGolpe, leerCompas } from '../src/anillo/compas';
import { componer, otraMelodia } from '../src/compositor/componer';
import { abrirEnlace, escribirEnlace, leerEnlace } from '../src/compositor/enlace';
import { FILAS, trazoDe } from '../src/compositor/filas';
import { type Genero, GENEROS } from '../src/compositor/kits';
import { enMidi, enOrbit } from '../src/compositor/llevar';
import { ARCO_LUFS, parteDe } from '../src/compositor/medidor';
import { type Beat, beatDePortada, pistaDeVoz } from '../src/estudio/beat';
import { conVoz } from '../src/voz/pista';

const NOMBRES = Object.fromEntries(GENEROS.map((g) => [g, g])) as Record<Genero, string>;
const beats = (): Beat[] => [beatDePortada(), ...GENEROS.map((g) => componer(g, 12345, g, 'es').beat)];
const dibujo = ({ proyecto, partes, largo }: Beat) => FILAS.map(({ papel }) => trazoDe(proyecto, partes, papel, largo));
const notas = (p: Beat['proyecto']) => Object.values(p.patterns).flatMap((x) => Object.values(x.notes)).reduce((n, x) => n + x.length, 0);
/** Un glide va en el MIDI como rueda de tono sobre la nota de antes, no como otra nota. */
const deslizadas = (p: Beat['proyecto']) => Object.values(p.patterns).flatMap((x) => Object.values(x.notes)).flat().filter((n) => n.slide).length;

describe('el archivo', () => {
  it('se abre como cualquier proyecto de Orbit, con todas sus notas y algo en la Playlist', () => {
    for (const beat of beats()) {
      const p = parseProject(enOrbit(beat, beat.proyecto));
      expect(p.meta.title).toBe(beat.nombre);
      expect(p.tempo).toBe(beat.proyecto.tempo);
      expect(notas(p)).toBe(notas(beat.proyecto));
      expect(Object.values(p.clips).length).toBeGreaterThan(0);
      // Las grabaciones se piden por la ruta con la que la app las trae de fábrica.
      for (const s of Object.values(p.samples)) expect(s.path).toMatch(/^factory:/);
    }
  });

  it('con el micro abierto, la voz no se va en él', () => {
    const { beat } = componer('trap', 1, 'Trap', 'es');
    const p = parseProject(enOrbit(beat, conVoz(beat, { fuerza: 100, afinado: true }).proyecto));
    const pista = p.mixer[pistaDeVoz(p)]!;
    expect([...pista.slots, ...(pista.inputSlots ?? [])].filter(Boolean)).toEqual([]);
  });

  it('el MIDI lleva las mismas notas y ninguna de más', () => {
    for (const beat of beats()) {
      const midi = decodeMidi(enMidi(beat, beat.proyecto));
      const veces = beat.modo.mode === 'pattern' ? 4 : 1;
      expect(midi.tracks.reduce((n, t) => n + t.notes.length, 0), beat.nombre).toBe((notas(beat.proyecto) - deslizadas(beat.proyecto)) * veces);
    }
  });
});

describe('el enlace', () => {
  const ida = (beat: Beat) => escribirEnlace(beat, beat.proyecto);
  const vuelta = (hash: string) => abrirEnlace(leerEnlace(hash)!, NOMBRES, 'es');

  it('devuelve el mismo beat, también con golpes puestos y quitados y otra melodía', () => {
    for (const beat of beats()) {
      const store = new ProjectStore(beat.proyecto);
      for (const [carril, paso, poner] of [[0, 3, true], [1, 15, true], [0, 0, false], [2, 4, false]] as const) {
        const c = comandoDeGolpe(store.project, beat.partes, { carril, paso }, poner, newId);
        if (c) store.dispatch(c);
      }
      const otra = vuelta(ida(beat));
      expect(otra.nombre).toBe(beat.nombre);
      expect(leerCompas(otra.proyecto, otra.partes, 0).golpes.map((f) => f.map(Boolean))).toEqual(leerCompas(beat.proyecto, beat.partes, 0).golpes.map((f) => f.map(Boolean)));
      expect(dibujo(otra).slice(4)).toEqual(dibujo(beat).slice(4));
      expect(ida(otra)).toBe(ida(beat));
    }
    const c = componer('rave', 99, 'rave', 'es');
    // Dos veces: la segunda no depende de la primera.
    for (const s of [5, 6]) new ProjectStore(c.beat.proyecto).dispatch(otraMelodia(c, c.beat.proyecto, s)!);
    expect(dibujo(vuelta(ida(c.beat)))).toEqual(dibujo(c.beat));
  });

  it('lo que no casa entero se descarta', () => {
    const bueno = '#beat=techno.1a..000000000001.000000000002';
    expect(leerEnlace(bueno)).toEqual({ genero: 'techno', semilla: 46, melodia: null, puestos: 1n, quitados: 2n });
    for (const malo of [
      '', '#beat=', `${bueno}0`, ` ${bueno}`, `${bueno}\n`, `${bueno}&x=<script>`, bueno.replace('techno', 'polka'), bueno.replace('techno', '__proto__'), bueno.replace('techno', 'TECHNO'),
      bueno.replace('1a', '-1'), bueno.replace('1a', 'zzzzzz'), bueno.replace('1a', 'zzzzzzz'), bueno.replace('1a..', '1a.zzzzzz.'), bueno.replace('000000000002', '000000000001'), bueno.replace('000000000001', '00000000000g'),
    ]) expect(leerEnlace(malo), malo).toBeNull();
  });
});

it('el aro va de -36 a 0, y la marca está en -14', () => {
  expect([-50, -36, -18, 0, 3].map(parteDe)).toEqual([0, 0, 0.5, 1, 1]);
  expect(ARCO_LUFS.marca).toBeCloseTo(22 / 36);
});
