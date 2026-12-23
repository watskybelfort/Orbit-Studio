/**
 * «Voz por encima del beat» en un clic: el beat se agacha cuando entra la voz.
 *
 * Es la regla del producto —la voz siempre por encima del beat— escrita como
 * comandos del bus: en cada pista del beat, un compresor con el detector
 * enganchado a la pista de la voz (sidechain), un EQ que abre un hueco de
 * -2 dB en 2-4 kHz (donde vive la inteligibilidad de la voz) y el fader 1,5 dB
 * abajo. Todo en UN batch: un paso de undo.
 *
 * Es PURO y no llama a Claude: proyecto → comandos. Lo usan el botón del
 * mixer, la acción «Voz por encima del beat…» de los menús y la tool de
 * Claude `voice_over_beat`, así que las tres hacen exactamente lo mismo.
 *
 * Por qué estos números (con el detector de pico de `CompressorUnit`):
 * - ratio 2, ataque 5 ms, release 150 ms: agacha la sílaba, no la frase, y
 *   vuelve antes del siguiente golpe de caja a 140 BPM;
 * - umbral = sonoridad de la voz + 2 dB: la envolvente de pico de una voz está
 *   unos 7 dB por encima de su LUFS, así que con ratio 2 salen 2-3 dB de
 *   reducción mientras canta y nada en los huecos. Sin medida, la voz se
 *   supone a -18 LUFS (el nivel de entrada de una voz en `auto-match`).
 *
 * Idempotente: una pista que ya tiene un compresor con sidechain de la voz no
 * se vuelve a tocar (ni se le baja otra vez el fader).
 */

import {
  dbToGain,
  defaultEffectParams,
  defaultMixerTrackName,
  newId as coreNewId,
  tr,
  trackEffects,
  type Command,
  type EffectSlot,
  type Project,
} from '@orbit/core';

export const VOICE_OVER_BEAT_LABEL = tr('Voz por encima del beat', 'Vocals over the beat');

/** Nombres que dicen «esto es voz» (pista de mixer, carril o canal). */
export const VOICE_NAME = /\b(voz|voces|vocal|vocals|vox|voice|cantad|acapella|adlibs?|dobles|coros?|toma)\b/i;

/** Sonoridad supuesta de la voz cuando no hay medida. */
export const DEFAULT_VOICE_LUFS = -18;
/** Bajada del fader del beat. */
export const BEAT_FADER_DB = -1.5;
/** Pistas de beat como mucho (una mesa normal tiene menos). */
const MAX_BEAT_TRACKS = 8;

export interface VoiceOverBeatOptions {
  /** Pista de la voz; si no viene, se busca por nombre o por canal Vox. */
  voiceTrack?: number;
  /** Pistas del beat; si no vienen, todas las que suenan y no son voz. */
  beatTracks?: number[];
  /** LUFS medidos de la voz, para el umbral. */
  voiceLufs?: number;
  /** Generador de ids (inyectable para tests deterministas). */
  newId?: () => string;
  /**
   * Cómo se llama una pista en los textos (avisos, `skipped`). La interfaz
   * pasa el nombre con que el Mixer la enseña —un insert de fábrica toma el
   * de lo que tiene enrutado—, para que el aviso no diga «Canal 1» de la
   * pista que en pantalla pone «Voz». Por defecto, el nombre del insert.
   */
  nameOf?: (index: number) => string;
  /**
   * Cómo se eligen los textos (`summary`, `skipped`, `error`). Por defecto
   * `tr`, el idioma de la interfaz; la tool de Claude pasa el español fijo,
   * porque sus respuestas son para el modelo y van todas en español.
   */
  say?: (es: string, en: string) => string;
}

export interface TrackRef {
  index: number;
  name: string;
}

