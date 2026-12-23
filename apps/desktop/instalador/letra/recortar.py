# Recorta Inter Variable a tres TTF fijos para WPF (.NET Framework no entiende
# fuentes variables ni letter-spacing: el espaciado del titulo va dentro).
# Se renombra la familia: es una version modificada (OFL 1.1).
import sys, os
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools import subset
origen, salida = sys.argv[1], sys.argv[2]
letras = set(range(0x20, 0x7F)) | {ord(c) for c in "\u00a0¡¿ÁÉÍÓÚÜÑáéíóúüñ«»·–—‘’“”…×%€\u202f"}
casos = [("Texto", "Orbit Texto", "Regular", 400, {"wght": 450, "opsz": 14}, 0.0),
         ("Fuerte", "Orbit Texto", "SemiBold", 600, {"wght": 600, "opsz": 14}, -0.006),
         ("Titulo", "Orbit Titulo", "Regular", 400, {"wght": 700, "opsz": 28}, -0.024)]
for archivo, familia, estilo, peso, ejes, tracking in casos:
    f = TTFont(origen); f.flavor = None
    f = instancer.instantiateVariableFont(f, ejes, inplace=False)
    o = subset.Options(); o.layout_features = ["kern", "tnum", "ccmp", "locl", "mark"]; o.hinting = False; o.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]; o.notdef_outline = True; o.drop_tables += ["STAT", "MVAR", "avar", "DSIG", "meta"]
    s = subset.Subsetter(o); s.populate(unicodes=letras); s.subset(f)
    upem = f["head"].unitsPerEm
    if tracking:
        for g, (a, l) in list(f["hmtx"].metrics.items()):
            if a: f["hmtx"].metrics[g] = (max(0, a + round(tracking * upem)), l)
    n = f["name"]
    for i, v in {1: familia, 2: estilo, 4: familia + " " + estilo, 6: (familia + "-" + estilo).replace(" ", ""), 3: "orbit;" + familia + ";" + estilo}.items():
        n.setName(v, i, 3, 1, 0x409)
        n.removeNames(nameID=i, platformID=1)
    if estilo == "SemiBold":
        n.setName(familia, 16, 3, 1, 0x409); n.setName("SemiBold", 17, 3, 1, 0x409); n.setName(familia + " SemiBold", 1, 3, 1, 0x409); n.setName("Regular", 2, 3, 1, 0x409)
    f["OS/2"].usWeightClass = peso; f["OS/2"].fsSelection = (f["OS/2"].fsSelection & ~0b100001) | 0b1000000; f["head"].macStyle = 0
    destino = os.path.join(salida, archivo + ".ttf"); f.save(destino)
    print(archivo, os.path.getsize(destino), "bytes", len(f.getGlyphOrder()), "glifos")
