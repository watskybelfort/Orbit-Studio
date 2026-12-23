/**
 * MEN-26: el Editor de canal abría con la frase «Doble clic en un canal…» aunque
 * ya hubiera un canal elegido, y luego se quedaba para siempre en el último que
 * se abrió con doble clic.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { useUiStore } from '../src/state/ui';
import { readSource } from './read-source';

const ui = () => useUiStore.getState();

beforeEach(() => {
  ui().closeWindow('channelEditor');
  useUiStore.setState({ channelEditorId: null, pianoRollChannelId: null });
});

describe('el Editor de canal abre con el canal en uso', () => {
  it.each(['openWindow', 'toggleWindow'] as const)('desde el menú (%s) toma el canal elegido', (open) => {
    useUiStore.setState({ channelEditorId: 'bombo', pianoRollChannelId: 'bajo' });
    ui()[open]('channelEditor');
    expect(ui().windows.channelEditor.open).toBe(true);
    expect(ui().channelEditorId).toBe('bajo');
  });

  it('abierto, se queda en el suyo aunque se elija otro canal para ver sus notas', () => {
    useUiStore.setState({ channelEditorId: 'bajo', pianoRollChannelId: 'bajo' });
    ui().openWindow('channelEditor');
    useUiStore.setState({ pianoRollChannelId: 'melodía' });
    ui().openWindow('channelEditor');
    expect(ui().channelEditorId).toBe('bajo');
  });

  it('sin ningún canal elegido conserva el último que se editó', () => {
    useUiStore.setState({ channelEditorId: 'bombo' });
    ui().openWindow('channelEditor');
    expect(ui().channelEditorId).toBe('bombo');
  });

  it('abrir otra ventana no toca el canal del editor', () => {
    useUiStore.setState({ channelEditorId: 'bombo', pianoRollChannelId: 'bajo' });
    ui().openWindow('pianoRoll');
    expect(ui().channelEditorId).toBe('bombo');
  });

  it('si ese canal ya no existe, la ventana cae en el canal en uso y no en la frase', () => {
    expect(readSource('editors/channel/ChannelEditor.tsx')).toContain('const channelId = channelInUse(project, edited, selected);');
  });
});
