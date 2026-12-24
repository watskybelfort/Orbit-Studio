/**
 * Compilador de proyecto: modelo editable → CompiledProject para el kernel.
 * Aquí se resuelven solo/mute, swing, clips → eventos absolutos y curvas de
 * automatización desnormalizadas a valores reales.
 *
 * Y las carpetas del rack con bus: se resuelven AQUÍ a enrutado normal (número
 * de pista del canal + `routeTo` de la pista), así que el protocolo y el kernel
 * no saben que existen. Ver `model/groups.ts` en @orbit/core.
 */

import {
  LFO_SHAPES,
  automationCurveValue as evalCurve,
  channelSwing,
  anyChannelSoloOn,
  channelAudible,
  clampFades,
  completeEffectParams,
  completeInstrumentParams,
  findNovaPreset,
  findPrismaPreset,
  isAutomatableParamRef,
  isSteppedParamRef,
  liveRef,
  paramRefKey,
  resolveGroupBuses,
  resolveSend,
  paramRefNorm,
  paramRefValue,
  repeatHits,
  printedTakeSampleIds,
  type AutomationPoint,
  type Clip,
  type EffectSlot,
  type Lfo,
  type Note,
  type ParamRef,
  type Project,
} from '@orbit/core';
import {
  LFO_LUT_STEPS,
  type CompiledAudioClip,
  type CompiledAutomationEvent,
  type CompiledChannel,
  type CompiledEffect,
  type CompiledLfo,
  type CompiledMixerTrack,
  type CompiledNoteEvent,
  type CompiledParamTarget,
  type CompiledProject,
  type MeterChange,
  type TempoChange,
} from './protocol';
import { looseEdges, type AudioPiece } from './clip-edges';
import { applyMixerSolo } from './mixer-solo';

export type PlayMode =
  | { mode: 'pattern'; patternId: string }
  /**
   * Canción entera o, con `clipIds`, SOLO esos clips (consolidar a audio):
   * el resto del arreglo enmudece pero la cadena de mixer sigue intacta, que
   * es justo lo que se quiere bouncear — el clip con sus efectos, no seco.
   */
  | { mode: 'song'; clipIds?: readonly string[] };

const AUTOMATION_STEP = 1 / 8; // beats entre muestras de curva (1/32 de compás 4/4)

/** Swing FL: desplaza los 1/16 impares hasta medio 1/16. */
function swungStart(start: number, swing: number): number {
  if (swing <= 0) return start;
  const stepIndex = Math.round(start / 0.25);
  if (Math.abs(start - stepIndex * 0.25) > 1e-4) return start; // fuera de rejilla: no tocar
  return stepIndex % 2 === 1 ? start + swing * 0.125 : start;
}

function compileEffect(slot: EffectSlot, channelIndexOf?: ReadonlyMap<string, number>): CompiledEffect {
  const compiled: CompiledEffect = {
    id: slot.id,
    kind: slot.kind,
    enabled: slot.enabled,
    mix: slot.mix,
    params: completeEffectParams(slot.kind, slot.params),
    sidechainSource: slot.sidechainSource,
    pluginId: slot.pluginId,
  };
  // Modo MIDI del Autotune (v3.20): el id de canal se resuelve AQUÍ a índice,
  // que es lo único que el kernel sabe leer. Un canal que ya no existe no
  // viaja: el slot afina a su escala como si no tuviera fuente.
  if (slot.midiSource !== undefined && channelIndexOf) {
    const idx = channelIndexOf.get(slot.midiSource);
    if (idx !== undefined) compiled.midiSource = idx;
  }
  return compiled;
}

/** Cuánto se afina dónde salta un selector, en beats: a 60 BPM, una centésima de muestra. */
const JUMP_PRECISION = 1e-7;

/**
 * Los saltos de la curva de un selector entre los beats 0 y `length`: `[beat, opción…]`, con el primero en 0. Entre dos
 * muestras de la rejilla se busca el sitio exacto partiendo por la mitad. Un punto puesto en el beat 4 cambia en el 4.
 */
