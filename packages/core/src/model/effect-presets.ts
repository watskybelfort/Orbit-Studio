/**
 * Los preajustes de fábrica de los efectos: cinco por efecto como mucho, y cada uno medido con sonidos de la biblioteca
 * antes de entrar (91 §5). Los del Autotune van aparte (`autotune-presets.ts`): dependen de la voz.
 *
 * Un preajuste dice solo lo que cambia; lo demás vuelve al valor de fábrica, y así suena igual venga de donde venga.
 * Las claves de `EFFECT_CONTEXT_KEYS` no las toca: no son carácter, son dónde está puesto y con quién.
 */

import { tr } from '../i18n';
import type { EffectKind } from './types';

export interface EffectPreset {
  /** Estable: lo guardan los proyectos y las herramientas de Claude. */
  id: string;
  kind: EffectKind;
  name: string;
  /** Para qué sirve, en una frase. */
  why: string;
  params: Readonly<Record<string, number>>;
  /** Sin él, la mezcla no se toca. */
  mix?: number;
}

/** Lo que un preajuste respeta al aplicarse, por efecto. */
export const EFFECT_CONTEXT_KEYS: Partial<Record<EffectKind, readonly string[]>> = {
  // La calidad es latencia: en la entrada va a 1x para oírse al cantar.
  clipper: ['quality', 'listen'],
  distortion: ['quality'],
  // En «Suma» suena un proyecto viejo; el recién puesto nace en estéreo.
  reverb: ['stereoIn'],
  delay: ['stereoIn'],
  chorus: ['stereoIn'],
  deesser: ['listen'],
  // Un pad pulsado no es de ningún preajuste.
  timefx: ['fire'],
  // Un proyecto viejo sigue en Clásico aunque se le ponga un preajuste; el recién puesto, en Suave.
  limiter: ['mode'],
};

const preset = (id: string, kind: EffectKind, name: string, why: string, params: Record<string, number>, mix?: number): EffectPreset => ({
  id, kind, name, why, params: Object.freeze(params), ...(mix === undefined ? null : { mix }),
});

