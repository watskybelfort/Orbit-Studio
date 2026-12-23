import { describe, expect, it } from 'vitest';
// @ts-expect-error -- guion .mjs sin tipos
import { cdpPort, chromeFlags, localUrl } from './web-qa.mjs';

describe('web-qa: la web se abre sin ventana y muda', () => {
  it('siempre, se pida lo que se pida', () => {
    for (const size of [undefined, '390x844']) {
      const flags: string[] = chromeFlags({ cdp: 9260, dir: '/tmp/x', size });
      expect(flags).toContain('--mute-audio');
      expect(flags).toContain('--headless=new');
      expect(flags).toContain('--use-fake-device-for-media-stream');
    }
    expect(() => chromeFlags({ cdp: 9260, dir: '/tmp/x', size: 'grande' })).toThrow();
  });

  it('solo direcciones de este equipo', () => {
    expect(localUrl('http://localhost:5190/en/')).toBe('http://localhost:5190/en/');
    expect(localUrl('http://127.0.0.1:5190')).toBe('http://127.0.0.1:5190/');
    for (const fuera of ['', 'localhost:5190', 'https://localhost:5190/', 'http://localhost/', 'http://example.com:80/', 'http://localhost.example.com:5190/', 'file:///x.html']) {
      expect(() => localUrl(fuera), fuera).toThrow();
    }
  });

  it('un puerto por número, fuera de los de la app', () => {
    expect([cdpPort(0), cdpPort(19)]).toEqual([9260, 9279]);
    for (const malo of [-1, 20, 1.5, NaN]) expect(() => cdpPort(malo), String(malo)).toThrow();
  });
});
