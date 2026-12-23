/**
 * El scope de un insert PROPIO del canal (pestaña "Efectos" del Channel Rack)
 * tiene que medir el canal, no el máster.
 *
 * Bug real (auditoría v3.9, mismo patrón que `mixtab-effective-track.test.ts`
 * para la v3.5 y `effective-track.test.ts` para la v3.7): `FxTab.tsx` pasaba
 * `trackIndex={channel.mixerTrack}` a `ChannelPluginView` (vía
 * `ChannelEffectEditor`). `channel.mixerTrack` es el campo CRUDO — un canal
 * sin pista propia (`mixerTrack === 0`, "Master", su valor de fábrica) dentro
 * de una carpeta CON bus en realidad compila en el bus del grupo
 * (`trackOfChannel`, `@orbit/core` — el mismo criterio que ya usan
 * `MixTab.tsx`, `ChannelRack.tsx`, `run-export.ts` y `executor.ts`). Una vista
 * de plugin de un insert que pida `needs.level` o `needs.spectrum` con la
 * pista cruda mide el MÁSTER en vez de lo que sale de la cadena del canal.
 *
 * Esta es la CUARTA vez que aparece el mismo bug con la misma corrección: no
 * se reinventa la regla, se reusa `trackOfChannel` — la implementación única
 * y ya probada en `core/test/routing.test.ts` y `core/test/group-bus.test.ts`.
 *
 * Desde la lista única (`fx-chain/`), la pista la dice `chainOwner`, y se prueba
 * como lo que es: una función. Del componente solo se mira que la use.
 */
import { describe, expect, it } from 'vitest';
import { applyCommand, createChannel, createEmptyProject } from '@orbit/core';
import { chainOwner } from '../src/editors/fx-chain/chain-owner';
import { readSource } from './read-source';

const editor = readSource('plugin-window/bodies/PluginOwnView.tsx');
const pluginView = readSource('plugins/PluginView.tsx');

describe('efectos del canal: el scope de un insert propio mide la pista EFECTIVA, no channel.mixerTrack crudo', () => {
  it('un canal sin pista propia, dentro de una carpeta con bus, se mide en el bus', () => {
    const project = createEmptyProject();
    const channel = createChannel('synth', 0, 'Acordes');
    applyCommand(project, { type: 'addChannel', channel });
    const at = { chain: 'channel', channelId: channel.id } as const;
    expect(chainOwner(project, at).track).toBe(0);
    applyCommand(project, {
      type: 'addChannelGroup',
      group: { id: 'g1', name: 'Melodías', color: '#888', collapsed: false, mute: false, solo: false, busTrack: 5 },
      members: [channel.id],
    });
    expect(project.channels[channel.id]!.mixerTrack).toBe(0);
    expect(chainOwner(project, at).track).toBe(5);
    applyCommand(project, { type: 'patchChannel', channelId: channel.id, patch: { mixerTrack: 7 } });
    expect(chainOwner(project, at).track).toBe(7);
  });

  it('la vista del plugin recibe esa pista', () => {
    expect(editor).toMatch(/trackIndex: chainOwner\(project, at\)\.track/);
    expect(editor).not.toMatch(/\.mixerTrack/);
  });

  it('el JSDoc de ChannelPluginView (PluginView.tsx) ya no afirma que el tap va siempre por la pista de mixer del canal', () => {
    const at = pluginView.indexOf('export function ChannelPluginView');
    expect(at).toBeGreaterThan(0);
    const jsdocStart = pluginView.lastIndexOf('/**', at);
    const jsdoc = pluginView.slice(jsdocStart, at);
    // La afirmación vieja y falsa, sin matices sobre el bus.
    expect(jsdoc).not.toMatch(/el tap del scope va por\s*\n?\s*\* la pista de mixer del canal, que es donde se oye lo que sale de la cadena/);
    // La regla de verdad, con el caso del bus explícito.
    expect(jsdoc).toMatch(/trackOfChannel/);
    expect(jsdoc).toMatch(/bus/);
  });
});
