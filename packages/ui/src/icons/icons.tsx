/**
 * Iconos de Orbit Studio — set propio dibujado a mano (nada copiado de librerías).
 *
 * Lenguaje visual («estilo Mac», acorde a tokens.css / shell.css):
 *   - Retícula 24×24 con área viva 3.5…20.5 (los engranajes/aspas pueden
 *     asomar hasta 3.2/20.8 para compensar su peso óptico).
 *   - Línea fina: strokeWidth 1.6, extremos y uniones redondeados.
 *   - Monocromo: TODO sale de currentColor (el CSS decide --text-dim /
 *     --text / --accent). Sin fills salvo puntos pequeños (breakpoints,
 *     pines MIDI), que también usan currentColor.
 *   - Radios pequeños (1.2–2) en rects, coherentes con --radius de la UI.
 *   - Tamaño por defecto 16 px: encaja en .tbtn (26 px alto) y .menu-item.
 */

import type { SVGProps } from 'react';

export interface IconProps extends SVGProps<SVGSVGElement> {
  /** Lado del icono en px (el svg es cuadrado). Por defecto 16. */
  size?: number;
}

/** Base común: svg 24×24, trazo currentColor 1.6, todo redondeado. */
export function Icon({ size = 16, children, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

/* ── Transporte ──────────────────────────────────────────────────────────── */

/** Triángulo de reproducción. */
export function IconPlay(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M8 5.2 L18.6 12 L8 18.8 Z" />
    </Icon>
  );
}

/** Cuadrado de stop (algo menor que Maximize para no confundirse). */
export function IconStop(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="7" y="7" width="10" height="10" rx="2" />
    </Icon>
  );
}

/** Dos barras de pausa. */
export function IconPause(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="7.5" y="6.5" width="3.2" height="11" rx="1.2" />
      <rect x="13.3" y="6.5" width="3.2" height="11" rx="1.2" />
    </Icon>
  );
}

/** Patrón: bloque de 4 steps (2×2) como en un secuenciador. */
export function IconPattern(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="5" y="5" width="6" height="6" rx="1.5" />
      <rect x="13" y="5" width="6" height="6" rx="1.5" />
      <rect x="5" y="13" width="6" height="6" rx="1.5" />
      <rect x="13" y="13" width="6" height="6" rx="1.5" />
    </Icon>
  );
}

/** Metrónomo: cuerpo trapezoidal con péndulo (misma idea que el de 12px). */
export function IconMetronome(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M9.4 4.5 H14.6 L18.3 19.5 H5.7 Z" />
      <path d="M12 15.5 L15 6.5" />
    </Icon>
  );
}

/* ── Ventanas / editores ─────────────────────────────────────────────────── */

/** Channel Rack: filas de canal (botón redondo + pista). */
export function IconChannelRack(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="5.7" cy="6.5" r="1.7" />
      <path d="M10.2 6.5 H20" />
      <circle cx="5.7" cy="12" r="1.7" />
      <path d="M10.2 12 H20" />
      <circle cx="5.7" cy="17.5" r="1.7" />
      <path d="M10.2 17.5 H20" />
    </Icon>
  );
}

/** Piano Roll: teclado con teclas negras insinuadas. */
export function IconPianoRoll(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
      <path d="M8 5.5 V12.5" />
      <path d="M12 5.5 V12.5" />
      <path d="M16 5.5 V12.5" />
    </Icon>
  );
}

/** Playlist: clips (bloques) colocados en pistas. */
export function IconPlaylist(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="4.5" width="9.5" height="4.6" rx="1.3" />
      <rect x="9.5" y="9.7" width="11" height="4.6" rx="1.3" />
      <rect x="3.5" y="14.9" width="7.5" height="4.6" rx="1.3" />
    </Icon>
  );
}

/** Mixer: tres faders verticales con el thumb a distinta altura. */
export function IconMixer(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 4.5 V19.5" />
      <path d="M3.8 14 H8.2" />
      <path d="M12 4.5 V19.5" />
      <path d="M9.8 8 H14.2" />
      <path d="M18 4.5 V19.5" />
      <path d="M15.8 16 H20.2" />
    </Icon>
  );
}