function curveJumps(optionAt: (t: number) => number, times: readonly number[]): number[] {
  let option = optionAt(times[0]!);
  const jumps = [times[0]!, option];
  for (let i = 1; i < times.length; i++) {
    const end = times[i]!;
    const last = optionAt(end);
    let from = times[i - 1]!;
    while (option !== last) {
      let a = from;
      let b = end;
      while (b - a > JUMP_PRECISION) {
        const mid = (a + b) / 2;
        if (optionAt(mid) === option) a = mid;
        else b = mid;
      }
      option = optionAt(b);
      // Un punto en su beat redondo: la búsqueda se queda a un pelo, y el kernel lo vería un bloque tarde.
      jumps.push(end - b <= JUMP_PRECISION ? end : b - from <= JUMP_PRECISION ? from : b, option);
      from = b;
    }
  }
  return jumps;
}

/** Curva de un clip de automatización, muestreada a valores REALES. */
function sampleAutomation(
  clip: Clip,
  points: AutomationPoint[],
  target: ParamRef,
  project: Project,
  channelIndexOf: Map<string, number>,
): CompiledAutomationEvent | null {
  // Un destino estático (la IR del convolver, el swing) no se automatiza: si
  // un proyecto viejo trae la curva, se ignora aquí en vez de reconstruir la
  // reverb dentro del hilo de audio o de fingir que hace algo.
  if (!isAutomatableParamRef(target, project)) return null;
  const compiledTarget = compileParamTarget(target, project, channelIndexOf);
  if (!compiledTarget) return null;

  const sorted = [...points].sort((a, b) => a.time - b.time);
  if (sorted.length === 0) return null;

  const offset = clip.automationOffset ?? 0;
  const length = Math.max(clip.automationLength ?? clip.length, offset + clip.length);
  const steps = Math.max(1, Math.ceil(length / AUTOMATION_STEP));
  const values = new Array<number>(steps + 1);
  for (let i = 0; i <= steps; i++) {
    const t = Math.min(length, i * AUTOMATION_STEP) - offset;
    values[i] = paramRefValue(evalCurve(sorted, t), target, project);
  }
  const startBeat = clip.start - offset;
  let jumps: number[] | undefined;
  if (isSteppedParamRef(target, project)) {
    const times = Array.from({ length: steps + 1 }, (_, i) => Math.min(length, i * AUTOMATION_STEP));
    for (const p of sorted) if (p.time + offset > 0 && p.time + offset < length) times.push(p.time + offset);
    times.sort((a, b) => a - b);
    jumps = curveJumps((t) => Math.round(paramRefValue(evalCurve(sorted, t - offset), target, project)), times);
    for (let i = 0; i < jumps.length; i += 2) jumps[i]! += startBeat;
  }
  return {
    startBeat,
    ...(clip.automationLength !== undefined ? {
      activeStartBeat: clip.start,
      // La última pieza conserva también el hold final del clip original.
      ...(offset + clip.length < length ? { activeEndBeat: clip.start + clip.length } : {}),
    } : {}),
    step: AUTOMATION_STEP,
    values,
    ...(jumps ? { jumps } : {}),
    target: compiledTarget,
  };
}

function compileParamTarget(
  target: ParamRef,
  project: Project,
  channelIndexOf: Map<string, number>,
): CompiledParamTarget | null {
  // Un efecto se busca por su id: al kernel le va el hueco en el que está AHORA.
  const ref = liveRef(target, project);
  if (ref === null) return null;
  switch (ref.kind) {
    case 'channel': {
      const idx = channelIndexOf.get(ref.channelId);
      if (idx === undefined) return null;
      return { scope: 'channelParam', channelIndex: idx, key: ref.param };
    }
    case 'channelMix': {
      const idx = channelIndexOf.get(ref.channelId);
      if (idx === undefined) return null;
      // volume, pan y bend: los tres los aplica el kernel en applyAutomation.
      return { scope: 'channelMix', channelIndex: idx, key: ref.param };
    }
    case 'mixer':
      return { scope: 'mixer', trackIndex: ref.trackIndex, key: ref.param };
    case 'effect':
      return {
        scope: 'effect',
        trackIndex: ref.trackIndex,
        slotIndex: ref.slotIndex,
        key: ref.param,
      };
    case 'channelFx': {
      const idx = channelIndexOf.get(ref.channelId);
      if (idx === undefined) return null;
      return {
        scope: 'channelFx',
        channelIndex: idx,
        slotIndex: ref.slotIndex,
        key: ref.param,
      };
    }
    case 'transport':
      return { scope: 'transport', key: ref.param };
  }
}

