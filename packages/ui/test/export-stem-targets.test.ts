import { describe, expect, it } from 'vitest';
import { planStemTargets } from '../src/export/stem-targets';
import { readSource } from './read-source';

type Compiled = Parameters<typeof planStemTargets>[0];

function compiled(
  channels: { id: string; mixerTrack: number; audible?: boolean }[],
  events: number[],
  audioClips: number[] = [],
  mixerLen = 4,
): Compiled {
  return {
    channels: channels.map((c) => ({ id: c.id, mixerTrack: c.mixerTrack, audible: c.audible ?? true })),
    events: events.map((channelIndex) => ({ channelIndex })),
    audioClips: audioClips.map((mixerTrack) => ({ mixerTrack })),
    mixer: Array.from({ length: mixerLen }, () => ({})),
  } as unknown as Compiled;
}

const NAMES: Record<string, string> = { k: 'Kick', c: 'Clap', h: 'Hats', b: '808' };
const name = (id: string) => NAMES[id] ?? id;

describe('stems por canal cuando todo va al Master (C-03)', () => {
  it('beat nuevo, todo al Master: un stem por canal que suena, no la mezcla otra vez', () => {
    const plan = planStemTargets(
      compiled([{ id: 'k', mixerTrack: 0 }, { id: 'c', mixerTrack: 0 }, { id: 'h', mixerTrack: 0 }, { id: 'b', mixerTrack: 0 }], [0, 1, 2, 3, 3]),
      [{ idx: 0, name: 'Master' }],
      name,
    );
    expect(plan.targets).toEqual([
      { by: 'channel', idx: 0, name: 'Kick' },
      { by: 'channel', idx: 1, name: 'Clap' },
      { by: 'channel', idx: 2, name: 'Hats' },
      { by: 'channel', idx: 3, name: '808' },
    ]);
    expect(plan.warnings).toEqual([]);
  });

  it('lo que ya tiene su pista sale por pista; lo del Master, por canal; canales mudos o sin notas, fuera', () => {
    const plan = planStemTargets(
      compiled(
        [{ id: 'k', mixerTrack: 0 }, { id: 'c', mixerTrack: 2 }, { id: 'h', mixerTrack: 0, audible: false }, { id: 'b', mixerTrack: 0 }],
        [0, 1, 2],
      ),
      [{ idx: 0, name: 'Master' }, { idx: 2, name: 'Drums' }],
      name,
    );
    expect(plan.targets).toEqual([
      { by: 'channel', idx: 0, name: 'Kick' },
      { by: 'track', idx: 2, name: 'Drums' },
    ]);
  });

  it('clips de audio directos al Master: sin stem propio, y se avisa', () => {
    const plan = planStemTargets(compiled([{ id: 'k', mixerTrack: 0 }], [0], [0]), [{ idx: 0, name: 'Master' }], name);
    expect(plan.targets.map((t) => t.by)).toEqual(['channel']);
    expect(plan.warnings[0]).toMatch(/directos al Master/);
  });

  it('sin nada separable, el Master como antes', () => {
    const plan = planStemTargets(compiled([], [], [0]), [{ idx: 0, name: 'Master' }], name);
    expect(plan.targets).toEqual([{ by: 'track', idx: 0, name: 'Master' }]);
  });

  it('el export y el worker usan renderChannelStems para los lotes por canal', () => {
    const run = readSource('export/run-export.ts');
    expect(run).toContain("const render = by === 'channel' ? renderChannelStems : renderStems;");
    expect(run).toMatch(/'export',\s*by,\s*\)\)/);
    const worker = readSource('export/render-worker.ts');
    expect(worker).toContain("const render = msg.by === 'channel' ? renderChannelStems : renderStems;");
  });
});