/** Vista Live: rejilla 2×2 de pads con uno «sonando» (triángulo de play). */
export function IconLive(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="5" y="5" width="6" height="6" rx="1.5" />
      <rect x="13" y="5" width="6" height="6" rx="1.5" />
      <rect x="5" y="13" width="6" height="6" rx="1.5" />
      <path d="M13.6 13.2 L19.2 16 L13.6 18.8 Z" />
    </Icon>
  );
}

/** Navegador: el panel de la izquierda, con sus filas. */
export function IconBrowser(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M10 4.5 V19.5" />
      <path d="M6 8.6 H7.5 M6 12 H7.5 M6 15.4 H7.5" />
    </Icon>
  );
}

/** Claude: chispa/asterisco de seis brazos. */
export function IconClaude(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 4.5 V19.5" />
      <path d="M5.5 8.25 L18.5 15.75" />
      <path d="M18.5 8.25 L5.5 15.75" />
    </Icon>
  );
}

/** Ajustes: engranaje fino (cuerpo + eje + 8 dientes radiales). */
export function IconSettings(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="6" />
      <circle cx="12" cy="12" r="2.4" />
      <path d="M18 12 H20.8" />
      <path d="M16.24 16.24 L18.22 18.22" />
      <path d="M12 18 V20.8" />
      <path d="M7.76 16.24 L5.78 18.22" />
      <path d="M6 12 H3.2" />
      <path d="M7.76 7.76 L5.78 5.78" />
      <path d="M12 6 V3.2" />
      <path d="M16.24 7.76 L18.22 5.78" />
    </Icon>
  );
}

/** Exportar: flecha bajando a una bandeja. */
export function IconExport(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 4.5 V14" />
      <path d="M8.5 10.5 L12 14 L15.5 10.5" />
      <path d="M4.5 14.5 V17.8 A1.7 1.7 0 0 0 6.2 19.5 H17.8 A1.7 1.7 0 0 0 19.5 17.8 V14.5" />
    </Icon>
  );
}

/** Colaboración: dos personas (la segunda asoma detrás). */
export function IconCollab(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="9" cy="7.8" r="2.9" />
      <path d="M3.5 19.5 V18.4 A4.4 4.4 0 0 1 7.9 14 H10.1 A4.4 4.4 0 0 1 14.5 18.4 V19.5" />
      <path d="M15.9 5 A2.9 2.9 0 0 1 15.9 10.8" />
      <path d="M20.5 19.5 V18.4 A4.4 4.4 0 0 0 17.2 14.14" />
    </Icon>
  );
}

/* ── Iconos de pista de playlist ─────────────────────────────────────────── */

