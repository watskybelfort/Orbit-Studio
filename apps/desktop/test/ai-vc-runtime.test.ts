/**
 * IA local sin el runtime de Visual C++ (auditoría 05-H10).
 *
 * `onnxruntime.dll` importa MSVCP140 y VCRUNTIME140 (tabla de imports PE, ver
 * la auditoría) y Electron no los trae. Sin el redistribuible, el binding
 * falla al cargar con un mensaje opaco: aquí se reconoce y se explica.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setLocale } from '@orbit/core';
import { VC_REDIST_URL, explainAiError, isMissingNativeRuntime } from '../src/main/ai/ai-guards';

const EN =
  'The specified module could not be found.\r\n\\\\?\\C:\\Users\\x\\AppData\\Local\\Programs\\orbit-studio\\resources\\app.asar.unpacked\\node_modules\\onnxruntime-node\\bin\\napi-v6\\win32\\x64\\onnxruntime_binding.node';
const ES =
  'No se puede encontrar el módulo especificado.\r\n\\\\?\\C:\\Program Files\\Orbit\\onnxruntime_binding.node';

describe('isMissingNativeRuntime', () => {
  it('reconoce el fallo de carga del binding, en inglés y en español', () => {
    expect(isMissingNativeRuntime(EN)).toBe(true);
    expect(isMissingNativeRuntime(ES)).toBe(true);
  });

  it('no confunde otros errores de la IA', () => {
    expect(isMissingNativeRuntime('Cancelado')).toBe(false);
    expect(isMissingNativeRuntime('El modelo htdemucs no está instalado')).toBe(false);
    expect(isMissingNativeRuntime('The specified module could not be found: foo.txt')).toBe(false);
  });
});

describe('explainAiError', () => {
  it('cambia el mensaje opaco por uno que dice qué instalar', () => {
    setLocale('es');
    const msg = explainAiError(EN);
    expect(msg).toContain('Visual C++');
    expect(msg).toContain(VC_REDIST_URL);
    setLocale('en');
    expect(explainAiError(ES)).toContain('Visual C++ 2015-2022 runtime');
    setLocale('es');
  });

  it('deja el resto de mensajes como estaban', () => {
    expect(explainAiError('Cancelado')).toBe('Cancelado');
  });

  it('el host lo aplica a los fallos del trabajo y del worker', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'main', 'ai', 'ai-host.ts'), 'utf8');
    expect(src).toContain('new Error(explainAiError(msg.error))');
    expect(src).toMatch(/failAll\(new Error\(explainAiError\(/);
  });
});
