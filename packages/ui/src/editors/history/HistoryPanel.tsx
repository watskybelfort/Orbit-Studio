/**
 * Panel de historial: todo lo que ha pasado en el proyecto y un clic para volver a
 * cualquier punto; en la otra pestaña, las versiones guardadas.
 *
 * Lo de arriba es lo más viejo. Debajo de la línea del presente está lo deshecho:
 * sigue ahí y se recupera con un clic. El salto respeta el origen — mueve TUS
 * cambios, nunca los de Claude ni los de quien esté en la sala — así que una fila de
 * otro puede quedarse aplicada por debajo de tu presente; es lo correcto, no un
 * despiste.
 */

import { useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { getLocale, tr, type HistoryItem } from '@orbit/core';
import { HistoryBranches, clockTime, originKind, originName } from '../../history';
import {
  IconAutomation,
  IconChannel,
  IconCompose,
  IconHistory,
  IconInfo,
  IconLfo,
  IconLyrics,
  IconMetronome,
  IconMixer,
  IconPattern,
  IconPianoRoll,
  IconPlaylist,
  IconPlug,
  IconTrack,
  IconWave,
} from '../../icons';
import { EmptyState, Segmented } from '../../kit';
import { useUiStyle } from '../../kit/use-ui-style';
import { store } from '../../state/app';
import { useProjectVersion } from '../../state/useProject';
import { VersionList } from './VersionList';
import { changeIcon, groupByTime, tidyCount, type ChangeIcon } from './history-rows';
import './history.css';

const ICONS: Record<ChangeIcon, ReactNode> = {
  notes: <IconPianoRoll size={16} />,
  clip: <IconPlaylist size={16} />,
  automation: <IconAutomation size={16} />,
  channel: <IconChannel size={16} />,
  pattern: <IconPattern size={16} />,
  track: <IconTrack kind="audio" size={16} />,
  mixer: <IconMixer size={16} />,
  effect: <IconPlug size={16} />,
  lfo: <IconLfo size={16} />,
  sample: <IconWave size={16} />,
  lyrics: <IconLyrics size={16} />,
  tempo: <IconMetronome size={16} />,
  project: <IconInfo size={16} />,
  several: <IconCompose size={16} />,
};

export function HistoryPanel() {
  const [tab, setTab] = useState<'changes' | 'versions'>('changes');
  return (
    <div className="hist">
      <div className="hist-tabs">
        <Segmented
          label={tr('Qué se ve', 'What to show')}
          value={tab}
          kind="tabs"
          classic={{ track: 'au-tools', option: 'au-tool', on: 'active' }}
          options={[
            { value: 'changes', label: tr('Cambios', 'Changes') },
            { value: 'versions', label: tr('Versiones', 'Versions') },
          ]}
          onChange={setTab}
        />
      </div>
      {tab === 'changes' ? <Changes /> : <VersionList />}
    </div>
  );
}

function Changes() {
  const version = useProjectVersion();
  // `version` no se lee dentro de historyView(): es la señal de invalidación.
  // El store muta el proyecto/historial EN SITIO (ver useProject.ts) y solo
  // bumpa `version`; sin esta dependencia el memo nunca se recalcularía.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const view = useMemo(() => store.historyView(), [version]);
  const listRef = useRef<HTMLDivElement | null>(null);

  // Al saltar (o al deshacer con Ctrl+Z) el presente puede irse fuera de la
  // vista: se le sigue la pista moviendo SOLO el scroll de esta lista.
  useEffect(() => {
    const list = listRef.current;
    const el = list?.querySelector<HTMLElement>('.hist-row.now');
    if (!list || !el) return;
    const top = el.offsetTop;
    const bottom = top + el.offsetHeight;
    if (top < list.scrollTop || bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = top - list.clientHeight / 2 + el.offsetHeight / 2;
    }
  }, [view.present, view.entries.length]);

  // Los ratos envejecen aunque no se toque nada.
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const timer = setInterval(tick, 30_000);
    return () => clearInterval(timer);
  }, []);

  if (view.entries.length === 0) {
    return (
      <>
        <EmptyState icon={<IconHistory size={32} />} title={tr('Sin cambios todavía', 'No changes yet')}>
          {tr(
            'Cada cosa que hagas se apunta aquí, y con un clic vuelves a ese punto sin perder lo de después.',
            'Everything you do is logged here, and one click takes you back to that point without losing what came after.',
          )}
        </EmptyState>
        <HistoryBranches />
      </>
    );
  }

  const now = Date.now();
  const present = view.entries[view.present - 1]?.id;
  const undone = view.entries.slice(view.present);

  return (
    <>
      <div className="hist-list" ref={listRef}>
        <button
          className={`hist-row hist-start${view.present === 0 ? ' now' : ''}`}
          title={tr('Volver al proyecto tal como estaba antes de tus cambios', 'Go back to the project as it was before your changes')}
          onClick={() => store.jumpTo(null)}
        >
          <Mark kind="start" icon={<IconHistory size={16} />} />
          <span className="hist-label">{tr('Estado inicial', 'Initial state')}</span>
        </button>

        {groupByTime(view.entries.slice(0, view.present), now).map((group) => (
          <Group key={group.items[0]!.id} title={group.title}>
            {group.items.map((item) => <Row key={item.id} item={item} isNow={item.id === present} />)}
          </Group>
        ))}

        {undone.length > 0 && (
          <Group title={tr('Deshecho', 'Undone')} undone>
            {undone.map((item) => <Row key={item.id} item={item} isNow={false} />)}
          </Group>
        )}
      </div>

      {/* Lo que dejaste a medias en esta sesión, debajo de lo que estás haciendo. */}
      <HistoryBranches />
    </>
  );
}

function Group({ title, undone, children }: { title: string; undone?: boolean; children: ReactNode }) {
  return (
    <section className={`hist-group${undone ? ' undone' : ''}`}>
      <h3 className="hist-when">{title}</h3>
      {children}
    </section>
  );
}

/** Qué se cambió; en «Clásico», el punto de siempre, que dice quién. */
function Mark({ kind, icon }: { kind: string; icon: ReactNode }) {
  if (useUiStyle() === 'classic') return <span className={`hist-dot ${kind}`} />;
  return <span className="hist-icon">{icon}</span>;
}

function Row({ item, isNow }: { item: HistoryItem; isNow: boolean }) {
  const kind = originKind(item.origin);
  const label = tidyCount(item.label);
  return (
    <button
      className={`hist-row${item.done ? '' : ' undone'}${isNow ? ' now' : ''}`}
      aria-current={isNow || undefined}
      title={`${label} · ${originName(item.origin)} · ${fullTime(item.at)}`}
      onClick={() => store.jumpTo(item.id)}
    >
      <Mark kind={kind} icon={ICONS[changeIcon(item.type, item.label)]} />
      <span className="hist-label">{label}</span>
      <span className={`hist-who ${kind}`}>{originName(item.origin)}</span>
      <span className="hist-time">{clockTime(item.at)}</span>
    </button>
  );
}

function fullTime(at: number): string {
  return new Date(at).toLocaleTimeString(getLocale() === 'en' ? 'en-GB' : 'es-ES', { hour12: false });
}
