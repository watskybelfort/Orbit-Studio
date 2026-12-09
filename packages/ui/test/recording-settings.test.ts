/**
 * Ajustes → Grabación y la búsqueda de Ajustes (paquete J).
 *
 * Los interruptores del grabador (recortar silencio, clic en la cuenta atrás)
 * existían en `state/recorder.ts` sin ningún sitio de la UI que los tocara.
 * Aquí: que la sección existe y se encuentra buscando, que sus textos dicen
 * qué pasa en cada estado, y que el componente llama a los setters del
 * grabador (que son los que guardan en settings.json), no a `setState`.
 */

import { describe, expect, it } from 'vitest';
import { findSettingsSections, SETTINGS_SECTIONS } from '../src/settings/settings-catalog';
import { clickInCountInHint, COUNT_IN_OPTIONS, gridHint, trimSilenceHint } from '../src/settings/recording-settings';
import { channelParamLabel, channelParamTooltip } from '../src/editors/channel/param-labels';
import { readSource } from './read-source';

describe('Ajustes → Grabación', () => {
  it('es una sección y se encuentra por lo que uno escribe', () => {
    expect(SETTINGS_SECTIONS.map((s) => s.id)).toContain('recording');
    for (const q of ['grabar', 'toma', 'silencio', 'cuenta atras', 'clic', 'metronomo']) {
      expect(findSettingsSections(q).map((s) => s.id), q).toContain('recording');
    }
  });

  it('textos de cada estado', () => {
    expect(trimSilenceHint(true)).toMatch(/acaba donde acaba tu voz/);
    expect(trimSilenceHint(true)).toMatch(/No borra nada/);
    expect(trimSilenceHint(false)).toMatch(/hasta que pulsas Stop/);
    expect(clickInCountInHint(true, 1)).toMatch(/metrónomo/);
    expect(clickInCountInHint(false, 1)).toMatch(/solo suena el beat/);
    // Desde el compás 1 no hay beat antes: el clic suena igual (recorder.ts).
    expect(clickInCountInHint(false, 1)).toMatch(/compás 1/);
    expect(clickInCountInHint(true, 0)).toMatch(/Sin cuenta atrás/);
    expect(gridHint('compas')).toMatch(/compás entero/);
    expect(gridHint('libre')).toMatch(/sin redondear/);
    expect(COUNT_IN_OPTIONS.map((o) => o.bars)).toEqual([0, 1, 2]);
  });

  it('el componente usa los setters del grabador y lo monta el panel', () => {
    const src = readSource('settings/RecordingSection.tsx');
    expect(src).toContain('onClick={() => setTrimSilence(!trimSilence)}');
    expect(src).toContain('onClick={() => setClickInCountIn(!clickInCountIn)}');
    expect(src).toContain('setRecordMode(');
    expect(src).not.toContain('useRecorderStore.setState');
    const panel = readSource('settings/SettingsPanel.tsx');
    expect(panel).toContain("visibleSection === 'recording'");
    expect(panel).toContain('<RecordingSection />');
  });

  it('Escritorio: se encuentra por ventana, último proyecto, pantalla completa y botones', () => {
    for (const q of ['restablecer', 'maximizada', 'ultimo proyecto', 'pantalla completa', 'botones de ventana', 'pantalla de inicio']) {
      expect(findSettingsSections(q).map((s) => s.id), q).toContain('workspace');
    }
  });

  it('Escritorio: interruptor de la pantalla de inicio con su clave', () => {
    const panel = readSource('settings/SettingsPanel.tsx');
    expect(panel).toContain('[START_SCREEN_KEY]: next');
    expect(panel).not.toContain('Ver → Layouts');
  });
});

describe('Editor de canal: parámetros con el glosario', () => {
  it('Reverse y los fades se traducen; lo demás queda igual', () => {
    expect(channelParamLabel('Reverse')).toBe('Invertir');
    expect(channelParamLabel('Fade In')).toBe('Entrada suave');
    expect(channelParamLabel('Fade Out')).toBe('Salida suave');
    expect(channelParamLabel('Cutoff')).toBe('Cutoff');
  });

  it('el tooltip conserva el nombre de FL solo si se tradujo', () => {
    expect(channelParamTooltip('Reverse')).toBe('Invertir (Reverse)');
    expect(channelParamTooltip('Fase')).toBeUndefined();
  });

  it('ParamControl pinta la etiqueta traducida y el Editor de canal usa el catálogo', () => {
    const src = readSource('editors/channel/ParamControl.tsx');
    expect(src).toContain('{channelParamLabel(spec.label)}');
    expect(src).toContain('label={channelParamLabel(spec.label)}');
    const editor = readSource('editors/channel/ChannelEditor.tsx');
    expect(editor).toContain("reportActivity(windowName('channelEditor'))");
    expect(editor).not.toContain("'Editor de sonido'");
    expect(editor).toContain('Preajustes');
  });
});
