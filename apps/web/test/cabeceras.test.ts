import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cabecerasDe, leerCabeceras } from '../herramientas/cabeceras';
import { pintarPaginas } from '../src/paginas/pintar';

const reglas = leerCabeceras(readFileSync(resolve(import.meta.dirname, '../public/_headers'), 'utf8'));
const portada = cabecerasDe(reglas, '/');
const politica = new Map(
  portada['content-security-policy']!.split(';').map((d) => {
    const [nombre, ...fuentes] = d.trim().split(/\s+/);
    return [nombre!, fuentes] as const;
  }),
);

describe('la política de seguridad', () => {
  it('todo cerrado salvo lo propio: ni otras casas, ni código en línea, ni texto hecho código', () => {
    expect(politica.get('default-src')).toEqual(["'none'"]);
    expect(politica.get('script-src')).toEqual(["'self'"]);
    expect(politica.get('style-src')).toEqual(["'self'"]);
    expect(politica.get('connect-src')).toEqual(["'self'"]);
    for (const [nombre, fuentes] of politica) {
      const permitidas = ["'none'", "'self'", ...(/^(img|media)-src$/.test(nombre) ? ['data:', 'blob:'] : [])];
      expect(permitidas, nombre).toEqual(expect.arrayContaining(fuentes));
    }
  });

  it('nadie puede meter la web en un marco, cambiar su base ni enviar formularios', () => {
    for (const d of ['frame-ancestors', 'base-uri', 'form-action']) expect(politica.get(d), d).toEqual(["'none'"]);
  });

  it('el resto de cabeceras, en todas las rutas', () => {
    for (const ruta of ['/', '/en/', '/assets/x.js']) {
      const c = cabecerasDe(reglas, ruta);
      expect(c['x-content-type-options']).toBe('nosniff');
      expect(c['strict-transport-security']).toMatch(/^max-age=\d{8}/);
      expect(c['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(c['permissions-policy']).toContain('camera=()');
      expect(c['permissions-policy']).toContain('microphone=(self)');
    }
    expect(cabecerasDe(reglas, '/assets/x.js')['cache-control']).toContain('immutable');
    expect(portada['cache-control']).toBeUndefined();
  });

  it('se leen como las lee Cloudflare: se suman, y «!» quita', () => {
    const r = leerCabeceras('/*\n  A: uno\n  B: dos\n/app/*\n  ! A\n  A: otro\n  B: tres');
    expect(cabecerasDe(r, '/')).toEqual({ a: 'uno', b: 'dos' });
    expect(cabecerasDe(r, '/app/x')).toEqual({ a: 'otro', b: 'dos, tres' });
    expect(() => leerCabeceras('  A: suelta')).toThrow();
  });
});

describe.each(pintarPaginas())('$ruta cabe en esa política', ({ html }) => {
  it('sin estilos ni código dentro del HTML', () => {
    expect(html).not.toMatch(/<style\b/i);
    expect(html).not.toMatch(/\sstyle=/i);
    expect(html).not.toMatch(/\son[a-z]+=/i);
    const conCodigo = [...html.matchAll(/<script\b([^>]*)>([^<]*)/gi)].filter(([, atributos, dentro]) => dentro!.trim() && !/application\/ld\+json/.test(atributos!));
    expect(conCodigo).toEqual([]);
  });

  it('todo lo que carga es de casa', () => {
    // «canonical» y «alternate» dicen dónde está una página: no cargan nada, y llevan la dirección completa.
    const cargas = [...html.matchAll(/<(?:script|img|source|link(?! rel="(?:canonical|alternate)")|video|audio|iframe|use)\b[^>]*?\s(?:src|srcset|href|poster)="([^"]+)"/gi)].map((m) => m[1]!);
    expect(cargas.length).toBeGreaterThan(0);
    for (const c of cargas) expect(c).toMatch(/^(\/(?!\/)|#)/);
  });
});
