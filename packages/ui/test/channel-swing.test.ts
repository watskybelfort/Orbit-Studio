/** Swing por canal (PRO-23), por el lado de la interfaz. */

import { describe, expect, it } from 'vitest';
import { channelSwingCommand, createChannel, formatMpc, mpcToSwing, ProjectStore } from '@orbit/core';
import { fastPathMessages } from '../src/state/engine-fast-path';
import { parseValue } from '../src/widgets/value-parse';
import { readSource } from './read-source';

describe('swing por canal', () => {
  it('escribir «62» o «62 %» en la barra deja un 62 % de MPC', () => {
    const scale = { min: 0, max: 1, value: 0.32, format: formatMpc, toPosition: (v: number) => v, fromPosition: (p: number) => p };
    for (const typed of ['62', '62 % MPC']) {
      const value = parseValue(typed, scale);
      expect(value, typed).not.toBeNull();
      expect(formatMpc(value!), typed).toBe(formatMpc(mpcToSwing(62)));
    }
  });

  it('mueve notas, así que recompila en vez de ir como una perilla', () => {
    const store = new ProjectStore();
    const channel = createChannel('synth', 0);
    store.dispatch({ type: 'addChannel', channel });
    const cmd = channelSwingCommand(channel.id, 0.32);
    store.dispatch(cmd);
    expect(fastPathMessages(cmd, store.project)).toBeNull();
  });

  it('cambiar de preset de Prisma no se lo quita', () => {
    expect(readSource('editors/prisma/PrismaPanel.tsx')).toContain('[CHANNEL_SWING]: ownSwing(channel)!');
  });
});
