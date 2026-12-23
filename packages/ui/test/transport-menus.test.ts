/**
 * El botón de grabar partido y el selector de tonalidad del transporte, como
 * datos (`shell/transport-menus.ts`) y, donde la regla vive en el JSX, leyendo
 * el fuente (convención del repo: sin jsdom).
 */
import { describe, expect, it, vi } from 'vitest';
import { detectionMayReplaceKey, projectKeyFromDetection, type ProjectKey } from '@orbit/core';
import type { MenuItem } from '../src/shell/menu-model';
import {
  countInLabel,
  keyButtonLabel,
  keyDetectionDecision,
  keyMenuItems,
  recordMenuItems,
  recordModeGlyph,
  type RecordMenuState,
} from '../src/shell/transport-menus';
import { DEFAULT_RECORD_PREFS } from '../src/state/record-plan';
import { readSource } from './read-source';

function actions() {
  return {
    setMode: vi.fn(), setGrid: vi.fn(), setCountIn: vi.fn(), setClick: vi.fn(), setTrim: vi.fn(),
    recordVoice: vi.fn(), toggleMidi: vi.fn(), toggleParam: vi.fn(),
  };
}

function state(extra: Partial<RecordMenuState> = {}): RecordMenuState {
  return { ...DEFAULT_RECORD_PREFS, idle: true, hasSelection: false, midiArmed: false, paramArmed: false, ...extra };
}

const find = (items: MenuItem[], label: string) => {
  const hit = items.find((item) => item.label === label);
  if (!hit) throw new Error(`no está «${label}» en ${items.map((i) => i.label).join(' | ')}`);
  return hit;
};

describe('menú del botón de grabar', () => {
  it('los tres modos, con «Seguir después de lo último» marcado por defecto', () => {
    const items = recordMenuItems(state(), actions());
    expect(find(items, 'Seguir después de lo último').checked).toBe(true);
    expect(find(items, 'Nueva toma encima').checked).toBe(false);
    expect(find(items, 'Desde el cursor').checked).toBe(false);
  });

  it('cada entrada llama a su acción', () => {
    const act = actions();
    const items = recordMenuItems(state(), act);
    find(items, 'Nueva toma encima').action!();
    expect(act.setMode).toHaveBeenCalledWith('toma');
    find(find(items, 'Rejilla de entrada').submenu!, 'Beat').action!();
    expect(act.setGrid).toHaveBeenCalledWith('beat');
    find(find(items, 'Cuenta atrás: 1 compás').submenu!, '2 compases').action!();
    expect(act.setCountIn).toHaveBeenCalledWith(2);
    find(items, 'Clic en la cuenta').action!();
    expect(act.setClick).toHaveBeenCalledWith(false);
    find(items, 'Recortar silencio final').action!();
    expect(act.setTrim).toHaveBeenCalledWith(false);
    find(items, 'Preparar la voz…').action!();
    expect(act.recordVoice).toHaveBeenCalled();
    find(items, 'Grabar MIDI').action!();
    find(items, 'Grabar perillas').action!();
    expect(act.toggleMidi).toHaveBeenCalled();
    expect(act.toggleParam).toHaveBeenCalled();
  });

  it('explica que desde el compás 1 el clic suena siempre, y sin cuenta no hay clic', () => {
    const items = recordMenuItems(state(), actions());
    expect(find(items, 'Clic en la cuenta').title).toMatch(/compás 1 el clic suena siempre/);
    const none = recordMenuItems(state({ countInBars: 0 }), actions());
    expect(find(none, 'Clic en la cuenta').disabled).toBe(true);
    expect(find(none, 'Cuenta atrás: Sin cuenta')).toBeTruthy();
  });

  it('con una selección, «encima» dice que re-graba la selección', () => {
    const items = recordMenuItems(state({ hasSelection: true }), actions());
    expect(find(items, 'Nueva toma encima').title).toMatch(/selección/);
  });

  it('con una toma en marcha, lo que cambiaría la toma queda en gris; MIDI y perillas no', () => {
    const items = recordMenuItems(state({ idle: false, midiArmed: true }), actions());
    expect(find(items, 'Nueva toma encima').disabled).toBe(true);
    expect(find(items, 'Preparar la voz…').disabled).toBe(true);
    expect(find(items, 'Grabar MIDI').disabled).toBeFalsy();
    expect(find(items, 'Grabar MIDI').checked).toBe(true);
  });

  it('textos cortos: cuenta legible y glifo del modo', () => {
    expect([0, 1, 2].map(countInLabel)).toEqual(['Sin cuenta', '1 compás', '2 compases']);
    expect(recordModeGlyph('continuar')).toBe('→|');
    expect(recordModeGlyph('toma')).toBe('≡');
    expect(recordModeGlyph('cursor')).toBe('|');
  });
});

