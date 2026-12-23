/**
 * Cuánto se baja cada preajuste de Prisma AL CARGARLO, en decibelios.
 *
 * Con el mismo acorde de cuatro notas unos entraban a +10 dBFS y otros a -14: el que
 * trae el canal nuevo, «Rhodes Nocturno», saturaba el máster él solo. Medidos los 133
 * con cuatro acordes, el pico más alto queda en -3 dBFS, con sitio para una melodía
 * encima; en bajos y baterías, que no tocan acordes, en -1. Quien se pasa por 1 dB o menos no está.
 *
 * Va en la perilla «Nivel» y no en las capas: las capas se leen del catálogo cada vez
 * que suena, y tocarlas cambiaría los proyectos guardados. La perilla se guarda con
 * el canal. `prisma-preset-levels-v4.test.ts` vuelve a medirlos.
 */
export const PRISMA_TRIM_DB: Readonly<Record<string, number>> = {
  'keys/rhodes-nocturno': -6.5, 'keys/piano-vidrio': -1.5, 'keys/piano-cinta': -5, 'keys/ep-cremoso': -3,
  'keys/clave-funk': -4.5, 'keys/piano-drill': -4.5, 'keys/clave-barroca': -2.5, 'keys/mellotron-polvo': -3.5,
  'keys/rhodes-pulso': -7.5,
  'bass/reese-partido': -4.5, 'bass/house-redondo': -4, 'bass/slap-dedo': -2,
  'leads/lead-cristal': -6.5, 'leads/sierra-rage': -5.5,
  'pads/pad-catedral': -3, 'pads/pad-vapor': -3.5, 'pads/pad-analogico': -4, 'pads/pad-cine-oscuro': -2.5,
  'pads/pad-neon-house': -6.5, 'pads/pad-cristal-aire': -2.5, 'pads/pad-aliento': -2.5, 'pads/pad-fm-vidrio': -5,
  'pads/pad-terciopelo': -8.5,
  'plucks/pluck-dembow': -6, 'plucks/pluck-house': -5, 'plucks/pluck-fm-campana': -3.5, 'plucks/pluck-metal-drill': -8,
  'plucks/pluck-perreo': -10,
  'bells/campana-iglesia': -2.5, 'bells/celesta-cofre': -2.5, 'bells/campana-drill': -9,
  'organs/organo-humo': -5.5, 'organs/hammond-rueda': -5.5, 'organs/organo-iglesia': -2.5, 'organs/organo-reggae': -4.5,
  'organs/acordeon-barrio': -6,
  'strings/cuerdas-cine': -5.5, 'strings/cuerdas-staccato': -5, 'strings/cuerdas-cinta': -6.5,
  'strings/tremolo-tension': -7.5, 'strings/cuerdas-oscuras': -6.5,
  'brass/metales-anchos': -6.5, 'brass/seccion-funk': -6.5, 'brass/corno-cine': -6.5,
  'guitars/electrica-limpia': -4, 'guitars/electrica-sucia': -2.5, 'guitars/palm-muteada': -5,
  'vocals/coro-fantasma': -4.5, 'vocals/susurro-cinta': -6.5, 'vocals/chop-vocal': -4.5, 'vocals/aah-catedral': -2.5,
  'vocals/ooh-terciopelo': -3.5, 'vocals/coro-nino': -1.5, 'vocals/grito-oscuro': -8,
  'arps/arp-neon': -5, 'arps/arp-madera': -2.5, 'arps/arp-vidrio': -2.5, 'arps/arp-casa': -4.5,
  'arps/arp-sombrio': -3.5, 'arps/arp-trance': -3,
  'atmos/drone-abismo': -5, 'atmos/cinta-polvo': -4, 'atmos/viento-hueco': -8.5, 'atmos/campo-magnetico': -3.5,
  'atmos/motor-lejano': -10.5,
  'fx/downlifter': -12.5, 'fx/laser': -3.5, 'fx/barrido-inverso': -13.5, 'fx/impacto-metalico': -8.5,
  'fx/estatica': -8.5,
  'drums/kit-sintetico': -3.5, 'drums/kit-808': -4, 'drums/kit-boombap': -2.5, 'drums/kit-hardtek': -5,
  'drums/caja-trap': -6, 'drums/hats-metalicos': -8, 'drums/toms-tribales': -3.5,
  'world/sitar-humo': -4.5, 'world/tambor-acero': -3, 'world/acordeon-cumbia': -3.5, 'world/djembe-arena': -5,
  'world/congas-solar': -4.5,
};