/** Un icono por familia de sonido, para reconocer la pista de un vistazo. */
export function IconTrack({ kind, ...props }: IconProps & { kind: string }) {
  switch (kind) {
    case 'drums': // bombo de frente con su pedal
      return (
        <Icon {...props}>
          <circle cx="12" cy="13" r="7.5" />
          <circle cx="12" cy="13" r="2.6" />
          <path d="M4.5 20.5 L7 17.5 M19.5 20.5 L17 17.5" />
        </Icon>
      );
    case 'bass': // clave de fa simplificada
      return (
        <Icon {...props}>
          <path d="M6 6.5 C11 6.5 15.5 9 15.5 13.5 C15.5 17 12.5 19 9.5 19" />
          <circle cx="6" cy="6.8" r="1.6" fill="currentColor" stroke="none" />
          <circle cx="19" cy="9" r="1" fill="currentColor" stroke="none" />
          <circle cx="19" cy="12.5" r="1" fill="currentColor" stroke="none" />
        </Icon>
      );
    case 'keys': // teclas
      return (
        <Icon {...props}>
          <rect x="3.5" y="6.5" width="17" height="11" rx="1.5" />
          <path d="M8 6.5 V17.5 M12 6.5 V17.5 M16 6.5 V17.5" />
        </Icon>
      );
    case 'guitar': // pala y cuerdas
      return (
        <Icon {...props}>
          <path d="M14 4.5 L19.5 10 L10 19.5 C8 21.5 3.5 20 4.5 16.5 L14 4.5 Z" />
          <path d="M11.5 8 L16 12.5" />
        </Icon>
      );
    case 'synth': // onda de sierra
      return (
        <Icon {...props}>
          <path d="M3 17 L9 7 L9 17 L15 7 L15 17 L21 7" />
        </Icon>
      );
    case 'vocal': // micro
      return (
        <Icon {...props}>
          <rect x="9.5" y="3.5" width="5" height="10" rx="2.5" />
          <path d="M6 11.5 A6 6 0 0 0 18 11.5" />
          <path d="M12 17.5 V20.5" />
        </Icon>
      );
    case 'audio': // forma de onda
      return (
        <Icon {...props}>
          <path d="M4 12 V12 M7 8 V16 M10 5 V19 M13 9 V15 M16 6.5 V17.5 M19 10 V14" />
        </Icon>
      );
    default: // fx: destello
      return (
        <Icon {...props}>
          <path d="M12 3.5 L13.9 9.6 L20 11.5 L13.9 13.4 L12 19.5 L10.1 13.4 L4 11.5 L10.1 9.6 Z" />
        </Icon>
      );
  }
}

/** LFO: un ciclo de seno entero (modulación que no para). */
export function IconLfo(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3 12 C4.6 12 4.6 6 7 6 C9.4 6 9.4 18 12 18 C14.6 18 14.6 6 17 6 C19.4 6 19.4 12 21 12" />
    </Icon>
  );
}

/** Automatización: curva con breakpoints (puntos rellenos). */
export function IconAutomation(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.5 17.5 C9.5 17.5 8.5 6.5 13 6.5 H19.5" />
      <circle cx="4.5" cy="17.5" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="13" cy="6.5" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="19.5" cy="6.5" r="1.5" fill="currentColor" stroke="none" />
    </Icon>
  );
}

/* ── Archivo ─────────────────────────────────────────────────────────────── */

/** Guardar: disquete minimal (esquina recortada, persiana y bolsillo). */
export function IconSave(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M15.3 4.5 H6.2 A1.7 1.7 0 0 0 4.5 6.2 V17.8 A1.7 1.7 0 0 0 6.2 19.5 H17.8 A1.7 1.7 0 0 0 19.5 17.8 V8.7 Z" />
      <path d="M8.7 4.5 V8.2 H14 V4.5" />
      <path d="M8 19.5 V14.2 H16 V19.5" />
    </Icon>
  );
}

/** Abrir: carpeta abierta (frente inclinado sobre el fondo). */
export function IconOpen(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3.5 17.4 V6.7 A1.7 1.7 0 0 1 5.2 5 H8.9 L11.2 7.8 H17.3 A1.7 1.7 0 0 1 19 9.5 V11" />
      <path d="M3.5 17.4 L6.1 11 H20.5 L17.9 17.4 Z" />
    </Icon>
  );
}

/** Nuevo: hoja con esquina doblada y un +. */
export function IconNew(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M13.2 4.5 H7 A1.7 1.7 0 0 0 5.3 6.2 V17.8 A1.7 1.7 0 0 0 7 19.5 H17 A1.7 1.7 0 0 0 18.7 17.8 V10 Z" />
      <path d="M13.2 4.5 V10 H18.7" />
      <path d="M12 12.2 V17" />
      <path d="M9.6 14.6 H14.4" />
    </Icon>
  );
}

/* ── Controles de ventana ────────────────────────────────────────────────── */

/** Cerrar: aspa. */
export function IconClose(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M7.2 7.2 L16.8 16.8" />
      <path d="M16.8 7.2 L7.2 16.8" />
    </Icon>
  );
}

/* ── Varios ──────────────────────────────────────────────────────────────── */

