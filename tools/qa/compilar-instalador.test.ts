/**
 * El instalador, sin instalar nada (INS-16).
 *
 * Compilarlo de verdad pide NSIS, que electron-builder se baja la primera vez:
 * eso lo hace `node tools/qa/compilar-instalador.mjs`. Aquí queda lo que se
 * puede vigilar sin red.
 */

import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const raiz = new URL('../../', import.meta.url);
const leer = (ruta: string) => readFileSync(fileURLToPath(new URL(ruta, raiz)), 'utf8').replace(/\r\n/g, '\n');
const de = createRequire(import.meta.url);
const { nsisChecksums } = de('app-builder-lib/out/toolsets/windows.js') as {
  nsisChecksums: Record<string, Record<string, string>>;
};

describe('el instalador se compila con NSIS 3.12', () => {
  it('la versión pedida es una que electron-builder sabe bajar y comprobar', () => {
    const pedida = /^toolsets:\n\s+nsis:\s*"([\d.]+)"/m.exec(leer('apps/desktop/electron-builder.yml'))?.[1] ?? '';
    const paquetes = Object.entries(nsisChecksums[pedida] ?? {});
    expect(paquetes.map(([nombre]) => nombre)).toEqual(['nsis-bundle-3.12.tar.gz']);
    expect(paquetes[0]?.[1]).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('el guion de NSIS no puede borrar de más', () => {
  const nsh = leer('apps/desktop/instalador/installer.nsh').replace(/^\s*;.*$/gm, '').replace(/\s;.*$/gm, '');
  const quitar = /!macro customRemoveFiles\n([\s\S]*?)!macroend/.exec(nsh)?.[1] ?? '';

  it('solo quita del todo dos carpetas con nombre fijo, y la de Orbit, solo si quedó vacía', () => {
    const borra = [...nsh.matchAll(/^\s*(RMDir|Delete)\b.*$/gm)].map((m) => m[0].trim());
    expect(borra).toEqual([
      'Delete "$newDesktopLink"',
      'RMDir /r "$INSTDIR\\resources"',
      'RMDir /r "$INSTDIR\\locales"',
      'RMDir "$INSTDIR"',
    ]);
  });

  it('valida la carpeta al empezar y otra vez justo antes de quitar', () => {
    // eslint-disable-next-line no-template-curly-in-string -- es sintaxis de NSIS
    expect(quitar.trim().split('\n').slice(0, 4).map((l) => l.trim())).toEqual(['Call un.orbitValidar', '${If} $0 != "si"', 'Abort', '${EndIf}']);
    expect(/!macro customUnInit\n([\s\S]*?)!macroend/.exec(nsh)?.[1]).toContain('Call un.orbitValidar');
  });

  it('no mata procesos y rechaza la orden que se llevaría las grabaciones', () => {
    expect(nsh).not.toMatch(/taskkill|Stop-Process|nsProcess|KILL_PROCESS/i);
    // La única que se cierra a la fuerza es la propia ventana, si no llega a pintar.
    expect([...nsh.matchAll(/TerminateProcess\(p (\S+),/g)].map((m) => m[1])).toEqual(['$orbitUi']);
    for (const m of ['customInit', 'customUnInit']) expect(new RegExp(`!macro ${m}\\n\\s*!insertmacro ORBIT_SIN_BORRAR_DATOS`).test(nsh)).toBe(true);
  });
});

describe('compilar-instalador.mjs no ejecuta lo que compila', () => {
  const guion = leer('tools/qa/compilar-instalador.mjs');
  let NsisTarget: { prototype: Record<string, unknown> };

  // Cargar electron-builder entero son un par de segundos de disco: fuera del test.
  beforeAll(() => {
    de('app-builder-lib'); // primero el paquete entero: sus módulos se piden en círculo
    ({ NsisTarget } = de('app-builder-lib/out/targets/nsis/NsisTarget.js') as { NsisTarget: { prototype: Record<string, unknown> } });
  }, 30_000);

  it('no abre procesos: de eso se encarga electron-builder, y solo para makensis y 7-Zip', () => {
    expect(guion).not.toMatch(/child_process|spawn|execFile|wineVm|ShellExecute/i);
  });

  it('sustituye el único paso de electron-builder que ejecuta el instalador', () => {
    // Si un día cambia de nombre, el guion lo dejaría correr sin avisar.
    const paso = String(NsisTarget.prototype.computeScriptAndSignUninstaller);
    expect(paso).toContain('.exec(installerPath');
    const otros = Object.getOwnPropertyNames(NsisTarget.prototype)
      .filter((n) => n !== 'computeScriptAndSignUninstaller' && n !== 'constructor')
      .filter((n) => {
        const d = Object.getOwnPropertyDescriptor(NsisTarget.prototype, n);
        return typeof d?.value === 'function' && /\.exec\(/.test(String(d.value));
      });
    expect(otros).toEqual([]);
    expect(guion).toContain('NsisTarget.prototype.computeScriptAndSignUninstaller = ');
  });
});
