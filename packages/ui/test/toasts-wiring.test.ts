/**
 * Quién publica por la cola de avisos (`state/toasts.ts`) y dónde se pinta.
 * Lectura de fuente, sin montar nada (convención del repo, ver CLAUDE.md).
 */

import { describe, expect, it } from 'vitest';
import { readSource } from './read-source';

describe('toasts: quién publica por la cola', () => {
  it('archivo, consolidar y export ya no tienen temporizador propio de aviso', () => {
    for (const file of ['state/project-file.ts', 'state/bounce.ts', 'export/run-export.ts']) {
      const src = readSource(file);
      expect(src, file).not.toMatch(/noticeTimer/);
      expect(src, file).toMatch(/from '(?:\.\/|\.\.\/state\/)toasts'/);
    }
  });

  it('el host está listo para montarse: OverlayHosts pinta ToastHost y ConfirmDialogHost', () => {
    const src = readSource('shell/OverlayHosts.tsx');
    expect(src).toContain('<ToastHost />');
    expect(src).toContain('<ConfirmDialogHost />');
    expect(readSource('shell/ToastHost.tsx')).toContain('visibleToasts(toasts)');
  });
});
