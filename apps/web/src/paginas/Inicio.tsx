import type { Idioma } from '../datos/rutas';
import { DESCARGA } from '../datos/sitio';
import { TEXTOS } from '../textos';
import { Documento } from './Documento';

export function Inicio({ idioma }: { idioma: Idioma }) {
  const t = TEXTOS[idioma];
  return (
    <Documento idioma={idioma} titulo={t.inicio.titulo} descripcion={t.inicio.descripcion}>
      <main>
        <h1>
          {t.beat.titular1} {t.beat.titular2}
        </h1>
        <p>{t.beat.texto}</p>
        <a href={DESCARGA}>{t.beat.descargar}</a>
        <button id="play" type="button" data-play={t.beat.play} data-para={t.beat.para}>
          {t.beat.play}
        </button>
      </main>
    </Documento>
  );
}