describe('tonalidad del tema en el transporte', () => {
  it('el botón dice la tonalidad o «Sin tonalidad»', () => {
    expect(keyButtonLabel(undefined)).toBe('Sin tonalidad');
    expect(keyButtonLabel({ root: 9, scale: 'Menor natural', source: 'manual' })).toBe('La menor natural');
  });

  it('elegir a mano guarda una tonalidad manual; quitarla, null', () => {
    const set = vi.fn();
    const items = keyMenuItems({ root: 9, scale: 'Menor natural', source: 'midi' }, { set, detect: vi.fn() });
    const minor = find(items, 'Menor');
    expect(minor.checked).toBe(true);
    expect(find(minor.submenu!, 'La menor natural').checked).toBe(true);
    find(find(items, 'Mayor').submenu!, 'Sol mayor').action!();
    expect(set).toHaveBeenLastCalledWith({ root: 7, scale: 'Mayor', source: 'manual' });
    find(items, 'Quitar la tonalidad').action!();
    expect(set).toHaveBeenLastCalledWith(null);
    expect(find(keyMenuItems(undefined, { set, detect: vi.fn() }), 'Quitar la tonalidad').disabled).toBe(true);
  });

  it('Detectar: sin tonalidad aplica; una manual distinta pregunta; la misma solo lo dice', () => {
    const detected = projectKeyFromDetection(9, 'minor', 'midi', 0.8);
    expect(keyDetectionDecision(undefined, detected, detectionMayReplaceKey)).toBe('aplicar');
    const manual: ProjectKey = { root: 0, scale: 'Mayor', source: 'manual' };
    expect(keyDetectionDecision(manual, detected, detectionMayReplaceKey)).toBe('preguntar');
    const weaker: ProjectKey = { root: 0, scale: 'Mayor', source: 'audio', confidence: 0.3 };
    expect(keyDetectionDecision(weaker, detected, detectionMayReplaceKey)).toBe('aplicar');
    expect(keyDetectionDecision({ ...detected, source: 'manual' }, detected, detectionMayReplaceKey)).toBe('igual');
  });
});

describe('Transport.tsx: un solo grabador', () => {
  const transport = readSource('shell/Transport.tsx');
  const menu = readSource('shell/RecordMenu.tsx');

  it('ya no pinta dos botones que llaman a toggleRecording (Rec y Voz)', () => {
    expect(transport).not.toMatch(/toggleRecording/);
    expect(transport).not.toMatch(/prepareVocalSetup/);
    expect(transport).not.toContain('voz-label');
    // Y sus estilos se fueron con él (el botón Voz y el selector de cuenta atrás).
    const css = readSource('shell/shell.css');
    expect(css).not.toMatch(/\.tbtn\.voz|\.voz-label|\.tbtn\.countin/);
    expect(transport).toContain('<RecordButton />');
    expect(menu.match(/onClick=\{toggleRecordFromUi\}/g)).toHaveLength(1);
  });

  it('la entrada de voz abre «Preparar la voz»; su «Grabar» llama a recordVoiceTake, la misma que el menú y la paleta', () => {
    expect(menu).toContain("import { recordVoiceTake } from '../palette/default-commands';");
    // C-06: el menú del botón ● ya no graba en el acto, prepara.
    expect(menu).toMatch(/recordVoice: \(\) => openVoicePrep\(/);
    expect(menu).toContain('recordVoiceTake();');
  });

  it('la línea de la próxima toma sale de nextTakePlan, la misma decisión que startRecording', () => {
    expect(menu).toContain('nextTakeCaption(plan)');
    expect(menu).toMatch(/\(phase === 'idle' && inView \? nextTakePlan\(\) : null\)/);
  });

  it('04-H2: el botón no repinta con cada frame de posición; el plan se memoiza por compás', () => {
    const button = menu.slice(menu.indexOf('export function useNextTake'), menu.indexOf('// ── Preparar la voz'));
    expect(button).not.toMatch(/useUiStore\(\(s\) => s\.positionBeats\)/);
    expect(button).toMatch(/const bar = useUiStore\(\(s\) => Math\.floor\(s\.positionBeats \/ beatsInBar/);
    expect(button).toMatch(/const plan = useMemo\(/);
    // Y el transporte reparte lo que cambia en cada frame en hojas propias.
    const body = transport.slice(transport.indexOf('export function Transport()'));
    for (const hot of ['s.positionBeats', 's.masterPeakL', 's.masterRms', 's.cpu', 's.peak']) {
      expect(body, hot).not.toContain(hot);
    }
    for (const leaf of ['<PositionDisplay />', '<CpuDisplay />', '<MasterMeter />', '<MonitorButton />']) {
      expect(body).toContain(leaf);
    }
  });

  it('C-30: la «Próxima toma» solo con intención de grabar', () => {
    expect(menu).toContain('const inView = recordingInView(store.project, { listening, phase });');
    expect(menu).toMatch(/\{\(phase !== 'idle' \|\| inView\) && \(\s*<span\s+className="rec-split__caption"/);
  });

  it('C-24: Swing con la etiqueta en línea, no debajo de la perilla', () => {
    const swing = transport.slice(transport.indexOf('className="transport-swing"'));
    expect(swing).toMatch(/<span className="timesig-sep">Swing<\/span>\s*<Knob/);
    expect(swing.slice(0, swing.indexOf('/>'))).not.toContain('label=');
  });

  it('Enfoque por el catálogo, TAP como «Marcar tempo», monitor con auriculares y la tonalidad a la vista', () => {
    expect(transport).toContain('{PANEL_NAMES.focus.name}');
    expect(transport).toContain('Marcar tempo');
    expect(transport).not.toMatch(/>\s*TAP\s*</);
    expect(transport).toContain('<IconHeadphones size={size} />');
    expect(transport).toContain('<KeySelector />');
  });

  it('Detectar escribe por el bus (setProjectKey) y pregunta antes de pisar una manual', () => {
    expect(readSource('state/project-key.ts')).toContain("store.dispatch({ type: 'setProjectKey', key }, { label });");
    expect(menu).toMatch(/decision === 'preguntar'[\s\S]{0,120}askYesNo/);
  });
});
