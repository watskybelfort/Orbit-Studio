/**
 * El menú «+» de efectos por familias y con buscador (`effect-groups.ts`), y
 * lo que el Editor de audio enseña antes de afinar (`previewTuneNotes`) o deja
 * de enseñar en una toma de voz (`isVocalTake`). Sin DOM.
 */

import { describe, expect, it } from 'vitest';
import { createEmptyProject, EFFECT_LABELS, type EffectKind } from '@orbit/core';
import { effectMenu, isVoiceName, USER_PLUGINS_TITLE } from '../src/editors/mixer/effect-groups';
import { channelMenu } from '../src/editors/rack/instrument-menu';
import { isVocalTake } from '../src/editors/audio/tune-panel-model';
import { nearestScaleKey, previewTuneNotes, type PitchCurve } from '../src/editors/audio/vocal-notes-model';
import { readSource } from './read-source';

const NATIVE = (Object.keys(EFFECT_LABELS) as EffectKind[]).filter((k) => k !== 'plugin');
const ids = (opts: Parameters<typeof effectMenu>[0]) => effectMenu(opts).flatMap((g) => g.rows.map((r) => r.item.id));

describe('menú de efectos por familias', () => {
  it('el afinador se llama Orbit Tune, y quien busca «autotune» lo encuentra (WEB-24)', () => {
    expect(EFFECT_LABELS.autotune).toBe('Orbit Tune');
    for (const query of ['autotune', 'Autotune', 'auto tune', 'orbit tune', 'afinar']) {
      expect(effectMenu({ query })[0]?.rows[0]?.item.kind, query).toBe('autotune');
    }
  });

  it('cada efecto nativo sale una sola vez, con o sin voz', () => {
    for (const voice of [false, true]) {
      const kinds = ids({ voice });
      expect(new Set(kinds).size).toBe(kinds.length);
      expect([...kinds].sort()).toEqual([...NATIVE].sort());
    }
  });

  it('en un canal de voz, el Autotune y la cadena vocal van arriba', () => {
    const groups = effectMenu({ voice: true });
    expect(groups[0]!.group).toBe('Para la voz');
    expect(groups[0]!.rows[0]!.item.kind).toBe('autotune');
    // Sin voz, el Autotune sigue estando, en su familia «Voz».
    const plain = effectMenu();
    expect(plain.find((g) => g.rows.some((r) => r.item.kind === 'autotune'))!.group).toBe('Voz');
  });

  it('el buscador encuentra por nombre, por uso y sin tildes', () => {
    expect(ids({ query: 'afinación' })).toEqual(['autotune']);
    expect(ids({ query: 'AFINACION' })).toEqual(['autotune']);
    expect(ids({ query: 'eco' })).toContain('delay');
    expect(ids({ query: 'orbit reverb' })).toEqual(['reverb']);
    expect(ids({ query: 'espacio' })).toContain('convolver');
    expect(ids({ query: 'nada-que-ver' })).toEqual([]);
  });

  it('canales de voz por su nombre', () => {
    for (const n of ['Voz', 'Voz 2', 'Vocal lead', 'ADLIBS', 'Coros']) expect(isVoiceName(n)).toBe(true);
    for (const n of ['Beat', '808', 'Vozarrón FX', '', null]) expect(isVoiceName(n)).toBe(false);
  });

  it('«Mis plugins» en los tres menús (Mixer, Editor de canal y Channel Rack); ya no «Plugins JS»', () => {
    expect(USER_PLUGINS_TITLE).toBe('Mis plugins');
    const plugins = [{ id: 'tremolo', name: 'Tremolo', params: [], effect: true, instrument: false, view: null }];
    expect(ids({ query: 'trem', plugins })).toEqual(['plugin:tremolo']);
    expect(ids({ query: 'reverb', plugins })).not.toContain('plugin:tremolo');
    // El Mixer y el Editor de canal comparten la lista, y con ella el menú.
    for (const file of ['editors/mixer/ChainPanel.tsx', 'editors/channel/FxTab.tsx']) {
      const src = readSource(file);
      expect(src).not.toContain('>Plugins JS<');
      expect(src).toContain('<FxChain ');
    }
    const list = readSource('editors/fx-chain/FxChain.tsx');
    expect(list).not.toContain('>Plugins JS<');
    expect(list).toContain('<EffectMenu');
    // El «+ Añadir canal» del Channel Rack nombra igual la sección de instrumentos.
    const rack = readSource('editors/rack/ChannelRack.tsx');
    expect(rack).not.toContain('>Plugins JS<');
    expect(channelMenu({ plugins }).at(-1)!.group).toBe(USER_PLUGINS_TITLE);
  });
});

