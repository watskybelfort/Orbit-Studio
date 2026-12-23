/**
 * Un beat nuevo, con el compositor de la app: cuatro compases montados en un
 * proyecto con los mismos comandos que manda ella.
 *
 * Una sola diferencia, y es de peso: donde la app pondría un instrumento grabado
 * (unas cuerdas son 5,7 MB), aquí va otro sonido de la lista de ese género que
 * toca un sinte. La batería grabada sí viene, en FLAC.
 */

import { type Command, createEmptyProject, type Project, ProjectStore, setLocale } from '@orbit/core';
import { type BeatPlan, composeBeat, type PlanPart, recomposePart } from '../../../../packages/sound-library/src/composer/compose';
import { resolvePreset } from '../../../../packages/sound-library/src/composer/genres';
import { type AppliedBeat, planToCommands, replacePartCommands } from '../../../../packages/sound-library/src/composer/plan-commands';
import { COMPAS, type Fuente, type Partes } from '../anillo/compas';
import type { Idioma } from '../datos/rutas';
import { type Beat, mesaComun } from '../estudio/beat';
import { type Genero, urlDeSonido } from './kits';

const COMPASES = 4;
/** Sin efectos: en una vuelta de cuatro compases no hay subida ni caída que contar. */
const PARTES = ['kick', 'snare', 'hats', 'perc', 'bass', 'chords', 'melody'] as const;

export interface Compuesto {
  genero: Genero;
  beat: Beat;
  plan: BeatPlan;
  montado: AppliedBeat;
  /** La semilla de la melodía, si se ha pedido otra. Con ella y la del plan el beat se vuelve a componer igual. */
  melodia: number | null;
}

/** De qué composición sale cada beat. Por sus partes, que siguen siendo las mismas al abrir el micro o editar. */
const compuestos = new WeakMap<Partes, Compuesto>();
export const compuestoDe = (beat: Beat): Compuesto | null => compuestos.get(beat.partes) ?? null;

/** La misma parte, tocada por un sinte si pedía un instrumento grabado. */
function conSinte(parte: PlanPart, { genre, seed }: BeatPlan): PlanPart {
  if (!parte.sound.zones) return parte;
  const lista = resolvePreset(genre).sounds[parte.role as 'bass' | 'chords' | 'melody'].filter((s) => s.kind !== 'sampler');
  const { kind, preset, params, volume } = lista[seed % lista.length]!;
  return { ...parte, sound: { kind, ...(preset ? { preset } : null), params: { ...params }, volume: volume ?? 0.78 } };
}

/** `nombre`: el del género en el idioma de la página, que es también el del proyecto. */
export function componer(genero: Genero, semilla: number, nombre: string, idioma: Idioma): Compuesto {
  // Las pistas se llaman como las llama la app en ese idioma.
  setLocale(idioma);
  const plan = composeBeat({ genre: genero, seed: semilla, shape: 'loop', loopBars: COMPASES, roles: PARTES });
  plan.parts = plan.parts.map((p) => conSinte(p, plan));

  const store = new ProjectStore(mesaComun(createEmptyProject(nombre)));
  const { commands, applied, samples } = planToCommands(store.project, plan, { setGenre: true });
  store.dispatch({ type: 'batch', label: nombre, commands });

  const fuente = (papel: string): Fuente | null => {
    const p = applied.parts.find((x) => x.role === papel);
    return p ? { canal: p.channelId, patron: Object.values(p.patterns)[0]! } : null;
  };
  const c: Compuesto = {
    genero,
    plan,
    melodia: null,
    montado: applied,
    beat: {
      nombre,
      proyecto: store.project,
      modo: { mode: 'song' },
      largo: COMPASES * COMPAS,
      partes: { golpes: [fuente('kick'), fuente('snare'), fuente('hats')], bajo: fuente('bass'), perc: fuente('perc'), acordes: fuente('chords'), melodia: fuente('melody') },
      muestras: samples.map(({ id }) => ({ id, url: urlDeSonido(id) })),
    },
  };
  compuestos.set(c.beat.partes, c);
  return c;
}

/** Un beat que aún no suena, con un comando encima. */
export function conComando(beat: Beat, comando: Command): Beat {
  const store = new ProjectStore(beat.proyecto);
  store.dispatch(comando);
  return { ...beat, proyecto: store.project };
}

/** Otra melodía sobre el mismo beat: los comandos que la cambian en `proyecto`. Lo demás ni se toca. */
export function otraMelodia(de: Compuesto, proyecto: Project, semilla: number): Command | null {
  const parte = recomposePart(de.plan, 'melody', semilla);
  const montada = de.montado.parts.find((p) => p.role === 'melody');
  if (!parte || !montada) return null;
  de.melodia = semilla;
  de.plan = { ...de.plan, parts: de.plan.parts.map((p) => (p.role === 'melody' ? { ...parte, sound: p.sound } : p)) };
  return { type: 'batch', label: 'Melodía', commands: replacePartCommands(proyecto, montada, parte) };
}
