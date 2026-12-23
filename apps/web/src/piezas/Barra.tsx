/**
 * La barra: la marca, el transporte y a dónde se puede ir. Siempre a la vista,
 * porque en ella está el botón de parar en cuanto algo suena.
 */

import { IconMic, IconStop } from '../../../../packages/ui/src/icons';
import { Emblema, Nombre } from '../../../../packages/ui/src/marca';
import { BEAT } from '../datos/beat';
import { enOtroIdioma, RUTAS, SECCIONES, type Idioma, type Pagina } from '../datos/rutas';
import { REPOSITORIO } from '../datos/sitio';
import { TEXTOS } from '../textos';

/** Sale en cuanto algo suena y no se va hasta que se para (islas/transporte.ts). El anillo da una vuelta por compás. */
function Transporte({ idioma, pagina }: { idioma: Idioma; pagina: Pagina }) {
  const t = TEXTOS[idioma].beat;
  return (
    <div className="transporte" id="transporte" hidden>
      <button type="button" aria-label={t.para}>
        <svg viewBox="0 0 36 36" fill="none" aria-hidden="true" focusable="false">
          <circle cx="18" cy="18" r="13" />
          <path className="giro" d="M18 5a13 13 0 0 1 13 13" strokeLinecap="round" />
        </svg>
        <IconStop size={16} fill="currentColor" />
      </button>
      <span data-sin-nombre={pagina === 'perdida' ? '' : undefined}>{pagina === 'perdida' ? '' : `${BEAT.nombre} · `}{BEAT.tempo} BPM</span>
      <input type="range" min="0" max="1" step="0.01" defaultValue="0.5" aria-label={t.volumen} />
    </div>
  );
}

/** Mientras el micro está abierto se ve desde cualquier punto de la página, y aquí se apaga (islas/voz.ts). */
function Testigo({ idioma }: { idioma: Idioma }) {
  const t = TEXTOS[idioma].voz;
  return (
    <button className="testigo" id="micro-abierto" type="button" aria-label={t.apagar} hidden>
      <IconMic size={18} />
      <span>{t.abierto}</span>
    </button>
  );
}

function Enlaces({ idioma, pagina }: { idioma: Idioma; pagina: Pagina }) {
  const t = TEXTOS[idioma];
  // En la portada basta con el ancla; desde otra página, primero hay que volver.
  const portada = pagina === 'inicio' ? '' : RUTAS.inicio[idioma];
  return (
    <>
      {SECCIONES.map((s) => <a key={s} href={`${portada}#${s}`}>{t[s].enlace}</a>)}
      <a href={REPOSITORIO}>{t.comun.codigo}</a>
      <OtroIdioma idioma={idioma} pagina={pagina} />
    </>
  );
}

/** Destaca si el navegador está en ese idioma (public/tema.js). En el móvil, solo entonces sale del menú a la barra. */
function OtroIdioma({ idioma, pagina }: { idioma: Idioma; pagina: Pagina }) {
  const otro = enOtroIdioma(pagina, idioma);
  return <a className="otro-idioma" href={otro.ruta} lang={otro.idioma} hrefLang={otro.idioma}>{TEXTOS[idioma].comun.otroIdioma}</a>;
}

export function Barra({ idioma, pagina }: { idioma: Idioma; pagina: Pagina }) {
  const t = TEXTOS[idioma];
  return (
    <header className="barra">
      <div className="barra-fila">
        <a className="marca" href={RUTAS.inicio[idioma]} aria-label={t.comun.inicio}>
          <Emblema size={28} />
          <Nombre size={15} />
        </a>
        <Transporte idioma={idioma} pagina={pagina} />
        {pagina === 'inicio' && <Testigo idioma={idioma} />}
        <nav className="barra-enlaces">
          <Enlaces idioma={idioma} pagina={pagina} />
        </nav>
        <OtroIdioma idioma={idioma} pagina={pagina} />
        <button className="barra-menu" type="button" popoverTarget="menu">{t.comun.menu}</button>
        <nav className="menu" id="menu" popover="auto">
          <Enlaces idioma={idioma} pagina={pagina} />
        </nav>
      </div>
    </header>
  );
}
