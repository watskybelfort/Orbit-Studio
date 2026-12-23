/** El pie: de quién es el código, el tema y las marcas de otros. */

import { Emblema } from '../../../../packages/ui/src/marca';
import type { Idioma, Pagina } from '../datos/rutas';
import { REPOSITORIO } from '../datos/sitio';
import { TEXTOS } from '../textos';

export function Pie({ idioma }: { idioma: Idioma; pagina: Pagina }) {
  const t = TEXTOS[idioma].pie;
  return (
    <footer className="pie">
      <Emblema size={36} />
      <p>
        <a href={`${REPOSITORIO}/blob/main/LICENSE`}>{t.licencia}</a>
        <br />
        {t.marcas}
      </p>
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
