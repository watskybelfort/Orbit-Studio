/** «Agacharse con el kick» desde un menú (PRO-09): qué ofrece y qué manda, con Bombeo y sin él. */

import { applyCommand, createChannel, createEmptyProject, type ChainRef, type Project } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { duckOffer } from '../src/state/duck-kick';
import { readSource } from './read-source';

function beat(kickName = 'Kick', kickTrack = 1): Project {
  const p = createEmptyProject('t');
  const kick = { ...createChannel('drums', 0, kickName), id: 'k', mixerTrack: kickTrack };
  const bass = { ...createChannel('sub808', 1, '808'), id: 'b', mixerTrack: 2 };
  applyCommand(p, { type: 'addChannel', channel: kick });
  applyCommand(p, { type: 'addChannel', channel: bass });
  return p;
}
const bass: ChainRef = { chain: 'channel', channelId: 'b' };
const effects = (p: Project) => (p.channels['b']!.fx ?? []).filter((s) => s !== null);

describe('Agacharse con el kick', () => {
  it('pone un Bombeo que oye las notas del kick, y otra vez no pone dos', () => {
    const p = beat();
    applyCommand(p, duckOffer(p, bass, true)!.command);
    applyCommand(p, duckOffer(p, bass, true)!.command);
    expect(effects(p)).toMatchObject([{ kind: 'pump', midiSource: 'k', params: { trigger: 1 } }]);
  });

  it('en una pista del Mixer, igual', () => {
    const p = beat();
    applyCommand(p, duckOffer(p, { chain: 'insert', trackIndex: 2 }, true)!.command);
    expect(p.mixer[2]!.slots.find((s) => s)).toMatchObject({ kind: 'pump', midiSource: 'k' });
  });

  it('si en la sala alguien no lo tiene, el compresor con la pista del kick', () => {
    const p = beat();
    applyCommand(p, duckOffer(p, bass, false)!.command);
    expect(effects(p)).toMatchObject([{ kind: 'compressor', sidechainSource: 1 }]);
  });

  it('donde no se puede, no sale', () => {
    expect(duckOffer(beat('Caja'), bass, true)).toBeNull();
    expect(duckOffer(beat('Kick', 0), bass, false)).toBeNull();
    expect(duckOffer(beat(), { chain: 'channel', channelId: 'k' }, true)).toBeNull();
    expect(duckOffer(beat(), { chain: 'insert', trackIndex: 1 }, true)).toBeNull();
    expect(duckOffer(beat(), { chain: 'insert', trackIndex: 0 }, true)).toBeNull();
  });

  it('está en el menú del canal y en el de la pista', () => {
    expect(readSource('editors/rack/ChannelRack.tsx')).toContain("<DuckMenuItem at={{ chain: 'channel'");
    expect(readSource('editors/mixer/Mixer.tsx')).toContain("<DuckMenuItem at={{ chain: 'insert'");
  });
});
