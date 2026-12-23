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

const plantilla = (f: string) => readFileSync(de.resolve(`app-builder-lib/templates/nsis/${f}`), 'utf8').replace(/\r\n/g, '\n');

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

  it('NSIS no borra nada de la carpeta de Orbit: lo hace el motor, y solo su 0 sigue', () => {
    expect([...nsh.matchAll(/^\s*(RMDir|Delete|Rename)\b.*$/gm)].map((m) => m[0].trim())).toEqual(['Delete "$newDesktopLink"']);
    expect(nsh).not.toMatch(/atomicRMDir|restoreFiles/);
    expect(quitar).toMatch(/ORBIT_MOTOR '--quitar "\$INSTDIR"'\n\s*\$\{If\} \$0 <> 0\n\s*SetErrorLevel 2\n\s*!insertmacro ORBIT_DEVOLVER\n[\s\S]*Abort/);
  });

  it('el motor solo borra archivos y enlaces sueltos, y carpetas vacías', () => {
    const cs = ['Motor', 'Datos'].map((f) => leer(`apps/desktop/instalador/ventana/${f}.cs`)).join('\n');
    expect([...cs.matchAll(/Directory\.Delete\([^)]*\)/g)].map((m) => m[0])).toEqual(['Directory.Delete(r, false)', 'Directory.Delete(ruta, false)']);
    // Ese recorrido entra en carpetas: desde el motor, solo en las suyas de trabajo.
    expect(cs).toMatch(/nombre == Nueva \|\| Regex\.IsMatch\(nombre, @"\^\\\.orbit-basura-\[0-9a-f\]\{8\}\\z"\)/);
  });

  it('valida la carpeta al empezar y otra vez justo antes de quitar', () => {
    // eslint-disable-next-line no-template-curly-in-string -- es sintaxis de NSIS
    expect(quitar.trim().split('\n').slice(0, 4).map((l) => l.trim())).toEqual(['Call un.orbitValidar', '${If} $0 != "si"', 'Abort', '${EndIf}']);
    expect(/!macro customUnInit\n([\s\S]*?)!macroend/.exec(nsh)?.[1]).toContain('Call un.orbitValidar');
  });

  it('solo el 0 del motor deja seguir: si no puede correr, ni se instala ni se quita', () => {
    const lineas = nsh.split('\n').map((l) => l.trim());
    // eslint-disable-next-line no-template-curly-in-string -- es sintaxis de NSIS
    const alCaer = ['${If} $0 <> 0', '${ElseIf} $0 <> 0', '${Else}'];
    for (const verbo of ['comprobar', 'preparar', 'carpeta', 'quitar']) {
      const i = lineas.findIndex((l) => l.startsWith(`!insertmacro ORBIT_MOTOR '--${verbo} `));
      expect(i, verbo).toBeGreaterThan(0);
      const bloque = lineas.slice(i, i + 25);
      expect(alCaer.some((c) => bloque.includes(c)), verbo).toBe(true);
    }
    // Sin ejecutarse nunca queda un 0: se parte de -1.
    expect(nsh).toMatch(/StrCpy \$0 -1\n\s*ExecWait '"\$PLUGINSDIR\\OrbitMotor\.exe" \$1' \$0\n\s*\$\{If\} \$\{Errors\}\n\s*StrCpy \$0 -1/);
    expect(nsh.match(/ExecWait/g)).toHaveLength(1);
  });

  it('la barra del final no hace que la misma carpeta parezca otra', () => {
    const quita = /!macro ORBIT_SIN_BARRA VAR\n([\s\S]*?)!macroend/.exec(nsh)?.[1] ?? '';
    // eslint-disable-next-line no-template-curly-in-string -- es sintaxis de NSIS
    for (const l of ['StrCpy $1 ${VAR} "" -1', '${If} $1 != "\\"', '${OrIf} $0 < 4', 'StrCpy ${VAR} ${VAR} -1']) expect(quita).toContain(l);
    const init = /!macro customInit\n([\s\S]*?)!macroend/.exec(nsh)?.[1] ?? '';
    for (const v of ['$INSTDIR', '$orbitAnterior']) {
      expect(init).toContain(`ORBIT_SIN_BARRA ${v}`);
      expect(init.indexOf(`ORBIT_SIN_BARRA ${v}`)).toBeLessThan(init.indexOf('$INSTDIR == $orbitAnterior'));
    }
  });

  it('una carpeta mala en el registro se arregla sola, y la de /D= se respeta', () => {
    const init = /!macro customInit\n([\s\S]*?)!macroend/.exec(nsh)?.[1] ?? '';
    expect(init).toMatch(/AndIf\} \$INSTDIR == \$orbitAnterior[\s\S]*--sirve "\$orbitAnterior"[\s\S]*\$0 > 0\s+StrCpy \$INSTDIR "\$LOCALAPPDATA\\Programs\\/);
    // La del desinstalador también pasa por la misma validación antes de tocar nada.
    expect(/!macro customUnInit\n([\s\S]*?)!macroend/.exec(nsh)?.[1]).toMatch(/StrCpy \$INSTDIR \$orbitAqui\n\s*Call un\.orbitValidar/);
    expect(plantilla('uninstaller.nsh')).toMatch(/Function un\.onInit\n\s*SetOutPath \$INSTDIR/);
  });

  it('OrbitSetup.exe trabaja en la temporal de NSIS, no donde se bajó el instalador', () => {
    expect(nsh).toMatch(/CreateProcessW\(p 0, w r2, p 0, p 0, i 0, i 0, p 0, w "\$PLUGINSDIR", p r0, p r1\)/);
    expect(nsh).toMatch(/SetOutPath \$PLUGINSDIR\n\s*ClearErrors\n\s*File "\/oname=\$PLUGINSDIR\\OrbitMotor\.exe"/);
  });

  it('no mata procesos y rechaza la orden que se llevaría las grabaciones', () => {
    expect(nsh).not.toMatch(/taskkill|Stop-Process|nsProcess|KILL_PROCESS/i);
    // La única que se cierra a la fuerza es la propia ventana, si no llega a pintar.
    expect([...nsh.matchAll(/TerminateProcess\(p (\S+),/g)].map((m) => m[1])).toEqual(['$orbitUi']);
    for (const m of ['customInit', 'customUnInit']) expect(new RegExp(`!macro ${m}\\n(?:\\s*StrCpy \\$orbitAqui \\$OUTDIR *\\n)?\\s*!insertmacro ORBIT_SIN_BORRAR_DATOS`).test(nsh)).toBe(true);
  });
});

