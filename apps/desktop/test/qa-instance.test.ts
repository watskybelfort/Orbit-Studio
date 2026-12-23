import { describe, expect, it } from 'vitest';
import { parseBridgePort, parseOffscreen, qaInstance } from '../src/main/qa-instance';

describe('instancias de QA sin ventana', () => {
  it('empaquetada ignora las variables: nadie esconde la ventana ni mueve el puente', () => {
    const env = { ORBIT_OFFSCREEN: '1920x1080', ORBIT_BRIDGE_PORT: '7861' };
    expect(qaInstance(env, true)).toEqual({ offscreen: null, bridgePort: null });
    expect(qaInstance(env, false)).toEqual({ offscreen: { width: 1920, height: 1080 }, bridgePort: 7861 });
  });

  it('sin variables es la instancia de siempre', () => {
    expect(qaInstance({}, false)).toEqual({ offscreen: null, bridgePort: null });
  });

  it('lee el tamaño y respeta el mínimo de la ventana', () => {
    expect(parseOffscreen('1')).toEqual({ width: 1920, height: 1080 });
    expect(parseOffscreen('1280x720')).toEqual({ width: 1280, height: 720 });
    expect(parseOffscreen('400x300')).toEqual({ width: 960, height: 600 });
    for (const malo of ['', 'grande', '1280', '1280x', '-1x5', '99999x99999']) expect(parseOffscreen(malo)).toBeNull();
  });

  it('solo acepta puertos sin privilegios', () => {
    expect(parseBridgePort('7861')).toBe(7861);
    for (const malo of [undefined, '', '80', '70000', '7861a', '-7861']) expect(parseBridgePort(malo)).toBeNull();
  });
});