/** Forma de onda: barras simétricas alrededor del eje. */
export function IconWave(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.5 9.5 V14.5" />
      <path d="M8 6.5 V17.5" />
      <path d="M11.5 4.5 V19.5" />
      <path d="M15 8 V16" />
      <path d="M18.5 10 V14" />
    </Icon>
  );
}

/** Enrutado: dos nodos que entran en uno, con sus cables. */
export function IconGraph(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3" y="4" width="6" height="4.5" rx="1.5" />
      <rect x="3" y="15.5" width="6" height="4.5" rx="1.5" />
      <rect x="15" y="9.75" width="6" height="4.5" rx="1.5" />
      <path d="M9 6.25 C12 6.25, 12 12, 15 12" />
      <path d="M9 17.75 C12 17.75, 12 12, 15 12" />
    </Icon>
  );
}

/** MIDI: conector DIN de 5 pines simplificado (aro, pines y muesca). */
export function IconMidi(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="8" />
      <circle cx="7.7" cy="12" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="8.95" cy="8.95" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="7.7" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="15.05" cy="8.95" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="16.3" cy="12" r="1.1" fill="currentColor" stroke="none" />
      <path d="M10.7 18.6 H13.3" />
    </Icon>
  );
}

/**
 * Oír la entrada (monitor): auriculares. Antes el monitor llevaba el mismo
 * micro que el botón Voz y no se distinguían; grabar es el ●, escuchar esto.
 */
export function IconHeadphones(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.5 15.5 V12 A7.5 7.5 0 0 1 19.5 12 V15.5" />
      <rect x="3.8" y="14" width="4" height="6" rx="1.6" />
      <rect x="16.2" y="14" width="4" height="6" rx="1.6" />
    </Icon>
  );
}

/** Micrófono: cápsula con su horquilla y su pie. */
export function IconMic(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="9.5" y="3.5" width="5" height="10" rx="2.5" />
      <path d="M6.5 11.5 A5.5 5.5 0 0 0 17.5 11.5" />
      <path d="M12 17 V20.5" />
    </Icon>
  );
}

/* ── Interfaz ────────────────────────────────────────────────────────────── */

/** Lupa de búsqueda: círculo y mango, el gesto universal de buscar. */
export function IconSearch(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="10.8" cy="10.8" r="6.3" />
      <path d="M15.4 15.4 L20 20" />
    </Icon>
  );
}

/** Ayuda: interrogación dentro de un círculo, como el botón nativo. */
export function IconHelp(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.6 9.3 A2.6 2.6 0 1 1 12.7 12 C12.2 12.3 12 12.7 12 13.3 V13.8" />
      <path d="M12 17.1 V17.2" />
    </Icon>
  );
}

/** Más: cruz de 10 px, trazo fino (crear/añadir). */
export function IconPlus(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 6.5 V17.5" />
      <path d="M6.5 12 H17.5" />
    </Icon>
  );
}

/** Flecha de fila: hay algo detrás (se gira al desplegarlo). */
export function IconChevron(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M9.5 6.5 L15 12 L9.5 17.5" />
    </Icon>
  );
}

/** Tres puntos: más acciones de esto. */
export function IconMore(props: IconProps) {
  return (
    <Icon {...props} fill="currentColor" stroke="none">
      <circle cx="6" cy="12" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="18" cy="12" r="1.6" />
    </Icon>
  );
}

/** Lápiz: renombrar/editar un nombre. */
export function IconPencil(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M15.8 4.9 L19.1 8.2 L9.2 18.1 L5.2 18.9 L6 14.9 Z" />
      <path d="M14.1 6.6 L17.4 9.9" />
    </Icon>
  );
}

/** Modo enfoque: cuatro esquinas alrededor del trabajo. */
export function IconFocus(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.5 9 V6.2 A1.7 1.7 0 0 1 6.2 4.5 H9 M15 4.5 H17.8 A1.7 1.7 0 0 1 19.5 6.2 V9 M19.5 15 V17.8 A1.7 1.7 0 0 1 17.8 19.5 H15 M9 19.5 H6.2 A1.7 1.7 0 0 1 4.5 17.8 V15" />
      <rect x="9" y="9" width="6" height="6" rx="1.5" />
    </Icon>
  );
}