/**
 * LFO del modelo → LFO compilado, con la LUT norm→valor real del destino.
 * Devuelve null si el destino ya no existe (canal borrado, efecto quitado…).
 */
function compileLfo(
  lfo: Lfo,
  project: Project,
  channelIndexOf: Map<string, number>,
): CompiledLfo | null {
  // Mismo motivo que en `sampleAutomation`: un LFO sobre un parámetro estático
  // reconstruiría la IR del convolver por bloque o no haría nada (swing).
  if (!isAutomatableParamRef(lfo.target, project)) return null;
  const target = compileParamTarget(lfo.target, project, channelIndexOf);
  if (!target) return null;
  const baseNorm = paramRefNorm(lfo.target, project);
  if (baseNorm === null) return null;
  const lut = new Float32Array(LFO_LUT_STEPS + 1);
  for (let i = 0; i <= LFO_LUT_STEPS; i++) {
    lut[i] = paramRefValue(i / LFO_LUT_STEPS, lfo.target, project);
  }
  const shape = Math.max(0, LFO_SHAPES.indexOf(lfo.shape));
  return {
    target,
    shape,
    rateBeats: Math.max(1 / 16, lfo.rateBeats),
    amount: Math.min(1, Math.max(-1, lfo.amount)),
    phase: lfo.phase,
    baseNorm,
    ...(isSteppedParamRef(lfo.target, project) ? { stepped: true as const } : {}),
    lut,
  };
}

/** Orden topológico del grafo de mixer (fuentes → master al final). */
export function topoOrder(
  tracks: { routeTo: number | null; sends: { target: number }[] }[],
): number[] {
  const n = tracks.length;
  const outs: number[][] = tracks.map((t) => {
    const targets = new Set<number>();
    if (t.routeTo !== null) targets.add(t.routeTo);
    for (const s of t.sends) targets.add(s.target);
    return [...targets].filter((x) => x >= 0 && x < n);
  });
  const indeg = new Array<number>(n).fill(0);
  for (const targets of outs) for (const t of targets) indeg[t]!++;

  const order: number[] = [];
  const queue: number[] = [];
  for (let i = 0; i < n; i++) if (indeg[i] === 0) queue.push(i);
  while (queue.length) {
    const i = queue.shift()!;
    order.push(i);
    for (const t of outs[i]!) {
      if (--indeg[t]! === 0) queue.push(t);
    }
  }
  // Ciclos (sends circulares): añade lo que falte, pero el MASTER AL FINAL.
  // Antes se añadía en orden de índice, así que la pista 0 podía quedar antes
  // que sus fuentes y, como solo el master escribe la salida, todo lo que se
  // sumaba después se perdía en silencio.
  if (order.length < n) {
    const seen = new Set(order);
    for (let i = 1; i < n; i++) if (!seen.has(i)) order.push(i);
    if (!seen.has(0)) order.push(0);
  }
  return order;
}

