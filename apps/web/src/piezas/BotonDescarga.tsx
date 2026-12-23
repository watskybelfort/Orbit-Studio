/**
 * «Descargar gratis». En un móvil el programa no se instala: en su sitio sale
 * uno que manda el enlace al PC, sin pedir correo (islas/enviar.ts).
 */

import type { Idioma } from '../datos/rutas';
import { TEXTOS } from '../textos';

export function BotonDescarga({ idioma, href }: { idioma: Idioma; href: string }) {
  const { beat, descarga } = TEXTOS[idioma];
  return (
    <>
      <a className="boton solo-cerca" href={href}>{descarga.boton}</a>
      <button className="boton solo-lejos enviar" type="button" data-copiado={beat.copiado}>{beat.enviar}</button>
    </>
  );
}
