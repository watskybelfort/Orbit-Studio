// Compila el instalador de Orbit sin empaquetar la app y sin ejecutar nada.
//
//   node tools/qa/compilar-instalador.mjs
//
// `npm run dist` tarda minutos y, a mitad de camino, EJECUTA el instalador
// intermedio para sacar de él el desinstalador. Para saber si un cambio de
// configuración, de icono o de guion encaja no hace falta ninguna de las dos
// cosas: aquí van la configuración de verdad (electron-builder.yml y
// package.json), las plantillas de verdad y los avisos como errores, con una app
// de mentira de unos KB. Lo que sale no queda como `.exe`, para que nadie lo
// abra sin querer, y su carpeta no deja ejecutar nada: instalaría esa app de
// mentira encima de la buena.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { escribirInventario } from '../instalador/inventario.mjs';
import { nsisDirecto } from '../instalador/nsis-directo.mjs';
import { sinEjecutar } from '../instalador/sin-ejecutar.mjs';
import { compilarVentana, leeSuPaquete } from '../instalador/ventana.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const de = createRequire(import.meta.url);

/** Lo que Windows enseñaría de un `.exe`: su ficha y los tamaños de su icono. */
export function fichaDe(archivo) {
  const { NtExecutable, NtExecutableResource, Resource } = de('resedit');
  const { entries } = NtExecutableResource.from(NtExecutable.from(readFileSync(archivo), { ignoreCert: true }));
  const version = Resource.VersionInfo.fromEntries(entries)[0];
  const idioma = version?.getAllLanguagesForStringValues()[0];
  const iconos = Resource.IconGroupEntry.fromEntries(entries)[0]?.icons ?? [];
  const manifiesto = Buffer.from(entries.find((e) => e.type === 24)?.bin ?? []).toString('utf8');
  return {
    textos: idioma ? version.getStringValues(idioma) : {},
    // En el directorio de iconos, 0 quiere decir 256.
    iconos: iconos.map((i) => i.width || 256).sort((a, b) => a - b),
    nsis: /Nullsoft Install System v([\d.]+)/.exec(manifiesto)?.[1] ?? null,
    dpi: /<dpiAware[^>]*>\s*true/i.test(manifiesto),
  };
}

/** Compila el desinstalador y el instalador. Devuelve dónde quedaron. */
export async function compilar(proyecto = join(RAIZ, 'apps', 'desktop')) {
  const { Packager, Platform, Arch } = de('app-builder-lib');
  const { NsisTarget } = de('app-builder-lib/out/targets/nsis/NsisTarget.js');
  const { nsisTemplatesDir } = de('app-builder-lib/out/targets/nsis/nsisUtil.js');
  const carpeta = mkdtempSync(join(tmpdir(), 'orbit-instalador-'));
  sinEjecutar(carpeta);
  nsisDirecto();
  compilarVentana(); // la que NSIS mete dentro
  let sha512 = null;

  const app = join(carpeta, 'app');
  mkdirSync(join(app, 'resources'), { recursive: true });
  writeFileSync(join(app, 'Orbit Studio.exe'), Buffer.alloc(64 << 10, 7));
  writeFileSync(join(app, 'resources', 'app.asar'), Buffer.alloc(64 << 10, 9));

  // El único paso de electron-builder que EJECUTA algo suyo es este. Aquí se
  // compila igual, pero en vez de correrlo se deja un archivo cualquiera donde
  // iría el desinstalador.
  const desinstalador = join(carpeta, 'desinstalador.bin');
  const original = NsisTarget.prototype.computeScriptAndSignUninstaller;
  if (!String(original).includes('.exec(installerPath')) {
    throw new Error('electron-builder ya no ejecuta el instalador donde se esperaba: revisa este guion antes de usarlo');
  }
  NsisTarget.prototype.computeScriptAndSignUninstaller = async function sinEjecutar(defines, commands, _instalador, cabecera, archs) {
    const script = await readFile(join(nsisTemplatesDir, 'installer.nsi'), 'utf8');
    const hueco = join(carpeta, 'hueco.txt');
    writeFileSync(hueco, 'aquí iría el desinstalador');
    sha512 = defines.APP_64_HASH;
    defines.BUILD_UNINSTALLER = null;
    defines.UNINSTALLER_OUT_FILE = hueco;
    await this.executeMakensis(defines, { ...commands, OutFile: `"${desinstalador}"` }, cabecera + (await this.computeFinalScript(script, false, archs)));
    delete defines.BUILD_UNINSTALLER;
    return { script, isCustomScript: false };
  };

  try {
    const { artifactPaths } = await new Packager({
      projectDir: proyecto,
      prepackaged: app,
      targets: Platform.WINDOWS.createTarget('nsis', Arch.x64),
      config: { directories: { output: join(carpeta, 'salida') }, artifactBuildStarted: () => void escribirInventario(app) },
    }).build();
    const exe = artifactPaths.find((p) => p.endsWith('.exe'));
    if (!exe || !existsSync(exe)) throw new Error('electron-builder no dejó ningún instalador');
    const instalador = `${exe.slice(0, -4)}.bin`;
    renameSync(exe, instalador);
    return { carpeta, instalador, desinstalador, sha512 };
  } finally {
    NsisTarget.prototype.computeScriptAndSignUninstaller = original;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { carpeta, instalador, desinstalador, sha512 } = await compilar();
  for (const [nombre, archivo] of [['instalador', instalador], ['desinstalador', desinstalador]]) {
    const { textos, iconos, nsis } = fichaDe(archivo);
    console.log(`\n${nombre}: compila sin un aviso (${statSync(archivo).size} bytes, NSIS ${nsis ?? '?'})`);
    for (const [clave, valor] of Object.entries(textos)) console.log(`  ${clave}: ${valor}`);
    console.log(`  icono: ${iconos.join(', ')}`);
  }
  // La ventana busca el paquete dentro del instalador antes de tocar nada: que lo encuentre en uno de verdad.
  if (!leeSuPaquete(instalador, sha512)) throw new Error('la ventana no encuentra el paquete dentro del instalador');
  console.log(`\nla ventana encuentra su paquete y el SHA-512 cuadra\n${carpeta}`);
}
