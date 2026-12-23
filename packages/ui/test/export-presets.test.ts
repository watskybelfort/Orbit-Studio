/**
 * Preajustes de exportación por destino y el aviso de loudness previo
 * (`export/export-presets.ts`).
 */

import { describe, expect, it } from 'vitest';
import {
  EXPORT_PRESETS,
  FACTORY_PRESET,
  initialExportOptions,
  loudnessHint,
  matchPreset,
  measurementFor,
  presetOptions,
} from '../src/export/export-presets';
import { DEFAULT_EXPORT_OPTIONS, type ExportOptions } from '../src/export/run-export';
import { readSource } from './read-source';

describe('presetOptions / matchPreset', () => {
  it.each(EXPORT_PRESETS.map((p) => p.id))('%s devuelve opciones válidas y se reconoce', (id) => {
    const opts = presetOptions(id);
    expect(Object.keys(opts).sort()).toEqual(Object.keys(DEFAULT_EXPORT_OPTIONS).sort());
    expect([16, 24, 32]).toContain(opts.depth);
    expect(matchPreset(opts)).toBe(id);
  });

  it('«Demo MP3» dice que deja también el WAV', () => {
    const demo = EXPORT_PRESETS.find((p) => p.id === 'demo')!;
    expect(demo.result).toContain('WAV');
    expect(demo.description).toContain('WAV');
  });

  it('streaming normaliza a -14; FL no normaliza y lleva .mid + stems; demo lleva MP3', () => {
    expect(presetOptions('streaming').normalize).toBe(true);
    const fl = presetOptions('fl');
    expect([fl.normalize, fl.midi, fl.stems]).toEqual([false, true, true]);
    expect(presetOptions('demo').mp3).toBe(true);
  });

  it('el preajuste no toca la fuente, el patrón, la frecuencia ni la cola', () => {
    const base: ExportOptions = {
      ...DEFAULT_EXPORT_OPTIONS,
      source: 'pattern',
      patternId: 'p1',
      sampleRate: 48000,
      tailSeconds: 4,
    };
    const opts = presetOptions('fl', base);
    expect([opts.source, opts.patternId, opts.sampleRate, opts.tailSeconds]).toEqual(['pattern', 'p1', 48000, 4]);
  });

  it('en cuanto se toca un campo de formato, ninguna tarjeta coincide', () => {
    expect(matchPreset({ ...presetOptions('streaming'), flac: true })).toBeNull();
    expect(matchPreset({ ...presetOptions('fl'), normalize: true })).toBeNull();
    // La fuente no es del destino: cambiarla no desmarca la tarjeta.
    expect(matchPreset({ ...presetOptions('demo'), source: 'selection' })).toBe('demo');
  });
});

describe('initialExportOptions', () => {
  it('sin export previo arranca en el destino de fábrica (streaming, -14 LUFS)', () => {
    const opts = initialExportOptions(null);
    expect(matchPreset(opts)).toBe(FACTORY_PRESET);
    expect(opts.normalize).toBe(true);
  });

  it('restaura las opciones guardadas del último export, sin arrastrar la región', () => {
    const saved: ExportOptions = {
      ...presetOptions('fl'),
      source: 'selection',
      region: { start: 4, end: 8 },
      sampleRate: 48000,
    };
    const opts = initialExportOptions({ path: '/x/beat.wav', count: 2, opts: saved });
    expect(matchPreset(opts)).toBe('fl');
    expect(opts.sampleRate).toBe(48000);
    expect(opts.source).toBe('selection');
    expect(opts.region).toBeNull();
  });

  it('si al guardado le falta un campo, cae al de fábrica', () => {
    const partial = { source: 'song', normalize: true } as unknown as ExportOptions;
    const opts = initialExportOptions({ path: '/x/a.wav', count: 1, opts: partial });
    expect(opts.depth).toBe(DEFAULT_EXPORT_OPTIONS.depth);
    expect(opts.tailSeconds).toBe(DEFAULT_EXPORT_OPTIONS.tailSeconds);
  });
});

describe('loudnessHint', () => {
  it('sin medida pide reproducir antes', () => {
    expect(loudnessHint(null, null, true).level).toBe('unknown');
  });

  it('-14 está en el objetivo', () => {
    const h = loudnessHint(-14, -1, true);
    expect(h.level).toBe('ok');
    expect(h.text).toContain('−14,0\u00a0LUFS');
  });

  it('-8 está alto: sin normalizar sugiere activarlo, con normalizar dice que bajará', () => {
    const off = loudnessHint(-8, -0.2, false);
    expect(off.level).toBe('high');
    expect(off.text).toContain('6,0\u00a0dB por encima');
    expect(off.text).toContain('Activa');
    expect(loudnessHint(-8, -0.2, true).text).toContain('se bajará a −14');
  });

  it('-20 está bajo: con normalizar sube a -14 si el pico lo deja', () => {
    const roomy = loudnessHint(-20, -12, true);
    expect(roomy.level).toBe('low');
    expect(roomy.text).toContain('se subirá a −14');
  });

  it('-20 con el pico cerca de 0 no promete -14: dice cuánto subirá de verdad', () => {
    const tight = loudnessHint(-20, -2, true);
    expect(tight.level).toBe('low');
    expect(tight.text).toContain('subirá solo 2,0\u00a0dB');
    expect(tight.text).toContain('−18,0\u00a0LUFS');
  });
});

