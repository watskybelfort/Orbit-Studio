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
import { LISTA, archivosDe, artifactBuildStarted, leerInventario } from './inventario.mjs';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';

const fallos = (texto: string) => texto.split(/\r?\n/).filter((l) => l.startsWith('MAL'));

describe.skipIf(!hayCompilador())('la ventana del instalador', () => {
  const exe = hayCompilador() ? compilarVentana({ pruebas: true }) : '';

  it('rechaza las carpetas que no son suyas y comprueba el paquete y el sitio', () => {
    const { bien, texto } = probarVentana('--validar', exe);
    expect(fallos(texto)).toEqual([]);
    expect(bien, texto).toBe(true);
  }, 60_000);

  // Un Orbit de mentira con un WAV ajeno y una unión de carpetas dentro de los sonidos.
  it('cambia una versión por otra y nunca toca lo que no es suyo', () => {
    const { bien, texto } = probarVentana('--mover', exe);
    expect(fallos(texto)).toEqual([]);
    expect(bien, texto).toBe(true);
  }, 120_000);

  // Se falla, se corta y se mata el proceso en cada paso, también al volver: medido, 45 s con el
  // PC libre y más del doble con otros compilando.
  it('si algo falla o muere a mitad, la versión de antes vuelve entera', () => {
    const { bien, texto } = probarVentana('--cortar', exe);
    expect(fallos(texto)).toEqual([]);
    expect(bien, texto).toBe(true);
  }, 180_000);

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

describe('la lista de archivos de cada versión', () => {
  const nueva = () => {
    const dist = mkdtempSync(join(tmpdir(), 'orbit-lista-'));
    const app = join(dist, 'win-unpacked');
    mkdirSync(join(app, 'resources', 'sound-library', 'drums'), { recursive: true });
    writeFileSync(join(app, 'Orbit Studio.exe'), 'abc');
    writeFileSync(join(app, 'resources', 'app.asar'), 'abcd');
    writeFileSync(join(app, 'resources', 'sound-library', 'drums', 'señal ñ.wav'), 'a');
    return { dist, app };
  };

  it('electron-builder la escribe con la app terminada, y volver a escribirla da lo mismo', () => {
    const { dist, app } = nueva();
    const file = join(dist, 'Orbit-Studio-Setup-9.9.9.exe');
    artifactBuildStarted({ file });
    const una = readFileSync(join(app, LISTA), 'utf8');
    expect(una).toContain('4\tresources\\app.asar\n');
    expect([...leerInventario(app)]).toEqual([['Orbit Studio.exe', 3], ['resources/app.asar', 4], ['resources/sound-library/drums/señal ñ.wav', 1]]);
    expect(una.endsWith('\ntotal\t3\n')).toBe(true);
    artifactBuildStarted({ file });
    expect(readFileSync(join(app, LISTA), 'utf8')).toBe(una);
    // Cortada justo al acabar una línea: sin el total parecería entera.
    writeFileSync(join(app, LISTA), una.slice(0, una.lastIndexOf('total')));
    expect(() => leerInventario(app)).toThrow('cortada');
    writeFileSync(join(app, LISTA), una);
    expect(archivosDe(app)).toContain(LISTA);
  });

  it('sin la app al lado se para: un instalador sin lista no instalaría nada', () => {
    expect(() => artifactBuildStarted({ file: join(mkdtempSync(join(tmpdir(), 'orbit-lista-')), 'x.exe') })).toThrow('no encuentro');
  });
});

describe('quitar el permiso de ejecución', () => {
  it('solo a carpetas de prueba de la temporal', () => {
    for (const mala of [tmpdir(), homedir(), '/', '.']) expect(esDeLaTemporal(mala)).toBe(false);
  });
});