export type VoiceOverBeatResult =
  | {
      ok: true;
      command: Command;
      voice: TrackRef;
      beats: TrackRef[];
      /** Pistas que ya se agachaban con la voz o no tenían sitio, con el porqué. */
      skipped: string[];
      /** Una línea para el aviso. */
      summary: string;
    }
  | { ok: false; error: string };

/** Lo que entra por cada pista de mixer: su nombre, el de sus carriles y canales. */
function namesOf(project: Project, index: number): string[] {
  const names: string[] = [];
  const track = project.mixer[index];
  if (track) names.push(track.name);
  for (const pt of Object.values(project.playlistTracks)) {
    if (pt.arrangementId === project.activeArrangementId && (pt.mixerTrack ?? 0) === index) names.push(pt.name);
  }
  for (const id of project.channelOrder) {
    const ch = project.channels[id];
    if (ch && ch.mixerTrack === index) names.push(ch.name);
  }
  return names;
}

/** ¿Llega algo a esta pista (un canal, un carril de audio con clips o una ruta de entrada)? */
function hasSources(project: Project, index: number): boolean {
  if (project.channelOrder.some((id) => project.channels[id]?.mixerTrack === index)) return true;
  return Object.values(project.playlistTracks).some(
    (pt) => pt.arrangementId === project.activeArrangementId && (pt.mixerTrack ?? 0) === index,
  );
}

function isVoiceTrack(project: Project, index: number): boolean {
  if (namesOf(project, index).some((n) => VOICE_NAME.test(n))) return true;
  // Un Autotune en la pista —en inserts o en la ENTRADA, donde se pone para
  // grabar con él (v3.20)— dice «voz» aunque nadie le haya puesto el nombre.
  const track = project.mixer[index];
  if (track && trackEffects(track).some((e) => e.slot.kind === 'autotune')) return true;
  return project.channelOrder.some((id) => {
    const ch = project.channels[id];
    return ch?.mixerTrack === index && ch.kind === 'vox';
  });
}

/** La pista de la voz: la primera (por índice) que se llama o suena a voz. */
export function findVoiceTrack(project: Project): number | null {
  for (let i = 1; i < project.mixer.length; i++) if (isVoiceTrack(project, i)) return i;
  return null;
}

/** Las pistas del beat: todo lo que suena por su insert y no es la voz. */
export function findBeatTracks(project: Project, voice: number): number[] {
  const out: number[] = [];
  for (let i = 1; i < project.mixer.length && out.length < MAX_BEAT_TRACKS; i++) {
    if (i === voice || isVoiceTrack(project, i) || !hasSources(project, i)) continue;
    // Un bus que recibe la voz no es beat: agacharlo agacharía la voz.
    if (project.mixer[voice]?.routeTo === i) continue;
    out.push(i);
  }
  return out;
}

/** ¿Hay beat sonando directo al Master (sin insert propio que se pueda agachar)? */
function beatOnMaster(project: Project): boolean {
  if (project.channelOrder.some((id) => project.channels[id]?.mixerTrack === 0)) return true;
  return Object.values(project.playlistTracks).some(
    (pt) =>
      pt.arrangementId === project.activeArrangementId &&
      (pt.mixerTrack ?? 0) === 0 &&
      Object.values(project.clips).some((c) => c.playlistTrackId === pt.id),
  );
}

