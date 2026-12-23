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
  voz: {
    enlace: 'Tu voz',
    titular1: 'Enciende el micro.',
    titular2: 'Ya suenas afinado.',
    texto: 'La línea gris es tu voz. La azul, la nota donde te deja Orbit, en el tono de tu tema.',
    probar: 'Probar con mi voz',
    apagar: 'Apagar el micro',
    toma: 'Oír una toma',
    para: 'Parar la toma',
    audifonos: 'Ponte audífonos. Tu voz no sale de esta página.',
    app: 'En la app se pone solo al grabar, y guarda aparte tu voz sin tocar.',
    dibujo: 'Una frase desafinada, en gris, y en azul la nota donde la deja el afinador.',
    ejemplo: 'Ejemplo',
    abierto: 'Micro abierto',
    tuya: 'Tu voz',
    grabada: 'Toma grabada',
    tu: 'Tú',
    cents: 'cents',
    canta: 'Canta algo',
    afinador: 'Afinador',
    fuerza: 'Fuerza del afinador',
    natural: 'Natural',
    robot: 'Robot',
    afinado: 'Afinado',
    sinAfinar: 'Sin afinar',
    fallos: {
      permiso: 'El micro está bloqueado. Permítelo en el icono junto a la dirección y vuelve a pulsar.',
      falta: 'No hay ningún micro. Conecta uno y vuelve a pulsar.',
      ocupado: 'Otro programa está usando el micro. Ciérralo y vuelve a pulsar.',
      acople: 'El micro se estaba acoplando y se ha apagado. Ponte audífonos y vuelve a pulsar.',
      motor: 'Este navegador no puede con el motor de Orbit. Aquí solo puedes ver el ejemplo.',
      red: 'El motor no ha llegado. Vuelve a pulsar.',
    },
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
      micro: {
        titular: 'El micro, solo si lo enciendes.',
        texto: 'Tu voz se afina en tu navegador. No se graba, no se envía, y el micro se apaga al salir de su sección.',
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