export function compileProject(project: Project, play: PlayMode): CompiledProject {
  const channelIds = project.channelOrder;
  const channelIndexOf = new Map(channelIds.map((id, i) => [id, i]));

  /**
   * Carpetas con bus → enrutado normal, resuelto UNA vez para todo el compilado.
   *
   * Aquí se acaba el concepto de carpeta: lo que sale son números de pista y
   * `routeTo`, o sea lo que el kernel lleva sabiendo hacer desde el primer día.
   * El protocolo no cambia y el motor no se entera de que existen las carpetas.
   */
  const groupRouting = resolveGroupBuses(project);

  // Solo/mute de canales, con el de su carpeta encima (ver model/groups.ts).
  const anyChannelSolo = anyChannelSoloOn(project);
  const channels: CompiledChannel[] = channelIds.map((id) => {
    const ch = project.channels[id]!;
    const compiled: CompiledChannel = {
      id: ch.id,
      kind: ch.kind,
      // Un plugin tiene sus propios valores de fábrica, y aquí no se conocen.
      params: ch.instrumentPluginId ? { ...ch.params } : completeInstrumentParams(ch.kind, ch.params),
      volume: ch.volume,
      pan: ch.pan,
      audible: channelAudible(project, ch, anyChannelSolo),
      mixerTrack: groupRouting.channels.get(id) ?? ch.mixerTrack,
      sampleId: ch.sampleId,
      // Rueda de tono: solo viaja si está doblada. Mandar un 0 explícito
      // costaría lo mismo, pero deja el canal compilado distinto del de un
      // .orbit anterior y eso se nota en los golden tests del render.
      ...(ch.bend ? { bend: ch.bend } : null),
      // Cortes propios del Slicer: con ellos el motor trocea por ahí en vez de
      // repartir a partes iguales. Un solo punto no es un troceado.
      ...(ch.slicePoints && ch.slicePoints.length > 1
        ? { slicePoints: [...ch.slicePoints] }
        : null),
      // Multisample: las zonas viajan copiadas, que el kernel no puede quedarse
      // con una referencia al objeto que la UI va a seguir editando.
      ...(ch.keymap && ch.keymap.length > 0
        ? { keymap: ch.keymap.map((z) => ({ ...z })) }
        : null),

    };
    // Plugin JS de instrumento: el canal lo declara por id y el kernel hace el resto.
    if (ch.instrumentPluginId) compiled.instrumentPluginId = ch.instrumentPluginId;
    const preset = ch.kind === 'nova' ? findNovaPreset(ch.novaPreset) : undefined;
    if (preset) {
      compiled.nova = {
        id: preset.id,
        layers: preset.layers.map((l) => ({
          engine: l.engine,
          params: { ...l.params },
          gain: l.gain,
          pan: l.pan,
          transpose: l.transpose,
        })),
        macros: preset.macros.map((m) => ({ targets: m.targets.map((t) => ({ ...t })) })),
      };
    }
    const prisma = ch.kind === 'prisma' ? findPrismaPreset(ch.prismaPreset) : undefined;
    if (prisma) {
      compiled.prisma = {
        id: prisma.id,
        layers: prisma.layers.map((l) => ({ ...l, params: { ...l.params } })),
        // La guardada va aparte: una curva mueve la de `params`, y de lo que se separan sale cuánto se corre la perilla.
        macros: prisma.macros.map((m, i) => ({ targets: m.targets.map((t) => ({ ...t })), saved: ch.params[`macro${i + 1}`] ?? 0.5 })),
      };
    }
    // Inserts del canal: solo viajan si hay alguno, para que un proyecto sin
    // efectos por canal compile exactamente igual que antes.
    if (ch.fx && ch.fx.some((s) => s !== null)) {
      compiled.fx = ch.fx.map((s) => (s ? compileEffect(s, channelIndexOf) : null));
    }
    return compiled;
  });

  // Solo/mute del mixer (master siempre audible)
  const mixerSolos = project.mixer.flatMap((t, i) => i !== 0 && t.solo ? [i] : []);
  const mixer: CompiledMixerTrack[] = project.mixer.map((t, i) => ({
    id: t.id,
    volume: t.volume,
    pan: t.pan,
    stereoWidth: t.stereoWidth,
    eqLow: t.eqLow ?? 0,
    eqMid: t.eqMid ?? 0,
    eqHigh: t.eqHigh ?? 0,
    audible: i === 0 || t.solo || !t.mute,
    slots: t.slots.map((s) => (s ? compileEffect(s, channelIndexOf) : null)),
    // Efectos de ENTRADA (v3.20): solo los usa el bloque de entrada en vivo del
    // kernel; reproducir y renderizar los ignoran. Viajan solo si hay alguno,
    // para que una pista sin entrada compile exactamente igual que antes.
    ...(t.inputSlots && t.inputSlots.some((s) => s !== null)
      ? { inputSlots: t.inputSlots.map((s) => (s ? compileEffect(s, channelIndexOf) : null)) }
      : {}),
    // La pista de un canal que vive en una carpeta con bus desemboca en el bus
    // en vez de en el Master: conserva su cadena y encima pasa por la del grupo.
    routeTo: groupRouting.routes.get(i) ?? t.routeTo,
    // Resueltos AQUÍ y una sola vez: el kernel recibe envíos completos y no
    // tiene que conocer los valores por defecto del modelo.
    sends: t.sends.map((s) => resolveSend(s)),
  }));
  const soloSources = applyMixerSolo(mixer, mixerSolos);
  if (soloSources) {
    for (const channel of channels) channel.audible &&= soloSources.has(channel.mixerTrack);
  }

  const events: CompiledNoteEvent[] = [];
  const audioClips: CompiledAudioClip[] = [];
  /** De qué clip sale cada uno de `audioClips`, y los que suenan en la canción aunque aquí no se rendericen. */
  const audioPieces: AudioPiece[] = [];
  const heardAudio: AudioPiece[] = [];
  const laneTrack = (clip: Clip): number =>
    Math.max(0, Math.min(project.mixer.length - 1, project.playlistTracks[clip.playlistTrackId]?.mixerTrack ?? 0));
  const automation: CompiledAutomationEvent[] = [];
  let lengthBeats = 4;

  const pushPatternEvents = (
    patternId: string,
    atBeat: number,
    window: { offset: number; length: number } | null,
  ) => {
    const pattern = project.patterns[patternId];
    if (!pattern) return;
    for (const [channelId, notes] of Object.entries(pattern.notes)) {
      const channelIndex = channelIndexOf.get(channelId);
      if (channelIndex === undefined) continue;
      // El redoble se abre DESPUÉS del swing: arranca donde suena su nota y sus
      // golpes van a distancias iguales desde ahí.
      const amount = channelSwing(project, project.channels[channelId]!);
      const swing = (n: Note) => swungStart(atBeat + n.start, amount) - atBeat - n.start;
      const push = (note: Note, late: number | null) => {
        let start = note.start;
        let duration = note.duration;
        if (window) {
          const winEnd = window.offset + window.length;
          const noteEnd = note.start + note.duration;
          if (noteEnd <= window.offset || note.start >= winEnd) return;
          // Recorta la nota a la ventana del clip.
          const clippedStart = Math.max(note.start, window.offset);
          const clippedEnd = Math.min(noteEnd, winEnd);
          start = clippedStart - window.offset;
          duration = clippedEnd - clippedStart;
        }
        events.push({
          start: late === null ? swungStart(atBeat + start, amount) : atBeat + start + late,
          duration,
          key: note.key,
          velocity: note.velocity,
          pan: note.pan,
          slide: note.slide,
          channelIndex,
        });
      };
      for (const note of notes) {
        if (!note.repeat) push(note, null);
        else for (const hit of repeatHits(note, notes, swing)) push(hit, swing(note));
      }
    }
  };

  if (play.mode === 'pattern') {
    const pattern = project.patterns[play.patternId];
    if (pattern) {
      pushPatternEvents(pattern.id, 0, null);
      let maxEnd = pattern.length;
      for (const notes of Object.values(pattern.notes)) {
        for (const n of notes) maxEnd = Math.max(maxEnd, n.start + n.duration);
      }
      lengthBeats = Math.max(4, Math.ceil(maxEnd / 4) * 4);
    }
  } else {
    const activeTracks = new Set(
      Object.values(project.playlistTracks)
        .filter((t) => t.arrangementId === project.activeArrangementId && !t.muted)
        .map((t) => t.id),
    );
    const only = play.clipIds ? new Set(play.clipIds) : null;
    for (const clip of Object.values(project.clips)) {
      if (only && !only.has(clip.id)) {
        // No se renderiza, pero cuenta para saber si el borde de otro queda suelto.
        if (clip.kind === 'audio' && clip.sampleId && !clip.muted && activeTracks.has(clip.playlistTrackId)) {
          heardAudio.push({ clip, mixerTrack: laneTrack(clip) });
        }
        continue;
      }
      if (clip.muted || !activeTracks.has(clip.playlistTrackId)) continue;
      if (clip.kind === 'pattern' && clip.patternId) {
        // Un clip huérfano (su patrón ya no existe) NO alarga la canción: antes
        // la longitud se sumaba antes de comprobarlo y el export arrastraba una
        // cola de silencio de un patrón borrado.
        if (!project.patterns[clip.patternId]) continue;
        lengthBeats = Math.max(lengthBeats, clip.start + clip.length);
        pushPatternEvents(clip.patternId, clip.start, {
          offset: clip.patternOffset ?? 0,
          length: clip.length,
        });
        continue;
      }
      lengthBeats = Math.max(lengthBeats, clip.start + clip.length);
      if (clip.kind === 'audio' && clip.sampleId) {
        // Pitch 0 (o basura) no viaja: así un clip sin transponer entra por el
        // camino de lectura directa del kernel, idéntico al de siempre.
        const pitch = clip.audioPitch;
        // El carril de la playlist decide a qué pista de mixer va (0 = master si
        // no se ha elegido). Se acota al rango real del mixer.
        const mixerTrack = laneTrack(clip);
        if (soloSources && !soloSources.has(mixerTrack)) continue;
        // Fundidos: se acotan AQUÍ y no en el kernel para que dos fundidos que
        // se pisan (arrastrados a tope los dos) repartan el clip por la mitad
        // en vez de cancelarse o dejar la ganancia por encima de 1.
        const { fadeIn, fadeOut } = clampFades(clip.fadeIn, clip.fadeOut, clip.length);
        audioPieces.push({ clip, mixerTrack });
        audioClips.push({
          start: clip.start,
          length: clip.length,
          sampleId: clip.sampleId,
          offset: clip.audioOffset ?? 0,
          ...(clip.audioSourceLength !== undefined ? { sourceLength: clip.audioSourceLength } : {}),
          ...(clip.audioGrainOffset !== undefined ? { grainOffset: clip.audioGrainOffset } : {}),
          gain: clip.audioGain ?? 1,
          mixerTrack,
          stretch: clip.audioStretch === true,
          ...(typeof pitch === 'number' && Number.isFinite(pitch) && pitch !== 0
            ? { pitch }
            : {}),
          ...(fadeIn > 0 ? { fadeIn } : {}),
          ...(fadeOut > 0 ? { fadeOut } : {}),
        });
      } else if (clip.kind === 'automation' && clip.target && clip.points) {
        const ev = sampleAutomation(clip, clip.points, clip.target, project, channelIndexOf);
        if (ev) automation.push(ev);
      }
    }
    lengthBeats = Math.ceil(lengthBeats / 4) * 4;
  }

  events.sort((a, b) => a.start - b.start);

  // LFOs: valen en los dos modos (PAT y SONG) porque no viven en la playlist.
  // Dos LFOs sobre el MISMO destino se pelearían por el valor (cada uno vería
  // la escritura del otro como un cambio externo), así que gana el primero.
  const lfos: CompiledLfo[] = [];
  const lfoTargets = new Set<string>();
  for (const lfo of Object.values(project.lfos)) {
    if (!lfo.enabled) continue;
    const key = paramRefKey(lfo.target, project);
    if (lfoTargets.has(key)) continue;
    const compiled = compileLfo(lfo, project, channelIndexOf);
    if (!compiled) continue;
    lfoTargets.add(key);
    lfos.push(compiled);
  }

  // Mapas de tempo y compás: el valor del proyecto en el 0 y un tramo por
  // marcador que los cambie EN CANCIÓN. El patrón tiene beats relativos y usa
  // el tempo/compás del proyecto, igual que su MIDI; los marcadores de la
  // playlist no deben cambiar la duración del WAV de ese patrón.
  const markers = play.mode === 'song'
    ? Object.values(project.markers).sort((a, b) => a.time - b.time)
    : [];
  const tempoMap: TempoChange[] = [{ beat: 0, tempo: project.tempo }];
  const meterMap: MeterChange[] = [{ beat: 0, num: Math.max(1, project.timeSig.num) }];
  for (const marker of markers) {
    if (marker.time <= 0) {
      // Un marcador en el arranque redefine el valor inicial.
      if (marker.tempo && marker.tempo > 0) tempoMap[0]!.tempo = marker.tempo;
      if (marker.timeSigNum && marker.timeSigNum > 0) meterMap[0]!.num = Math.round(marker.timeSigNum);
      continue;
    }
    if (marker.tempo && marker.tempo > 0 && marker.tempo !== tempoMap[tempoMap.length - 1]!.tempo) {
      tempoMap.push({ beat: marker.time, tempo: marker.tempo });
    }
    if (
      marker.timeSigNum &&
      marker.timeSigNum > 0 &&
      Math.round(marker.timeSigNum) !== meterMap[meterMap.length - 1]!.num
    ) {
      meterMap.push({ beat: marker.time, num: Math.round(marker.timeSigNum) });
    }
  }

  // Con el mapa de tempo hecho: los bordes de audio que quedaron sueltos al cortar, fundidos.
  if (audioPieces.length > 0) {
    looseEdges(audioPieces, [...audioPieces, ...heardAudio], project, tempoMap).forEach((edge, i) => {
      const clip = audioClips[i]!;
      if (edge.fadeIn > 0) clip.fadeIn = Math.min(edge.fadeIn, clip.length - (clip.fadeOut ?? 0));
      if (edge.fadeOut > 0) clip.fadeOut = Math.min(edge.fadeOut, clip.length - (clip.fadeIn ?? 0));
    });
  }

  return {
    tempo: tempoMap[0]!.tempo,
    tempoMap,
    meterMap,
    timeSigNum: meterMap[0]!.num,
    timeSigDen: project.timeSig.den,
    lengthBeats,
    channels,
    events,
    audioClips,
    automation,
    lfos,
    mixer,
    mixerOrder: topoOrder(mixer),
  };
}

