import { IconPlay, IconStop } from '../../../../packages/ui/src/icons';
import { RUTAS, type Idioma } from '../datos/rutas';
import { Anillo } from '../piezas/Anillo';
import { BotonDescarga } from '../piezas/BotonDescarga';
import { Componer } from '../piezas/Componer';
import { Descarga } from '../piezas/Descarga';
import { Llevar } from '../piezas/Llevar';
import { Ventana } from '../piezas/Ventana';
import { Voz } from '../piezas/Voz';
import { TEXTOS } from '../textos';
import { Documento } from './Documento';

export function Inicio({ idioma }: { idioma: Idioma }) {
  const t = TEXTOS[idioma];
  return (
    <Documento idioma={idioma} pagina="inicio" titulo={t.inicio.titulo} descripcion={t.inicio.descripcion}>
      <section className="beat" id="beat">
        <div className="beat-texto">
          <h1>
            {t.beat.titular1}
            <br />
            {t.beat.titular2}
          </h1>
          <p>{t.beat.texto}</p>
          <div className="botones">
            <BotonDescarga idioma={idioma} href={RUTAS.descargar[idioma]} />
            <button className="boton tintado" id="play" type="button">
              <span className="cara de-play"><IconPlay size={18} fill="currentColor" />{t.beat.play}</span>
              <span className="cara de-parar"><IconStop size={18} fill="currentColor" />{t.beat.para}</span>
            </button>
            {/* El mismo beat, grabado por el motor al construir (herramientas/grabacion.ts): sin JavaScript, o si este navegador no puede tocarlo. */}
            <audio className="grabado" controls preload="none" src="/beat.ogg" aria-label={t.beat.grabado} {...{ 'vite-ignore': '' }} />
          </div>
          <p className="aviso solo-voz" id="aviso" role="status" data-suena={t.beat.suena} data-parado={t.beat.parado} data-traido={t.beat.traido} data-sin-motor={t.beat.sinMotor} data-sin-red={t.beat.sinRed} />
        </div>
        <div className="beat-anillo">
          <Anillo idioma={idioma} />
          <p className="pista" id="pista" hidden>{t.beat.pista}</p>
        </div>
      </section>
      <section className="app" id="app" aria-labelledby="app-titular">
        <Ventana idioma={idioma} />
        <h2 id="app-titular">{t.app.titular}</h2>
        <p>{t.app.texto} <span className="app-desliza">{t.app.desliza}</span></p>
      </section>
      <Voz idioma={idioma} />
      <Componer idioma={idioma} />
      <Llevar idioma={idioma} />
      <Descarga idioma={idioma} />
    </Documento>
  );
}