export const EFFECT_PRESETS: readonly EffectPreset[] = [
  preset('comp-voz-pareja', 'compressor', tr('Voz pareja', 'Even vocal'),
    tr('Sujeta los picos sin que se oiga trabajar.', 'Holds the peaks without being heard.'),
    { threshold: -20, ratio: 3, attack: 0.008, release: 0.12, knee: 8, makeup: 4 }),
  preset('comp-voz-al-frente', 'compressor', tr('Voz al frente', 'Upfront vocal'),
    tr('Rap pegado a la oreja: cada sílaba al mismo nivel.', 'Rap right in your ear: every syllable at the same level.'),
    { threshold: -26, ratio: 5, attack: 0.003, release: 0.07, knee: 6, makeup: 9 }),
  preset('comp-808-firme', 'compressor', tr('808 firme', 'Steady 808'),
    tr('Deja pasar el golpe e iguala la cola, para que las notas pesen lo mismo.', 'Lets the hit through and evens out the tail, so every note weighs the same.'),
    { threshold: -14, ratio: 4, attack: 0.03, release: 0.12, knee: 4, makeup: 2 }),
  preset('comp-bateria-con-golpe', 'compressor', tr('Batería con golpe', 'Punchy drums'),
    tr('Ataque lento: el golpe sale entero y baja lo que viene detrás.', 'Slow attack: the hit gets through whole and what follows comes down.'),
    { threshold: -18, ratio: 4, attack: 0.03, release: 0.08, knee: 3, makeup: 2 }),
  preset('limit-red-de-seguridad', 'limiter', tr('Red de seguridad', 'Safety net'),
    tr('No suena más fuerte: solo evita que algo se pase.', 'No louder: it just stops anything from going over.'),
    { ceiling: -1, truePeak: 1 }),
  preset('limit-empujon', 'limiter', tr('Empujón', 'Push'),
    tr('3 dB más de volumen. Suficiente para enseñar un beat.', '3 dB louder. Enough to show someone a beat.'),
    { gain: 3, ceiling: -1, release: 0.08, truePeak: 1 }),
  preset('limit-fuerte', 'limiter', tr('Fuerte', 'Loud'),
    tr('6 dB más, para competir en volumen. Aplasta los golpes.', '6 dB louder, to compete on volume. It flattens the hits.'),
    { gain: 6, ceiling: -1, truePeak: 1 }),
  preset('limit-bateria', 'limiter', tr('Batería al límite', 'Drums to the limit'),
    tr('Junta la batería y le da densidad.', 'Glues the drums together and makes them dense.'),
    { gain: 4, ceiling: -0.5, release: 0.03 }),
  preset('eq-voz-clara', 'eq', tr('Voz clara', 'Clear vocal'),
    tr('Quita el bajo del cuarto y abre la presencia y el aire.', 'Removes the room rumble and opens up presence and air.'),
    { hpFreq: 90, lowGain: -2.5, lowFreq: 220, midGain: 1.5, midFreq: 3500, highGain: 2, highFreq: 10000 }),
  preset('eq-telefono', 'eq', tr('Teléfono', 'Telephone'),
    tr('Voz por el auricular: solo medios.', 'A voice down the phone line: mids only.'),
    { hpFreq: 450, midGain: 6, midFreq: 1500, lpFreq: 3200 }),
  preset('eq-808-sin-barro', 'eq', tr('808 sin barro', '808 without mud'),
    tr('Más fondo y menos caja, para que no tape a la voz.', 'More depth and less boxiness, so it leaves room for the vocal.'),
    { hpFreq: 28, lowGain: 2, lowFreq: 55, midGain: -3.5, midFreq: 280 }),
  preset('eq-caja-con-cuerpo', 'eq', tr('Caja con cuerpo', 'Full snare'),
    tr('Cuerpo abajo, chasquido arriba y menos cartón en medio.', 'Body below, snap on top and less cardboard in between.'),
    { hpFreq: 100, lowGain: 2, lowFreq: 190, midGain: -2.5, midFreq: 500, highGain: 2.5, highFreq: 7000 }),
  preset('eq-hueco-para-la-voz', 'eq', tr('Hueco para la voz', 'Room for the vocal'),
    tr('En la melodía o los acordes: baja justo donde se entiende la letra.', 'For melody or chords: dips right where the lyrics are understood.'),
    { midGain: -3, midFreq: 3000, midQ: 0.8 }),
  preset('reverb-voz-corta', 'reverb', tr('Voz corta', 'Short vocal'),
    tr('Un poco de sala, sin alejar la voz.', 'A touch of room, without pushing the vocal back.'),
    { size: 0.35, damp: 0.55, width: 0.9, predelay: 0.02 }, 0.12),
  preset('reverb-voz-amplia', 'reverb', tr('Voz amplia', 'Wide vocal'),
    tr('Para estribillos y melodías cantadas.', 'For hooks and sung melodies.'),
    { size: 0.65, damp: 0.45, width: 1, predelay: 0.04 }, 0.18),
  preset('reverb-caja', 'reverb', tr('Caja', 'Snare'),
    tr('Cola corta que alarga la caja sin ensuciar.', 'A short tail that lengthens the snare and stays clean.'),
    { size: 0.4, damp: 0.35, width: 1, predelay: 0.01 }, 0.22),
  preset('reverb-cuarto-oscuro', 'reverb', tr('Cuarto oscuro', 'Dark room'),
    tr('Sin brillo, para teclas y samples de boom bap.', 'No shine, for keys and boom bap samples.'),
    { size: 0.6, damp: 0.8, width: 1, predelay: 0.03 }, 0.25),
  preset('reverb-retorno', 'reverb', tr('Retorno', 'Return'),
    tr('Solo la reverb, para una pista a la que se mandan otras.', 'Reverb only, for a track that others are sent to.'),
    { size: 0.6, damp: 0.5, width: 1, predelay: 0.03 }, 1),
  preset('delay-rebote', 'delay', tr('Rebote', 'Bounce'),
    tr('Corcheas de lado a lado, por debajo de la voz.', 'Eighth notes from side to side, under the vocal.'),
    { time: 3, feedback: 0.25, pingpong: 1, filter: 3000 }, 0.14),
  preset('delay-perreo', 'delay', 'Perreo',
    tr('Corchea con puntillo: cae entre los golpes del dembow.', 'Dotted eighth: it lands between the dembow hits.'),
    { time: 4, feedback: 0.3, pingpong: 1, filter: 3500 }, 0.16),
  preset('delay-voz-negra', 'delay', tr('Voz a 1/4', '1/4 vocal'),
    tr('Una repetición por pulso, centrada.', 'One repeat per beat, centred.'),
    { time: 5, feedback: 0.25, pingpong: 0, filter: 2800 }, 0.14),
  preset('delay-final-de-frase', 'delay', tr('Final de frase', 'End of phrase'),
    tr('Blancas que llenan el hueco cuando la voz calla.', 'Half notes that fill the gap when the vocal stops.'),
    { time: 7, feedback: 0.45, pingpong: 1, filter: 2200 }, 0.2),
  preset('delay-dub', 'delay', 'Dub',
    tr('Repite mucho y cada vez más oscuro.', 'Repeats a lot, darker each time.'),
    { time: 4, feedback: 0.7, pingpong: 1, filter: 1500 }, 0.28),
  preset('drive-808-con-armonicos', 'distortion', tr('808 con armónicos', '808 with harmonics'),
    tr('Le pone medios al 808 para que se oiga en altavoces pequeños.', 'Adds mids to the 808 so small speakers can play it.'),
    { drive: 0.35, tone: 6000, mode: 0, output: 0.5 }, 0.6),
  preset('drive-filo-de-voz', 'distortion', tr('Filo de voz', 'Vocal edge'),
    tr('Grano fino, sin que se note roto.', 'Fine grain that never sounds broken.'),
    { drive: 0.15, tone: 6000, mode: 0, output: 0.45 }, 0.5),
  preset('drive-bateria-sucia', 'distortion', tr('Batería sucia', 'Dirty drums'),
    tr('Batería rota mezclada con la limpia.', 'Broken drums blended with the clean ones.'),
    { drive: 0.5, tone: 9000, mode: 1, output: 0.8 }, 0.35),
  preset('drive-bombo-rave', 'distortion', tr('Bombo rave', 'Rave kick'),
    tr('Bombo saturado de techno duro, con cuerpo y medios.', 'Saturated hard techno kick, with body and mids.'),
    { drive: 0.7, tone: 5000, mode: 0, output: 0.6 }),
  preset('drive-acido', 'distortion', tr('Ácido', 'Acid'),
    tr('Pliega la onda: zumba y muerde. Para leads y bajos.', 'Folds the wave: it buzzes and bites. For leads and basses.'),
    { drive: 0.45, tone: 7000, mode: 2, output: 0.5 }, 0.5),
  preset('filter-bajo-el-agua', 'autofilter', tr('Bajo el agua', 'Underwater'),
    tr('Deja solo lo grave. Para intros y cortes.', 'Keeps only the lows. For intros and breaks.'),
    { type: 0, cutoff: 500, resonance: 0.05 }),
  preset('filter-barrido-lento', 'autofilter', tr('Barrido lento', 'Slow sweep'),
    tr('Se abre y se cierra solo, cada ocho segundos.', 'Opens and closes on its own, every eight seconds.'),
    { type: 0, cutoff: 900, resonance: 0.1, lfoRate: 0.12, lfoAmount: 0.6 }),
  preset('filter-wah', 'autofilter', 'Wah',
    tr('Se abre con cada nota. Para teclas y guitarras.', 'Opens with every note. For keys and guitars.'),
    { type: 2, cutoff: 900, resonance: 0.3, envAmount: 0.6 }),
  preset('filter-solo-aire', 'autofilter', tr('Solo aire', 'Air only'),
    tr('Quita todo lo de abajo. Para subidas y transiciones.', 'Removes everything below. For build-ups and transitions.'),
    { type: 1, cutoff: 3000, resonance: 0.2 }),
  preset('clip-master-trap', 'clipper', tr('Máster de trap', 'Trap master'),
    tr('3 dB más de volumen recortando solo los picos. Con el limitador detrás.', '3 dB louder by clipping only the peaks. With the limiter after it.'),
    { push: 3, knee: 0.35 }),
  preset('clip-808-bombo', 'clipper', tr('808 y bombo juntos', '808 and kick together'),
    tr('Los funde en un solo golpe redondo, sin que ninguno se salga.', 'Blends them into one round hit, with neither sticking out.'),
    { push: 6, ceiling: -1, knee: 0.6, output: -4 }),
  preset('clip-caja', 'clipper', tr('Caja a raya', 'Snare in check'),
    tr('Corta la punta de la caja y deja el cuerpo: cabe más alta en la mezcla.', 'Trims the tip of the snare and keeps its body: it fits louder in the mix.'),
    { push: 4, ceiling: -3, knee: 0.15, output: -2.5 }),
  preset('clip-bateria-redonda', 'clipper', tr('Batería redonda', 'Rounded drums'),
    tr('Empieza a doblar pronto: satura más que recorta. Para boom bap.', 'Starts bending early: more saturation than clipping. For boom bap.'),
    { push: 5, ceiling: -2, knee: 0.8, output: -2 }),
  preset('clip-bombo-almacen', 'clipper', tr('Bombo de almacén', 'Warehouse kick'),
    tr('Bombo de techno aplastado contra el techo, duro y seguido.', 'A techno kick crushed against the ceiling, hard and steady.'),
    { push: 9, ceiling: -0.5, knee: 0.1, output: -5.5 }),
  preset('deesser-trap', 'deesser', tr('Voz de trap', 'Trap vocal'),
    tr('Tras el EQ y el compresor, devuelve las eses a como estaban en la toma.', 'After the EQ and the compressor, puts the esses back to where they were in the take.'),
    { freq: 5500, threshold: -12, cut: 8 }),
  preset('deesser-autotune', 'deesser', tr('Voz afinada brillante', 'Bright tuned vocal'),
    tr('Para una voz afinada con mucho aire: busca más arriba y suelta antes.', 'For a tuned vocal with lots of air: looks higher and lets go sooner.'),
    { freq: 7000, threshold: -15, cut: 10, release: 0.03 }),
  preset('deesser-rap-grave', 'deesser', tr('Rap grave', 'Deep rap'),
    tr('Las eses de una voz grave están más abajo.', 'The esses of a deep voice sit lower.'),
    { freq: 4800, threshold: -12, cut: 7 }),
  preset('deesser-voz-aguda', 'deesser', tr('Voz aguda', 'High voice'),
    tr('Busca por encima de donde brilla la voz, para no apagarla.', 'Looks above where the voice shines, so it is not dulled.'),
    { freq: 7600, threshold: -13, cut: 8 }),
  preset('deesser-hats', 'deesser', tr('Hats que raspan', 'Harsh hats'),
    tr('En el bus de batería: baja un poco el hat cuando suena solo.', 'On the drum bus: turns the hat down a little when it plays alone.'),
    { freq: 9000, threshold: -6, cut: 5, attack: 0.0003, release: 0.06 }),
  preset('bombeo-808-bajo-el-bombo', 'pump', tr('808 bajo el bombo', '808 under the kick'),
    tr('El 808 baja 6 dB en cada bombo y vuelve enseguida. Elige el canal del bombo.', 'The 808 drops 6 dB on every kick and comes right back. Choose the kick channel.'),
    { trigger: 1, amount: 0.6, length: 1, hold: 0.12, curve: -0.3 }),
  preset('bombeo-dembow', 'pump', tr('Dembow respira', 'Breathing dembow'),
    tr('Los acordes se apartan a cada bombo y vuelven sin prisa.', 'Chords step aside on every kick and take their time to return.'),
    { trigger: 1, amount: 0.5, length: 3, curve: 0.2 }),
  preset('bombeo-sample', 'pump', tr('Sample que late', 'Pulsing sample'),
    tr('Un latido suave con el bombo. Para samples de boom bap.', 'A soft pulse with the kick. For boom bap samples.'),
    { trigger: 1, amount: 0.35, length: 3, curve: 0.3, smooth: 0.004 }),
  preset('bombeo-cuatro', 'pump', tr('Cuatro por cuatro', 'Four on the floor'),
    tr('Baja en cada tiempo con el reloj del tema: no hace falta bombo.', 'Drops on every beat with the song clock: no kick needed.'),
    { trigger: 0, amount: 0.85, length: 3, curve: -0.15 }),
  preset('bombeo-graves', 'pump', tr('Solo el grave', 'Lows only'),
    tr('Hace sitio al bombo por abajo y deja los agudos quietos.', 'Makes room for the kick down low and leaves the highs alone.'),
    { trigger: 0, amount: 1, length: 3, hold: 0.12, curve: -0.1, highs: 0, split: 140 }),
  preset('tiempo-melodia', 'timefx', tr('Melodía a media', 'Half-time melody'),
    tr('La melodía a la mitad y una octava abajo, compás a compás.', 'The melody at half speed and an octave down, bar by bar.'),
    { mode: 0, span: 3, smooth: 0.014 }),
  preset('tiempo-caida', 'timefx', tr('Caída al revés', 'Reverse drop'),
    tr('Da la vuelta al último medio compás de cada ocho.', 'Flips the last half bar of every eight.'),
    { mode: 6, span: 2, when: 4, smooth: 0.006 }),
  preset('tiempo-redoble', 'timefx', tr('Redoble de dembow', 'Dembow roll'),
    tr('Repite en semicorcheas el final de cada cuatro compases, con el grave intacto.', 'Stutters in sixteenths at the end of every four bars, lows untouched.'),
    { mode: 3, span: 1, chunk: 4, when: 3, lowKeep: 120, smooth: 0.003 }),
  preset('tiempo-frenazo', 'timefx', tr('Frenazo de cinta', 'Tape brake'),
    tr('La cinta se para al final de cada ocho compases.', 'The tape stops at the end of every eight bars.'),
    { mode: 4, span: 2, when: 4, brake: 1.2, smooth: 0.005 }),
  preset('tiempo-puerta', 'timefx', tr('Puerta de almacén', 'Warehouse gate'),
    tr('Corta en semicorcheas y deja pasar el grave. Para techno.', 'Chops in sixteenths and lets the lows through. For techno.'),
    { mode: 7, chunk: 4, open: 0.55, lowKeep: 140, smooth: 0.003 }),
];

/** Los de un efecto, en su orden. */
export function effectPresets(kind: EffectKind): readonly EffectPreset[] {
  return EFFECT_PRESETS.filter((p) => p.kind === kind);
}
