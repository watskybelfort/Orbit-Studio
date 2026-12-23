/**
 * La prueba del instalador en Windows Sandbox, sin abrirlo. `prueba.ps1` no se ejecuta nunca
 * aquí, ni para ver si se niega: se mira que se entiende y que lo primero es negarse, y la
 * función que decide va sola en `piezas.ps1`, que solo lee.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { preparar, versionDe } from './preparar.mjs';

const leer = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const nueva = () => mkdtempSync(join(tmpdir(), 'orbit-sandbox-prueba-'));

/** Dos instaladores de mentira, que son texto. */
function lista() {
  const de = nueva();
  const vieja = join(de, 'Orbit-Studio-Setup-4.0.0.exe');
  const otra = join(de, 'Orbit-Studio-Setup-9.9.9.exe');
  writeFileSync(vieja, 'vieja');
  writeFileSync(otra, 'nueva');
  return preparar(vieja, otra);
}

/** Corre unas líneas con las piezas de solo lectura cargadas. */
function conPiezas(carpeta: string, lineas: string) {
  const guion = join(nueva(), 'mira.ps1');
  writeFileSync(guion, `\uFEFF. '${join(carpeta, 'entrada', 'piezas.ps1')}'\n${lineas}\n`);
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', guion], { encoding: 'utf8', windowsHide: true });
  expect(r.stderr).toBe('');
  return r.stdout.trim().split(/\r?\n/);
}

