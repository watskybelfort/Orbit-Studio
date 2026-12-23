import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  closeVoicePrep,
  openVoicePrep,
  prepInputStatus,
  prepLatencyText,
  prepTargetText,
  useVoicePrep,
} from '../src/state/record-prep';
import { noSignalText } from '../src/state/capture-peak';

const src = (rel: string): string => readFileSync(fileURLToPath(new URL(`../src/${rel}`, import.meta.url)), 'utf8');

describe('Preparar la voz (C-06)', () => {
  it('abre y cierra sin grabar nada', () => {
    openVoicePrep();
    expect(useVoicePrep.getState().open).toBe(true);
    closeVoicePrep();
    expect(useVoicePrep.getState().open).toBe(false);
  });

  it('la entrada: cerrada, esperando, con señal o muerta a los 2 s', () => {
    const base = { listening: true, error: null, guard: null, maxPeak: 0, listeningForMs: 0 };
    expect(prepInputStatus({ ...base, listening: false }).level).toBe('closed');
    expect(prepInputStatus(base).level).toBe('waiting');
    expect(prepInputStatus({ ...base, listeningForMs: 1999 }).level).toBe('waiting');
    const dead = prepInputStatus({ ...base, listeningForMs: 2000 });
    expect(dead.level).toBe('dead');
    expect(dead.text).toBe(noSignalText());
    expect(prepInputStatus({ ...base, maxPeak: 0.2, listeningForMs: 5000 }).level).toBe('ok');
    expect(prepInputStatus({ ...base, guard: 'Hay una toma en curso' }).level).toBe('blocked');
  });

  it('la latencia dice si está calibrada, cuánto y si el aparato cambió', () => {
    expect(prepLatencyText({ delaySamples: 0, source: null, stale: false }, 48000)).toMatch(/Sin calibrar/);
    expect(prepLatencyText({ delaySamples: 576, source: 'measured', stale: false }, 48000)).toBe('Se compensan 12\u00a0ms (medida).');
    expect(prepLatencyText({ delaySamples: 576, source: 'manual', stale: true }, 48000)).toMatch(/a mano.*volver a medirla/);
  });

  it('la pista dice si se va a crear al grabar (abrir el panel no crea nada)', () => {
    expect(prepTargetText({ trackName: 'Voz', trackCreated: true, trackRenamed: false })).toBe('Se creará la pista «Voz» al grabar.');
    expect(prepTargetText({ trackName: 'Voz', trackCreated: false, trackRenamed: false })).toBe('La toma cae en «Voz».');
  });

  it('el menú del botón ● abre el panel, y solo su botón «Grabar» graba', () => {
    const menu = src('shell/RecordMenu.tsx');
    expect(menu).toMatch(/recordVoice: \(\) => openVoicePrep\(/);
    // El panel no despacha nada al abrirse: el plan de la pista es solo lectura.
    expect(menu).toContain('const target = planVocalSetup(project);');
    expect(menu).not.toContain('prepareVocalSetup');
    const record = menu.indexOf('className="tbtn rec vprep-record"');
    expect(record).toBeGreaterThan(-1);
    expect(menu.slice(record, record + 600)).toContain('recordVoiceTake();');
  });
});
