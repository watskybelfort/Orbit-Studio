/**
 * La tarjeta de versión nueva, abajo a la derecha. Lo que dice y lo que ofrece sale
 * de `state/update-install.ts`; aquí, el dibujo.
 *
 * Nunca salta mientras suena, se graba o se exporta: espera a que pare. Si ya estaba
 * a la vista se queda, menos grabando.
 */

import { useEffect, useState } from 'react';
import { tr } from '@orbit/core';
import { Button } from '../kit';
import { useBounceStore } from '../state/bounce';
import { useProjectFile } from '../state/project-file';
import { useRecorderStore } from '../state/recorder';
import { useTrackCapture } from '../state/track-capture';
import { useUiStore } from '../state/ui';
import { dismissUpdate, releasePage, useUpdateCheck } from '../state/update-check';
import { downloadUpdate, restartToUpdate, updateCard, useUpdateInstall, watchUpdate, type UpdateAction } from '../state/update-install';
import './update-card.css';

const RING = 2 * Math.PI * 11;

export function UpdateCardHost() {
  const available = useUpdateCheck((s) => s.available);
  const release = useUpdateCheck((s) => s.release);
  const local = useUpdateCheck((s) => s.local);
  const { stage, mode } = useUpdateInstall();
  const recording = useRecorderStore((s) => s.phase !== 'idle');
  const capturing = useTrackCapture((s) => s.trackIndex !== null);
  const playing = useUiStore((s) => s.playing);
  const exporting = useBounceStore((s) => s.busy !== null);
  const taking = recording || capturing;
  const busy = taking || playing || exporting;
  const wanted = stage.at === 'updated' || (available && release !== null);
  const [seen, setSeen] = useState(false);

  useEffect(() => watchUpdate(), []);
  useEffect(() => {
    if (!wanted) setSeen(false);
    else if (!busy) setSeen(true);
  }, [wanted, busy]);

  if (!wanted || !seen || taking) return null;
  const version = stage.at === 'updated' ? local : (release?.version ?? local);
  const card = updateCard(stage, { version, local, mode, busy });
  const url = stage.at === 'updated' ? releasePage(local) : (release?.url ?? releasePage(version));

  const run = (action: UpdateAction): void => {
    if (action === 'download') void downloadUpdate(version);
    else if (action === 'cancel') void window.orbit?.update.cancel();
    else if (action === 'restart') void restartToUpdate(useProjectFile.getState().path);
    else if (action === 'page') window.open(url, '_blank', 'noopener,noreferrer');
    else if (stage.at === 'updated') useUpdateInstall.setState({ stage: { at: 'offer' } });
    else dismissUpdate();
  };

  return (
    <section className="update-card popup" aria-label={tr('Versión nueva', 'New version')}>
      {card.progress !== null && (
        <svg
          className="update-card__ring"
          width="28"
          height="28"
          viewBox="0 0 28 28"
          role="progressbar"
          aria-label={card.title}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.floor(card.progress * 100)}
        >
          <circle cx="14" cy="14" r="11" />
          <circle cx="14" cy="14" r="11" className="is-done" strokeDasharray={RING} strokeDashoffset={RING * (1 - card.progress)} />
        </svg>
      )}
      {/* Los MB cambian diez veces por segundo: al lector de pantalla, solo el título. */}
      <div className="update-card__text">
        <p className="update-card__title" role="status">
          {card.title}
        </p>
        {card.body && <p className="update-card__body">{card.body}</p>}
      </div>
      <div className="update-card__actions">
        {card.rest.map((b) => (
          <Button key={b.label} look="plain" classic="recovery-btn" onClick={() => run(b.action)}>
            {b.label}
          </Button>
        ))}
        {card.primary && (
          <Button look="fill" classic="recovery-btn" disabled={card.primary.disabled} onClick={() => run(card.primary!.action)}>
            {card.primary.label}
          </Button>
        )}
      </div>
    </section>
  );
}