/** Organizar: el escritorio repartido en tres. */
export function IconLayout(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M3.5 12.4 H20.5 M12.8 4.5 V12.4" />
    </Icon>
  );
}

/** Desplegar: hay más debajo. */
export function IconDown(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M7 10 L12 15 L17 10" />
    </Icon>
  );
}

/** Componer: una varita con su destello. */
export function IconCompose(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.5 19.5 L14.2 9.8" />
      <path d="M16.6 3.6 L17.6 6.4 L20.4 7.4 L17.6 8.4 L16.6 11.2 L15.6 8.4 L12.8 7.4 L15.6 6.4 Z" />
      <path d="M8 4.8 V7.6 M6.6 6.2 H9.4 M18.6 14.6 V17.4 M17.2 16 H20" />
    </Icon>
  );
}

/** Sintetizador: tres perillas sobre sus teclas. */
export function IconSynth(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="M3.5 11.5 H20.5 M9.2 11.5 V19 M14.8 11.5 V19" />
      <path d="M7.4 8.3 H7.5 M12 8.3 H12.1 M16.6 8.3 H16.7" strokeWidth={2.4} />
    </Icon>
  );
}

/** Prisma: entra un rayo y salen tres. */
export function IconPrism(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 5 L18.4 17.5 H5.6 Z" />
      <path d="M2.8 13.6 L9.2 11.6 M15.2 10.6 L21.2 9.4 M16.4 13 L21.2 13.2" />
    </Icon>
  );
}

/** Editor de canal: su pastilla con dos mandos. */
export function IconChannel(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3.5 8 H8.6 M13.4 8 H20.5 M3.5 16 H11.6 M16.4 16 H20.5" />
      <circle cx="11" cy="8" r="2.4" />
      <circle cx="14" cy="16" r="2.4" />
    </Icon>
  );
}

/** Editor de audio: una onda entre dos cortes. */
export function IconTrim(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6.5 4.5 H4.5 V19.5 H6.5 M17.5 4.5 H19.5 V19.5 H17.5" />
      <path d="M8.6 10.5 V13.5 M12 7.5 V16.5 M15.4 9.5 V14.5" />
    </Icon>
  );
}

/** Apuntador: la letra, con la línea que toca marcada. */
export function IconLyrics(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M7.5 6 H16.5 M9 18 H15" />
      <rect x="3.5" y="9.3" width="17" height="5.4" rx="2" />
      <path d="M7 12 H14" />
    </Icon>
  );
}

/** Separar stems: una pista que se abre en tres. */
export function IconSplit(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3.5 12 H20.5" />
      <path d="M8 12 C11 12 11 6 14.5 6 H20.5 M8 12 C11 12 11 18 14.5 18 H20.5" />
    </Icon>
  );
}

/** Analizador: el espectro, con su suelo. */
export function IconSpectrum(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3.5 19.5 H20.5" />
      <path d="M3.5 15 C6 15 6 6 9 6 C11.6 6 11.4 12.4 14 12.4 C16.4 12.4 17 15.4 20.5 15.6" />
    </Icon>
  );
}

/** Historial: el reloj que vuelve. */
export function IconHistory(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.6 9.6 A8 8 0 1 1 4 12.6" />
      <path d="M4.2 5.2 V9.8 H8.8" />
      <path d="M12 7.8 V12.4 L15.2 14.2" />
    </Icon>
  );
}

/** Info del proyecto: una ficha. */
export function IconCard(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="4.5" y="3.5" width="15" height="17" rx="2" />
      <path d="M8 8.2 H13 M8 12 H16 M8 15.8 H16" />
    </Icon>
  );
}

/* ── Avisos y acciones ───────────────────────────────────────────────────── */

