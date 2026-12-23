/**
 * Mezcla inteligente del Mixer (paquete I), sin DOM:
 *
 * - el insert enseña el nombre y el color de lo que tiene enrutado (crítico #15);
 * - la cadena vocal por estilo, con vista previa y afinación a la tonalidad
 *   del proyecto, entra en UN paso de undo;
 * - «Voz por encima del beat» (`planVoiceOverBeat`, claude-bridge, puro):
 *   sidechain del beat con la voz, hueco en 2-4 kHz y fader, idempotente.
 *
 * Y el cableado, leído del código fuente de verdad: que cada cosa esté al
 * alcance de un botón, de un menú o de la paleta.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AUTOTUNE_SCALES,
  createChannel,
  createEmptyProject,
  defaultEffectParams,
  ProjectStore,
  type Project,
} from '@orbit/core';
import { findVoiceTrack, planVoiceOverBeat } from '@orbit/claude-bridge';
import { insertIdentity } from '../src/editors/mixer/insert-identity';
import { autotuneKeyOf, freeSlots, vocalChainCommand, vocalChainPlan, VOCAL_STYLES } from '../src/editors/mixer/vocal-chain';

let seq = 0;
const id = () => `id-${++seq}`;

function lane(p: Project, name: string, mixerTrack: number): string {
  const first = Object.values(p.playlistTracks).find((t) => t.arrangementId === p.activeArrangementId)!;
  const laneId = `lane-${name}`;
  p.playlistTracks[laneId] = { ...first, id: laneId, name, color: `color-${name}`, order: Object.keys(p.playlistTracks).length, mixerTrack };
  return laneId;
}

function voiceAndBeat(): Project {
  const p = createEmptyProject('Voz sobre beat');
  lane(p, 'Voz', 1);
  lane(p, 'Beat', 2);
  return p;
}

describe('el insert toma el nombre y el color de lo enrutado', () => {
  it('un carril «Voz» en el insert 1: se enseña «Voz» con su color', () => {
    const p = voiceAndBeat();
    expect(p.mixer[1]!.name).toBe('Canal 1');
    expect(insertIdentity(p, 1)).toMatchObject({ name: 'Voz', color: 'color-Voz', derived: true, from: 'carril' });
  });

  it('un proyecto viejo con «Insert 1» de fábrica también toma el nombre de lo enrutado', () => {
    const p = voiceAndBeat();
    p.mixer[1]!.name = 'Insert 1';
    expect(insertIdentity(p, 1)).toMatchObject({ name: 'Voz', derived: true, from: 'carril' });
  });

  it('un nombre puesto a mano manda', () => {
    const p = voiceAndBeat();
    p.mixer[1]!.name = 'Lead';
    expect(insertIdentity(p, 1)).toMatchObject({ name: 'Lead', derived: false });
  });

  it('un canal del rack también le da nombre; dos fuentes distintas lo dejan como está', () => {
    const p = createEmptyProject('Canales');
    const kick = createChannel('drums', 0, 'Drums');
    kick.mixerTrack = 3;
    p.channels[kick.id] = kick;
    p.channelOrder.push(kick.id);
    expect(insertIdentity(p, 3)).toMatchObject({ name: 'Drums', derived: true, from: 'canal' });
    const bass = createChannel('sub808', 0, '808');
    bass.mixerTrack = 3;
    p.channels[bass.id] = bass;
    p.channelOrder.push(bass.id);
    expect(insertIdentity(p, 3)).toMatchObject({ name: 'Canal 3', derived: false });
  });

  it('el Master no cambia de nombre', () => {
    const p = voiceAndBeat();
    expect(insertIdentity(p, 0)).toMatchObject({ name: 'Master', derived: false });
  });
});

describe('cadena vocal por estilo', () => {
  it('cada estilo empieza por el Autotune a la tonalidad del proyecto', () => {
    const p = createEmptyProject('Tono');
    p.key = { root: 2, scale: 'Menor natural', source: 'manual' };
    const speeds: Record<string, number> = {};
    for (const style of VOCAL_STYLES) {
      const plan = vocalChainPlan(style.id, p);
      const tune = plan.items[0]!;
      expect(tune.kind).toBe('autotune');
      expect(tune.params['root']).toBe(2);
      expect(AUTOTUNE_SCALES[tune.params['scale']!]).toBe('Menor natural');
      expect(plan.keyLabel).toBe('Re menor natural');
      for (const it of plan.items) expect(it.why.length).toBeGreaterThan(10);
      speeds[style.id] = tune.params['speed']!;
    }
    // El trap es el duro; el boom bap, el más suave.
    expect(speeds['trap']).toBe(0);
    expect(speeds['boombap']!).toBeGreaterThan(speeds['reggaeton']!);
  });

  it('sin tonalidad del proyecto, La menor y lo dice', () => {
    expect(autotuneKeyOf({})).toMatchObject({ root: 9, scale: 2, fromProject: false });
    expect(vocalChainPlan('trap', {}).keyFromProject).toBe(false);
  });

  it('una escala que no está en la perilla cae a la menor o la mayor', () => {
    expect(autotuneKeyOf({ key: { root: 4, scale: 'Rara menor', source: 'manual' } }).scale).toBe(2);
    expect(autotuneKeyOf({ key: { root: 4, scale: 'Mixolidio', source: 'manual' } }).scale).toBe(
      AUTOTUNE_SCALES.indexOf('Mixolidio'),
    );
  });

  it('entra en los slots libres, en orden, en un solo paso de undo', () => {
    const p = voiceAndBeat();
    p.mixer[1]!.slots[0] = { id: 'ya', kind: 'gate', enabled: true, mix: 1, params: defaultEffectParams('gate') };
    const store = new ProjectStore(p);
    const before = JSON.stringify(store.project.mixer[1]);
    const plan = vocalChainPlan('reggaeton', store.project);
    const cmd = vocalChainCommand(plan, store.project.mixer[1]!, 1, id)!;
    store.dispatch(cmd);
    const kinds = store.project.mixer[1]!.slots.map((s) => s?.kind ?? null);
    expect(kinds.slice(0, 7)).toEqual(['gate', 'autotune', 'eq', 'compressor', 'deesser', 'delay', 'reverb']);
    expect(store.history.length).toBe(1);
    store.undo();
    expect(JSON.stringify(store.project.mixer[1])).toBe(before);
  });

  it('sobre otra cadena la sustituye: ni se dobla ni toca lo puesto a mano, en un solo Deshacer', () => {
    const p = voiceAndBeat();
    p.mixer[1]!.slots[0] = { id: 'mio', kind: 'eq', enabled: true, mix: 1, params: defaultEffectParams('eq') };
    const store = new ProjectStore(p);
    const put = (style: 'trap' | 'reggaeton' | 'boombap') =>
      store.dispatch(vocalChainCommand(vocalChainPlan(style, store.project), store.project.mixer[1]!, 1, id, { print: true })!);
    const kinds = () => store.project.mixer[1]!.slots.map((s) => s?.kind ?? null).slice(0, 7);
    put('trap');
    const eqId = store.project.mixer[1]!.slots[1]!.id;
    // Tocarla después no la deja de hacer suya.
    store.dispatch({ type: 'setEffectParam', trackIndex: 1, slotIndex: 1, key: 'midGain', value: 7 });
    const before = JSON.stringify(store.project.mixer[1]);
    const steps = store.history.length;
    put('boombap');
    expect(kinds()).toEqual(['eq', 'eq', 'compressor', 'distortion', 'reverb', null, null]);
    expect(store.project.mixer[1]!.slots[0]!.id).toBe('mio');
    expect(store.project.mixer[1]!.slots[1]).toMatchObject({ id: eqId, params: { midFreq: 1800 } });
    expect(store.project.mixer[1]!.inputSlots!.filter((s) => s?.kind === 'autotune')).toHaveLength(1);
    expect(store.history.length).toBe(steps + 1);
    store.undo();
    expect(JSON.stringify(store.project.mixer[1])).toBe(before);
    put('reggaeton');
    put('trap');
    expect(kinds()).toEqual(['eq', 'eq', 'compressor', 'deesser', 'delay', 'reverb', null]);
  });

  it('reconoce la cadena de un proyecto de antes por sus ajustes', () => {
    const p = voiceAndBeat();
    vocalChainPlan('trap', p).items.forEach((it, i) => {
      p.mixer[1]!.slots[i] = { id: `viejo${i}`, kind: it.kind, enabled: true, mix: it.mix, params: { ...it.params } };
    });
    const store = new ProjectStore(p);
    store.dispatch(vocalChainCommand(vocalChainPlan('boombap', p), store.project.mixer[1]!, 1, id, { print: true })!);
    const track = store.project.mixer[1]!;
    expect(track.slots.map((s) => s?.kind ?? null).slice(0, 7)).toEqual(['autotune', 'eq', 'compressor', 'distortion', 'reverb', null, null]);
    expect(track.inputSlots?.some(Boolean) ?? false).toBe(false);
  });

  it('el Orbit Tune que ya hay se reutiliza donde esté, con el ajuste del estilo', () => {
    for (const chain of ['inputSlots', 'slots'] as const) {
      const p = voiceAndBeat();
      p.key = { root: 2, scale: 'Menor natural', source: 'manual' };
      const tune = { id: 'tune', kind: 'autotune' as const, enabled: false, mix: 1, params: { ...defaultEffectParams('autotune'), speed: 90 } };
      p.mixer[1]![chain] = Array.from({ length: chain === 'slots' ? p.mixer[1]!.slots.length : 4 }, (_, i) => (i === 1 ? tune : null));
      const store = new ProjectStore(p);
      store.dispatch(vocalChainCommand(vocalChainPlan('trap', p), store.project.mixer[1]!, 1, id, { print: chain === 'slots' })!);
      const track = store.project.mixer[1]!;
      const tunes = [...(track.inputSlots ?? []), ...track.slots].filter((s) => s?.kind === 'autotune');
      expect(tunes, chain).toHaveLength(1);
      expect(track[chain]![1], chain).toMatchObject({ id: 'tune', enabled: true, params: { speed: 0, root: 2 } });
      const from = chain === 'slots' ? 2 : 0;
      expect(track.slots.slice(from, from + 5).map((s) => s?.kind)).toEqual(['eq', 'compressor', 'deesser', 'delay', 'reverb']);
    }
  });

  it('sin sitio no inserta nada', () => {
    const p = voiceAndBeat();
    const full = p.mixer[1]!;
    for (let i = 0; i < full.slots.length - 2; i++) {
      full.slots[i] = { id: `s${i}`, kind: 'eq', enabled: true, mix: 1, params: defaultEffectParams('eq') };
    }
    expect(freeSlots(full)).toHaveLength(2);
    expect(vocalChainCommand(vocalChainPlan('trap', p), full, 1, id)).toBeNull();
  });
});

describe('voz por encima del beat', () => {
  it('encuentra la voz por el nombre de su carril y agacha el beat con ella', () => {
    const p = voiceAndBeat();
    expect(findVoiceTrack(p)).toBe(1);
    const res = planVoiceOverBeat(p, { newId: id, voiceLufs: -18 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.voice.index).toBe(1);
    expect(res.beats.map((b) => b.index)).toEqual([2]);
    const store = new ProjectStore(p);
    const volume = store.project.mixer[2]!.volume;
    store.dispatch(res.command);
    const slots = store.project.mixer[2]!.slots;
    const comp = slots.find((s) => s?.kind === 'compressor')!;
    expect(comp.sidechainSource).toBe(1);
    expect(comp.params).toMatchObject({ ratio: 2, attack: 0.005, release: 0.15, threshold: -16 });
    const eq = slots.find((s) => s?.kind === 'eq')!;
    expect(eq.params).toMatchObject({ midGain: -2, midFreq: 3000 });
    expect(20 * Math.log10(store.project.mixer[2]!.volume / volume)).toBeCloseTo(-1.5, 3);
    // La voz no se toca.
    expect(store.project.mixer[1]!.slots.every((s) => s === null)).toBe(true);
    expect(store.history.length).toBe(1);
    store.undo();
    expect(store.project.mixer[2]!.slots.every((s) => s === null)).toBe(true);
    expect(store.project.mixer[2]!.volume).toBe(volume);
  });

  it('el aviso nombra las pistas como las enseña el Mixer (insertIdentity), no «Canal N»', () => {
    const p = voiceAndBeat();
    const nameOf = (i: number) => insertIdentity(p, i).name;
    const res = planVoiceOverBeat(p, { newId: id, nameOf });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.voice.name).toBe(nameOf(1));
    expect(res.summary).toContain(`«${nameOf(1)}»`);
    expect(res.summary).not.toMatch(/(Insert|Canal) \d/);
  });

  it('el aviso concuerda: una pista se agacha, varias se agachan', () => {
    const p = voiceAndBeat();
    const said = () => {
      const res = planVoiceOverBeat(p, { newId: id });
      return res.ok ? res.summary : res.error;
    };
    expect(said()).toMatch(/se agacha con .* y deja hueco/);
    lane(p, 'Bajo', 3);
    expect(said()).toMatch(/2 pistas del beat se agachan con .* y dejan hueco/);
  });

  it('es idempotente: la segunda vez no duplica ni vuelve a bajar el fader', () => {
    const p = voiceAndBeat();
    const store = new ProjectStore(p);
    const first = planVoiceOverBeat(store.project, { newId: id });
    if (!first.ok) throw new Error(first.error);
    store.dispatch(first.command);
    const again = planVoiceOverBeat(store.project, { newId: id });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.error).toMatch(/ya se agacha/);
  });

  it('sin voz o sin beat, un error que se entiende', () => {
    const solo = createEmptyProject('Nada');
    const noVoice = planVoiceOverBeat(solo, { newId: id });
    expect(noVoice.ok).toBe(false);
    if (!noVoice.ok) expect(noVoice.error).toMatch(/Voz/);
    const onlyVoice = createEmptyProject('Solo voz');
    lane(onlyVoice, 'Voz', 1);
    const noBeat = planVoiceOverBeat(onlyVoice, { newId: id });
    expect(noBeat.ok).toBe(false);
  });

  it('sin dos inserts libres en el beat, lo dice en vez de pisar efectos', () => {
    const p = voiceAndBeat();
    const beat = p.mixer[2]!;
    for (let i = 0; i < beat.slots.length - 1; i++) {
      beat.slots[i] = { id: `b${i}`, kind: 'eq', enabled: true, mix: 1, params: defaultEffectParams('eq') };
    }
    const res = planVoiceOverBeat(p, { newId: id });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/dos inserts libres/);
  });
});

describe('cableado: todo alcanzable desde la interfaz', () => {
  const src = (rel: string) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

  it('soltar en la Playlist e «Importar audio» pasan por la tubería del cuadre', () => {
    const actions = src('browser/sound-actions.ts');
    expect(actions).toMatch(/import \{ handlePlacedAudio, type PlacedAudioClip \} from '\.\.\/state\/flow-match'/);
    expect(actions).toMatch(/void handlePlacedAudio\(item, \{ placedTogether, announce, isCurrent: session\.isCurrent \}\)/);
    // Ninguna copia del cuadre en el Navegador: sin planAutoMatch ni setTempo propios.
    expect(actions).not.toMatch(/planAutoMatch|type: 'setTempo'/);
  });

  it('flow-match registra las tres acciones y analiza con rejilla', () => {
    const flow = src('state/flow-match.ts');
    for (const idAction of ['audio.cuadrar-al-proyecto', 'mezcla.voz-encima', 'mezcla.master-lufs']) {
      expect(flow).toContain(`registerFlowAction('${idAction}'`);
    }
    expect(flow).toContain('analyzeSampleRef(sample, { requireGrid: true })');
    expect(flow).toContain('autoMatchCommand(plan, clip, store.project)');
    expect(flow).toContain('adoptCommand(plan)');
    const analysis = src('state/audio-analysis.ts');
    expect(analysis).toMatch(/if \(cached && \(!options\.requireGrid \|\| hasGrid\(cached\)\)\) \{[^}]*return declared;/);
  });

  it('el Mixer usa la vista previa, la cadena pura y el botón de voz por encima', () => {
    const chain = src('editors/mixer/ChainPanel.tsx');
    expect(chain).toContain('vocalChainCommand(vocalPlan');
    expect(chain).toContain('onClick={applyVoiceOverBeat}');
    expect(chain).not.toMatch(/const mk = \(kind: EffectKind/);
    expect(src('editors/mixer/Mixer.tsx')).toContain('const identity = insertIdentity(project, i);');
  });

  it('el Navegador ya no se traga errores en silencio y tiene el filtro y la preferencia', () => {
    const browser = src('browser/Browser.tsx');
    // Los packs, el índice roto de un pack, las carpetas y su lista guardada
    // avisan por la cola de toasts (antes: `catch {}` y un panel vacío).
    expect(browser).toContain('No se pudieron leer los packs generados');
    expect(browser).toContain('tiene el índice roto y no se muestra');
    expect(browser).toContain('No se pudieron leer tus carpetas de sonidos');
    // Quitar una carpeta: lo que se haga después de olvidarla, el fallo se recoge.
    expect(browser).toMatch(/folder\.forget\(dir\)(\.then\(\w+\))?\.catch\(/);
    expect(browser).toContain('fitsProject: !filters.fitsProject');
    expect(browser).toContain('onChange={setMatchOnDrop}');
  });
});
