/**
 * La marca y los colores salen de una sola fuente. Si alguien toca el emblema o
 * un color del tema y no regenera, el icono, la portada, el instalador y la web
 * se quedan con lo de antes: aquí se nota. También se mira lo que se dibuja, a
 * los tamaños en los que Windows lo enseña.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error -- guion .mjs sin tipos
import { aCss, aXaml, contraste, leerColor, sobre } from './color.mjs';
// @ts-expect-error -- guion .mjs sin tipos
import { atrasados, leerEmblema, piezas } from './generar.mjs';
// @ts-expect-error -- guion .mjs sin tipos
import { abrirIco } from './ico.mjs';
// @ts-expect-error -- guion .mjs sin tipos
import { iconoApp, iconoDocumento } from './icono.mjs';
// @ts-expect-error -- guion .mjs sin tipos
import { leerTema } from './tema.mjs';

const lee = (ruta: string) => readFileSync(resolve(import.meta.dirname, '../..', ruta), 'utf8');

describe('leer los colores de un tema', () => {
  it('calcula lo mismo que Chromium', () => {
    // Medido en un Chrome de verdad: los 58 colores de la hoja, en los dos temas, sin una sola diferencia.
    expect(aCss(leerColor('oklch(from #5aa9e6 min(l, .53) c h)'))).toBe('#1c71ab');
    expect(aCss(leerColor('oklch(from #5aa9e6 max(l, .76) c h)'))).toBe('#6ab9f7');
    expect(aCss(leerColor('color-mix(in oklab, #5aa9e6 18%, transparent)'))).toBe('rgb(90 169 230 / .18)');
    expect(aCss(leerColor('color-mix(in srgb, #f1f2f5 14%, #1b1c21)'))).toBe('#393a3f');
    expect(aXaml(leerColor('rgb(255 255 255 / .09)'))).toBe('#17FFFFFF');
  });

  it('manda la especificidad y luego lo que va detrás, como en el navegador', () => {
    const css = `
      :root { --a: #111111; --b: #111111; }
      :root:not([data-style='classic']) { --b: #222222; }
      [data-theme='light'] { --a: #333333; --b: #333333; }
      .otra { --a: #444444; }
      @media (min-width: 1px) { :root { --a: #555555; } }`;
    const claro = leerTema([css], { tema: 'light' });
    expect([aCss(claro.color('--a')), aCss(claro.color('--b'))]).toEqual(['#333333', '#222222']);
    expect(aCss(leerTema([css], { tema: 'light', estilo: 'classic' }).color('--b'))).toBe('#333333');
  });

  it('la hoja que ordena las capas va sin capa, y gana aunque pese menos y vaya delante', () => {
    const v4 = '@layer hoy, kit, modulo;\n:root { --a: #111111; }';
    const hoy = "html[data-theme='light'] { --a: #222222; }";
    expect(aCss(leerTema([v4, hoy], { tema: 'light' }).color('--a'))).toBe('#111111');
  });

  it('ante algo que no entiende, se para en vez de inventar', () => {
    expect(() => leerColor('hwb(200 10% 20%)')).toThrow(/no sé leer/);
    expect(() => leerTema([':root { --a: var(--no-existe); }']).color('--a')).toThrow(/no-existe/);
    expect(() => leerTema([':root { --a: var(--a); }']).color('--a')).toThrow(/a sí mismo/);
  });
});

describe('la marca', () => {
  let hechas: Map<string, string | Buffer>;
  // Pinta 40 imágenes: medio segundo solo, y varios con el PC cargado.
  beforeAll(async () => {
    hechas = await piezas();
  }, 30_000);

  it('todo lo que sale de los originales está al día', async () => {
    // Si falla: node tools/marca/generar.mjs, y mira lo que cambió antes de subirlo.
    expect((await atrasados()).map((p: { ruta: string }) => p.ruta)).toEqual([]);
  }, 30_000);

  it('el SVG original lleva los colores del tema', () => {
    const svg = lee('packages/ui/src/marca/emblema.svg');
    const tema = leerTema([lee('packages/ui/src/theme/marca.css')]);
    expect([...new Set(svg.match(/#[0-9a-f]{6}/g))]).toEqual(['--brand-ring-a', '--brand-ring-b', '--brand-ink'].map(tema.texto));
  });

  it('el emblema se distingue del fondo en claro y en oscuro', () => {
    const web = hechas.get('apps/web/src/estilo/tokens.css') as string;
    for (const tema of ['dark', 'light']) {
      const t = leerTema([web], { tema });
      const [fondo, a, b, tinta] = ['--bg', '--brand-ring-a', '--brand-ring-b', '--brand-ink'].map(t.color);
      expect(contraste(a, fondo)).toBeGreaterThan(3);
      expect(contraste(b, fondo)).toBeGreaterThan(3);
      expect(contraste(tinta, fondo)).toBeGreaterThan(7);
    }
  });

  it('las medidas del emblema salen de sus trazos', () => {
    const { aro, ondas } = leerEmblema();
    expect(aro).toEqual({ radio: 26, trazo: 4 });
    expect(ondas).toEqual({ ancho: 4, paso: 6, altos: [14, 22, 30, 18, 12] });
  });

  describe.each(['icon', 'documento'])('%s.ico', (cual) => {
    let imagenes: { lado: number; png: Buffer }[];
    beforeAll(() => {
      imagenes = abrirIco(hechas.get(`apps/desktop/resources/${cual}.ico`) as Buffer);
    });

    it('trae los quince tamaños que pide Windows del 100 al 200 %', async () => {
      const lados = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128, 256];
      expect(imagenes.map((i) => i.lado)).toEqual(lados);
      const medidas = await Promise.all(imagenes.map((i) => sharp(i.png).metadata()));
      expect(medidas.map((m) => [m.width, m.height, m.hasAlpha])).toEqual(lados.map((l) => [l, l, true]));
    });

  });

  it('en los pequeños, cada onda cae justo en sus píxeles', async () => {
    // Con un borde a medio píxel, a 16 o 24 px las ondas son una mancha gris. Se pinta ocho
    // veces más grande y en blanco y negro: cada borde tiene que caer en un múltiplo de ocho.
    const solo = (tinta: string, resto: string) => ({ tinta, claroTinta: tinta, placaA: resto, placaB: resto, canto: resto, aroA: resto, aroB: resto, claroA: resto, claroB: resto, papelA: resto, papelB: resto, papelDoblez: resto, papelCanto: resto });
    for (const dibujo of [iconoApp, iconoDocumento]) {
      for (const lado of [16, 20, 24, 30, 32, 36, 40]) {
        const chico = dibujo === iconoDocumento && lado <= 24; // sin aro: las ondas van de su color
        const color = { ...solo('#ffffff', '#000000'), ...(chico ? { claroA: '#ffffff', claroB: '#ffffff' } : {}) };
        const { data, info } = await sharp(Buffer.from(dibujo(lado, leerEmblema(), color)), { density: 72 * 8 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        expect(info.width).toBe(lado * 8);
        const blanco = (x: number, y: number) => data[(y * info.width + x) * 4]! > 127;
        const fila = Math.round(lado * 4 + (dibujo === iconoDocumento ? lado * 0.6 : 0));
        const bordes = Array.from({ length: info.width - 1 }, (_, x) => x + 1).filter((x) => blanco(x, fila) !== blanco(x - 1, fila));
        expect.soft(bordes.length, `${dibujo.name} a ${lado} px: bordes`).toBe(lado <= 24 ? 6 : 10);
        expect.soft(bordes.filter((x) => x % 8), `${dibujo.name} a ${lado} px: bordes fuera de la rejilla`).toEqual([]);
      }
    }
  });

  it('el icono se despega de una barra de tareas oscura y de una clara', async () => {
    const icono = abrirIco(hechas.get('apps/desktop/resources/icon.ico') as Buffer);
    for (const lado of [16, 24, 32]) {
      const { data } = await sharp(icono.find((i: { lado: number }) => i.lado === lado).png).raw().toBuffer({ resolveWithObject: true });
      // El canto, a media altura: el píxel más claro entre los tres primeros.
      const borde = [0, 1, 2].map((x) => (Math.floor(lado / 2) * lado + x) * 4).map((i) => [...data.subarray(i, i + 4)].map((v) => v / 255));
      for (const [barra, minimo] of [['#202020', 1.5], ['#eef1f5', 5]] as const) {
        const fondo = leerColor(barra);
        expect(Math.max(...borde.map((p) => contraste(sobre(p, fondo), fondo)))).toBeGreaterThan(minimo);
      }
    }
  });
});