/** Hecho. */
export function IconCheck(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5.5 12.6 L10 17 L18.5 7.4" />
    </Icon>
  );
}

/** Información: una «i» en su círculo. */
export function IconInfo(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="8.2" />
      <path d="M12 11.2 V16" />
      <circle cx="12" cy="8.2" r="1" fill="currentColor" stroke="none" />
    </Icon>
  );
}

/** Atención: triángulo con su admiración. */
export function IconWarning(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M10.6 5.3 L3.9 17.2 A1.6 1.6 0 0 0 5.3 19.6 H18.7 A1.6 1.6 0 0 0 20.1 17.2 L13.4 5.3 A1.6 1.6 0 0 0 10.6 5.3 Z" />
      <path d="M12 10 V13.6" />
      <circle cx="12" cy="16.4" r="1" fill="currentColor" stroke="none" />
    </Icon>
  );
}

/** Borrar: papelera. */
export function IconTrash(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.8 7.4 H19.2" />
      <path d="M9.4 7.4 V5.9 A1.4 1.4 0 0 1 10.8 4.5 H13.2 A1.4 1.4 0 0 1 14.6 5.9 V7.4" />
      <path d="M6.7 7.4 L7.6 17.9 A1.7 1.7 0 0 0 9.3 19.5 H14.7 A1.7 1.7 0 0 0 16.4 17.9 L17.3 7.4" />
    </Icon>
  );
}

/* ── Secciones de Ajustes ────────────────────────────────────────────────── */

/** Apariencia: sol. */
export function IconSun(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="3.8" />
      <path d="M12 3.6 V5.6 M12 18.4 V20.4 M3.6 12 H5.6 M18.4 12 H20.4 M6.1 6.1 L7.5 7.5 M16.5 16.5 L17.9 17.9 M17.9 6.1 L16.5 7.5 M7.5 16.5 L6.1 17.9" />
    </Icon>
  );
}

/** Espacio de trabajo: una ventana con su barra. */
export function IconWindow(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="M3.5 9.4 H20.5" />
      <circle cx="6.4" cy="7.2" r="0.8" fill="currentColor" stroke="none" />
    </Icon>
  );
}

/** Plugins: un enchufe. */
export function IconPlug(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M9 4 V8.4 M15 4 V8.4" />
      <path d="M6.5 8.4 H17.5 V11.4 A5.5 5.5 0 0 1 6.5 11.4 Z" />
      <path d="M12 16.9 V20.4" />
    </Icon>
  );
}

/** Inteligencia artificial: un destello. */
export function IconSpark(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3.8 C12.6 9.2 14.8 11.4 20.2 12 C14.8 12.6 12.6 14.8 12 20.2 C11.4 14.8 9.2 12.6 3.8 12 C9.2 11.4 11.4 9.2 12 3.8 Z" />
    </Icon>
  );
}

/** Actualizar: una vuelta con su punta. */
export function IconRefresh(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M19 12 A7 7 0 1 1 16.6 6.7" />
      <path d="M17.2 3.7 V7.2 H13.7" />
    </Icon>
  );
}

/** Dar la vuelta: dos flechas, una a cada lado. */
export function IconSwap(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 8.5 H19.5 M16 5 L19.5 8.5 L16 12" />
      <path d="M20 15.5 H4.5 M8 12 L4.5 15.5 L8 19" />
    </Icon>
  );
}

/** Menos: quitar o alejar. */
export function IconMinus(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 12 H19" />
    </Icon>
  );
}

/** Tres líneas: todos los menús en uno. */
export function IconMenu(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.5 7 H19.5 M4.5 12 H19.5 M4.5 17 H19.5" />
    </Icon>
  );
}

/** Una línea de la que sale otra: una rama del historial. */
export function IconBranch(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="7" cy="5.8" r="2" />
      <circle cx="7" cy="18.2" r="2" />
      <circle cx="17" cy="8.6" r="2" />
      <path d="M7 7.8 V16.2 M17 10.6 C17 14 7 12.4 7 16" />
    </Icon>
  );
}
