/**
 * Soltar sonidos en el rack, del Navegador o del Explorador del sistema: dice
 * dónde caería mientras se arrastra y lo hace al soltar. Dónde cae lo decide
 * `sound-drop.ts`; cambiar el sonido de un canal, `sound-trial.ts`.
 */

import { useState, type DragEvent } from 'react';
import { tr } from '@orbit/core';
import type { SoundEntry } from '@orbit/sound-library';
import { hasSystemFiles, importTriaged, triageDrop } from '../../browser/dropped-audio';
import { addSamplerChannels, getDragEntries, runSoundLoadAction, SOUND_MIME, SOUNDS_MIME } from '../../browser/sound-actions';
import { trySound } from '../../browser/sound-trial';
import { notifyBanner } from '../../state/bounce';
import { sameDrop, soundDropAt, type DropBox, type SoundDrop } from './sound-drop';

/** Mientras se arrastra solo se ven los tipos, no lo que hay dentro. */
function carriesSounds(dt: DataTransfer): boolean {
  return dt.types.includes(SOUND_MIME) || hasSystemFiles(dt);
}

function carriesMany(dt: DataTransfer): boolean {
  return hasSystemFiles(dt) ? dt.items.length > 1 : dt.types.includes(SOUNDS_MIME);
}

/** Las filas que se ven. La cabecera, el editor de fuerza y el botón de añadir cuentan como el final. */
function dropAt(e: DragEvent<HTMLElement>, many: boolean): SoundDrop {
  const list = e.currentTarget.querySelector('.rack-rows');
  const area = list?.getBoundingClientRect();
  if (!list || !area || e.clientY < area.top || e.clientY > area.bottom) return { kind: 'loose' };
  const boxes = [...list.querySelectorAll<HTMLElement>('[data-rack-row], [data-rack-group]')].map((el): DropBox => {
    const { top, bottom } = el.getBoundingClientRect();
    const row = el.dataset.rackRow;
    return row !== undefined ? { id: row, kind: 'row', top, bottom } : { id: el.dataset.rackGroup!, kind: 'group', top, bottom };
  });
  return soundDropAt(boxes, e.clientY, many);
}

async function land(entries: SoundEntry[], drop: SoundDrop): Promise<void> {
  const [first] = entries;
  if (!first) return;
  if (drop.kind === 'swap' && entries.length === 1) await trySound(drop.channelId, first);
  else await addSamplerChannels(entries, { at: drop.kind === 'swap' ? { kind: 'row', channelId: drop.channelId, before: false } : drop });
}

export function useSoundDrop() {
  const [over, setOver] = useState<SoundDrop | null>(null);
  const [many, setMany] = useState(false);

  const onDragOver = (e: DragEvent<HTMLElement>) => {
    if (!carriesSounds(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const several = carriesMany(e.dataTransfer);
    const next = dropAt(e, several);
    setMany(several);
    setOver((prev) => (sameDrop(prev, next) ? prev : next));
  };

  const onDragLeave = (e: DragEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
  };

  const onDrop = (e: DragEvent<HTMLElement>) => {
    if (!carriesSounds(e.dataTransfer)) return;
    e.preventDefault();
    setOver(null);
    if (hasSystemFiles(e.dataTransfer)) {
      // Del Explorador del sistema: el reparto es SÍNCRONO y va antes de
      // cualquier await (ver dropped-audio.ts), así que se hace aquí mismo.
      const triage = triageDrop(e.dataTransfer);
      const drop = dropAt(e, triage.accepted.length > 1);
      const total = triage.accepted.length;
      if (total > 0) notifyBanner(tr(`Importando ${total} archivo(s)…`, `Importing ${total} file(s)…`));
      void runSoundLoadAction(async (check) => {
        const { entries, avisos } = await importTriaged(triage);
        check();
        await land(entries, drop);
        check();
        const made = entries.length > 0 && (drop.kind !== 'swap' || entries.length > 1);
        const done = made ? tr(`${entries.length} canal(es) nuevos`, `${entries.length} new channel(s)`) : '';
        const said = [done, ...avisos].filter(Boolean).join(' · ');
        if (said) notifyBanner(said);
      }, notifyBanner);
      return;
    }
    const entries = getDragEntries(e.dataTransfer);
    const drop = dropAt(e, entries.length > 1);
    void runSoundLoadAction(() => land(entries, drop), notifyBanner);
  };

  return { over, many, handlers: { onDragOver, onDragLeave, onDrop } };
}
