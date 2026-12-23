/**
 * Lo que Windows enseña de Orbit: editor, descripción y web (INS-05).
 *
 * Sin `author` en este package.json, «Aplicaciones instaladas» sacaba el editor
 * vacío y las propiedades de `Orbit Studio.exe` decían «GitHub, Inc.»: es lo que
 * trae Electron de fábrica, y electron-builder solo lo cambia si hay autor.
 *
 * Se comprueba con sus propias funciones, no leyendo el JSON: es el valor que
 * de verdad acaba en el `.exe` y en el registro.
 */

import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

interface Ficha {
  companyName: string | null;
  description: string;
  productName: string;
  computePackageUrl(): Promise<string | null>;
}

const desktop = join(__dirname, '..');
const deBuilder = createRequire(__filename);
const { readPackageJson } = deBuilder('app-builder-lib/out/util/packageMetadata.js') as {
  readPackageJson(file: string): Promise<Record<string, unknown>>;
};
const { AppInfo } = deBuilder('app-builder-lib/out/appInfo.js') as {
  AppInfo: new (info: unknown, buildVersion: string | null) => Ficha;
};
const raiz = JSON.parse(readFileSync(join(desktop, '..', '..', 'package.json'), 'utf8')) as {
  author: string;
  homepage: string;
};
const yml = readFileSync(join(desktop, 'electron-builder.yml'), 'utf8');

describe('la ficha de Orbit en Windows', () => {
  let metadata: Record<string, unknown>;
  let ficha: Ficha;

  beforeAll(async () => {
    metadata = await readPackageJson(join(desktop, 'package.json'));
    const productName = /^productName:\s*(.+)$/m.exec(yml)?.[1]?.trim();
    ficha = new AppInfo({ metadata, devMetadata: metadata, config: { productName } }, null);
  });

  it('el editor es Orbit Studio, el mismo que en la raíz', () => {
    expect(ficha.companyName).toBe('Orbit Studio');
    expect(ficha.companyName).toBe(raiz.author);
  });

  it('la web es la del proyecto', async () => {
    expect(await ficha.computePackageUrl()).toBe(raiz.homepage);
  });

  it('la descripción se lee de un vistazo', () => {
    // Sale al pasar el ratón por el acceso directo y como nombre del instalador
    // en el Administrador de tareas: larga se corta, y sin el nombre no se sabe
    // qué programa es.
    expect(ficha.description.startsWith(ficha.productName)).toBe(true);
    expect(ficha.description.length).toBeLessThanOrEqual(48);
  });

  it('ni `productName` aquí ni otro `name`: moverían la carpeta de ajustes', () => {
    expect(metadata.productName).toBeUndefined();
    expect(metadata.name).toBe('@orbit/desktop');
  });
});

describe('los .orbit en el Explorador (INS-13)', () => {
  const nsh = readFileSync(join(desktop, 'instalador', 'installer.nsh'), 'utf8');

  it('llevan su propio icono, que no es el de la app', () => {
    const [app, documento] = [/^ {2}icon: (.+)$/m, /^ {4}icon: (.+)$/m].map((re) => re.exec(yml)?.[1]?.trim() ?? '');
    expect(app).toMatch(/\.ico$/);
    expect(documento).toMatch(/\.ico$/);
    expect(readFileSync(join(desktop, documento!)).equals(readFileSync(join(desktop, app!)))).toBe(false);
  });

  it('el programa y el archivo van entre comillas: la ruta tiene espacios', () => {
    expect(yml).toMatch(/^ {2}include: instalador\/installer\.nsh$/m);
    const orden = /\\shell\\open\\command" "" '([^']+)'/.exec(nsh)?.[1];
    expect(orden).toBe('"$appExe" "%1"');
  });

  it('se escribe después de lo que registra la plantilla, y por eso queda', () => {
    const plantilla = readFileSync(deBuilder.resolve('app-builder-lib/templates/nsis/installSection.nsh'), 'utf8');
    const [registra, corrige] = ['registerFileAssociations', 'customInstall'].map((m) => plantilla.indexOf(`!insertmacro ${m}`));
    expect(registra).toBeGreaterThan(0);
    expect(corrige).toBeGreaterThan(registra!);
  });
});
