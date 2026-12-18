import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * La chapa de nivel de un envío del grafo arranca su arrastre y deja que el
 * move/up le lleguen a `.graph-view` por burbujeo. Si la chapa volviera a
 * escuchar `onPointerMove`/`onPointerUp`, cada movimiento despacharía dos
 * `setSend` (el de la chapa y el del fondo) — auditoría 03-H17.
 */
const src = readFileSync(new URL('../src/editors/graph/GraphEditor.tsx', import.meta.url), 'utf8');

describe('chapa de envío del grafo', () => {
  it('solo escucha pointerdown: el resto del gesto lo atiende el fondo', () => {
    const start = src.indexOf('className="graph-send-level"');
    expect(start).toBeGreaterThan(0);
    const tag = src.slice(start, src.indexOf('>', src.indexOf('onDoubleClick', start)));
    expect(tag).toContain('onPointerDown');
    expect(tag).not.toContain('onPointerMove');
    expect(tag).not.toContain('onPointerUp');
  });

  it('el fondo sí atiende move/up/cancel', () => {
    const view = src.slice(src.indexOf('className="graph-view"'), src.indexOf('onWheel={onWheel}'));
    expect(view).toContain('onPointerMove={onPointerMove}');
    expect(view).toContain('onPointerUp={onPointerUp}');
    expect(view).toContain('onPointerCancel={onPointerUp}');
  });

  it('el botón derecho no arrastra el nivel', () => {
    const body = src.slice(src.indexOf('const startSendDrag'), src.indexOf('const moveSendDrag'));
    expect(body).toMatch(/e\.button !== 0\) return/);
  });
});