describe('actualizar no ejecuta el desinstalador de la versión de antes', () => {
  const sin = (t: string) => t.replace(/^\s*;.*$/gm, '').replace(/\s;.*$/gm, '');
  const poner = sin(leer('apps/desktop/instalador/poner.nsh'));
  const guion = sin(leer('apps/desktop/instalador/installer.nsh'));

  it('sus dos piezas quedan vacías, y entran antes de que la plantilla las use', () => {
    for (const m of ['uninstallOldVersion', 'handleUninstallResult']) {
      expect(poner).toContain(`!macroundef ${m}\n`);
      expect(new RegExp(`!macro ${m} RAIZ\\n!macroend`).test(poner)).toBe(true);
    }
    const seccion = plantilla('installSection.nsh');
    expect(seccion.indexOf('CHECK_APP_RUNNING')).toBeLessThan(seccion.indexOf('!insertmacro uninstallOldVersion'));
    expect(/!macro customCheckAppRunning\n([\s\S]*?)!macroend/.exec(guion)?.[1]).toContain('instalador\\poner.nsh"');
  });

  it('lo único que se ejecuta es OrbitSetup.exe, y solo su 0 deja seguir', () => {
    const ordenes = [...`${guion}\n${poner}`.matchAll(/^\s*(?:ExecWait|Exec|ExecShell|nsExec::\w+)\s+(.*)$/gm)].map((m) => m[1]);
    for (const o of ordenes) expect(o).toMatch(/^'"\$PLUGINSDIR\\OrbitMotor\.exe"/);
    expect(poner.indexOf('--poner')).toBeLessThan(poner.indexOf('--confirmar'));
    expect(poner).not.toMatch(/CopyFiles|RMDir \/r/);
  });

  it('la nueva se comprueba entera antes de registrarla, y a medias no acaba en 0', () => {
    const pieza = /!macro extractEmbeddedAppPackage\n([\s\S]*?)\n!macroend/.exec(poner)?.[1] ?? '';
    const orden = ['Nsis7z::Extract', '--poner', 'UNINSTALLER_OUT_FILE', '--confirmar', 'ORBIT_PARA 2'].map((t) => pieza.indexOf(t));
    expect(orden.every((n, i) => n > (orden[i - 1] ?? -1)), orden.join()).toBe(true);
    const seccion = plantilla('installSection.nsh');
    expect(seccion.indexOf('installApplicationFiles')).toBeLessThan(seccion.indexOf('registryAddInstallInfo'));
    // Si se para a mitad: vuelve la de antes, código 2, y «Fin» solo lo da el final bueno.
    expect(/Function \.onInstFailed\n([\s\S]*?)FunctionEnd/.exec(guion)?.[1]).toMatch(/SetErrorLevel 2[\s\S]*ORBIT_DEVOLVER/);
    expect(guion.match(/ORBIT_AVISA \$orbitEvFin\b/g)).toHaveLength(2);
    expect(/!macro ORBIT_PARA CODIGO ES EN\n([\s\S]*?)!macroend/.exec(guion)?.[1]).toMatch(/SetErrorLevel \$\{CODIGO\}\n\s*Quit/);
  });

  it('si el motor falla o muere a mitad se deshace, y «sigue igual» solo se dice cuando volvió', () => {
    expect(/!macro ORBIT_DEVOLVER\n([\s\S]*?)!macroend/.exec(guion)?.[1]).toContain(`ORBIT_MOTOR '--devolver "$INSTDIR"'`);
    const pieza = poner.slice(poner.indexOf('--confirmar'));
    // Sin `.orbit-antes` se da por puesta la nueva: por eso «--confirmar» no puede devolver la de antes él solo.
    const confirmar = /public static int Confirmar\(([\s\S]*?)\n {4}\}/.exec(leer('apps/desktop/instalador/ventana/Motor.cs'))?.[1] ?? '';
    expect(confirmar).toContain('Tirar(c)');
    expect(confirmar).not.toMatch(/Devolver\(|Vuelve\(/);
    const orden = ['.orbit-antes', 'StrCpy $orbitPuesta ""', 'ORBIT_DEVOLVER', 'ORBIT_PARA 8', 'Delete "$INSTDIR', 'ORBIT_PARA 2'].map((t) => pieza.indexOf(t));
    expect(orden.every((n, i) => n > (orden[i - 1] ?? -1)), orden.join()).toBe(true);
    expect(pieza.slice(0, pieza.indexOf('ORBIT_PARA 2'))).not.toContain('sigue igual');
  });

  it('se espera otra vez a que Orbit se cierre justo antes de cambiar los archivos', () => {
    expect(poner).toMatch(/Nsis7z::Extract[\s\S]*Call orbitEsperarCierre\n\s*!insertmacro ORBIT_MOTOR '--poner/);
  });

  it('instalar y quitar van de uno en uno, y NSIS no se queda esperando a su propio motor', () => {
    // Se inserta en las dos compilaciones, antes de mirar o tocar nada.
    expect(guion).toMatch(/!macro customCheckAppRunning\n\s*!insertmacro ORBIT_TURNO\n\s*!ifdef BUILD_UNINSTALLER/);
    for (const [f, antes] of [['installSection.nsh', 'uninstallOldVersion SHELL_CONTEXT'], ['uninstaller.nsh', '!insertmacro customRemoveFiles']] as const) {
      const t = plantilla(f);
      const i = f === 'uninstaller.nsh' ? t.lastIndexOf('call un.checkAppRunning') : t.indexOf('!insertmacro CHECK_APP_RUNNING');
      expect(i, f).toBeGreaterThan(0);
      expect(i, f).toBeLessThan(t.indexOf(antes));
    }
    const nombre = /CreateMutexW\([^"]*"([^"]+)"\)/.exec(guion)?.[1];
    expect(nombre).toBe('Local\\OrbitSetupEnMarcha');
    expect(leer('apps/desktop/instalador/ventana/Motor.cs')).not.toContain(nombre);
    expect(guion).not.toMatch(/ReleaseMutex/);
  });

  it('si ya había Orbit se mira después de deshacer lo que quedara a medias', () => {
    const pieza = /!macro customCheckAppRunning\n([\s\S]*?)!macroend/.exec(guion)?.[1] ?? '';
    expect(pieza.indexOf('$orbitHabia')).toBeGreaterThan(pieza.indexOf('--preparar'));
    expect(pieza.indexOf('$orbitHabia "1"')).toBeLessThan(pieza.indexOf('poner.nsh'));
  });

  it('el gancho que escribe la lista es el que electron-builder va a cargar', async () => {
    const ruta = /^artifactBuildStarted: (\S+)$/m.exec(leer('apps/desktop/electron-builder.yml'))?.[1] ?? '';
    const gancho = (await import(new URL(ruta, new URL('apps/desktop/', raiz)).href)) as { artifactBuildStarted?: unknown };
    expect(typeof gancho.artifactBuildStarted).toBe('function');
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