// ── Referencias de sample ────────────────────────────────────────────────────

/**
 * De dónde tira cada sample, contado sobre el proyecto EDITABLE.
 *
 * Sobre el editable y no sobre el compilado, y esa es la diferencia que decide
 * si esto es seguro: `compileProject` deja fuera media verdad a propósito —en
 * modo patrón no compila ni un clip de audio, y en modo canción se salta los
 * clips muteados, los de pistas muteadas y los de los otros arreglos—. Contar
 * ahí soltaría el audio de un clip por tenerlo muteado, y volvería del mute
 * mudo.
 */
export interface SampleRefCount {
  /** Canales que lo tienen como sample base (sampler, o cualquier otro kind). */
  channels: number;
  /** Canales Slicer: sus cortes (`slicePoints`) son de ESTE sample. */
  slicers: number;
  /** Zonas de keymap multisample que lo nombran. */
  keymapZones: number;
  /** Clips de audio de la playlist, TODOS: muteados, de otro arreglo y de freeze. */
  audioClips: number;
  /**
   * Afinaciones de voz (`project.vocalTunes`) que lo nombran: como ORIGINAL
   * (`sourceSampleId`, lo que se re-analiza y re-sintetiza; ningún clip lo
   * suena una vez afinado) o como RESULTADO (`resultSampleId`, que deja de
   * sonar mientras el A/B del Editor de audio tiene puesto el original). Sin
   * contarlas, la recolección de la sesión desregistraba el original en cuanto
   * su entrada de undo salía del historial, y al reabrir la poda tiraba la
   * afinación entera con sus notas editadas a mano.
   */
  vocalTunes: number;
  /**
   * Tomas impresas (`project.printedTakes`, v3.20) que lo nombran: la CRUDA y la
   * IMPRESA de cada grabación con efectos de entrada. Suena una de las dos; la
   * otra tiene que seguir cargada porque volver a ella es un clic
   * (`usePrintedTake`).
   */
  printedTakes: number;
  /** Está en el registro `project.samples` (lo que se guarda en el .orbit). */
  registered: boolean;
}