export function planVoiceOverBeat(project: Project, options: VoiceOverBeatOptions = {}): VoiceOverBeatResult {
  const newId = options.newId ?? coreNewId;
  const say = options.say ?? tr;
  const nameOf = options.nameOf ?? ((index: number) => project.mixer[index]?.name ?? defaultMixerTrackName(index));
  const voice = options.voiceTrack ?? findVoiceTrack(project);
  if (voice === null || voice <= 0 || voice >= project.mixer.length) {
    return {
      ok: false,
      error:
        say(
          'No encuentro la pista de la voz: ponle «Voz» de nombre a su insert (o a su carril) y vuelve a probar.',
          "Can't find the vocal track: name its insert (or its lane) “Vocal” and try again.",
        ),
    };
  }
  const beats = options.beatTracks ?? findBeatTracks(project, voice);
  if (beats.length === 0) {
    return {
      ok: false,
      error: beatOnMaster(project)
        ? say(
            'El beat va directo al Master: mándalo a su propio insert para poder agacharlo con la voz.',
            'The beat goes straight to the Master: send it to its own insert so it can duck under the vocal.',
          )
        : say(
            'No hay beat que agachar: ninguna otra pista del mixer recibe sonido.',
            'No beat to duck: no other mixer track is receiving sound.',
          ),
    };
  }

  const voiceLufs = Number.isFinite(options.voiceLufs) ? options.voiceLufs! : DEFAULT_VOICE_LUFS;
  const threshold = Math.round(Math.min(-6, Math.max(-40, voiceLufs + 2)));
  const commands: Command[] = [];
  const done: TrackRef[] = [];
  const skipped: string[] = [];
  for (const index of beats) {
    const track = project.mixer[index];
    if (!track || index === voice) continue;
    if (track.slots.some((s) => s?.kind === 'compressor' && s.sidechainSource === voice)) {
      skipped.push(say(`«${nameOf(index)}» ya se agacha con la voz.`, `“${nameOf(index)}” already ducks under the vocal.`));
      continue;
    }
    const free: number[] = [];
    for (let i = 0; i < track.slots.length && free.length < 2; i++) if (!track.slots[i]) free.push(i);
    if (free.length < 2) {
      skipped.push(say(`«${nameOf(index)}» no tiene dos inserts libres.`, `“${nameOf(index)}” doesn't have two free inserts.`));
      continue;
    }
    const comp: EffectSlot = {
      id: newId(),
      kind: 'compressor',
      enabled: true,
      mix: 1,
      params: {
        ...defaultEffectParams('compressor'),
        threshold,
        ratio: 2,
        attack: 0.005,
        release: 0.15,
        knee: 6,
        makeup: 0,
      },
      sidechainSource: voice,
    };
    const eq: EffectSlot = {
      id: newId(),
      kind: 'eq',
      enabled: true,
      mix: 1,
      params: { ...defaultEffectParams('eq'), midGain: -2, midFreq: 3000, midQ: 0.8 },
    };
    commands.push(
      { type: 'setEffect', trackIndex: index, slotIndex: free[0]!, slot: comp },
      { type: 'setEffect', trackIndex: index, slotIndex: free[1]!, slot: eq },
      {
        type: 'patchMixerTrack',
        trackIndex: index,
        patch: { volume: Math.min(2, Math.max(0, track.volume * dbToGain(BEAT_FADER_DB))) },
      },
    );
    done.push({ index, name: nameOf(index) });
  }
  if (done.length === 0) {
    return { ok: false, error: skipped.length > 0 ? skipped.join(' ') : say('No había nada que agachar.', 'There was nothing to duck.') };
  }
  const voiceRef = { index: voice, name: nameOf(voice) };
  const who =
    done.length === 1
      ? say(`«${done[0]!.name}»`, `“${done[0]!.name}”`)
      : say(`${done.length} pistas del beat`, `${done.length} beat tracks`);
  const one = done.length === 1;
  return {
    ok: true,
    command: { type: 'batch', label: VOICE_OVER_BEAT_LABEL, commands },
    voice: voiceRef,
    beats: done,
    skipped,
    summary: say(
      `Voz por encima: ${who} ${one ? 'se agacha' : 'se agachan'} con «${voiceRef.name}» (2-3 dB) y ${one ? 'deja' : 'dejan'} hueco en 2-4 kHz`,
      `Vocals on top: ${who} ${one ? 'ducks' : 'duck'} under “${voiceRef.name}” (2-3 dB) and ${one ? 'leaves' : 'leave'} room at 2-4 kHz`,
    ),
  };
}