describe('measurementFor', () => {
  it('solo enseña la medida si es del proyecto abierto ahora', () => {
    const last = { integrated: -9, truePeak: -1, epoch: 3, version: 7 };
    expect(measurementFor(last, 3, 7)).toEqual(last);
    expect(measurementFor(last, 4, 7)).toBeNull();
    expect(measurementFor(null, 3, 7)).toBeNull();
  });

  it('un cambio en el tema la invalida', () => {
    expect(measurementFor({ integrated: -9, truePeak: -1, epoch: 3, version: 7 }, 3, 8)).toBeNull();
  });
});

describe('una escucha no es el tema', () => {
  it('no se compara con −14 ni promete nada, y dice qué es', () => {
    for (const normalize of [true, false]) {
      const h = loudnessHint(-8, -0.2, normalize, false, true);
      expect(h.level).toBe('unknown');
      expect(h.text).toBe('Es solo lo que has escuchado, no el tema entero.');
    }
    expect(loudnessHint(-8, -0.2, true, true, true).text).toContain('Midiendo el tema entero');
  });
});

describe('ExportPanel usa el módulo, no una copia', () => {
  it('la medida pasa por measurementFor con el epoch del proyecto, y el medidor la etiqueta', () => {
    expect(readSource('export/ExportPanel.tsx')).toContain(
      'measurementFor(useLiveLoudness((s) => s.lastMeasured), store.historyEpoch, store.version)',
    );
    const meter = readSource('state/live-loudness.ts');
    expect(meter).toContain('epoch: meterEpoch');
    expect(meter).toMatch(/if \(store\.historyEpoch !== meterEpoch\) \{\s*meterEpoch = store\.historyEpoch;\s*meterVersion = store\.version;\s*meter\.reset\(\);/);
  });

  it('Opciones avanzadas no se pliegan solas al volver a coincidir con una tarjeta', () => {
    const src = readSource('export/ExportPanel.tsx');
    expect(src).toContain('open={advancedOpen || activePreset === null}');
    expect(src).toContain('onToggle={setAdvancedOpen}');
  });


  it('el resultado es del proyecto que se exportó: con otro abierto no se enseña', () => {
    const src = readSource('export/ExportPanel.tsx');
    expect(src).toContain("last.status.kind === 'busy' || last.epoch === store.historyEpoch ? last.status : { kind: 'idle' }");
    expect(src).toMatch(/const epoch = store\.historyEpoch;\s*const setStatus = [^\n]*setLast\(\{ status: next, epoch \}\)/);
  });

  it('la lista de stems sale del mismo plan que los archivos', () => {
    expect(readSource('export/ExportPanel.tsx')).toContain('exportStemPlan(project, compiled).targets');
    expect(readSource('export/run-export.ts')).toContain('exportStemPlan(proj, compiled)');
  });

  it('importa los preajustes, el arranque y el aviso, y el botón va en la barra fija', () => {
    const src = readSource('export/ExportPanel.tsx');
    expect(src).toContain("from './export-presets'");
    expect(src).toContain('initialExportOptions(lastExport)');
    expect(src).toContain('loudnessHint(measured?.integrated ?? null');
    expect(src).toContain('presetOptions(id, opts)');
    expect(src).toMatch(/className="exp-row exp-actions">\s*\{exportButton\}/);
    // En el suave, el lleno va a la derecha, y al exportar su sitio es de «Cancelar».
    expect(src).toContain('end={busy ? cancelButton : exportButton}');
    // C-02: el pie va FUERA del cuerpo que hace scroll, no pegado con sticky
    // dentro de él: `Form` cierra el cuerpo antes del pie, en los dos acabados.
    const form = readSource('kit/Form.tsx');
    expect(form).toMatch(/<div className=\{old\.body\}>\{children\}<\/div>\}\s*\{old\.foot\}/);
    expect(form).toMatch(/<div className="o-form__body">\{children\}<\/div>/);
    expect(readSource('kit/kit.css')).toMatch(/\.o-form__body \{[^}]*overflow: auto;/);
    const css = readSource('export/export.css');
    expect(css).toMatch(/\.exp-body \{[^}]*overflow: auto;/);
    expect(css).toMatch(/\.exp-actions \{\s*flex: none;/);
  });
});
