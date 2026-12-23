/**
 * La ventana del instalador, sin instalar nada (INS-19).
 *
 * Se compila con el compilador que trae Windows y corre en un escritorio aparte,
 * con un NSIS de mentira y carpetas de mentira dentro de una temporal nueva. Las
 * rutas malas van solo contra las funciones que validan: ahí no hay nada que borrar.
 */

import { describe, expect, it } from 'vitest';
import { compilarVentana, hayCompilador, probarVentana } from './ventana.mjs';
import { esDeLaTemporal } from './sin-ejecutar.mjs';
import { homedir, tmpdir } from 'node:os';

const fallos = (texto: string) => texto.split(/\r?\n/).filter((l) => l.startsWith('MAL'));

describe.skipIf(!hayCompilador())('la ventana del instalador', () => {
  const exe = hayCompilador() ? compilarVentana({ pruebas: true }) : '';

  it('rechaza las carpetas que no son suyas y comprueba el paquete y el sitio', () => {
    const { bien, texto } = probarVentana('--validar', exe);
    expect(fallos(texto)).toEqual([]);
    expect(bien, texto).toBe(true);
  }, 60_000);

  // 19 pantallas en dos idiomas y tres escalas, y otra vez con el contraste alto de Windows.
  it('ninguna pantalla se corta, se pisa ni mueve el botón', () => {
    const { bien, texto } = probarVentana('--pintar', exe);
    expect(fallos(texto)).toEqual([]);
    expect(bien, texto).toBe(true);
  }, 120_000);

  // Quince recorridos con la ventana de verdad y sus esperas: medido, 25 s.
  it('instala, actualiza, espera a Orbit y quita solo lo elegido', () => {
    const { bien, texto } = probarVentana('--recorrer', exe);
    expect(fallos(texto)).toEqual([]);
    expect(bien, texto).toBe(true);
  }, 180_000);
});

describe('quitar el permiso de ejecución', () => {
  it('solo a carpetas de prueba de la temporal', () => {
    for (const mala of [tmpdir(), homedir(), '/', '.']) expect(esDeLaTemporal(mala)).toBe(false);
  });
});
