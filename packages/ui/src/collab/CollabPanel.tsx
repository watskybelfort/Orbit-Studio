import { beatsInBar, COMMANDS_VERSION, getLocale, tr, formatPercent } from '@orbit/core';
/**
 * Panel de colaboración en tiempo real: crear/unirse a salas, código grande
 * para compartir, rol con el que entras, presencia (quién está, qué edita y
 * botón para seguirle), congelar tu audio mientras el otro trastea, chat de
 * sala con notas ancladas al timeline y salida limpia. La sesión vive en
 * collab-state.ts (singleton); aquí solo se pinta y se disparan
 * createRoom/joinRoom/leaveRoom.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  COLLAB_ROLES,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  formatRoomCode,
  type CollabRole,
} from '@orbit/collab';
import { Button, Choices, Field, Form, IconButton, ListGroup, ListRow, More, PopupButton, Segmented, Slider, SwitchRow } from '../kit';
import { useUiStyle } from '../kit/use-ui-style';
import { IconClose, IconCollab, IconPlus } from '../icons';
import { ensureAudioReady, engine, store } from '../state/app';
import {
  listenTo,
  setStreamVolume,
  stopListening,
  toggleBroadcast,
  useMasterStream,
} from './master-stream';
import { useUiStore } from '../state/ui';
import { Face, NetworkSection } from './NetworkSection';
import { InviteBanner } from './InviteBanner';
import { InvitesBlock } from './InvitesBlock';
import { initNetwork } from './network-state';
import {
  DEFAULT_ROOM_CAPACITY,
  DEFAULT_SERVER_URL,
  DEFAULT_USER_NAME,
  MAX_ROOM_CAPACITY,
  MIN_ROOM_CAPACITY,
  SERVER_HOST_ALL,
  SERVER_HOST_LOCAL,
  clampRoomCapacity,
  createRoom,
  joinRoom,
  leaveRoom,
  loadCollabSettings,
  removeChat,
  retryWithPassword,
  saveCollabSettings,
  sendChat,
  requestPeerRole,
  setCollabRole,
  setRoomPassword,
  toggleAudioFrozen,
  useCollabStore,
} from './collab-state';
import { EDITOR_LABELS, followPeer, unfollow } from './follow';
import './collab.css';

/** Compás humano (1-based) de un beat absoluto. */
function beatToBar(beat: number, beatsPerBar: number): number {
  return Math.floor(beat / beatsPerBar) + 1;
}

/** Primer beat de un compás humano. */
function barToBeat(bar: number, beatsPerBar: number): number {
  return Math.max(0, (bar - 1) * beatsPerBar);
}

/** Salta el caret a un beat y saca la playlist al frente. */
function goToBeat(beat: number): void {
  engine.seek(beat);
  useUiStore.setState({ positionBeats: beat });
  useUiStore.getState().openWindow('playlist');
}

function formatTime(at: number): string {
  return new Date(at).toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' });
}