function emptyCount(): SampleRefCount {
  return {
    channels: 0,
    slicers: 0,
    keymapZones: 0,
    audioClips: 0,
    vocalTunes: 0,
    printedTakes: 0,
    registered: false,
  };
}

/** ¿Lo nombra algo que suena (o que puede volver a sonar con un undo)? */
export function sampleIsUsed(c: SampleRefCount, keepRegistered = true): boolean {
  return (
    c.channels > 0 ||
    c.slicers > 0 ||
    c.keymapZones > 0 ||
    c.audioClips > 0 ||
    c.vocalTunes > 0 ||
    c.printedTakes > 0 ||
    (keepRegistered && c.registered)
  );
}

/**
 * Cuenta, para cada sample, cuántas veces lo nombra el proyecto y desde dónde.
 *
 * Olvidarse de una fuente aquí no da un error: da SILENCIO en un instrumento
 * concreto dentro de la mezcla, que es de lo último que se mira. Las fuentes
 * son estas siete y no hay más en el modelo (`grep sampleId packages/core/src`):
 *
 *  1. `channel.sampleId`   — sampler de un solo sonido.
 *  2. `channel.sampleId` con `kind === 'slicer'` — los cortes son de ese audio.
 *  3. `channel.keymap[].sampleId` — multisample; el keymap manda sobre el (1),
 *     pero el (1) sigue puesto para que quitar el keymap devuelva el sonido.
 *  4. `clip.sampleId` de los clips de audio — TODOS los del proyecto, sin
 *     filtrar por arreglo, por mute ni por carril: un clip congelado guarda
 *     debajo los originales muteados y descongelar los devuelve a sonar.
 *  5. `project.samples` — el registro del proyecto. Cuenta como referencia
 *     porque es lo que sobrevive a borrar un clip: deshacer el borrado tiene
 *     que devolver el audio, no un clip mudo.
 *  6. `project.vocalTunes[*].sourceSampleId` y `.resultSampleId` — el original
 *     de una afinación no destructiva y su resultado (ver `vocalTunes`).
 *  7. `project.printedTakes[*].rawSampleId` y `.printedSampleId` — las dos
 *     tomas de una grabación con efectos de entrada (`printedTakeSampleIds`).
 *
 * Se recorren los `Record` enteros (`Object.values`) y no los órdenes
 * (`channelOrder`): un canal fuera del orden sigue existiendo en el modelo.
 */
