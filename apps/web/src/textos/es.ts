/**
 * Todo lo que dice la web, en español. `en.ts` lleva las mismas claves: lo
 * obliga el tipo `Textos`, así que una frase nueva sin traducir no compila.
 *
 * Reglas de la casa (docs/AUDIT/2026-12-23/09-web.md §4.4 y §17): sin rayas
 * largas, titulares de ocho palabras como mucho, párrafos de veinticinco, y
 * nada que no se pueda señalar en el código. Las comprueba `test/textos.test.ts`.
 */
export const es = {
  inicio: {
    titulo: 'Orbit Studio, DAW gratis para Windows con afinador de voz',
    descripcion:
      'Haz beats de trap, reggaetón, boom bap y techno, graba tu voz afinada y separa canciones en pistas. Gratis, de código abierto y sin cuenta.',
  },
  beat: {
    titular1: 'Haz el beat.',
    titular2: 'Canta encima.',
    texto:
      'Un DAW para Windows, gratis, de código abierto y sin cuenta. Con sonidos, afinador de voz y compositor.',
    descargar: 'Descargar gratis',
    play: 'Dale al play',
    para: 'Para',
  },
} as const;

type Forma<T> = { readonly [K in keyof T]: T[K] extends string ? string : Forma<T[K]> };

/** La forma que tiene que cumplir cada idioma. */
export type Textos = Forma<typeof es>;
