/**
 * Todo lo que dice la web, en español. `en.ts` lleva las mismas claves: lo
 * obliga el tipo `Textos`, así que una frase nueva sin traducir no compila.
 *
 * Reglas de la casa (docs/AUDIT/2026-12-23/09-web.md §4.4 y §17): sin rayas
 * largas, titulares de ocho palabras como mucho, párrafos de veinticinco, y
 * nada que no se pueda señalar en el código. Las comprueba `test/textos.test.ts`.
 */
export const es = {
  comun: {
    saltar: 'Saltar al contenido',
    inicio: 'Orbit Studio, página de inicio',
    otroIdioma: 'English',
    menu: 'Menú',
    codigo: 'Código',
  },
  inicio: {
    titulo: 'Orbit Studio, DAW gratis para Windows con afinador de voz',
    descripcion:
      'Haz beats de trap, reggaetón, boom bap y techno, graba tu voz afinada y separa canciones en pistas. Gratis, de código abierto y sin cuenta.',
    tarjeta: 'El logo de Orbit abierto en un compás de trap. Haz el beat. Canta encima.',
  },
  beat: {
    titular1: 'Haz el beat.',
    titular2: 'Canta encima.',
    texto:
      'Un DAW para Windows, gratis, de código abierto y sin cuenta. Con sonidos, afinador de voz y compositor.',
    descargar: 'Descargar gratis',
    enviar: 'Enviármelo al PC',
    copiado: 'Enlace copiado',
    play: 'Dale al play',
    para: 'Para',
    pista: 'Toca un hueco para poner un golpe.',
    sinMotor: 'Este navegador no puede con el motor. Aquí tienes el mismo beat grabado.',
    sinRed: 'El motor no ha llegado. Vuelve a pulsar.',
    grabado: 'El beat de esta página, grabado con Orbit',
    compas: 'Compás de 16 pasos. Flechas para moverte, espacio para poner o quitar un golpe.',
    carriles: { bombo: 'Bombo', caja: 'Caja', hats: 'Hi-hat' },
    paso: 'paso',
    suena: 'Suena',
    parado: 'Parado',
    volumen: 'Volumen',
  },
  app: {
    enlace: 'La app',
    titular: 'Así es por dentro.',
    texto: 'Rack, piano roll, playlist y mixer, colocados como los conoces de FL.',
    desliza: 'Desliza para verla entera.',
    imagen: 'La ventana de Orbit Studio con un beat abierto: el Channel Rack, la Playlist y el Mixer.',
  },
  privacidad: {
    enlace: 'Privacidad',
    titulo: 'Privacidad en la web de Orbit Studio',
    descripcion: 'La web de Orbit Studio no tiene cookies, analítica, cuentas ni formularios. Esto es lo poco que ve quien la sirve.',
    titular: 'No guardamos nada de ti.',
    texto: 'Esta web no tiene cookies, analítica, cuentas ni formularios. Tampoco carga nada de otras webs.',
    politica: 'Su política de privacidad',
    puntos: {
      sonido: {
        titular: 'El beat lo hace tu navegador.',
        texto: 'El motor de Orbit funciona en tu equipo. Lo que tocas en el anillo no se envía a ningún sitio.',
      },
      tema: {
        titular: 'Solo se recuerda el tema.',
        texto: 'Si eliges claro u oscuro, lo guarda tu navegador. Al volver a «Sistema» se borra.',
      },
      servidor: {
        titular: 'Cloudflare entrega la página.',
        texto: 'Para hacerlo ve tu dirección IP y qué navegador usas, como cualquier servidor.',
      },
      descarga: {
        titular: 'La descarga está en GitHub.',
        texto: 'Al pulsar «Descargar gratis» pasas a su web, que ve lo mismo y tiene sus propias normas.',
      },
      dudas: {
        titular: '¿Tienes una duda?',
        texto: 'Pregunta en el repositorio. Es público, así que no escribas ahí datos tuyos.',
        enlace: 'Abrir una pregunta en GitHub',
      },
    },
  },
  perdida: {
    titulo: 'Página no encontrada, Orbit Studio',
    descripcion: 'Esta dirección no existe en la web de Orbit Studio.',
    titular1: 'Este compás',
    titular2: 'está vacío.',
    texto: 'La página que buscas no está aquí. Llénalo tú, o vuelve al principio.',
    volver: 'Volver al inicio',
  },
  pie: {
    licencia: 'Código abierto, licencia Apache 2.0',
    marcas: 'FL Studio es marca de Image-Line. Orbit Studio no tiene relación con ella.',
    tema: 'Tema',
    temas: { sistema: 'Sistema', claro: 'Claro', oscuro: 'Oscuro' },
  },
} as const;

type Forma<T> = { readonly [K in keyof T]: T[K] extends string ? string : Forma<T[K]> };

/** La forma que tiene que cumplir cada idioma. */
export type Textos = Forma<typeof es>;