export function countSampleRefs(project: Project): Map<string, SampleRefCount> {
  const out = new Map<string, SampleRefCount>();
  const at = (id: string): SampleRefCount => {
    let c = out.get(id);
    if (!c) {
      c = emptyCount();
      out.set(id, c);
    }
    return c;
  };

  for (const ch of Object.values(project.channels)) {
    if (!ch) continue;
    if (ch.sampleId) {
      const c = at(ch.sampleId);
      if (ch.kind === 'slicer') c.slicers++;
      else c.channels++;
    }
    for (const zone of ch.keymap ?? []) {
      if (zone?.sampleId) at(zone.sampleId).keymapZones++;
    }
  }

  for (const clip of Object.values(project.clips)) {
    if (clip?.kind === 'audio' && clip.sampleId) at(clip.sampleId).audioClips++;
  }

  for (const tune of Object.values(project.vocalTunes ?? {})) {
    if (!tune) continue;
    if (tune.sourceSampleId) at(tune.sourceSampleId).vocalTunes++;
    if (tune.resultSampleId && tune.resultSampleId !== tune.sourceSampleId) at(tune.resultSampleId).vocalTunes++;
  }

  for (const id of printedTakeSampleIds(project)) at(id).printedTakes++;

  for (const ref of Object.values(project.samples)) {
    if (ref?.id) at(ref.id).registered = true;
  }

  return out;
}

