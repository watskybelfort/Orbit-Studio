/** Cuando la dirección no existe: el anillo de la portada, abierto y sin un golpe. Se puede llenar. */

import { RUTAS, type Idioma } from '../datos/rutas';
import { Anillo } from '../piezas/Anillo';
import { TEXTOS } from '../textos';
import { Documento } from './Documento';

export function Perdida({ idioma }: { idioma: Idioma }) {
  const { beat, perdida: t } = TEXTOS[idioma];
  return (
    <Documento idioma={idioma} pagina="perdida" titulo={t.titulo} descripcion={t.descripcion}>
      <section className="beat">
        <div className="beat-texto">
          <h1>
            {t.titular1}
            <br />
            {t.titular2}
          </h1>
          <p>{t.texto}</p>
          <div className="botones">
            <a className="boton" href={RUTAS.inicio[idioma]}>{t.volver}</a>
          </div>
          <p className="aviso solo-voz" id="aviso" role="status" data-suena={beat.suena} data-parado={beat.parado} data-sin-motor={beat.sinMotor} data-sin-red={beat.sinRed} />
        </div>
        <div className="beat-anillo">
          <Anillo idioma={idioma} vacio />
          <p className="pista" id="pista" hidden>{beat.pista}</p>
        </div>
      </section>
    </Documento>
  );
}