describe('vista previa de la afinación', () => {
  /** Curva de 10 ms por frame a partir de tramos [cents, frames] (NaN = silencio). */
  function curve(parts: [number, number][]): PitchCurve {
    const values: number[] = [];
    for (const [c, n] of parts) for (let i = 0; i < n; i++) values.push(c);
    return { cents: Float32Array.from(values), hopSec: 0.01, offsetSec: 0 };
  }
  const laMenor = [9, 11, 0, 2, 4, 5, 7];

  it('la nota de la escala más cercana', () => {
    expect(nearestScaleKey(6930, laMenor)).toBe(69); // La4 +30 ¢ → La
    expect(nearestScaleKey(7040, laMenor)).toBe(71); // La#4 +40 → Si (La# no está)
    expect(nearestScaleKey(7040, null)).toBe(70); // cromática: la más cercana
  });

  it('parte la curva en notas y les pone destino; los saltos cortos no cuentan', () => {
    const notes = previewTuneNotes(
      curve([
        [6930, 20], // La +30 ¢, 0,2 s
        [7020, 2], // un temblor de 2 frames: no es nota
        [6930, 10],
        [NaN, 5],
        [7040, 30], // La# +40 → Si
        [NaN, 3],
        [6400, 4], // 40 ms: demasiado corta
      ]),
      laMenor,
    );
    expect(notes).toHaveLength(2);
    expect(notes[0]).toMatchObject({ targetKey: 69 });
    expect(notes[0]!.end - notes[0]!.start).toBeCloseTo(0.32, 5);
    expect(notes[1]).toMatchObject({ targetKey: 71 });
    expect(notes[1]!.detectedCents).toBeCloseTo(7040, 3);
  });

  it('un cambio de nota sostenido abre una nota nueva', () => {
    const notes = previewTuneNotes(curve([[6900, 20], [7200, 20]]), null);
    expect(notes.map((n) => n.targetKey)).toEqual([69, 72]);
    expect(notes[0]!.end).toBeCloseTo(0.2, 5);
  });
});

describe('las tomas de voz no proponen tempo', () => {
  it('pista de voz, afinada, o toma grabada; un beat normalizado no', () => {
    const p = createEmptyProject('Tempo');
    const track = Object.values(p.playlistTracks).find((t) => t.arrangementId === p.activeArrangementId)!;
    p.samples['beat'] = { id: 'beat', name: 'beat · normalizar', path: 'recording:beat.wav', hash: 'b', duration: 60 };
    p.samples['toma'] = { id: 'toma', name: 'Voz · toma 3', path: 'recording:toma.wav', hash: 't', duration: 8 };
    const clip = (sampleId: string) => ({ id: `c-${sampleId}`, playlistTrackId: track.id, sampleId });
    track.name = 'Beat';
    expect(isVocalTake(p, clip('beat'))).toBe(false);
    expect(isVocalTake(p, clip('toma'))).toBe(true);
    track.name = 'Voz';
    expect(isVocalTake(p, clip('beat'))).toBe(true);
  });

  it('cableado: el Editor de audio esconde el BPM en una toma de voz y monta la vista previa', () => {
    const src = readSource('editors/audio/AudioEditor.tsx');
    expect(src).toContain('const showTempo = !isVocalTake(project, clip);');
    expect(src).toContain('<VocalNotesView preview=');
  });
});
