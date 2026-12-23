"""Recorta las dos letras de la web a lo que la web escribe.

    python apps/web/herramientas/letra.py InterVariable.woff2 "MonaSans[wdth,wght].ttf"

Se ejecuta a mano, solo si cambia la letra o hace falta un carácter nuevo: los
recortes van en el repo. Necesita `pip install fonttools brotli`. Los originales:

    Inter 4.1       github.com/rsms/inter        (web/InterVariable.woff2 del release)
    Mona Sans 2.0   github.com/github/mona-sans  (googlefonts/variable/)

Las dos son OFL 1.1, y sus licencias se publican con la web (public/letra/). «Mona
Sans» es un nombre reservado: esa licencia no deja que una versión modificada lo
lleve, y un recorte lo es. Por eso la de titulares se llama aquí «Orbit Titulares».
"""

import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ESTILO = Path(__file__).resolve().parent.parent / 'src' / 'estilo'
CARACTERES = set(range(0x20, 0x7F)) | {
    ord(c) for c in (ESTILO / 'letra-caracteres.txt').read_text('utf-8').strip()
}


def recorta(origen, ejes, destino, nombre=None):
    letra = TTFont(origen)
    letra.flavor = None
    opciones = subset.Options()
    opciones.layout_features = ['kern', 'ccmp', 'mark', 'tnum']
    opciones.hinting = False
    opciones.name_IDs = ['*']
    recorte = subset.Subsetter(opciones)
    recorte.populate(unicodes=CARACTERES)
    recorte.subset(letra)
    letra = instancer.instantiateVariableFont(letra, ejes)
    if nombre:
        for registro in list(letra['name'].names):
            # Se quedan el copyright (0), la marca (7) y la licencia (13 y 14).
            if registro.nameID not in (0, 7, 13, 14):
                letra['name'].removeNames(nameID=registro.nameID)
        for id_, texto in ((1, nombre), (2, 'Regular'), (4, nombre), (6, nombre.replace(' ', ''))):
            letra['name'].setName(texto, id_, 3, 1, 0x409)
    letra.flavor = 'woff2'
    letra.save(ESTILO / destino)
    print(destino, (ESTILO / destino).stat().st_size, 'bytes')


if __name__ == '__main__':
    inter, mona = sys.argv[1:]
    recorta(inter, {'opsz': 14, 'wght': (400, 600)}, 'letra-texto.woff2')
    # Un solo peso, el de todos los titulares. La anchura se queda viva: se abre al sonar el beat.
    recorta(mona, {'wght': 680, 'wdth': (100, 116)}, 'letra-titulares.woff2', 'Orbit Titulares')
