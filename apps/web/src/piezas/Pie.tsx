/** El pie: de quién es el código, el tema y las marcas de otros. */

import { Emblema } from '../../../../packages/ui/src/marca';
import { enOtroIdioma, RUTAS, type Idioma, type Pagina } from '../datos/rutas';
import { REPOSITORIO } from '../datos/sitio';
import { TEXTOS } from '../textos';

export function Pie({ idioma, pagina }: { idioma: Idioma; pagina: Pagina }) {
  const { comun, pie: t, privacidad } = TEXTOS[idioma];
  const otro = enOtroIdioma(pagina, idioma);
  return (
    <footer className="pie">
      <Emblema size={36} />
      <div className="pie-texto">
        <p className="pie-enlaces">
          <a href={`${REPOSITORIO}/blob/main/LICENSE`}>{t.licencia}</a>
          <a href={RUTAS.privacidad[idioma]}>{privacidad.enlace}</a>
          <a href={otro.ruta} lang={otro.idioma} hrefLang={otro.idioma}>{comun.otroIdioma}</a>
        </p>
        <p>{t.marcas}</p>
      </div>
      {/* Sin JavaScript manda el tema del sistema y no hay nada que elegir: lo enseña islas/tema.ts. */}
      <fieldset className="segmentado" id="tema" hidden>
        <legend className="solo-voz">{t.tema}</legend>
        {(['', 'light', 'dark'] as const).map((v, i) => (
          <label key={v}>
            <input type="radio" name="tema" value={v} />
            <span>{Object.values(t.temas)[i]}</span>
          </label>
        ))}
      </fieldset>
    </footer>
  );
}
