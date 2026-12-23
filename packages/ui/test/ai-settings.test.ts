import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_MODEL_ORDER,
  WHISPER_OPTIONS,
  aiModelStatus,
  downloadPercent,
  languageFromKey,
  languageToKey,
  modelSizeText,
  removeModelQuestion,
  whisperOptionLabel,
} from '../src/settings/ai-section-model';
import { AI_LANGUAGE_OPTIONS } from '../src/state/ai-local';
import { findSettingsSections, SETTINGS_SECTIONS } from '../src/settings/settings-catalog';

function model(patch: Partial<OrbitAiModel> = {}): OrbitAiModel {
  return {
    id: 'htdemucs',
    installed: false,
    bytesPresent: 0,
    bytesTotal: 168_000_000,
    label: 'HT-Demucs',
    purpose: 'Separa stems',
    license: 'MIT',
    repo: 'x/y',
    downloading: false,
    ...patch,
  };
}

describe('IA local: estado de cada modelo', () => {
  it('sin bajar: Descargar, sin cancelar ni borrar', () => {
    const s = aiModelStatus(model(), undefined);
    expect(s).toMatchObject({ kind: 'missing', label: 'No instalado', downloadLabel: 'Descargar', canCancel: false, canRemove: false });
  });

  it('instalado: se puede borrar y no se ofrece bajarlo', () => {
    const s = aiModelStatus(model({ installed: true, bytesPresent: 168_000_000 }), undefined);
    expect(s).toMatchObject({ kind: 'installed', label: 'Instalado', downloadLabel: null, canRemove: true });
  });

  it('descargando: enseña el porcentaje y deja cancelar', () => {
    const s = aiModelStatus(model(), { bytesDone: 42_000_000, bytesTotal: 100_000_000 });
    expect(s).toMatchObject({ kind: 'downloading', label: 'Descargando 42\u00a0%', canCancel: true, canRemove: false, downloadLabel: null });
  });

  it('el progreso manda aunque el catálogo aún no sepa que baja', () => {
    expect(aiModelStatus(model({ installed: true }), { bytesDone: 1, bytesTotal: 2 }).kind).toBe('downloading');
  });

  it('el catálogo marca descargando sin progreso aún: usa lo que hay en disco', () => {
    expect(aiModelStatus(model({ downloading: true, bytesPresent: 84_000_000 }), undefined).label).toBe('Descargando 50\u00a0%');
  });

  it('cortado a medias: se dice y el botón continúa', () => {
    const s = aiModelStatus(model({ bytesPresent: 42_000_000 }), undefined);
    expect(s).toMatchObject({ kind: 'partial', downloadLabel: 'Continuar descarga', canRemove: true });
    expect(s.label).toBe('A medias (25\u00a0%)');
  });

  it('el porcentaje aguanta totales vacíos y desbordes', () => {
    expect(downloadPercent(undefined)).toBe(0);
    expect(downloadPercent({ bytesDone: 5, bytesTotal: 0 })).toBe(0);
    expect(downloadPercent({ bytesDone: 15, bytesTotal: 10 })).toBe(100);
    expect(downloadPercent({ bytesDone: 1, bytesTotal: 3 })).toBe(33);
  });

  it('tamaño legible o raya si no se sabe', () => {
    expect(modelSizeText(model())).toBe('168\u00a0MB');
    expect(modelSizeText(model({ bytesTotal: 0 }))).toBe('—');
    expect(modelSizeText(undefined)).toBe('—');
  });
});

describe('IA local: textos y selectores', () => {
  it('lista los tres modelos: los dos Whisper y HT-Demucs', () => {
    expect(AI_MODEL_ORDER).toEqual(['whisper-small', 'whisper-base', 'htdemucs']);
    expect(WHISPER_OPTIONS.map((o) => o.value)).toEqual(['whisper-small', 'whisper-base']);
  });

  it('la pregunta de borrado es afirmativa y dice que se puede volver a bajar', () => {
    const q = removeModelQuestion('Whisper small');
    expect(q.startsWith('¿Borrar el modelo Whisper small del disco?')).toBe(true);
    expect(q).toMatch(/volver a descargar/);
    expect(q).not.toMatch(/\bno\b/i);
  });

  it('el idioma «detectar» (null) va y vuelve por el <select> sin perderse', () => {
    for (const o of AI_LANGUAGE_OPTIONS) expect(languageFromKey(languageToKey(o.value))).toBe(o.value);
    const keys = AI_LANGUAGE_OPTIONS.map((o) => languageToKey(o.value));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('avisa en el selector si el Whisper elegido no está en disco', () => {
    expect(whisperOptionLabel('Whisper base', true)).toBe('Whisper base');
    expect(whisperOptionLabel('Whisper base', false)).toBe('Whisper base (sin descargar)');
  });
});

describe('IA local: catálogo de Ajustes', () => {
  it('existe la sección y se encuentra por tarea, sin tildes', () => {
    expect(SETTINGS_SECTIONS.map((s) => s.id)).toContain('ai');
    for (const q of ['transcripcion', 'teleprompter', 'whisper', 'stems', 'demucs', 'idioma', 'inteligencia artificial']) {
      expect(findSettingsSections(q).map((s) => s.id), q).toContain('ai');
    }
  });

  it('el panel la dibuja con su componente', () => {
    const src = readFileSync(new URL('../src/settings/SettingsPanel.tsx', import.meta.url), 'utf8');
    expect(src).toMatch(/visibleSection === 'ai' && \(\s*<section className="settings-section" aria-label=\{tr\('IA local', 'Local AI'\)\}>\s*<AiSection \/>/);
  });

  it('borrar pide confirmación (diálogo propio) antes de tocar el disco', () => {
    const src = readFileSync(new URL('../src/settings/AiSection.tsx', import.meta.url), 'utf8');
    expect(src).not.toMatch(/window\.confirm\s*\(/);
    expect(src).toMatch(/const ok = await askYesNo\(\{[\s\S]*?body: removeModelQuestion\(label\),[\s\S]*?\}\);\s*if \(!ok\) return;\s*void removeAiModel\(id\);/);
  });
});

describe('IA local: abrir Ajustes en una sección', () => {
  afterEach(() => {
    vi.doUnmock('../src/state/ui');
    vi.resetModules();
  });

  it('openSettingsSection abre la ventana de Ajustes y deja el pedido; consumirlo lo borra', async () => {
    vi.resetModules();
    const openWindow = vi.fn();
    vi.doMock('../src/state/ui', () => ({ useUiStore: { getState: () => ({ openWindow }) } }));
    const nav = await import('../src/settings/settings-nav');
    nav.openSettingsSection('ai');
    expect(openWindow).toHaveBeenCalledWith('settings');
    expect(nav.useSettingsNav.getState().requested).toBe('ai');
    nav.consumeSettingsRequest();
    expect(nav.useSettingsNav.getState().requested).toBeNull();
  });

  it('el panel cambia de sección, limpia la búsqueda y consume el pedido', () => {
    const src = readFileSync(new URL('../src/settings/SettingsPanel.tsx', import.meta.url), 'utf8');
    expect(src).toMatch(
      /if \(!requestedSection\) return;\s*setSection\(requestedSection\);\s*setQuery\(''\);\s*consumeSettingsRequest\(\);\s*\}, \[requestedSection\]\);/,
    );
  });
});