describe('la prueba en Windows Sandbox', () => {
  it('se prepara en una carpeta nueva, con sus rutas y sin red, y no abre nada', () => {
    const { carpeta, wsb } = lista();
    const texto = readFileSync(wsb, 'utf8');
    expect(texto).not.toContain('{{');
    expect(texto).toContain(`<HostFolder>${join(carpeta, 'entrada').replaceAll('&', '&amp;')}</HostFolder>`);
    expect(texto).toContain('<Networking>Disable</Networking>');
    expect(readFileSync(join(carpeta, 'entrada', 'version.txt'), 'utf8')).toBe('9.9.9');
    expect(readFileSync(join(carpeta, 'entrada', 'prueba.ps1'))[0]).toBe(0xef);
    expect(leer('preparar.mjs')).not.toMatch(/child_process|spawn|execFile/);
    // El molde va en un repo público: sin rutas de nadie.
    for (const f of ['prueba.wsb', 'prueba.ps1', 'piezas.ps1']) expect(leer(f).replaceAll('WDAGUtilityAccount', '')).not.toMatch(/[A-Z]:\\Users\\\w/);
  });

  it('solo con la 4.0.0 y una nueva', () => {
    expect(versionDe('C:/x/Orbit-Studio-Setup-4.1.0-beta.1.exe')).toBe('4.1.0-beta.1');
    expect(() => versionDe('C:/x/otro.exe')).toThrow('no se llama');
    expect(() => preparar('Orbit-Studio-Setup-3.24.0.exe', 'Orbit-Studio-Setup-9.9.9.exe')).toThrow('4.0.0');
  });

  it('lo primero que hace el guion es negarse fuera del Sandbox', () => {
    const lineas = leer('prueba.ps1').split('\n').filter((l) => l.trim() && !l.startsWith('#'));
    expect(lineas.slice(0, 6)).toEqual([
      '. "$PSScriptRoot\\piezas.ps1"',
      '$yo = [Security.Principal.WindowsIdentity]::GetCurrent()',
      'if (-not (Test-Dentro ([Environment]::UserName) $yo.User.Value $env:USERPROFILE $PSCommandPath)) {',
      "  Write-Host 'Esto solo corre dentro de Windows Sandbox. No se ha hecho nada.'",
      '  exit 9',
      '}',
    ]);
    // No borra, y solo cierra procesos que arrancó él, por su número.
    expect(leer('prueba.ps1')).not.toMatch(/Remove-Item|(^|[;{|]) *(rm|rd|ri|del|erase|rmdir) |\.Delete\(|taskkill|Stop-Process -Name|Stop-Computer/im);
    // Cargar las piezas no hace nada: fuera de sus funciones no hay ni una orden.
    expect(leer('piezas.ps1').split('\n').filter((l) => l && !/^(#|function |\s|\})/.test(l))).toEqual([]);
    expect(leer('piezas.ps1')).not.toMatch(/Remove-|Move-|Set-|New-Item|Start-|Stop-|Copy-|WriteAll|Out-File/);
  });
});

describe.skipIf(process.platform !== 'win32')('las piezas del guion, en Windows PowerShell', () => {
  it('sabe si está dentro, y con una sola cosa que no cuadre dice que no', () => {
    const { carpeta } = lista();
    const bueno = ['WDAGUtilityAccount', 'S-1-5-21-1-2-3-504', 'C:\\Users\\WDAGUtilityAccount', 'C:\\orbit\\entrada\\prueba.ps1'];
    const casos = [bueno, ...['alguien', 'S-1-5-21-1-2-3-1001', 'C:\\Users\\alguien', 'C:\\otra\\prueba.ps1'].flatMap((malo, i) => [bueno.map((b, k) => (k === i ? malo : b)), bueno.map((b, k) => (k === i ? '' : b))])];
    const dicho = conPiezas(carpeta, [...casos.map((c) => `Test-Dentro ${c.map((x) => `'${x}'`).join(' ')}`), 'Test-Dentro ([Environment]::UserName) ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value) $env:USERPROFILE $PSCommandPath'].join('\n'));
    expect(dicho).toEqual(['True', ...Array.from({ length: casos.length }, () => 'False')]);
  }, 30_000);

  it('los dos guiones se entienden, y las comprobaciones ven lo que falta, cambia y sobra', () => {
    const { carpeta } = lista();
    const app = join(nueva(), 'Orbit Studio');
    mkdirSync(join(app, 'resources', 'sound-library'), { recursive: true });
    writeFileSync(join(app, 'Orbit Studio.exe'), 'abc');
    writeFileSync(join(app, 'resources', 'sound-library', 'señal ñ.wav'), 'abcd');
    writeFileSync(join(app, 'resources', 'orbit-archivos.txt'), '3\tOrbit Studio.exe\n4\tresources\\sound-library\\señal ñ.wav\ntotal\t2\n');
    const entrada = join(carpeta, 'entrada').replaceAll('\\', '/');
    const dicho = conPiezas(carpeta, `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
foreach ($f in 'prueba.ps1', 'piezas.ps1') { $e = $null; $null = [Management.Automation.Language.Parser]::ParseFile("${entrada}/$f", [ref]$null, [ref]$e); "errores $($e.Count)" }
$c = '${app}'
"entero $(@(Test-Entero $c).Count)"
$antes = Get-Foto $c; "fotos $($antes.Count) $(@(Compare-Foto $antes (Get-Foto $c)).Count)"
[IO.File]::WriteAllText("$c\\resources\\sound-library\\señal ñ.wav", 'otra cosa'); [IO.File]::WriteAllText("$c\\nuevo.txt", 'x')
Compare-Foto $antes (Get-Foto $c) | Sort-Object
Test-Entero $c
[IO.File]::WriteAllText("$c\\resources\\orbit-archivos.txt", "3\`tOrbit Studio.exe\`n"); Test-Entero $c`);
    expect(dicho).toEqual(['errores 0', 'errores 0', 'entero 0', 'fotos 3 0', 'cambia resources\\sound-library\\señal ñ.wav', 'sobra nuevo.txt', 'no mide lo suyo resources\\sound-library\\señal ñ.wav', 'la lista está cortada']);
  }, 30_000);
});

it('el guion está donde dice el molde', () => {
  expect(leer('prueba.wsb')).toContain('-File C:\\orbit\\entrada\\prueba.ps1');
  expect(fileURLToPath(new URL('prueba.ps1', import.meta.url))).toMatch(/sandbox.prueba\.ps1$/);
});
