import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * El Apuntador no se suscribe a `positionBeats` en crudo: sonando, los
 * medidores la reescriben ~20 veces/s y cada cambio re-renderizaba el
 * componente y reiniciaba su bucle rAF (auditoría 03-H5). Solo lee la
 * posición con el transporte parado, como la Playlist.
 */
const src = readFileSync(new URL('../src/editors/prompter/Prompter.tsx', import.meta.url), 'utf8');

describe('Apuntador y la posición del transporte', () => {
  it('lee la posición solo parado', () => {
    expect(src).toContain('useUiStore((s) => (s.playing ? -1 : s.positionBeats))');
    expect(src).not.toMatch(/useUiStore\(\(s\) => s\.positionBeats\)/);
  });

  it('el efecto del rAF no depende de la posición en crudo', () => {
    expect(src).not.toMatch(/\[[^\]]*\bpositionBeats\b[^\]]*\]\);/);
  });
});
