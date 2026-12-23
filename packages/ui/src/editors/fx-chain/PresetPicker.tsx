/**
 * El botón de los preajustes de un efecto y su lista: los de fábrica y los de cada uno,
 * que se guardan y se borran aquí mismo. Va en la cabecera de la ventana del efecto.
 */

import { useState } from 'react';
import { applyEffectPresetCommand, tr, type EffectSlot } from '@orbit/core';
import { IconChevron } from '../../icons';
import { SearchList } from '../../kit';
import { askName } from '../../shell/name-dialog';
import { store } from '../../state/app';
import { toast } from '../../state/toasts';
import { MenuPortal } from '../../widgets/MenuPortal';
import { CLASSIC_FIND } from '../mixer/EffectMenu';
import { findPresets, hasPresets, presetOn, presetRows, rememberPreset, useLastPreset, type PresetRow } from './preset-list';
import { deleteUserPreset, namesake, saveUserPreset, useUserPresets } from './user-presets';
import './presets.css';

const CLASSIC_LIST = { ...CLASSIC_FIND, row: 'menu-item fx-preset-row', detail: 'fx-preset-why' };

export function PresetPicker({ slot, name }: { slot: EffectSlot; name: string }) {
  const mine = useUserPresets((s) => s.presets);
  const last = useLastPreset((s) => s.byId[slot.id]);
  const [spot, setSpot] = useState<{ x: number; y: number; anchor: Element } | null>(null);
  if (!hasPresets(slot)) return null;
  const rows = presetRows(slot, mine);
  const on = presetOn(slot, rows, last);

  const put = ({ preset, label }: PresetRow): void => {
    setSpot(null);
    rememberPreset(slot.id, preset.id);
    const command = applyEffectPresetCommand(store.project, slot.id, preset);
    if (command) store.dispatch(command, { label: `${name}: ${label}` });
  };

  return (
    <>
      <button
        type="button"
        className="fx-preset"
        aria-haspopup="dialog"
        aria-expanded={spot !== null}
        title={
          on?.changed
            ? tr(`Partiste de «${on.row.label}» y lo has cambiado`, `You started from “${on.row.label}” and changed it`)
            : tr('Preajustes: ajustes ya hechos, y los tuyos', 'Presets: ready-made settings, and yours')
        }
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setSpot({ x: r.left, y: r.bottom + 2, anchor: e.currentTarget });
        }}
      >
        <span className="fx-preset-name">{on?.row.label ?? tr('Preajustes', 'Presets')}</span>
        {on?.changed && <span className="fx-preset-dot" role="img" aria-label={tr('cambiado', 'changed')} />}
        <IconChevron size={12} />
      </button>
      {spot && (
        <MenuPortal x={spot.x} y={spot.y} anchor={spot.anchor} className="fx-pick-menu fx-preset-menu" onClose={() => setSpot(null)}>
          <SearchList
            label={tr('Buscar preajuste', 'Search presets')}
            classic={CLASSIC_LIST}
            find={(query) => findPresets(rows, query)}
            current={on && !on.changed ? on.row.id : null}
            onPick={put}
            empty={rows.length === 0 ? tr('Todavía no hay ninguno. Guarda el tuyo.', 'None yet. Save your own.') : tr('Ninguno se llama así', 'None has that name')}
            footer={
              <div className="fx-pick-footer">
                <button type="button" className="menu-item" onClick={() => { setSpot(null); void save(slot, on?.row.mine ? on.row.label : ''); }}>
                  {tr('Guardar estos ajustes…', 'Save these settings…')}
                </button>
                {on?.row.mine && (
                  <button type="button" className="menu-item danger" onClick={() => { setSpot(null); void remove(on.row); }}>
                    {tr(`Borrar «${on.row.label}»`, `Delete “${on.row.label}”`)}
                  </button>
                )}
              </div>
            }
          />
        </MenuPortal>
      )}
    </>
  );
}

const say = (error: unknown): void => {
  toast({ kind: 'error', text: error instanceof Error ? error.message : tr('No se pudo guardar.', 'Could not save.') });
};

async function save(slot: EffectSlot, initial: string): Promise<void> {
  const name = await askName({ title: tr('Guardar estos ajustes', 'Save these settings'), initial });
  if (!name) return;
  try {
    const replaced = namesake(useUserPresets.getState().presets, slot, name) !== undefined;
    const saved = await saveUserPreset(slot, name);
    rememberPreset(slot.id, saved.id);
    toast({
      kind: 'success',
      text: replaced ? tr(`«${name}» lleva ahora estos ajustes.`, `“${name}” now has these settings.`) : tr(`Guardado: «${name}».`, `Saved: “${name}”.`),
    });
  } catch (error) {
    say(error);
  }
}

async function remove(row: PresetRow): Promise<void> {
  try {
    const restore = await deleteUserPreset(row.id);
    toast({
      kind: 'info',
      text: tr(`Borrado: «${row.label}».`, `Deleted: “${row.label}”.`),
      actions: [{ label: tr('Deshacer', 'Undo'), run: () => void restore().catch(say) }],
    });
  } catch (error) {
    say(error);
  }
}
