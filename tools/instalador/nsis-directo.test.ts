import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sinCmd } from './nsis-directo.mjs';

describe('NSIS, sin pasar por su .cmd', () => {
  const base = join('C:', 'Con espacio', 'nsis');

  it('llama al .exe de al lado y le dice dónde está NSIS', () => {
    expect(sinCmd({ path: join(base, 'makensis.cmd') }, () => true)).toEqual({
      path: join(base, 'windows', 'makensis.exe'),
      env: { NSISDIR: join(base, 'windows') },
    });
  });

  it('si ya era un .exe, no toca nada; si falta el .exe, se para', () => {
    const viejo = { path: join(base, 'Bin', 'makensis.exe'), env: { NSISDIR: base } };
    expect(sinCmd(viejo, () => false)).toBe(viejo);
    expect(() => sinCmd({ path: join(base, 'makensis.cmd') }, () => false)).toThrow(/no está/);
  });
});
