// Compila la ventana del instalador (WPF) con el compilador que trae Windows: no hay que instalar nada.
//
//   node tools/instalador/ventana.mjs                    apps/desktop/build/OrbitSetup.exe, la que viaja dentro del instalador
//   node tools/instalador/ventana.mjs --imagenes [dir]   cada pantalla a PNG, en dos idiomas y tres escalas
//   node tools/instalador/ventana.mjs --pruebas          rutas malas, pantallas y el recorrido entero, sin instalar nada
//
// Las pruebas son otro programa (instalador/pruebas/), con las mismas fuentes: el
// que se publica no sabe pintarse a PNG ni tiene carpetas de mentira. Corren en un
// escritorio de Windows aparte: no se ve nada ni se pierde el foco.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ESCRITORIO = join(RAIZ, 'apps', 'desktop');
const FUENTES = join(ESCRITORIO, 'instalador');
const NET = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');

/** ¿Está el compilador de Windows? Fuera de Windows, no. */
export const hayCompilador = () => process.platform === 'win32' && existsSync(join(NET, 'csc.exe'));

/** Una carpeta nueva para una ejecución. Se queda: la temporal la limpia Windows. */
export const carpetaNueva = () => mkdtempSync(join(tmpdir(), 'orbit-ventana-'));

/** Compila la ventana, o su programa de pruebas, y devuelve dónde quedó. */
export function compilarVentana({ pruebas = false, salida = pruebas ? carpetaNueva() : join(ESCRITORIO, 'build') } = {}) {
  if (!hayCompilador()) throw new Error('hace falta Windows con .NET Framework 4.8, que viene de serie');
  mkdirSync(salida, { recursive: true });
  const exe = join(salida, pruebas ? 'OrbitPruebas.exe' : 'OrbitSetup.exe');
  const { version } = JSON.parse(readFileSync(join(ESCRITORIO, 'package.json'), 'utf8'));
  const ficha = join(mkdtempSync(join(tmpdir(), 'orbit-ficha-')), 'Ficha.cs');
  writeFileSync(ficha, `using System.Reflection;
[assembly: AssemblyTitle("Instalador de Orbit Studio")] [assembly: AssemblyProduct("Orbit Studio")] [assembly: AssemblyCompany("Orbit Studio")]
[assembly: AssemblyVersion("${version.split('-')[0]}.0")] [assembly: AssemblyInformationalVersion("${version}")]
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.7.2")]
`);
  const fuentes = [...readdirSync(join(FUENTES, 'ventana')).filter((f) => f.endsWith('.cs')).map((f) => join(FUENTES, 'ventana', f)), ...(pruebas ? [join(FUENTES, 'pruebas', 'Pruebas.cs'), join(FUENTES, 'pruebas', 'PruebasMotor.cs')] : []), ficha];
  const recursos = ['Marca.xaml', 'Estilos.xaml', 'ventana/sonidos-de-antes.txt', 'letra/Texto.ttf', 'letra/Fuerte.ttf', 'letra/Titulo.ttf'];
  const wpf = ['PresentationFramework', 'PresentationCore', 'WindowsBase', 'UIAutomationTypes', 'UIAutomationProvider'].map((d) => join(NET, 'WPF', `${d}.dll`));
  const r = spawnSync(join(NET, 'csc.exe'), [
    '-nologo', '-utf8output', '-codepage:65001', '-optimize+', '-warnaserror+', '-platform:anycpu', `-target:${pruebas ? 'exe' : 'winexe'}`, ...(pruebas ? ['-define:PRUEBAS'] : []),
    `-out:${exe}`, `-win32manifest:${join(FUENTES, 'ventana', 'OrbitSetup.exe.manifest')}`,
    ...recursos.map((f) => `-resource:${join(FUENTES, f)},${f.split('/').pop()}`), ...[...wpf, join(NET, 'System.Xaml.dll'), join(NET, 'System.Web.Extensions.dll')].map((d) => `-r:${d}`), ...fuentes,
  ], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`la ventana no compila:\n${r.stdout}${r.stderr}`);
  return exe;
}

/** ¿Encuentra la ventana, dentro de ese instalador, el paquete con ese SHA-512? Solo lee. */
export function leeSuPaquete(instalador, sha512, exe = join(ESCRITORIO, 'build', 'OrbitSetup.exe')) {
  const r = spawnSync(exe, ['--comprobar', instalador, sha512, join(tmpdir(), 'Orbit Studio'), tmpdir(), '1024'], { windowsHide: true, timeout: 60_000 });
  return r.status === 0;
}

/** Corre el programa de pruebas en su escritorio aparte. Devuelve lo que dijo y dónde. */
export function probarVentana(que, exe = compilarVentana({ pruebas: true }), carpeta = carpetaNueva()) {
  const r = spawnSync(exe, ['--escondido', que, carpeta], { encoding: 'utf8', windowsHide: true, timeout: 180_000 });
  return { bien: r.status === 0, texto: `${r.stdout ?? ''}${r.stderr ?? ''}`, carpeta };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [que, destino] = process.argv.slice(2);
  if (!que) {
    const exe = compilarVentana();
    console.log(`${exe} (${readFileSync(exe).length} bytes)`);
  } else if (que === '--imagenes') {
    const { bien, texto, carpeta } = probarVentana('--pintar');
    if (!bien) console.log(texto);
    if (destino) cpSync(carpeta, resolve(destino), { recursive: true, filter: (f) => !/registro\.log$|[\\/]fuente$/.test(f) });
    console.log(destino ? resolve(destino) : carpeta);
    process.exitCode = bien ? 0 : 1;
  } else if (que === '--pruebas') {
    const exe = compilarVentana({ pruebas: true });
    for (const cual of ['--validar', '--mover', '--cortar', '--pintar', '--recorrer']) {
      const { bien, texto } = probarVentana(cual, exe);
      console.log(`${cual}\n${bien ? texto.trim().split(/\r?\n/).slice(cual === '--recorrer' ? 0 : -1).join('\n') : texto}`);
      if (!bien) process.exitCode = 1;
    }
  } else throw new Error(`no conozco «${que}»`);
}