/** Opciones de `sampleKeepSet`. */
export interface KeepSetOptions {
  /**
   * Ids que hay que conservar aunque el proyecto no los nombre: el preview del
   * Explorador sonando, un bounce a medio hacer, una toma que aún no se ha
   * registrado. Todo lo que esté EN VUELO entre `loadSample` y su comando.
   */
  pinned?: Iterable<string>;
  /**
   * `false` suelta también lo registrado en el proyecto que no use nadie (el
   * bounce cuyo clip se borró). Gana memoria y pierde el undo instantáneo: al
   * deshacer, ese clip está mudo hasta que se vuelva a subir el sample.
   * Por defecto `true`, que es no perder audio nunca.
   */
  keepRegistered?: boolean;
}

/**
 * La lista de ids que el worklet tiene que conservar: lo que el proyecto usa
 * más lo que esté en vuelo. Es el `keep` del mensaje `collectSamples`.
 *
 * Se calcula FUERA del hilo de audio (de eso va todo esto) y no incluye lo que
 * el kernel protege por su cuenta —su proyecto compilado, el preview y las
 * voces vivas—: eso lo pone el kernel encima, que es el único que lo sabe.
 */
export function sampleKeepSet(project: Project, opts: KeepSetOptions = {}): string[] {
  const keepRegistered = opts.keepRegistered !== false;
  const keep: string[] = [];
  for (const [id, count] of countSampleRefs(project)) {
    if (sampleIsUsed(count, keepRegistered)) keep.push(id);
  }
  const seen = new Set(keep);
  for (const id of opts.pinned ?? []) {
    if (id && !seen.has(id)) {
      seen.add(id);
      keep.push(id);
    }
  }
  return keep;
}