export function CollabPanel() {
  const soft = useUiStyle() === 'soft';
  /** Qué tarjeta está elegida al entrar: crear una sala o unirse a otra. */
  const [way, setWay] = useState<'create' | 'join'>('create');
  const phase = useCollabStore((s) => s.phase);
  const roomCode = useCollabStore((s) => s.roomCode);
  const peers = useCollabStore((s) => s.peers);
  const error = useCollabStore((s) => s.error);
  const role = useCollabStore((s) => s.role);
  const assignedRole = useCollabStore((s) => s.assignedRole);
  const broadcasting = useMasterStream((s) => s.broadcasting);
  const listeningTo = useMasterStream((s) => s.listeningTo);
  const streamVolume = useMasterStream((s) => s.volume);
  const streamError = useMasterStream((s) => s.error);
  const streamReceived = useMasterStream((s) => s.received);
  const streamDropped = useMasterStream((s) => s.dropped);
  const peerRoles = useCollabStore((s) => s.peerRoles);
  const following = useCollabStore((s) => s.following);
  const audioFrozen = useCollabStore((s) => s.audioFrozen);
  const frozenPending = useCollabStore((s) => s.frozenPending);
  const missingSamples = useCollabStore((s) => s.missingSamples);
  const assetWarning = useCollabStore((s) => s.assetWarning);
  const chat = useCollabStore((s) => s.chat);
  const roomVersion = useCollabStore((s) => s.roomVersion);
  const denied = useCollabStore((s) => s.denied);
  const roomProtected = useCollabStore((s) => s.roomProtected);
  const passwordPrompt = useCollabStore((s) => s.passwordPrompt);
  const passwordNotice = useCollabStore((s) => s.passwordNotice);

  const [userName, setUserName] = useState(DEFAULT_USER_NAME);
  const [serverUrl, setServerUrl] = useState(DEFAULT_SERVER_URL);
  const [joinCode, setJoinCode] = useState('');
  /**
   * Contraseña de sala, solo en memoria: no se guarda en settings.json (un
   * archivo de ajustes en claro con la contraseña dentro sería justo lo que
   * esto viene a evitar).
   */
  const [password, setPassword] = useState('');
  /** Lo que se escribe para poner o cambiar la contraseña desde dentro. */
  const [newPassword, setNewPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  /** Capacidad de sala del servidor propio, tal y como se está escribiendo. */
  const [capacityDraft, setCapacityDraft] = useState(String(DEFAULT_ROOM_CAPACITY));
  const capacity = clampRoomCapacity(Number(capacityDraft));
  /** Dónde escuchará el servidor propio (se aplica al arrancarlo). */
  const [serverHost, setServerHost] = useState(SERVER_HOST_LOCAL);
  /** IPv4 de esta máquina, etiquetadas, para el desplegable. */
  const [interfaces, setInterfaces] = useState<{ address: string; label: string }[]>([]);
  const [shareCopied, setShareCopied] = useState(false);
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState('');
  const [pinned, setPinned] = useState(false);
  const [barDraft, setBarDraft] = useState('');
  const feedRef = useRef<HTMLDivElement>(null);

  // Servidor de colaboración arrancable desde aquí (solo app de escritorio).
  const canHostServer = typeof window !== 'undefined' && !!window.orbit?.server;
  const [server, setServer] = useState<{
    running: boolean;
    port?: number;
    host?: string;
    roomCapacity?: number;
    openToNetwork?: boolean;
    shareAddress?: string;
    hostHonored?: boolean;
    error?: string;
  }>({
    running: false,
  });
  const [serverBusy, setServerBusy] = useState(false);

  const beatsPerBar = beatsInBar(store.project.timeSig);

  // Estado inicial del servidor (por si ya estaba arrancado en esta sesión) y
  // direcciones de la máquina para elegir dónde escuchar.
  useEffect(() => {
    if (!canHostServer) return;
    void window.orbit!.server.status().then(setServer);
    void window.orbit!.server.interfaces().then(setInterfaces);
  }, [canHostServer]);

  const toggleServer = async () => {
    if (!window.orbit?.server) return;
    setServerBusy(true);
    try {
      setServer(server.running ? await window.orbit.server.stop() : await window.orbit.server.start());
    } finally {
      setServerBusy(false);
    }
  };

  // Nombre, URL y rol persistidos en settings.json (window.orbit.settings).
  useEffect(() => {
    void loadCollabSettings().then((s) => {
      setUserName(s.userName);
      setServerUrl(s.serverUrl);
      setCapacityDraft(String(s.roomCapacity));
      setServerHost(s.serverHost);
    });
  }, []);

  // Auto-scroll del chat cuando entra un mensaje nuevo.
  useEffect(() => {
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat]);

  const persistFields = () => saveCollabSettings({ userName, serverUrl });

  /**
   * URL de la sala tal y como la ve el resto (y como la tiene que ver ESTA app
   * si el servidor escucha en una IP concreta: atado a una dirección, localhost
   * deja de responder hasta para quien hospeda).
   */
  const shareUrl = `ws://${server.shareAddress ?? ''}:${server.port ?? ''}`;

  /*
   * La URL que se manda en una invitación.
   *
   * Si esta app hospeda el servidor y sabe con qué dirección se le llega desde
   * fuera, esa; si no, la misma con la que estamos conectados nosotros. Mandar
   * `localhost` porque es lo que tenemos en el campo sería invitar a una sala a
   * la que el otro no puede entrar.
   */
  const inviteUrl =
    server.running && server.shareAddress !== undefined ? shareUrl : serverUrl || DEFAULT_SERVER_URL;

  // El descubrimiento vive en el main; aquí solo se engancha (idempotente).
  useEffect(() => {
    initNetwork();
  }, []);

  /** Nombre legible de una dirección para los avisos ("Radmin VPN — 26.x"). */
  const hostLabel = (host: string): string => {
    if (host === SERVER_HOST_LOCAL) return tr('solo esta máquina', 'this machine only');
    if (host === SERVER_HOST_ALL) return tr('todas las redes', 'all networks');
    const found = interfaces.find((net) => net.address === host);
    return found ? `${found.label} (${host})` : host;
  };

  /** Deja el campo en un valor posible y lo guarda (lo aplica el próximo arranque). */
  const commitCapacity = () => {
    const value = clampRoomCapacity(Number(capacityDraft));
    setCapacityDraft(String(value));
    saveCollabSettings({ roomCapacity: value });
  };

  /**
   * Con el servidor propio parado y la dirección de siempre, «Crear sala» lo arranca
   * antes: arrancarlo a mano era un paso que había que saber. Abrirlo a la red lo sigue
   * confirmando el proceso principal.
   */
  const handleCreate = async () => {
    persistFields();
    let url = serverUrl;
    if (soft && canHostServer && !server.running && (serverUrl || DEFAULT_SERVER_URL) === DEFAULT_SERVER_URL) {
      setServerBusy(true);
      const started = await window.orbit!.server.start().finally(() => setServerBusy(false));
      setServer(started);
      // Escuchando en una dirección concreta, localhost deja de responder hasta aquí.
      if (started.running && started.shareAddress !== undefined && started.host !== SERVER_HOST_ALL) {
        url = `ws://${started.shareAddress}:${started.port}`;
        setServerUrl(url);
        saveCollabSettings({ serverUrl: url });
      }
    }
    void createRoom(url, userName, password);
  };

  const handleJoin = (code: string) => {
    persistFields();
    void joinRoom(code, serverUrl, userName, password);
  };

  /** Reintento desde el aviso de la puerta, con lo que acaban de escribir. */
  const handleRetryWithPassword = () => {
    if (password.trim() === '') return;
    persistFields();
    void retryWithPassword(serverUrl, userName, password);
  };

  /** Pone o quita la contraseña de la sala (solo el productor). */
  const commitRoomPassword = (value: string) => {
    setPasswordBusy(true);
    void setRoomPassword(value)
      .then(() => setNewPassword(''))
      .finally(() => setPasswordBusy(false));
  };

  const copyCode = () => {
    if (!roomCode) return;
    void navigator.clipboard
      .writeText(formatRoomCode(roomCode))
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {
        // Sin portapapeles: el código grande queda seleccionable a mano.
      });
  };

  /** Manda el mensaje del borrador, anclado al compás si toca. */
  const submitChat = () => {
    if (draft.trim() === '') return;
    let beat: number | undefined;
    if (pinned) {
      const bar = Number(barDraft);
      beat = Number.isFinite(bar) && bar > 0
        ? barToBeat(bar, beatsPerBar)
        : useUiStore.getState().positionBeats;
    }
    if (sendChat(draft, beat)) {
      setDraft('');
      setBarDraft('');
    }
  };

  const notes = chat.filter((m) => typeof m.beat === 'number');

  /**
   * Etiqueta de cada conectado. Todo el mundo entra como "Productor" si no se
   * cambia el nombre, así que a partir del segundo repetido se numera: con tres
   * personas en la sala, tres "Productor" a secas no dicen quién es quién.
   */
  const peerLabels = useMemo(() => {
    const count = new Map<string, number>();
    const labels = new Map<number, string>();
    for (const p of peers) {
      const n = (count.get(p.user.name) ?? 0) + 1;
      count.set(p.user.name, n);
      labels.set(p.clientId, n > 1 ? `${p.user.name} ${n}` : p.user.name);
    }
    return labels;
  }, [peers]);

  const heading = { title: 'collab-heading', note: 'collab-note' };
  const cell = { row: 'collab-row', label: 'collab-label' };
  const say = (kind?: 'warn' | 'error') => (soft ? 'o-say' : kind ? `collab-${kind}` : 'collab-note');

  // ── En sala (o entrando): código, presencia, chat y salida ─────────────────
  if (phase === 'online' || phase === 'connecting') {
    const copyButton = (
      <Button classic="collab-btn" onClick={copyCode} disabled={!roomCode}>
        {copied ? tr('¡Copiado!', 'Copied!') : tr('Copiar', 'Copy')}
      </Button>
    );
    const code = <span className="collab-code-big">{roomCode ? formatRoomCode(roomCode) : ''}</span>;
    const connection = (
      <>
        <span className={`collab-dot ${phase === 'online' ? 'online' : 'connecting'}`} />
        {phase === 'online'
          ? tr(
              `En línea — ${peers.length} conectado${peers.length === 1 ? '' : 's'}${
                server.running && server.roomCapacity ? ` de ${server.roomCapacity}` : ''
              }`,
              `Online — ${peers.length}${server.running && server.roomCapacity ? ` of ${server.roomCapacity}` : ''} connected`,
            )
          : tr('Conectando…', 'Connecting…')}
        <span
          className={soft ? 'o-cell__value collab-myrole' : 'collab-role-chip'}
          title={
            assignedRole
              ? tr('Rol asignado por la sala (el servidor lo reparte y lo hace cumplir)', 'Role assigned by the room (the server hands it out and enforces it)')
              : tr('Rol con el que te presentarás al entrar', 'Role you will present yourself with when joining')
          }
        >
          {ROLE_LABELS[role]}
        </span>
      </>
    );
    const leave = (
      <Button look="danger" size="lg" classic="collab-btn danger" onClick={leaveRoom}>
        {phase === 'connecting' ? tr('Cancelar', 'Cancel') : tr('Salir de la sala', 'Leave the room')}
      </Button>
    );
    const everyone = (
      <p className={soft ? 'o-say' : 'collab-warn'}>{tr('Todos en la sala editan el MISMO proyecto en vivo.', 'Everyone in the room edits the SAME project live.')}</p>
    );

    const people = peers.map((p) => {
      const name = `${peerLabels.get(p.clientId) ?? p.user.name}${p.isSelf ? tr(' (tú)', ' (you)') : ''}`;
      const theirRole = ROLE_LABELS[peerRoles[String(p.clientId)] ?? p.role];
      const roleControl =
        assignedRole === 'productor' && !p.isSelf ? (
          <PopupButton
            label={tr('Su papel en la sala', 'Their role in the room')}
            size="sm"
            classic="collab-role-select"
            value={peerRoles[String(p.clientId)] ?? p.role}
            title={tr('Cambiar su rol en la sala (lo aplica el servidor)', 'Change their role in the room (applied by the server)')}
            options={COLLAB_ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
            onChange={(next) => requestPeerRole(p.clientId, next)}
          />
        ) : (
          <span className={soft ? 'o-cell__value' : 'collab-role-chip'}>{theirRole}</span>
        );
      const hearing = listeningTo === p.clientId;
      const listen = !p.isSelf && (
        <Button
          size="sm"
          look={hearing ? 'tint' : 'gray'}
          aria-pressed={hearing}
          classic={`collab-btn small${hearing ? ' primary' : ''}`}
          title={tr('Escuchar SU master (lo que le suena a esa persona, no tu render)', 'Listen to THEIR master (what that person hears, not your render)')}
          onClick={() => {
            ensureAudioReady();
            if (hearing) stopListening();
            else listenTo(p.clientId);
          }}
        >
          {hearing ? tr('Dejar de oír', 'Stop listening') : tr('Oír', 'Listen')}
        </Button>
      );
      const tracking = following === p.clientId;
      const follow = !p.isSelf && (
        <Button
          size="sm"
          look={tracking ? 'tint' : 'gray'}
          aria-pressed={tracking}
          classic={`collab-btn small${tracking ? ' primary' : ''}`}
          onClick={() => (tracking ? unfollow() : followPeer(p.clientId))}
          title={tracking ? tr('Tu vista vuelve a ser tuya', 'Your view goes back to being yours') : tr('Tu vista pasa a seguir la suya', 'Your view follows theirs')}
        >
          {tracking ? tr('Dejar de seguir', 'Unfollow') : tr('Seguir', 'Follow')}
        </Button>
      );
      const outdated = p.outdated && tr('versión anterior', 'older version');
      const doing = p.activity && `${p.activity.editor}${p.activity.detail ? ` — ${p.activity.detail}` : ''}`;
      const viewing =
        !p.isSelf && p.view
          ? `${tr('mirando', 'viewing')} ${EDITOR_LABELS[p.view.editor] ?? p.view.editor}${
              p.view.playhead !== undefined ? ` · ${tr('compás', 'bar')} ${beatToBar(p.view.playhead, beatsPerBar)}` : ''
            }`
          : null;
      const claude = p.claudeActive && (p.isSelf ? tr('trabajando contigo', 'working with you') : tr(`trabajando con ${p.user.name}`, `working with ${p.user.name}`));

      if (soft) {
        const detail = [outdated, doing, viewing, claude && `Claude ${claude}`].filter(Boolean).join(' · ');
        return (
          <ListRow key={p.clientId} tile={<Face name={p.user.name} color={p.user.color} />} label={name} detail={detail || undefined}>
            {listen}
            {follow}
            {roleControl}
          </ListRow>
        );
      }
      return (
        <li key={p.clientId}>
          <div className="collab-peer">
            <span className="collab-peer-dot" style={{ background: p.user.color }} />
            <span className="collab-peer-name">{name}</span>
            {roleControl}
            {outdated && <span className="collab-peer-activity">· {outdated}</span>}
            {doing && <span className="collab-peer-activity">· {doing}</span>}
            {listen}
            {follow}
          </div>
          {viewing && (
            <div className="collab-peer collab-peer-view">
              <span className="collab-peer-activity">↳ {viewing}</span>
            </div>
          )}
          {claude && (
            <div className="collab-peer collab-claude">
              <span className="collab-peer-dot claude-dot" />
              <span className="collab-peer-name">Claude</span>
              <span className="collab-peer-activity">· {claude}</span>
            </div>
          )}
        </li>
      );
    });

    const streamStatus =
      streamReceived === 0
        ? tr('Esperando audio… (esa persona tiene que darle a "Emitir mi master")', 'Waiting for audio… (that person needs to press “Broadcast my master”)')
        : tr(
            `Sonando lo suyo · ${streamReceived} trozos recibidos${streamDropped ? ' · la red viene por delante y se tira alguno' : ''}`,
            `Playing theirs · ${streamReceived} chunks received${streamDropped ? ' · the network is running ahead and some are dropped' : ''}`,
          );
    const broadcast = () => {
      ensureAudioReady();
      toggleBroadcast();
    };
    const stopButton = listeningTo !== null && (
      <Button size="sm" classic="collab-btn small" onClick={() => stopListening()}>
        {tr('Dejar de escuchar', 'Stop listening')}
      </Button>
    );
    const listenVolume = (
      <ListRow label={tr('Volumen de escucha', 'Listening volume')} classic={cell}>
        <Slider
          label={tr('Volumen de escucha', 'Listening volume')}
          min={0}
          max={1.5}
          step={0.05}
          factory={1}
          value={streamVolume}
          format={(v) => formatPercent(v)}
          onChange={setStreamVolume}
          classic={{ input: 'collab-input' }}
        />
      </ListRow>
    );
    const broadcastNote = tr(
      'Lo que se emite es la salida final tal y como suena en esa máquina (mono, sin comprimir). Es para comparar, no para mezclar: la referencia sigue siendo el render.',
      'What gets broadcast is the final output exactly as it sounds on that machine (mono, uncompressed). It is for comparing, not mixing: the render is still the reference.',
    );
    const freezeTitle = audioFrozen
      ? tr('Recupera de golpe todo lo que ha cambiado mientras estaba congelado', 'Catches up at once with everything that changed while it was frozen')
      : tr('Tu motor deja de recoger cambios: sigues oyendo el proyecto tal y como suena ahora', 'Your engine stops picking up changes: you keep hearing the project as it sounds now');
    const freezeNote = (
      <>
        {tr('Congela ', 'Freezes ')}<strong>{tr('tu', 'your')}</strong>
        {tr(
          ' audio, no el suyo. Nadie reproduce nada en tu máquina: lo que oyes es tu propio motor tocando el proyecto compartido. Mientras esté activo sus cambios siguen llegando y la pantalla se actualiza igual, pero el sonido se queda como está — también el de lo que toques tú. Al desactivarlo se pone al día al instante.',
          ' audio, not theirs. Nobody plays anything on your machine: what you hear is your own engine playing the shared project. While it is on, their changes keep arriving and the screen still updates, but the sound stays as it is — including what you play. Turning it off catches up instantly.',
        )}
      </>
    );
    const frozenWarn = audioFrozen && (
      <p className={say('warn')} data-kind="warn">
        {tr('Motor congelado: oyes el proyecto tal y como estaba al pulsar el botón.', 'Engine frozen: you hear the project as it was when you pressed the button.')}
        {frozenPending ? tr(' Hay cambios esperando a que lo descongeles.', ' There are changes waiting for you to unfreeze it.') : ''}
      </p>
    );

    const pinnedNotes = [...notes]
      .sort((a, b) => (a.beat ?? 0) - (b.beat ?? 0))
      .map((m) => (
        <li key={m.id} className="collab-note-item">
          <button className="collab-chip" onClick={() => goToBeat(m.beat ?? 0)} title={tr('Saltar ahí en la playlist', 'Jump there in the Playlist')}>
            {tr('compás', 'bar')} {beatToBar(m.beat ?? 0, beatsPerBar)}
          </button>
          <span className="collab-note-text">{m.text}</span>
          <IconButton size="sm" label={tr('Quitar la nota', 'Remove the note')} onClick={() => removeChat(m.id)} classic={{ className: 'collab-note-del', content: <IconClose className="glyph" size={12} /> }}>
            <IconClose size={12} />
          </IconButton>
        </li>
      ));
    const feed = (
      <div className={soft ? 'collab-feed' : 'collab-chat'} ref={feedRef} role="log" aria-label={tr('Chat de la sesión', 'Session chat')}>
        {chat.length === 0 ? (
          <p className={soft ? 'o-say' : 'collab-note'}>
            {tr(
              'Todavía no ha hablado nadie. Ancla un mensaje a un compás para dejar un recado justo donde hace falta.',
              'Nobody has said anything yet. Pin a message to a bar to leave a note right where it is needed.',
            )}
          </p>
        ) : (
          chat.map((m) => (
            <div key={m.id} className="collab-msg">
              <span className="collab-peer-dot" style={{ background: m.color }} />
              <span className="collab-msg-user">{m.user}</span>
              {m.beat !== undefined && (
                <button className="collab-chip" onClick={() => goToBeat(m.beat ?? 0)}>
                  {tr('compás', 'bar')} {beatToBar(m.beat, beatsPerBar)}
                </button>
              )}
              <span className="collab-msg-text">{m.text}</span>
              <span className="collab-msg-time">{formatTime(m.at)}</span>
            </div>
          ))
        )}
      </div>
    );
    const write = (
      <>
        <Field
          label={tr('Escribe a la sala…', 'Write to the room…')}
          className="collab-grow"
          classic="collab-input"
          placeholder={tr('Escribe a la sala…', 'Write to the room…')}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submitChat();
          }}
        />
        <Button look="tint" classic="collab-btn primary" onClick={submitChat} disabled={draft.trim() === ''}>
          {tr('Enviar', 'Send')}
        </Button>
      </>
    );
    const pin = (on: boolean) => {
      setPinned(on);
      if (on && barDraft === '') setBarDraft(String(beatToBar(useUiStore.getState().positionBeats, beatsPerBar)));
    };
    const barField = (
      <Field
        label={tr('Compás', 'Bar')}
        className="collab-short"
        classic="collab-input collab-bar-input"
        value={barDraft}
        placeholder="33"
        disabled={!pinned}
        inputMode="numeric"
        onChange={(e) => setBarDraft(e.target.value.replace(/[^0-9]/g, ''))}
      />
    );

    const doorNote = roomProtected
      ? tr('Con contraseña: para entrar hace falta el código Y la contraseña.', 'Password protected: joining takes the code AND the password.')
      : tr('Sin contraseña: entra quien llegue al servidor y sepa el código.', 'No password: anyone who reaches the server and knows the code can join.');
    const hashNote = tr(
      'La contraseña no viaja: se queda en tu equipo y solo sale una firma que cambia en cada conexión. El servidor guarda un hash con el que tampoco se puede entrar.',
      'The password never travels: it stays on your computer and only a signature that changes on every connection goes out. The server keeps a hash that cannot be used to get in either.',
    );
    const producerOnly = tr('La cerradura la cambia el productor de la sala.', 'Only the room’s producer can change the lock.');
    const lock = assignedRole === 'productor' && (
      <>
        <Field
          label={roomProtected ? tr('Cambiar la contraseña', 'Change the password') : tr('Poner una contraseña', 'Set a password')}
          className="collab-grow"
          classic="collab-input"
          type="password"
          value={newPassword}
          placeholder={roomProtected ? tr('Cambiar la contraseña', 'Change the password') : tr('Poner una contraseña', 'Set a password')}
          spellCheck={false}
          autoComplete="new-password"
          onChange={(e) => setNewPassword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && newPassword.trim() !== '') commitRoomPassword(newPassword);
          }}
        />
        <Button look="tint" classic="collab-btn primary" disabled={passwordBusy || newPassword.trim() === ''} onClick={() => commitRoomPassword(newPassword)}>
          {passwordBusy ? '…' : roomProtected ? tr('Cambiar', 'Change') : tr('Poner', 'Set')}
        </Button>
        {roomProtected && (
          <Button look="danger" classic="collab-btn danger" disabled={passwordBusy} onClick={() => commitRoomPassword('')}>
            {tr('Quitar', 'Remove')}
          </Button>
        )}
      </>
    );

    return (
      <Form
        above={soft ? everyone : undefined}
        end={leave}
        classic={{ panel: 'collab', foot: <>{everyone}<div>{leave}</div></> }}
      >
        <InviteBanner userName={userName} />
        <ListGroup
          title={tr('Sala de colaboración', 'Collaboration room')}
          classic={{ title: 'collab-heading' }}
          note={tr('Comparte este código para que otros se unan a la sala.', 'Share this code so others can join the room.')}
        >
          <div className={soft ? 'o-cell collab-code-row' : 'collab-code-wrap'}>
            {code}
            {copyButton}
          </div>
          {!soft && <p className="collab-note">{tr('Comparte este código para que otros se unan a la sala.', 'Share this code so others can join the room.')}</p>}
          <div className={soft ? 'o-cell' : 'collab-status'}>{connection}</div>
        </ListGroup>

        {denied && <p className={say('error')} data-kind="error" role="alert">{denied}</p>}

        {phase === 'online' && roomVersion < COMMANDS_VERSION && (
          <p className={say()} data-kind="warn">
            {peers.some((p) => p.outdated)
              ? tr('Hay alguien con una versión anterior de Orbit: lo que esa versión no conoce no se puede usar aquí.', 'Someone has an older version of Orbit: what that version doesn’t know can’t be used here.')
              : tr('El servidor de la sala es de una versión anterior de Orbit: lo que no conoce no se puede usar aquí.', 'The room’s server is an older version of Orbit: what it doesn’t know can’t be used here.')}
          </p>
        )}

        {phase === 'online' &&
          peers.length > 0 &&
          (soft ? <ListGroup title={tr('Personas', 'People')}>{people}</ListGroup> : <ul className="collab-peers">{people}</ul>)}

        {/* ── Streaming del master: oír lo que le suena a otro de verdad ── */}
        <ListGroup title={tr('Master de la sala', 'Room master')} classic={heading} note={broadcastNote} error={soft ? streamError : undefined}>
          {soft ? (
            <SwitchRow
              label={tr('Emitir mi master', 'Broadcast my master')}
              detail={tr('Los demás lo oyen con el botón «Oír» de tu fila', 'Others hear it with the “Listen” button on your row')}
              checked={broadcasting}
              onChange={broadcast}
            />
          ) : (
            <div>
              <button
                className={`collab-btn small${broadcasting ? ' primary' : ''}`}
                title={tr('Emite TU salida final a la sala; los demás pueden oírla con el botón Oír de tu fila', 'Broadcasts YOUR final output to the room; others can hear it with the Listen button on your row')}
                onClick={broadcast}
              >
                {broadcasting ? tr('Dejando oír mi master', 'Sharing my master') : tr('Emitir mi master', 'Broadcast my master')}
              </button>
              {stopButton}
            </div>
          )}
          {listeningTo !== null &&
            (soft ? (
              <div className="o-cell">
                <span className="o-cell__text" data-qa="stream-status">{streamStatus}</span>
                {stopButton}
              </div>
            ) : (
              <p className="collab-note" data-qa="stream-status">{streamStatus}</p>
            ))}
          {listeningTo !== null && listenVolume}
        </ListGroup>
        {!soft && streamError && <p className="collab-error">{streamError}</p>}

        {/* ── Lo que oyes TÚ (el otro no reproduce nada en tu máquina) ── */}
        <ListGroup title={tr('Lo que oyes tú', 'What you hear')} classic={heading} note={freezeNote}>
          {soft ? (
            <SwitchRow label={tr('Silenciar lo que toca el otro', 'Mute what the other person plays')} title={freezeTitle} checked={audioFrozen} onChange={toggleAudioFrozen} />
          ) : (
            <div>
              <button className={`collab-btn small${audioFrozen ? ' primary' : ''}`} onClick={toggleAudioFrozen} title={freezeTitle}>
                {audioFrozen ? tr('Volver a oír los cambios', 'Hear changes again') : tr('Silenciar lo que toca el otro', 'Mute what the other person plays')}
              </button>
            </div>
          )}
        </ListGroup>
        {frozenWarn}

        {missingSamples.length > 0 && (
          <p className={say('error')} data-kind="error">
            {missingSamples.length === 1
              ? tr('1 sonido de la sala todavía no está disponible aquí', '1 room sound is not available here yet')
              : tr(
                  `${missingSamples.length} sonidos de la sala todavía no están disponibles aquí`,
                  `${missingSamples.length} room sounds are not available here yet`,
                )}{' '}
            ({missingSamples.slice(0, 3).join(', ')}
            {missingSamples.length > 3 ? '…' : ''})
            {tr(
              ': esos canales suenan mudos hasta que llegue su contenido.',
              ': those channels stay silent until their content arrives.',
            )}
          </p>
        )}
        {assetWarning && <p className={say('error')} data-kind="error">{assetWarning}</p>}

        <NetworkSection userName={userName} roomCode={roomCode} inviteUrl={inviteUrl} />

        {/* ── Chat de sala ── */}
        <ListGroup title={tr('Chat de la sesión', 'Session chat')} classic={{ title: 'collab-heading' }}>
          {notes.length > 0 && (
            <div className={soft ? 'o-cell collab-pins' : 'collab-notes'}>
              <span className={say()}>{tr('Notas ancladas al timeline:', 'Notes pinned to the timeline:')}</span>
              <ul className="collab-notes-list">{pinnedNotes}</ul>
            </div>
          )}
          {feed}
          <div className={soft ? 'o-cell' : 'collab-row'}>{write}</div>
          {soft ? (
            <SwitchRow label={tr('Anclar al compás', 'Pin to bar')} checked={pinned} onChange={pin} before={pinned && barField} />
          ) : (
            <div className="collab-row">
              <label className="collab-check">
                <input type="checkbox" checked={pinned} onChange={(e) => pin(e.target.checked)} />
                {tr('Anclar al compás', 'Pin to bar')}
              </label>
              {barField}
            </div>
          )}
        </ListGroup>

        {soft ? (
          <More label={tr('Contraseña e invitaciones', 'Password and invites')}>
            <ListGroup title={tr('Puerta de la sala', 'Room door')} bare={!lock} note={<>{doorNote} {lock ? hashNote : producerOnly}</>}>
              {lock && <div className="o-cell">{lock}</div>}
            </ListGroup>
            {passwordNotice && <p className="o-say" data-kind="warn">{passwordNotice}</p>}
            <InvitesBlock canManage={assignedRole === 'productor'} roomProtected={roomProtected} />
          </More>
        ) : (
          <>
            <h3 className="collab-heading">{tr('Puerta de la sala', 'Room door')}</h3>
            <p className="collab-note">{doorNote}</p>
            {lock ? (
              <>
                <div className="collab-row">{lock}</div>
                <p className="collab-note">{hashNote}</p>
              </>
            ) : (
              <p className="collab-note">{producerOnly}</p>
            )}
            {passwordNotice && <p className="collab-warn">{passwordNotice}</p>}
            <InvitesBlock canManage={assignedRole === 'productor'} roomProtected={roomProtected} />
          </>
        )}
      </Form>
    );
  }

  // ── Fuera de sala ('off' | 'error'): formulario para crear o unirse ────────
  const nameField = (
    <Field
      label={tr('Tu nombre', 'Your name')}
      classic="collab-input"
      value={userName}
      placeholder={DEFAULT_USER_NAME}
      onChange={(e) => setUserName(e.target.value)}
      onBlur={persistFields}
    />
  );
  const rolePicker = (
    <PopupButton
      label={tr('Entras como', 'Join as')}
      classic="collab-input"
      value={role}
      disabled={assignedRole !== null && tr('Dentro de una sala el rol lo reparte el servidor', 'Inside a room, the server hands out roles')}
      title={tr('Rol con el que te presentas al entrar', 'Role you present yourself with when joining')}
      options={COLLAB_ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
      onChange={setCollabRole}
    />
  );
  const roleNote =
    assignedRole !== null
      ? tr(
          `${ROLE_DESCRIPTIONS[role]} Te lo ha asignado la sala: el primero que entra es el productor y reparte los demás.`,
          `${ROLE_DESCRIPTIONS[role]} The room assigned it to you: the first one in is the producer and hands out the rest.`,
        )
      : ROLE_DESCRIPTIONS[role];
  const serverField = (
    <Field
      label={tr('Servidor', 'Server')}
      classic="collab-input"
      value={serverUrl}
      placeholder={DEFAULT_SERVER_URL}
      spellCheck={false}
      onChange={(e) => setServerUrl(e.target.value)}
      onBlur={persistFields}
    />
  );
  const serverButton = (
    <Button classic={`collab-btn${server.running ? ' danger' : ''}`} onClick={() => void toggleServer()} disabled={serverBusy}>
      {serverBusy ? '…' : server.running ? tr('Detener servidor', 'Stop server') : tr('Iniciar servidor', 'Start server')}
    </Button>
  );
  const capacityTitle = tr(`Cuánta gente cabe en cada sala (${MIN_ROOM_CAPACITY}–${MAX_ROOM_CAPACITY})`, `How many people fit in each room (${MIN_ROOM_CAPACITY}–${MAX_ROOM_CAPACITY})`);
  const capacityField = (
    <Field
      label={tr('Caben', 'Capacity')}
      className="collab-short"
      classic="collab-input collab-bar-input"
      value={capacityDraft}
      inputMode="numeric"
      maxLength={2}
      onChange={(e) => setCapacityDraft(e.target.value.replace(/[^0-9]/g, ''))}
      onBlur={commitCapacity}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commitCapacity();
      }}
    />
  );
  const pickHost = (host: string) => {
    setServerHost(host);
    saveCollabSettings({ serverHost: host });
  };
  const hostPicker = (
    <PopupButton
      label={tr('Escucha en', 'Listens on')}
      classic="collab-input"
      value={serverHost}
      options={[
        { value: SERVER_HOST_LOCAL, label: tr('Solo esta máquina (localhost)', 'This machine only (localhost)') },
        ...interfaces.map((net) => ({ value: net.address, label: `${net.label} — ${net.address}` })),
        { value: SERVER_HOST_ALL, label: tr('Todas las redes', 'All networks') },
      ]}
      onChange={pickHost}
    />
  );
  const serverStatus = (
    <>
        <span className={say()}>
          {server.running ? (
            <>
              <span className="collab-dot online" />{' '}
              {tr(
                `En marcha en ${server.host}:${server.port} — caben ${server.roomCapacity ?? capacity} por sala`,
                `Running on ${server.host}:${server.port} — ${server.roomCapacity ?? capacity} per room`,
              )}
              {server.roomCapacity !== undefined && server.roomCapacity !== capacity
                ? tr(` (reinícialo para dejar entrar a ${capacity})`, ` (restart it to let ${capacity} in)`)
                : ''}
              {server.host !== undefined && server.host !== serverHost
                ? tr(` · reinícialo para escuchar en ${hostLabel(serverHost)}`, ` · restart it to listen on ${hostLabel(serverHost)}`)
                : ''}
            </>
          ) : server.error ? (
            tr(`No arrancó: ${server.error}`, `Did not start: ${server.error}`)
          ) : (
            tr(
              `Arráncalo aquí (o con npm run server) y escucha en ${DEFAULT_SERVER_URL}.`,
              `Start it here (or with npm run server) and it listens on ${DEFAULT_SERVER_URL}.`,
            )
          )}
        </span>
        {server.running && server.hostHonored === false && (
          <span className={say('warn')} data-kind="warn">
            {tr(
              `La dirección elegida (${hostLabel(serverHost)}) no está disponible ahora mismo — ¿el VPN apagado? Se quedó escuchando solo en esta máquina.`,
              `The chosen address (${hostLabel(serverHost)}) is not available right now — VPN off? It is listening on this machine only.`,
            )}
          </span>
        )}
        {server.running && server.openToNetwork && (
          <span className={say()}>
            {tr('Que se conecten a', 'Have them connect to')}{' '}
            <b>{`ws://${server.shareAddress ?? '<tu-ip>'}:${server.port}`}</b>
            {server.shareAddress && (
              <Button
                size="sm"
                classic="collab-btn small"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(shareUrl)
                    .then(() => {
                      setShareCopied(true);
                      window.setTimeout(() => setShareCopied(false), 1500);
                    })
                    .catch(() => {
                      // Sin portapapeles: la dirección queda a la vista.
                    });
                }}
              >
                {shareCopied ? tr('¡Copiado!', 'Copied!') : tr('Copiar', 'Copy')}
              </Button>
            )}
            {tr(
              '. Si la sala no lleva contraseña, entra quien llegue al puerto y sepa el código: ponle una al crearla.',
              '. If the room has no password, anyone who reaches the port and knows the code can join: set one when you create it.',
            )}
            {server.shareAddress !== undefined && serverUrl !== shareUrl && (
              <>
                {' '}
                {tr('Ojo: escuchando en una dirección concreta, ', 'Heads up: listening on a specific address, ')}
                <code>localhost</code>
                {tr(' ya no vale ni para ti.', ' no longer works even for you.')}{' '}
                <Button
                  size="sm"
                  classic="collab-btn small"
                  onClick={() => {
                    setServerUrl(shareUrl);
                    saveCollabSettings({ serverUrl: shareUrl });
                  }}
                >
                  {tr('Usarla aquí', 'Use it here')}
                </Button>
              </>
            )}
          </span>
        )}
    </>
  );
  const byHand = (
    <>
      {tr('El servidor local se arranca con ', 'The local server starts with ')}
      <code>npm run server</code>
      {tr(' y escucha en ', ' and listens on ')}
      {DEFAULT_SERVER_URL}.
    </>
  );
  const passwordField = (
    <Field
      label={tr('Contraseña', 'Password')}
      classic="collab-input"
      type="password"
      value={password}
      placeholder={tr('opcional', 'optional')}
      spellCheck={false}
      autoComplete="current-password"
      onChange={(e) => setPassword(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && joinCode.trim() !== '' && (!soft || way === 'join')) handleJoin(joinCode);
      }}
    />
  );
  const passwordNote = tr(
    'Al crear, cierra la sala con esa contraseña. Al unirte, es la que pide la sala. No se guarda en ningún ajuste: se escribe cada vez.',
    'When creating, it locks the room with that password. When joining, it is the one the room asks for. It is not saved in any setting: you type it every time.',
  );
  const codeField = (
    <Field
      label={tr('Código de la sala', 'Room code')}
      className="collab-codefield"
      classic="collab-input collab-code-input"
      value={joinCode}
      placeholder="K3P-9QF"
      maxLength={8}
      spellCheck={false}
      onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && joinCode.trim() !== '') handleJoin(joinCode);
      }}
    />
  );
  const joinNote = tr(
    'Al unirte a una sala ya creada, el proyecto de la sala sustituye al tuyo (se carga su snapshot y su historial de cambios). Si la sala está vacía, se publica tu proyecto como base.',
    'When you join an existing room, the room’s project replaces yours (its snapshot and change history are loaded). If the room is empty, your project is published as the base.',
  );
  const everyone = tr('Todos en la sala editan el MISMO proyecto en vivo.', 'Everyone in the room edits the SAME project live.');

  const retry = (
    <>
      <Field
        label={tr('Contraseña de la sala', 'Room password')}
        className="collab-grow"
        classic="collab-input"
        type="password"
        value={password}
        placeholder={tr('Contraseña de la sala', 'Room password')}
        spellCheck={false}
        autoComplete="current-password"
        autoFocus
        onChange={(e) => setPassword(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') handleRetryWithPassword();
        }}
      />
      <Button look="tint" classic="collab-btn primary" disabled={password.trim() === ''} onClick={handleRetryWithPassword}>
        {tr('Entrar', 'Join')}
      </Button>
    </>
  );
  // Qué ha fallado al entrar, y cómo se sigue.
  const trouble =
    passwordPrompt !== null && roomCode ? (
      <div className={soft ? 'collab-trouble' : 'collab-error-box'}>
        <p className={say('error')} data-kind="error" role="alert">
          {passwordPrompt === 'wrong'
            ? tr(`Esa no era la contraseña de ${formatRoomCode(roomCode)}.`, `That was not the password for ${formatRoomCode(roomCode)}.`)
            : tr(`La sala ${formatRoomCode(roomCode)} pide contraseña.`, `Room ${formatRoomCode(roomCode)} needs a password.`)}
        </p>
        <div className="collab-row">{retry}</div>
      </div>
    ) : (
      phase === 'error' &&
      error && (
        <div className={soft ? 'collab-trouble' : 'collab-error-box'}>
          <p className={say('error')} data-kind="error" role="alert">{error}</p>
          {roomCode && (
            <Button classic="collab-btn" onClick={() => handleJoin(roomCode)}>
              {tr(`Reintentar con ${formatRoomCode(roomCode)}`, `Retry with ${formatRoomCode(roomCode)}`)}
            </Button>
          )}
        </div>
      )
    );

  if (soft) {
    const local = serverHost === SERVER_HOST_LOCAL;
    return (
      <Form
        above={
          <>
            {trouble}
            <p className="o-say">{everyone}</p>
          </>
        }
        end={
          way === 'create' ? (
            <Button look="fill" size="lg" disabled={serverBusy} onClick={() => void handleCreate()}>
              {tr('Crear sala', 'Create room')}
            </Button>
          ) : (
            <Button look="fill" size="lg" onClick={() => handleJoin(joinCode)} disabled={joinCode.trim() === ''}>
              {tr('Unirme', 'Join')}
            </Button>
          )
        }
        classic={{ panel: 'collab' }}
      >
        <InviteBanner userName={userName} />
        <ListGroup bare note={way === 'join' ? joinNote : undefined}>
          <Choices
            label={tr('Crear o unirme', 'Create or join')}
            columns={2}
            value={way}
            options={[
              { value: 'create', label: tr('Crear una sala', 'Create a room'), detail: tr('Con este proyecto', 'With this project'), icon: <IconPlus size={20} /> },
              { value: 'join', label: tr('Unirme a una', 'Join one'), detail: tr('Con el código que te han dado', 'With the code you were given'), icon: <IconCollab size={20} /> },
            ]}
            onChange={setWay}
          />
        </ListGroup>
        <ListGroup note={roleNote}>
          {way === 'join' && <ListRow label={tr('Código de la sala', 'Room code')}>{codeField}</ListRow>}
          {way === 'join' && <ListRow label={tr('Contraseña', 'Password')}>{passwordField}</ListRow>}
          <ListRow label={tr('Tu nombre', 'Your name')}>{nameField}</ListRow>
          <ListRow label={tr('Entras como', 'Join as')}>{rolePicker}</ListRow>
        </ListGroup>

        <NetworkSection userName={userName} roomCode={roomCode} inviteUrl={inviteUrl} />

        <More label={tr('Más opciones', 'More options')}>
          {way === 'create' && (
            <ListGroup title={tr('La sala', 'The room')} note={passwordNote}>
              <ListRow label={tr('Contraseña', 'Password')}>{passwordField}</ListRow>
              {canHostServer && (
                <ListRow label={tr('Quién puede entrar', 'Who can join')}>
                  <Segmented
                    label={tr('Quién puede entrar', 'Who can join')}
                    value={local ? 'local' : 'net'}
                    options={[
                      { value: 'local', label: tr('Solo este PC', 'This PC only') },
                      { value: 'net', label: tr('Mi red', 'My network') },
                    ]}
                    onChange={(v) => pickHost(v === 'local' ? SERVER_HOST_LOCAL : (interfaces[0]?.address ?? SERVER_HOST_ALL))}
                  />
                </ListRow>
              )}
              {canHostServer && !local && <ListRow label={tr('Escucha en', 'Listens on')}>{hostPicker}</ListRow>}
              {canHostServer && (
                <ListRow label={tr('Personas como mucho', 'People at most')} detail={capacityTitle}>
                  {capacityField}
                </ListRow>
              )}
            </ListGroup>
          )}
          <ListGroup title={tr('Servidor', 'Server')} note={canHostServer ? serverStatus : byHand}>
            <ListRow label={tr('Dirección', 'Address')}>{serverField}</ListRow>
            {canHostServer && <ListRow label={tr('En este PC', 'On this PC')}>{serverButton}</ListRow>}
          </ListGroup>
        </More>
      </Form>
    );
  }

  return (
    <div className="collab">
      <InviteBanner userName={userName} />
      <h3 className="collab-heading">{tr('Colaboración en tiempo real', 'Real-time collaboration')}</h3>
      <p className="collab-warn">{everyone}</p>

      <div className="collab-row">
        <span className="collab-label">{tr('Tu nombre', 'Your name')}</span>
        {nameField}
      </div>
      <div className="collab-row">
        <span className="collab-label">{tr('Entras como', 'Join as')}</span>
        {rolePicker}
      </div>
      <p className="collab-note">{roleNote}</p>

      <div className="collab-row">
        <span className="collab-label">{tr('Servidor', 'Server')}</span>
        {serverField}
      </div>
      {canHostServer ? (
        <div className="collab-row collab-server-ctl">
          {serverButton}
          <label className="collab-check" title={capacityTitle}>
            {tr('Caben', 'Capacity')}
            {capacityField}
          </label>
          <label
            className="collab-check collab-host-pick"
            title={tr('En qué dirección escucha el servidor. Se aplica al arrancarlo.', 'Which address the server listens on. Applied when it starts.')}
          >
            {tr('Escucha en', 'Listens on')}
            {hostPicker}
          </label>
          {serverStatus}
        </div>
      ) : (
        <p className="collab-note">{byHand}</p>
      )}

      {trouble}

      <div className="collab-row">
        <span className="collab-label">{tr('Contraseña', 'Password')}</span>
        {passwordField}
      </div>
      <p className="collab-note">{passwordNote}</p>

      <div>
        <button className="collab-btn primary" onClick={() => void handleCreate()}>
          {tr('Crear sala', 'Create room')}
        </button>
      </div>

      <div className="collab-divider">{tr('o únete a una sala existente', 'or join an existing room')}</div>

      <div className="collab-row">
        {codeField}
        <button className="collab-btn" onClick={() => handleJoin(joinCode)} disabled={joinCode.trim() === ''}>
          {tr('Unirse', 'Join')}
        </button>
      </div>
      <p className="collab-note">{joinNote}</p>

      <NetworkSection userName={userName} roomCode={roomCode} inviteUrl={inviteUrl} />
    </div>
  );
}
