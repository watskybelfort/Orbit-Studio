# 07 · Plugins y DSP

Auditoría 2026-12-23 · prefijo **DSP** · base `e38f14f` (v3.24.0) · código en solo lectura.

Qué efectos usan de verdad los productores de trap, reggaetón, boom bap y techno, cuáles faltan en
Orbit, y cómo construirlos. Cada efecto lleva su especificación completa: se puede implementar sin
preguntar.

**Cómo se comprobó.** Toda cifra está medida. Los efectos de hoy, importando
`packages/engine/src/dsp/effects.ts` y el kernel. Los doce nuevos, sobre prototipos en TypeScript.
Los guiones están en `out/v4/plugins-dsp/` (no se versiona) y se corren con
`node --experimental-transform-types --import ./hook.mjs <guion>.ts`.

**Dos límites.** Los tiempos se tomaron con otros agentes en la máquina: valen para comparar, no como
absolutos. Y nadie ha **escuchado** todavía ningún prototipo: antes de publicar hace falta el crítico
de oído.

## Índice

0. [Lo esencial](#0-lo-esencial)
1. [Qué usan de verdad](#1-qué-usan-de-verdad)
2. [Lo que se midió en los efectos de hoy](#2-lo-que-se-midió-en-los-efectos-de-hoy)
3. [Los doce nuevos, de un vistazo](#3-los-doce-nuevos-de-un-vistazo)
4. [Antes de los efectos: ocho piezas comunes](#4-antes-de-los-efectos-ocho-piezas-comunes)
5. [Los doce efectos](#5-los-doce-efectos-para-implementar-sin-preguntar)
6. [Los 17 de hoy: qué mejorar](#6-los-17-de-hoy-qué-mejorar)
7. [Que nada suene distinto](#7-que-ningún-proyecto-viejo-suene-distinto)
8. [Registrar un efecto, de punta a punta](#8-registrar-un-efecto-de-punta-a-punta)
9. [Orden de construcción](#9-orden-de-construcción)
10. [No comprobado](#10-no-comprobado)
- [Apéndice: código de referencia](#apéndice-código-de-referencia)

## 0. Lo esencial

1. **Lo que más usan y Orbit no tiene**: manipular el tiempo (Gross Beat, HalfTime), bombear con el
   bombo o al tempo, recortar (Soft Clipper, KClip), saturar con carácter, de-esser y multibanda tipo
   OTT.
2. **La distorsión de hoy tiene alias que se oye.** Con un tono de 5 kHz, el tono falso queda a
   −23 dB en el ajuste de fábrica. En `Fold` a tope, a −0,3 dB: tan fuerte como la nota. Con
   sobremuestreo ×4 y ADAA baja a −120 y −55 dB.
3. **El limitador de hoy tira la ganancia de golpe**: 3,5 dB en UNA muestra con 808 y caja, y 1,75 %
   de distorsión en un 808 de 50 Hz. Alisada: 0,16 dB y 0,000 %.
4. **Hay fallos que se oyen cada día.** Apagar un efecto sonando hace clic, y si tiene latencia, también en las demás
   pistas. Las perillas de ganancia se mueven a escalones. El delay chasquea al cambiar `Time`. Reverb, chorus y delay borran lo que
   solo está en los lados. La cadena de ENTRADA hace de filtro peine con mezcla parcial.
5. **Nada de esto puede cambiar un proyecto viejo.** La vía: el defecto de un parámetro nuevo es siempre el sonido de
   hoy, y solo los efectos recién puestos nacen con el valor bueno (§7). Comprobado: en los 17 de hoy, una clave que
   falta suena bit a bit como la de fábrica. Y una trampa: **no se puede tocar el rango de un parámetro que ya
   existe**, porque la automatización lo guarda normalizado de 0 a 1.
6. Antes de los efectos van **ocho piezas comunes** (§4). Sin ellas, cada efecto se inventa las suyas.

## 1. Qué usan de verdad

Tres fuentes distintas, porque cada una engaña de una manera.

### 1.1 Lo que dicen los productores (recuento propio)

Image-Line publica fichas de productores que cuentan qué usan. Leí las **61** de hip hop, trap y
latino de <https://www.image-line.com/artists>. Sesgo claro: es su web y solo nombran lo suyo. Aun así
dice qué TIPO de efecto es de diario.

| Efecto | Fichas | Quiénes |
|---|---:|---|
| **Gross Beat** (tiempo) | **10** | Bizarrap, Murda Beatz, Lex Luger, Nick Mira, Dez Wright, Nely El Arma Secreta, Rvssian y 3 más |
| **Parametric EQ 2** | **8** | DJ Spinz, MdL y 6 más |
| **Soft Clipper** (recorte) | **6** | WondaGurl, Ronny J, Dez Wright, DJ Spinz, Smash David, Súbelo NEO |
| Edison | 4 | (editor: Orbit ya tiene el suyo) |
| Transient Processor | 2 | Súbelo NEO, MdL |
| Love Philter (puerta y filtro al tempo) | 2 | |
| Maximus, Limiter, Reeverb, Convolver, Fast Dist, Blood Overdrive, Delay 2 | 1 cada uno | |

Frases que pesan:

- Bizarrap: «Gross Beat is the best plugin in history».
  <https://www.image-line.com/artists/bizarrap>
- Dez Wright: «Soft Clipper and Fruity Limiter just always sound good and are essential for making your
  beat hit hard». <https://www.image-line.com/artists/dez-wright>
- Nely (reggaetón), de Gross Beat: «stutters, gating, and time manipulation».
  <https://www.image-line.com/artists/nely-el-arma-secreta>
- Súbelo NEO (reggaetón): Reeverb, Transient Processor y Soft Clipper «play key roles in shaping the
  punch and movement of their records». <https://www.image-line.com/artists/subelo-neo>

### 1.2 Lo que enseñan las guías (recuento del informe 06)

`06-que-usan-los-productores.md` cuenta 38 guías escritas. Lo que toca a efectos:

- **Sidechain: 21 de 30**. Es la técnica más enseñada. Techno 5 de 5, trap 9 de 13.
- **De-esser: 5 de 8** guías de voz. Dobles: 7 de 8. Lanzamientos de delay o reverb: 5 de 8 en voz y
  4 de 5 en techno.
- **Half-time: 0 de 13** en trap. Stutter: 3 de 13.

**La contradicción, dicha claro.** El efecto que más nombran los productores (Gross Beat, 10 de 61) casi
no sale en las guías. No se anulan: la guía enseña a empezar; la ficha cuenta qué usa quien ya vive de
esto. El recuento del 06 decide que el bombeo suba al segundo puesto y el de-esser al quinto.

### 1.3 Cuántos artistas (Equipboard, todos los géneros)

Es una base de la comunidad. Sirve para el tamaño relativo, no para el género.

| Familia | Artistas por plugin | Fuente |
|---|---|---|
| EQ | Pro-Q 4: 277 | <https://equipboard.com/c/eq-plugins> |
| Mastering | Ozone 12: 196 | <https://equipboard.com/c/mastering-plugins> |
| Saturación y distorsión | Sausage Fattener 116 · Trash 74 · Decapitator 70 · Saturn 2 63 · CamelCrusher 48 | <https://equipboard.com/items/dada-life-sausage-fattener-plugin>, <https://equipboard.com/c/distortion-plugins>, <https://equipboard.com/c/saturation-plugins>, <https://equipboard.com/items/camel-audio-camelcrusher-distortion-plugin> |
| Multibanda | OTT 71 · Pro-MB 48 · C4 30 · C6 28 | <https://equipboard.com/items/xfer-records-ott-multiband-compressor-plugin>, <https://equipboard.com/c/compressor-plugins> |
| Bombeo al tempo | LFOTool 95 · ShaperBox 36 | <https://equipboard.com/items/xfer-records-lfotool>, <https://equipboard.com/items/cableguys-shaperbox-3> |
| Delay | EchoBoy 94 · H-Delay 68 · Timeless 34 | <https://equipboard.com/c/delay-plugins> |
| Reverb | VintageVerb 86 · Altiverb 43 · Pro-R 24 · Lexicon 224 16 | <https://equipboard.com/items/valhalladsp-valhallavintageverb-reverb-plugin>, <https://equipboard.com/c/reverb-plugins> |
| Limitador | Pro-L 2 85 · L2 42 · Oxford 30 | <https://equipboard.com/c/limiter-plugins> |
| Voz | Little AlterBoy 57 · Auto-Tune Pro 53 · Waves Doubler 20 | <https://equipboard.com/c/vocal-processing-plugins> |
| Compresor de bus | SSL G-Master 45 · Pro-C 50 | <https://equipboard.com/c/compressor-plugins> |
| Tiempo y multiefecto | Effectrix 43 · Gross Beat 29 · HalfTime 18 · Stutter Edit 14 · Turnado 11 | <https://equipboard.com/c/multi-effect-plugins>, <https://equipboard.com/items/image-line-gross-beat-time-and-volume-manipulation-effect-plugin> |
| De-esser | Pro-DS 36 (J. Cole, The Weeknd…) | <https://equipboard.com/items/fabfilter-pro-ds-de-esser-plugin> |
| Lo-fi | RC-20 33 · J37 17 · iZotope Vinyl 13 | <https://equipboard.com/c/saturation-plugins>, <https://equipboard.com/c/multi-effect-plugins> |
| Resonancias y hueco | soothe 28 · Trackspacer 14 | <https://equipboard.com/items/oeksound-soothe3>, <https://equipboard.com/items/wavesfactory-trackspacer> |
| Doblador | Waves Doubler 20 · MicroShift 17 | <https://equipboard.com/items/soundtoys-microshift> |
| Transitorios | TransMod 7 · Trans-X 7 | <https://equipboard.com/c/transient-shaper-plugins> |
| Recorte | KClip 8 · StandardCLIP 5 | <https://equipboard.com/items/kazrog-kclip-3>, <https://equipboard.com/items/sir-audio-tools-standardclip> |

### 1.4 Sesiones reales

- **Metro Boomin, «Heroes & Villains»** (mezcla). Voz: 1176, Pro-Q 3, Pro-MB, Pro-DS («my favourite
  de-esser»), soothe2. Envíos: Lexicon 224, H-Delay, EchoBoy, Waves Doubler. La reverb se agacha con la
  voz. El bajo lleva soothe2 con el bombo en sidechain. Master: Pro-MB al 50 % y Pro-L 2.
  <https://www.soundonsound.com/techniques/inside-track-metro-boomin-heroes-villains>
- **Future, «Draco»**. EQ en el 808, transitorios en el bombo, de-esser a 5506 Hz, reverb corta con
  15 ms de pre-retardo. <https://www.soundonsound.com/techniques/inside-track-future-draco>
- **Josh Gudwin**, mezclador de Justin Bieber y Bad Bunny: Pro-DS para las eses y Pro-Q 3 para quitar frecuencias.
  <https://www.mixonline.com/recording/profiles/josh-gudwin-on-mixing-part-3-time-to-mix>
- **Kenny Beats**: Drum Buss, Glue, Saturator, soothe2, Pro-R.
  <https://splice.com/blog/kenny-beats-favorite-plugins/>
- **Sara Landry** (hard techno): una «Russian nesting doll» de distorsiones en cada tema.
  <https://www.ableton.com/en/blog/sara-landry-high-end-hard-techno/>
- **Attack Magazine** (techno y tech house): Decapitator más LFOTool.
  <https://www.attackmagazine.com/technique/beat-dissected/dirty-tech-house/>
- **Boom bap**: sampler de 12 bits a 26 kHz, vinilo y cinta.
  <https://output.com/blog/best-boom-bap-vst-plugins>,
  <https://www.musicradar.com/news/sp950-emulates-the-gritty-sound-of-the-e-mu-sp-1200-sampler-in-a-plugin>
- **Recorte** en electrónica y hip hop: a palmas y chasquidos se les quitan 8 dB sin que se note.
  <https://djbooth.net/pro-audio/sir-audio-standardclip/>. En trap, el Soft Clipper en el master es costumbre (hilo de
  Gearspace, leído solo en el buscador): <https://gearspace.com/threads/banging-808.1339620/>

### 1.5 Qué hay en Orbit y qué falta

| Lo que usan | En Orbit hoy | Qué se propone |
|---|---|---|
| Gross Beat, HalfTime, tape stop, stutter | No | **Orbit Tiempo** (§5.1) |
| LFOTool, Kickstart, ShaperBox (volumen) | Parcial: compresor con sidechain y LFO de proyecto | **Orbit Bombeo** (§5.2) |
| Soft Clipper, KClip, StandardCLIP | No | **Orbit Clip** (§5.3) |
| Decapitator, Saturn, cinta, RBass | Parcial: `distortion`, con alias | **Orbit Satura** (§5.4) y arreglar la distorsión |
| Pro-DS, de-esser | No | **Orbit De-esser** (§5.5) |
| OTT, Maximus, Pro-MB | No | **Orbit Multibanda** (§5.6) |
| VintageVerb, placa, Lexicon | Parcial: Freeverb y convolución sintética | **Orbit Placa** (§5.7) |
| soothe2, Trackspacer | Parcial: «Voz por encima» (compresor y EQ fijos) | **Orbit Suave** (§5.8) |
| SSL G-Master, Glue | Parcial: compresor general | **Orbit Glue** (§5.9) |
| Transient shaper | No | **Orbit Golpe** (§5.10) |
| RC-20, SP-1200, iZotope Vinyl | Parcial: `vinyl` y `bitcrush` sueltos | **Orbit Retro** (§5.11) |
| Waves Doubler, MicroShift | No | **Orbit Doble** (§5.12) |
| Pro-Q | Parcial: una campana, 12 dB/oct, sin arrastrar | Mejorar `eq` (§6) |
| Pro-L | Parcial: ganancia a golpes, sin medidor | Mejorar `limiter` (§6) |
| Little AlterBoy | Casi: el Autotune transpone y mueve formantes; hay «Robot» y «Ardilla» | 2 presets (§6) |
| Youlean | Sí: LUFS en vivo en el Master | Dar contenido al Analizador, hoy vacío |
| Ozone | Por piezas | Cadenas con Glue, Multibanda, Clip y Limiter |
| Serum | Sí: Prisma (tabla, FM, aditivo…) | Nada aquí |
| Auto-Tune | Sí, muy completo | Nada aquí |

## 2. Lo que se midió en los efectos de hoy

### 2.1 Fallos y límites que se oyen

| Qué | Resultado | Dónde |
|---|---|---|
| **Apagar un efecto sonando** (seno de 55 Hz) | esquina a **−2,9 dB** del pico con EQ, +15 con compresor; sin tocar, −85: **clic** | `kernel-core.ts:2688` |
| **Apagar, encender o quitar un efecto con latencia** en otra pista, en silencio | la pista que nadie tocó hace clic: **−9,1** y **−6,9 dB** | `updatePdc`, `kernel-core.ts:2883` |
| Bajar la mezcla de un efecto **con latencia** | −19 dB: su línea de retardo del seco arranca vacía, o con audio viejo | `kernel-core.ts:3040` |
| Subir 1 dB en `limiter.gain`, `compressor.makeup`, `distortion.output` o `stereo.gain` | escalón a **−18 dB** del pico; EQ y filtro, −79 y −85 | ganancias sin rampa en `effects.ts` |
| Alias de la distorsión, 5 kHz, fábrica (`Soft`, 0,4) | **−23,0 dB** | `effects.ts:731` |
| Igual, `Soft` / `Hard` / `Fold` a tope | −16,9 / −18,6 / **−0,3 dB** | igual |
| Ganancia de la distorsión con `drive` 0 | `Soft` **+6,2**, `Hard` **−12,0**, `Fold` **−14,0 dB**: cambiar de modo salta 20 dB | igual |
| Limitador: caída de ganancia en una muestra | **3,51 dB** (808 y caja), 12,34 (clic) | `effects.ts:321` |
| Limitador: THD de un 808 a +6 dB, fábrica | **1,75 %** a 50 Hz; 5,08 % con `release` 10 ms | igual |
| Compresor: 808 a −6 dBFS, umbral −20, 4:1 | la caja baja **9,9 dB** por culpa del 808 | `effects.ts:168` (detector sin filtro) |
| Reverb, chorus y delay ping-pong con L = −R | **silencio** (−335 dB) | `reverb.ts:194`, `effects.ts:534`, `:466` |
| Delay: cambiar `Time` sonando | salto 14 veces mayor que el del propio tono: **clic** | `effects.ts:435` |
| Cadena de ENTRADA con mezcla 0,5 y limitador o Autotune | dos impulsos en vez de uno: 375 Hz cae a cero | `kernel-core.ts:4588-4612` |
| Vinilo con el transporte PARADO | ruido continuo a **−43 dBFS**, picos a −28 | `effects.ts:380` |
| EQ, campana +6 dB en 8 kHz, Q 0,7 | a 16 kHz da +1,4 dB; la analógica, +2,9 | `effects.ts:94` (RBJ) |
| Chorus | pierde 1,2 dB a 10 kHz y 2,6 a 15 kHz frente a 1 kHz | `delayline.ts:21` (lectura lineal) |
| Reverb y Convolver de fábrica, mismo ruido | −7,0 y 0,0 dB: cambiar una por otra sube 7 dB | |

### 2.2 Sospechas descartadas

- **La puerta no castañetea**: 0,3 aperturas por segundo con ruido justo en el umbral.
- **El true peak de hoy ya es bueno**: −0,98 dBTP con techo −1 y hats normales; −0,86 con ruido hasta
  24 kHz; −0,31 en el peor caso (seno de 18 kHz). No es lo primero que arreglar.
- **El EQ y el autofiltro no hacen escalones** al mover la perilla.

### 2.3 Coste de los de hoy

En ns por muestra estéreo. Multiplicado por 0,048 da ms de CPU por segundo de audio.

EQ 8 · compresor 34 · limitador 14 · reverb 116 · convolver 794 · vinilo 127 · delay 18 · chorus 95 ·
flanger 43 · phaser 93 · distorsión 41 · autofiltro 79 · autotune 303.

**Un ahorro gratis: el phaser.** Calcula dos `Math.tan` por etapa y muestra (`effects.ts:663`, `:670`).
Con los coeficientes cada 8 muestras baja de 93 a 35 ns, y la diferencia queda a −81 dB.

## 3. Los doce nuevos, de un vistazo

| # | Efecto | Por qué ahí | Coste ns | Latencia | ¿Monitor? |
|---|---|---|---:|---:|---|
| 1 | **Tiempo** `timefx` | 10 de 61 fichas: el más nombrado | 28-63 | 0 | no aplica |
| 2 | **Bombeo** `pump` | 21 de 30 guías; LFOTool 95 artistas | 21-35 | 0 | sí |
| 3 | **Clip** `clipper` | 6 de 61 fichas; el truco del volumen | 9 / 114-155 / 183-279 | 0 / 64 / 68 | sí, en 1x |
| 4 | **Satura** `saturator` | la familia con más artistas; techno y 808 | 117-263 | 32 | sí |
| 5 | **De-esser** `deesser` | 3 de 3 sesiones de voz; 5 de 8 guías | 36-58 | 0 | sí |
| 6 | **Multibanda** `multiband` | OTT 71 artistas; el master de Metro | 75-90 | 0 | sí |
| 7 | **Placa** `plate` | VintageVerb 86; voz y caja | 162-232 | 0 | sí |
| 8 | **Suave** `smooth` | dos veces en la mezcla de Metro | 345-371 | 2048 | **no** |
| 9 | **Glue** `glue` | bus de batería; SSL 45 | 40 | 0 | sí |
| 10 | **Golpe** `transient` | 2 de 61 fichas; el bombo de «Draco» | 35-47 | 0 | sí |
| 11 | **Retro** `retro` | RC-20 33; el sonido del boom bap | 116-124 | 0 | sí |
| 12 | **Doble** `doubler` | Waves Doubler 20, MicroShift 17 | 40-66 | 0 | sí |

**Una mezcla cargada** (Clip en 4x, 3 Satura, 2 Multibanda, 4 Bombeo, 2 De-esser, 2 Placa, Suave, 2 Glue,
3 Golpe, Retro, Doble y el limitador nuevo con pico real) suma entre **120 y 150 ms de CPU por segundo de
audio**: del 12 al 15 % de un núcleo. El convolver de hoy, él solo, gasta 38.

**Enlace con los otros informes.** El 02 (`02-plugins.md`) diseña la ventana común, los medidores y los preajustes: aquí
se usan sus contratos (C4, C5). Midió por su cuenta el clic al apagar (PLG-07), el peine de la entrada (PLG-09) y el alias
del Drive (PLG-26): coincide. Tiempo es PRO-15; Bombeo, la fase 2 de PRO-09; De-esser, la mitad de PRO-12;
Doble, la versión en directo de PRO-14. El «rumble» de PRO-30 se monta con Placa, Satura y Bombeo.

## 4. Antes de los efectos: ocho piezas comunes

### C1 · Sobremuestreo ×2, ×4 y ×8 (`packages/engine/src/dsp/oversampler.ts`)

- FIR de media banda y **fase lineal**, en cascada. No IIR: el slot mezcla seco y mojado, y `alignDry`
  retrasa el seco una latencia **entera**; con fase lineal la mezcla parcial no peina.
- Coeficientes con ventana de Kaiser, `β = 0,1102·(A − 8,7)`, longitud `4k+3`:

| Etapa | k | A | Coeficientes |
|---|---:|---:|---:|
| 1.ª (1→2) | 15 | 80 dB | 63 |
| 2.ª (2→4) | 4 | 80 dB | 19 |
| 3.ª (4→8) | 2 | 65 dB | 11 |

- Latencia de subir y bajar: **31 / 36 / 37** muestras. Para que sea entera, ×4 añade 1 muestra de
  retardo a 2×, y ×8 otra a 4×.
- Respuesta medida: ±0,003 dB hasta 20 kHz en ×2 y ×4.
- Código en el Apéndice A.1.

**ADAA de primer orden**, encima del sobremuestreo:

```
y[n] = (F(x[n]) − F(x[n−1])) / (x[n] − x[n−1])      F = primitiva de la curva
si |x[n] − x[n−1]| < 1e−5:  y[n] = f( (x[n] + x[n−1]) / 2 )
```

**Trampa medida.** En la zona lineal el ADAA es la media de dos muestras y **se come agudos**: −2,0 dB a
20 kHz en ×2. Se compensa con un FIR de tres coeficientes justo delante de la curva (Apéndice A.2):

```
u[n] = (1 + 2a)·x[n−1] − a·(x[n] + x[n−2])      a = 0,17 en ×2 · 0,14 en ×4 · 0 en ×8
```

| Seno de 5 kHz a −6 dBFS, +12 dB de empuje | respuesta a 10 k / 20 k | alias, codo 0 % | codo 25 % | codo 50 % |
|---|---|---:|---:|---:|
| ×1 sin nada | 0 / 0 | −31 | −33 | −43 dB |
| ×2 con ADAA, sin compensar | −0,47 / −2,01 dB | −65 | −83 | −91 dB |
| **×2 con ADAA, compensado** | **+0,12 / −0,06 dB** | **−64** | **−80** | **−89 dB** |
| ×4 con ADAA, compensado | +0,01 / +0,02 dB | −82 | −101 | −101 dB |

- Con la señal a 0 dBFS y los mismos +12 dB, ×2 da −55, −57 y −65; ×4, −75, −85 y −90. Para material a tope, ×4.
- El ADAA y su FIR suman 0,75 muestras en ×2 y 0,375 en ×4. `latency` = `32`, `36` y `37`.
- El resto que no es entero cuesta poco con mezcla al 50 %: −0,06 dB a 10 kHz en ×2 y −0,26 en ×4.
- En ×1 **no** se usa ADAA: apagaría los agudos. Es la curva sola, sin latencia.

Fuentes: <https://ccrma.stanford.edu/~jatin/Notebooks/adaa.html>,
<https://slatedigital.com/how-we-designed-the-bus-clipper/> (ADAA en ×4 mejor que ×16 sin él).

### C2 · Cruce LR4 de 2 y 3 bandas (`packages/engine/src/dsp/crossover.ts`)

- Cada corte: dos Butterworth de 2.º orden (Q 0,7071) en cascada, paso bajo y paso alto.
- Tres bandas: la grave pasa además por un pasatodo de 2.º orden en el corte alto (Q 0,7071). Sin él la
  suma no es plana.
- Medido: la suma da 0,000 dB de 30 Hz a 16 kHz. 43 ns con tres bandas.
- **Aviso.** Un cruce LR4 gira la fase. Mezclar su salida con el seco del slot cancela en los cortes: por
  eso Multibanda y las «zonas» escalan decibelios y no usan la mezcla.

### C3 · El transporte llega a los efectos

Hoy un efecto solo recibe `setTempo(bpm)` (`effects.ts:18`, `kernel-core.ts:1260`). Sin la posición no hay
ni Tiempo ni Bombeo, y los LFO de chorus, phaser y filtro no se pueden enganchar al compás.

```ts
/** [beat en la muestra 0 · beats por muestra · 1 si rueda · inicio del loop · largo del loop (0 = sin loop) · beats por compás] */
export const FX_TRANSPORT = new Float64Array(6);
interface EffectUnit { bindTransport?(t: Float64Array): void }   // una vez, en ensureUnit
```

- Un `Float64Array` compartido y no argumentos: un double que cruza una llamada sin inlinear se empaqueta
  (misma razón que `NOTE_OFF_BASES`, `kernel-core.ts:3890`).
- El kernel lo rellena una vez por bloque (`kernel-core.ts:3815-3823`) y **corrige la latencia antes de cada
  `process`**. El audio que llega al slot `s` de la pista `t` lleva `pdcIn[t] + Σ latencias de los slots
  anteriores` muestras de retraso. En un canal (`ch.fx`), solo la suma de los slots anteriores.
  `beat = blockStartBeat − retraso·spb`. Sin esto, un Suave (2048) delante de un Bombeo lo descoloca 43 ms.
- El beat de cada muestra es `b = beat + i·spb`. Con loop: si `b ≥ inicio + largo`, `b −= largo`. Con la
  corrección, el beat de una cola puede caer antes del inicio del loop: el kernel suma `largo` hasta que
  entre.
- Beats por compás: `timeSigNum·meterBeatUnit` (`kernel-core.ts:1129-1130`).
- Parado: tercer campo a 0. Tiempo y Bombeo en modo Tempo pasan limpio con fundido.
- Los plugins JS reciben lo mismo con `setTransport?(beat, beatsPorMuestra, rueda)`; se documenta en
  `docs/PLUGINS.md`.

### C4 · Medidores desde los efectos

Hoy solo el Autotune cuenta lo que hace (`watchTune`, `kernel-core.ts:1111`; `readPitch`, `effects.ts:35`). El
compresor y el limitador no enseñan cuánto reducen: se ajustan a ciegas.

**El contrato ya está escrito en el informe 02 (§7, `watchSlots`) y es el que hay que construir**: hasta 4 huecos
vigilados, un punto por bloque con `[picoEntrada, picoSalida, gananciaMín, auxiliar]`, valores vivos y dos taps.
A los efectos nuevos les falta una sola cosa: datos que no caben en dos números (las 48 bandas de Suave, las tres de
Multibanda, el desfase de Tiempo). Se añade un método opcional:

```ts
interface EffectUnit {
  readMeter?(out: Float64Array, at: number): void;      // el del informe 02: [gananciaMín, auxiliar]
  readDetail?(out: Float32Array, at: number): number;   // hasta 64 floats, una vez por cuadro; devuelve cuántos
}
```

- El cuadro lleva `slotDetail?: Float32Array(4·64)`, preasignado, y sale con los medidores: cada 16 bloques, 43 ms
  (`protocol.ts:630`). La UI interpola entre dos lecturas.
- En cada efecto de §5, «Publica» dice qué va: la ganancia, por `readMeter`; lo demás, por `readDetail`.

### C5 · Presets de fábrica por efecto

Hoy solo los tiene el Autotune (`packages/core/src/model/autotune-presets.ts`). El formato, las reglas para aplicarlos
y los archivos del usuario están en el informe 02 (§9). Los 60 de aquí entran en el mismo
`packages/core/src/model/effect-presets.ts` y con la misma forma: `id`, `kind`, `name`, `tags`, `params`, `mix`.

- Aplicar es **un** comando `setEffect` con el mismo `id` de slot: un paso de deshacer y la cola no se corta.
- Están validados: claves que existen, valores en rango, y pasados por los prototipos sin infinitos ni picos sobre el
  techo (salvo Golpe, que sube picos por definición). **De oído, no.**

### C6 · Parámetros que no cambian lo viejo

Es lo que permite mejorar los 17 de hoy sin tocar ningún proyecto. En una frase: **el valor por defecto de un parámetro
nuevo es siempre el sonido de hoy, y los efectos recién puestos nacen con el valor bueno** (`ParamSpec.fresh`). Entero
en §7.

### C7 · Sidechain para quien lo declare

El motor ya lo da a cualquier efecto (`kernel-core.ts:2707`; PLG-27 mejora el selector) y el render de stems también
(`packages/engine/src/render/offline.ts:511`). Solo lo esconde la UI: `Mixer.tsx:1093` y `FxTab.tsx:355`
preguntan `slot.kind === 'compressor'`.

```ts
export const EFFECT_TRAITS: Partial<Record<EffectKind, { sidechain?: true; notLive?: true }>>
// sidechain: compressor, glue, pump, smooth, gate · notLive: smooth
```

`notLive` lo saca del menú de la cadena de ENTRADA y avisa si se pone en un canal que se está grabando.

**Falta algo más.** Los selectores (`Mode`, `Time`…) no llevan `paramRef`: no se automatizan con clic derecho,
solo desde el editor de Automatización (`Mixer.tsx:1042-1062`, `ParamControl.tsx:24-43`). El Tiempo se usa
justo así, automatizando el modo. Hay que darles el mismo menú que a las perillas.

### C8 · Alta de golpe

Con varios agentes en el mismo árbol, `types.ts`, `params.ts`, `effects.ts`, `effect-groups.ts`,
`param-labels.ts` y `fixtures.ts` los tocan los doce. Mejor un **primer commit** que registre los doce tipos,
sus parámetros, etiquetas y presets, con el DSP en `PassthroughUnit` y fuera del menú (`PENDING_EFFECTS`).
Después, cada efecto es su archivo `packages/engine/src/dsp/fx/<tipo>.ts`, su vista y su test, y sale de
`PENDING_EFFECTS` al terminar. Nadie se pisa.

Esa lista se resta en cuatro sitios más, o el primer commit rompe algo: el test del menú (`effect-groups.test.ts:19`), que exige que
cada efecto de `EFFECT_LABELS` salga una vez; y las herramientas de Claude (`tools.ts:62`, `:66`, `executor.ts:294`), que ofrecerían
efectos que todavía no hacen nada.

Los datos ya están escritos y validados en `out/v4/plugins-dsp/efectos.ts` (12 efectos, 99 parámetros, 60
presets, español e inglés). `valida.ts` los comprueba. Al lado, en `alta/`, los mismos datos con el formato de cada archivo del
repo, para pegar: `EFFECT_PARAMS`, `EFFECT_LABELS`, `EN_LABELS`, `EN_OPTIONS`, familias, palabras de búsqueda y presets. Compilan en
estricto. Esa carpeta no se versiona; las tablas de §5 dicen lo mismo.

Al salir de la lista, Claude recibe cada efecto sin más trabajo: `add_effect` y `set_effect` leen el registro. Con los doce, la lista de
parámetros de esas dos descripciones pasa de 809 a unos 1 600 caracteres en cada una.

## 5. Los doce efectos, para implementar sin preguntar

**Convenciones.**

- `coef(τ) = e^(−1/(τ·sr))`. Un polo: `e = obj + c·(e − obj)`, con `c` de ataque si sube y de soltada si baja.
- `S = 1/beatsPorMuestra` (muestras que dura un beat). `spb` = beats por muestra.
- `codo` y Hermite, en el Apéndice. «LR4», en C2.
- En «Rango», *exp* es la curva exponencial de `ParamSpec`; *fijo* es `static: true` (no se automatiza).
- El nombre en español es el `label` de `params.ts`; el inglés va a `EN_LABELS` y `EN_OPTIONS`.

**Reglas para todos.**

- Los búferes se reservan en el constructor. Nada de arrays ni objetos en `process`.
- Bucles por bloque de hasta 128, con el estado en locales y los trozos de trabajo en `Float64Array` de módulo,
  como `FX_A…FX_D` (`effects.ts:67-70`). Las funciones con doubles que se llaman por muestra se escriben dentro
  del bucle. Medido: la curva de Clip como función aparte deja de 1,5 a 10,5 MB de basura por segundo; dentro, cero.
- Toda ganancia que venga de `setParams` va en rampa lineal de un bloque.
- Los coeficientes se recalculan solo si su parámetro cambió: con una curva de automatización, `setParams` llega
  375 veces por segundo.
- En los estados recursivos, `+1e−20`. El ruido, xorshift con semilla fija: dos renders dan el mismo archivo.

---

### 5.1 · Orbit Tiempo (`timefx`) — a la mitad, repetir, frenazo, al revés

El efecto más nombrado del género. Referencias:
[Gross Beat](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/plugins/Gross%20Beat.htm),
[HalfTime](https://www.cableguys.com/halftime). Gross Beat pide saber qué hace el patrón 23; aquí se elige por
nombre.

| Clave | Español · inglés | Rango | Fábrica | Qué hace |
|---|---|---|---:|---|
| `mode` | Modo · Mode | 0 A la mitad (Half speed) · 1 A dos tercios (Two thirds) · 2 A un cuarto (Quarter speed) · 3 Repetir (Stutter) · 4 Frenazo (Tape stop) · 5 Al revés (Reverse) · 6 Puerta (Gate) | A la mitad | qué hace con el tiempo |
| `length` | Tramo · Span | 0 1/4 · 1 1/2 · 2 1 compás (1 bar) · 3 2 compases (2 bars) | 1 compás | cada cuánto vuelve a la hora |
| `chunk` | Trozo · Slice | 0 1/32 · 1 1/16 · 2 1/16T · 3 1/8 · 4 1/8T · 5 1/4 | 1/16 | solo Repetir y Puerta |
| `when` | Cuándo · When | 0 Siempre (Always) · 1 Final de 2 compases (End of 2 bars) · 2 Final de 4 compases (End of 4 bars) · 3 Final de 8 compases (End of 8 bars) · 4 A mano (By hand) | Siempre | solo el último tramo de cada grupo |
| `fire` | Disparar · Fire | 0 Off · 1 On | Off | con «A mano»; automatizable |
| `open` | Abierto · Open | 0,1 a 0,9 | 0,5 | solo Puerta: parte del trozo que suena |
| `brake` | Frenada · Brake | 0,5 a 3 | 1 | solo Frenazo: exponente de la caída |
| `lowKeep` | Grave intacto · Keep lows | 20 a 300 Hz, *exp* | 20 | 20 = apagado; por debajo no se toca |
| `smooth` | Suavidad · Smoothing | 1 a 80 ms, *exp* | 12 | fundido en cada corte |

**Algoritmo.** Un anillo guarda lo que entra. La salida lo lee con un desfase `d` que depende de la posición en
el compás. **Código completo y medido en el Apéndice A.6.**

1. Escribir la entrada en el anillo. `b` = beat de esta muestra (C3). `L` = tramo en beats (1, 2, compás, 2
   compases). `t = b mod L`. `c` = trozo en beats (0,125 · 0,25 · 1/6 · 0,5 · 1/3 · 1).
2. ¿Toca? «Siempre», sí. «Final de G compases», solo si `⌊b/L⌋` es el último tramo de cada grupo.
   «A mano», mientras `fire` = 1, con `t` contado desde el 1/16 siguiente al disparo.
3. Desfase hacia atrás, en muestras:

```
velocidad v (½, ⅔, ¼):  d = (1 − v)·t·S
Repetir:                d = ⌊t/c⌋·c·S
Al revés:               d = 2·t·S
Frenazo (p = brake):    u = 1 − t/L;  d = S·[ t − L/(p+1)·(1 − u^(p+1)) ];  ganancia = min(1, 12·u)
Puerta:                 d = 0;        ganancia = (t mod c < open·c) ? 1 : 0, alisada con un polo de smooth/4
```

4. Leer con Hermite de 4 puntos. La interpolación lineal se come 2-4 dB de agudos.
5. **Sin clics.** Hay fundido de `smooth` ms cada vez que cambia el tramo, el trozo, el modo, o salta el
   transporte. La cabeza vieja **sigue a su propia velocidad** (guardarla al empezar el fundido). La curva es
   `h = k²(3 − 2k)`.
6. **Si llega otro cambio con el fundido a medias, espera**: la cabeza actual sigue como iba hasta que acabe. Sin
   esta regla había saltos de 0,3 a 0,56 al parar y arrancar.
7. El fundido nunca pasa de medio trozo ni de un cuarto de tramo.
8. `lowKeep` > 20: LR4 de dos bandas. El grave no pasa por el anillo.
9. Parado: `d = 0`. La salida es idéntica a la entrada (medido, diferencia 0).

**Topes.** Si `d` no cabe en el anillo (2 compases al revés por debajo de 90 BPM), `L` se parte por la mitad.

**Latencia** 0. **Coste** 28-61 ns; con grave intacto, 63.
**Alias**: no hay curva no lineal, y bajar la velocidad no crea nada por encima de Nyquist.
**Reservas**: dos `Float32Array(2^19)` (10,9 s, 4 MB por instancia) y cuatro bandas de 128.

**Medido.** A media velocidad, 880 Hz sale a 440,2; a dos tercios, a 586,7. Cada repetición es idéntica al
original (diferencia 0 a 125 BPM). Mayor salto entre muestras con un seno que ya salta 0,0230: **0,0230-0,0247** en
los siete modos, con vueltas de loop a mitad de bloque, saltos del cursor, parar y arrancar, y cambiando modo,
tramo y trozo sobre la marcha.

**Ventana.** El mapa del tiempo. Horizontal, la posición en el tramo; vertical, qué instante suena. La diagonal es
«normal»; media velocidad, una recta tumbada; Repetir, una escalera; Al revés, baja. Un punto la recorre. Los modos son
siete formas grandes que se tocan: son los «pads» que pide PRO-15. Publica: fase, desfase en beats, activo.

**Presets** (lo que no se dice, de fábrica):

| Preset | Para | Valores |
|---|---|---|
| **Melodía a media** · Half-time melody | trap | `smooth` 14 ms |
| **Caída al revés** · Reverse drop | trap | `mode` Al revés (5) · `length` 1/2 (1) · `when` Final de 8 compases (3) · `smooth` 6 ms |
| **Redoble de dembow** · Dembow roll | reggaetón | `mode` Repetir (3) · `length` 1/4 (0) · `when` Final de 4 compases (2) · `lowKeep` 120 Hz · `smooth` 3 ms |
| **Frenazo de cinta** · Tape brake | boom bap | `mode` Frenazo (4) · `length` 1/2 (1) · `when` Final de 8 compases (3) · `brake` 1,2 · `smooth` 5 ms |
| **Puerta de almacén** · Warehouse gate | techno | `mode` Puerta (6) · `open` 0,55 · `lowKeep` 140 Hz · `smooth` 3 ms |

---

### 5.2 · Orbit Bombeo (`pump`) — volumen al tempo, o con el bombo

La técnica más enseñada: 21 de 30 guías. Referencia:
[Kickstart 2](https://musicradar.com/reviews/nicky-romerocableguys-kickstart-2). En techno basta el reloj. En trap y
reggaetón el bombo no cae en rejilla: hace falta el disparo por sidechain.

| Clave | Español · inglés | Rango | Fábrica | Qué hace |
|---|---|---|---:|---|
| `trigger` | Disparo · Trigger | 0 Tempo · 1 Bombo (sidechain) (Kick (sidechain)) | Tempo | reloj o el bombo de otra pista |
| `depth` | Cantidad · Amount | 0 a 1 | 0,8 |  |
| `length` | Duración · Length | 0 1/16 · 1 1/8 · 2 1/8. · 3 1/4 · 4 1/2 · 5 1 compás (1 bar) | 1/4 | lo que tarda en volver |
| `hold` | Abajo · Hold | 0 a 0,5 | 0,05 | parte del ciclo que se queda abajo |
| `curve` | Curva · Curve | −1 a 1 | 0 | −1 vuelve pronto; +1 vuelve tarde |
| `lead` | Adelanto · Lead | 0 a 20 ms | 3 | solo Tempo: baja antes del golpe |
| `smooth` | Suavidad · Smoothing | 0,5 a 20 ms, *exp* | 2 |  |
| `threshold` | Umbral · Threshold | −60 a 0 dB | −24 | solo sidechain |
| `band` | Zona · Band | 0 Todo (Everything) · 1 Solo graves (Lows only) | Todo |  |
| `split` | Corte · Crossover | 60 a 400 Hz, *exp* | 150 | con «Solo graves» |

**Algoritmo**

```
c(φ) = 0                                  si φ ≤ hold
       ((φ − hold)/(1 − hold))^(4^curve)  si hold < φ < 1
       1                                  si φ ≥ 1
g = 1 − depth·(1 − c(φ)),  alisada con un polo de `smooth` ms
```

- `D` = duración en beats: 0,25 · 0,5 · 0,75 · 1 · 2 · compás.
- **Tempo**: `φ = frac( (b + lead/1000·sr·spb) / D )`. El adelanto hace que la ganancia ya esté abajo cuando entra
  el golpe.
- **Sidechain**: `φ` = muestras desde el último disparo · `spb / D`. Disparo:

```
ev = máximo(|L|,|R|) del sidechain: sube al instante, cae con 12 ms
es = ev con un polo de 20 ms
dispara si  ev > umbral  y  ev > 1,8·es  y  han pasado más de 45 ms del último
```

  La primera versión (umbral con histéresis) **perdía bombos seguidos**. Esta coge los 9 de un patrón de trap a
  140 con dobles de 1/16, los 7 de un redoble de 1/32, y bombos largos de 808. Retraso máximo, 0,5 ms.
- **Solo graves**: LR4 en `split`; la ganancia va solo a la banda de abajo. Medido con corte 150: 50 Hz baja 38 dB
  y 2 kHz, 0.
- Parado en modo Tempo: ganancia 1.

**Latencia** 0. **Coste** 21-26 ns; por zona, 35. **Clics**: salto máximo de ganancia, 0,010 por muestra con
`smooth` 2 ms. **Alias**: ninguno, la ganancia es lenta. **Reservas**: un cruce de dos bandas.

**Aviso.** El sidechain puede ser el del bloque anterior (2,7 ms) si la pista del bombo se procesa después. Le pasa
hoy también al compresor.

**Alternativa del informe 06 (PRO-09)**: disparar con las **notas** del bombo. Es más exacta, pero no sirve con un
bombo en audio. Se añade después como tercera opción, al final de la lista y **en una clave nueva** (§7).

**Ventana.** Un ciclo de la curva, grande, con el área que baja rellena y un punto que la recorre. Se arrastra el
valle (cantidad y abajo) y la pendiente (curva). Publica: fase y ganancia.

**Presets** (lo que no se dice, de fábrica):

| Preset | Para | Valores |
|---|---|---|
| **808 bajo el bombo** · 808 under the kick | trap | `trigger` Bombo (sidechain) (1) · `depth` 0,9 · `length` 1/8 (1) · `hold` 0,12 · `curve` −0,3 |
| **Dembow respira** · Breathing dembow | reggaetón | `trigger` Bombo (sidechain) (1) · `depth` 0,5 · `curve` 0,2 |
| **Sample que late** · Pulsing sample | boom bap | `trigger` Bombo (sidechain) (1) · `depth` 0,35 · `curve` 0,3 · `smooth` 4 ms |
| **Cuatro por cuatro** · Four on the floor | techno | `depth` 0,85 · `curve` −0,15 |
| **Solo el grave** · Lows only | techno y rave | `depth` 1 · `hold` 0,12 · `curve` −0,1 · `band` Solo graves (1) · `split` 140 Hz |

---

### 5.3 · Orbit Clip (`clipper`) — recorte con techo exacto

Lo que da volumen en trap: recortar los picos de bombo y caja antes del limitador. Referencia:
[manual de StandardCLIP](https://siraudiotools.com/StandardCLIP_manual.php);
[cuándo recortar y cuándo limitar](https://www.newfangledaudio.com/post/when-to-clip-vs-when-to-limit-and-why-order-matters).

| Clave | Español · inglés | Rango | Fábrica | Qué hace |
|---|---|---|---:|---|
| `drive` | Empuje · Drive | −12 a 24 dB | 0 | cuánto se mete contra el techo |
| `ceiling` | Techo · Ceiling | −12 a 0 dB | −0,3 | de aquí no pasa |
| `knee` | Codo · Knee | 0 a 1 | 0,25 | 0 = recorte duro; 1 = empieza a doblar desde cero |
| `match` | Igualar volumen · Match level | 0 Off · 1 On | Off | para comparar sin engañarse |
| `listen` | Oír lo quitado · Hear the cut | 0 Off · 1 On | Off | entrada menos salida |
| `output` | Salida · Output | −12 a 12 dB | 0 |  |
| `quality` | Calidad · Quality | 0 1x · 1 2x · 2 4x · 3 8x | 2x | sobremuestreo; cambia la latencia; *fijo* |

**Algoritmo**

1. `g = 10^((drive − ceiling)/20)`, en rampa. Desde aquí el techo es 1.
2. Subir ×F (C1). FIR de compensación y curva `codo(x, a)`, `a = 1 − knee`, por ADAA (Apéndice A.2):

```
|x| ≤ a:        y = x
a < |x| < 2−a:  y = |x| − (|x|−a)²/(4·(1−a))      (con el signo de x)
|x| ≥ 2−a:      y = 1
```

3. Bajar ×F. El FIR de bajada **se pasa del techo** (+0,1 a +0,6 dB medidos): es la trampa clásica.
4. **Mini limitador** (Apéndice A.3) con 32 muestras de anticipación, 32 de mantenimiento, 20 ms de soltada y
   dos medias de 16. Deja el techo exacto. Con un recorte duro final en su lugar, el alias sube 13 dB.
5. `y · 10^(ceiling/20) · 10^(output/20)`, y la ganancia de «Igualar».

- **Igualar volumen**: arranca en `−drive` dB y se corrige con el cociente de RMS (400 ms), entre −24 y 0 dB.
  Medido: queda a 0,01 dB de la entrada con +3, +6 y +12.
- **Oír lo quitado**: entrada·g·techo retrasada la latencia, menos la salida.
- En `1x`: la curva sola, a frecuencia base. Es el modo para monitorizar.

**Latencia**: 0 en 1x · **64** en 2x · **68** en 4x · **69** en 8x (`static`).
**Coste**: 1x 9 ns · 2x 114-155 · 4x 183-279 · 8x 302-554. De fábrica 2x: el ×4 no se oye en batería y cuesta
el doble.
**Reservas**: `Oversampler` (unos 9 000 doubles), cola del mini limitador (66), línea de 32 por canal y otra de 69 para
«Oír lo quitado».

**Medido entero** (5 kHz a −6 dBFS y una batería, las dos con +12 dB de empuje; techo −0,3):

| Calidad | alias, codo 0 % | codo 25 % | codo 50 % | pico de la batería | 20 kHz |
|---|---:|---:|---:|---:|---:|
| 1x | −31 | −33 | −43 dB | −0,300 dBFS | 0,00 dB |
| **2x** | **−59** | **−64** | **−78 dB** | **−0,300 dBFS** | **−0,06 dB** |
| 4x | −74 | −70 | −72 dB | −0,300 dBFS | +0,02 dB |

**Ventana.** La onda de los últimos 2 s con el techo dibujado y lo recortado en color de acento. Al lado, la curva de
transferencia con el punto de la muestra más fuerte. El techo se arrastra. Publica: pico de entrada, dB
recortados, pico de salida.

**Presets** (lo que no se dice, de fábrica):

| Preset | Para | Valores |
|---|---|---|
| **Master de trap** · Trap master | trap | `drive` 3 dB · `knee` 0,35 · `quality` 4x (2) |
| **808 y bombo juntos** · 808 and kick together | trap | `drive` 6 dB · `ceiling` −1 dB · `knee` 0,6 · `output` −2 dB |
| **Caja a raya** · Snare in check | reggaetón | `drive` 4 dB · `ceiling` −3 dB · `knee` 0,15 |
| **Batería redonda** · Rounded drums | boom bap | `drive` 5 dB · `ceiling` −2 dB · `knee` 0,8 · `output` −1 dB |
| **Bombo de almacén** · Warehouse kick | techno | `drive` 9 dB · `ceiling` −0,5 dB · `knee` 0,1 · `quality` 4x (2) · `output` −4 dB |

---

### 5.4 · Orbit Satura (`saturator`) — cuatro caracteres y armónicos para el 808

Referencia: [manual de Decapitator](https://www.soundtoys.com/wp-content/uploads/Decapitator-Manual.pdf): tono y corte
grave ANTES de la curva, corte de agudos DESPUÉS. Para el grave,
[RBass](https://waves.com/bass-plugins-and-sub-enhancers-compared).

| Clave | Español · inglés | Rango | Fábrica | Qué hace |
|---|---|---|---:|---|
| `style` | Estilo · Style | 0 Cinta (Tape) · 1 Tubo (Tube) · 2 Consola (Console) · 3 Transistor | Cinta | la curva |
| `drive` | Empuje · Drive | 0 a 36 dB | 9 | ganancia antes de la curva |
| `tone` | Tono · Tone | −1 a 1 | 0 | inclina ±6 dB alrededor de 700 Hz ANTES de la curva |
| `lowKeep` | Grave intacto · Keep lows | 20 a 300 Hz, *exp* | 20 | 20 = apagado; por debajo pasa limpio |
| `bass` | Armónicos del grave · Bass harmonics | 0 a 1 | 0 | para que el 808 se oiga en un móvil |
| `highCut` | Quitar agudos · High cut | 1000 a 20000 Hz, *exp* | 20000 | 20 kHz = apagado; va DESPUÉS de la curva |
| `match` | Igualar volumen · Match level | 0 Off · 1 On | On | compensa el nivel solo |
| `output` | Salida · Output | −12 a 12 dB | 0 |  |

**Algoritmo**

1. Si `lowKeep` > 20: LR4. El grave pasa limpio, retrasado 32 muestras, y se suma al final.
2. Tono: estantería grave de `−6·tone` dB y aguda de `+6·tone` dB, ambas en 700 Hz.
3. Empuje `k = 10^(drive/20)`. Subir ×2, FIR de compensación (a = 0,17) y curva por ADAA:

| Estilo | f(x) | Primitiva F(x) | Armónicos medidos (100 Hz, −12 dBFS, +12 dB) |
|---|---|---|---|
| Cinta | `tanh x`, con +5 dB en 3,2 kHz antes y −5 dB después | `\|x\| + ln(1+e^(−2\|x\|)) − ln 2` | solo impares: H3 −24, H5 −45 |
| Tubo | `(tanh(x+b) − tanh b)/(1 − tanh²b)`, b = 0,45 | la misma en `x+b` | H2 **−16**, H3 −28, H4 −35 |
| Consola | `x/√(1+x²)` | `√(1+x²)` | solo impares: H3 −22, H5 −40, H7 −57 |
| Transistor | `codo(x+0,12; 0,35) − 0,12` | la del codo en `x+0,12` | H2 −29, H3 −26, H4 −55 |

4. Bajar ×2. Estantería inversa (Cinta). Corte de agudos de 12 dB/oct si `highCut` < 19,5 kHz. Bloqueo de continua a
   10 Hz (`y = x − x₁ + R·y₁`, `R = 1 − 2π·10/sr`): Tubo y Transistor la generan.
5. **Igualar volumen**, en dos pasos:
   - una ganancia **fija**: `√(Σx²/Σy²)`, con `x` medio ciclo de seno de pico 0,25 en 32 puntos e
     `y = ½(f(kx) − f(−kx))`. Se calcula en `setParams`;
   - encima, una corrección lenta por RMS (400 ms) acotada a ±6 dB.
   Solo con la lenta, el primer golpe salía hasta a +7,8 dBFS. Con la fija, el pico no pasa del de la entrada.
6. **Armónicos del grave** (`bass` > 0), sin sobremuestrear porque todo queda bajo 1 kHz:

```
g  = mono, LR4 por debajo de fb        fb = lowKeep, o 120 Hz si está apagado
e  = envolvente de |g| (2 ms / 80 ms)
h  = ( tanh(3,5·g/(e + 0,001) + 0,6) − tanh 0,6 ) · e
h  = paso alto de 24 dB/oct en 1,2·fb; paso bajo de 12 dB/oct en 8·fb
salida += h · 10^((−24 + 24·bass)/20)
```

   Dividir por la envolvente hace que los armónicos sean los mismos a −3 y a −20 dBFS: medido. Con `bass` 0,6 y una
   nota de 49 Hz: H3 −27, H4 −31, H5 −32, H6 −34 dB. La fundamental no se mueve (±0,12 dB).

**Latencia** 32. **Coste** 117-263 ns; los armónicos, 41 más.
**Alias** medido (5 kHz a −6 dBFS): con empuje +12, −80 o menos en los cuatro; con +18, de −60 (Cinta) a −74 dB.
**Clics**: rampa en empuje y salida; cambiar de estilo funde 10 ms (dos curvas a la vez durante ese tiempo).
**Reservas**: `Oversampler` a ×2, once biquads, líneas de 32 por canal.

**Ventana.** La curva del estilo con el tramo que recorre la señal iluminado, y barras de H2 a H8 calculadas de la
curva, no del audio. Publica: RMS de entrada, pico, ganancia de compensación.

**Presets** (lo que no se dice, de fábrica):

| Preset | Para | Valores | Mezcla |
|---|---|---|---:|
| **808 en el móvil** · 808 on phones | trap | `style` Tubo (1) · `drive` 6 dB · `lowKeep` 110 Hz · `bass` 0,75 | 1 |
| **Voz con grano** · Gritty vocal | reggaetón y voz | `style` Tubo (1) · `drive` 10 dB · `tone` 0,15 · `lowKeep` 150 Hz · `highCut` 14000 Hz | 0,35 |
| **Sample a cinta** · Sample to tape | boom bap | `drive` 12 dB · `tone` −0,2 · `highCut` 12000 Hz | 1 |
| **Pegamento de batería** · Drum glue | boom bap y reggaetón | `style` Consola (2) · `drive` 7 dB | 1 |
| **Bombo sucio** · Dirty kick | techno | `style` Transistor (3) · `drive` 20 dB · `tone` −0,1 · `lowKeep` 60 Hz | 1 |

---

### 5.5 · Orbit De-esser (`deesser`) — las eses, sin tocar la voz

Está en las tres sesiones de voz del §1.4. Referencia:
[Pro-DS](https://www.fabfilter.com/help/pro-ds/using/basiccontrols).

| Clave | Español · inglés | Rango | Fábrica | Qué hace |
|---|---|---|---:|---|
| `freq` | Frecuencia · Frequency | 2000 a 12000 Hz, *exp* | 6000 | desde dónde se busca la «s» |
| `threshold` | Umbral · Threshold | −30 a 0 dB | −12 | RELATIVO: agudos frente al total |
| `range` | Reducción máxima · Max reduction | 0 a 18 dB | 8 |  |
| `attack` | Ataque · Attack | 0,2 a 10 ms, *exp* | 1 |  |
| `release` | Relajación · Release | 10 a 200 ms, *exp* | 40 |  |
| `band` | Zona · Band | 0 Solo las eses (Esses only) · 1 Toda la voz (Whole voice) | Solo las eses |  |
| `listen` | Oír lo quitado · Hear the cut | 0 Off · 1 On | Off |  |

**Algoritmo**

1. Detector de eses: paso alto de 24 dB/oct en `freq` (dos Butterworth, Q 0,7071). `es` = potencia `L² + R²` de esa banda,
   por un polo de 0,5 ms al subir y 12 al bajar.
2. Detector del total: `et` = potencia `L² + R²` sin filtrar, 4 / 60 ms.
3. **Umbral relativo**: `rel = 10·log10(es/et)`. Si `es > 2e−7` y `rel > umbral`:
   `objetivo = min(range, 1,5·(rel − umbral))` dB. Si no, 0. Se alisa con `attack` y `release`.
4. «Solo las eses»: estantería aguda **de polos fijos** en `0,7·freq`, sin recalcular coeficientes:

```
SVF TPT en 0,7·freq, Q 0,7071:  g = tan(π·f/sr), k = 1/Q, a1 = 1/(1+g(g+k)), a2 = g·a1, a3 = g·a2
  v3 = x − i2;  bp = a1·i1 + a2·v3;  lp = i2 + a2·i1 + a3·v3;  i1 = 2bp − i1;  i2 = 2lp − i2;  hp = x − k·bp − lp
G = 10^(−red/20);   y = x + (G − 1)·hp + k·(√G − 1)·bp
```

   Medido a −9 dB y 5 kHz: −2,5 dB en el corte, −8,0 una octava arriba, −0,2 una octava abajo.
5. «Toda la voz»: `y = x·G`.

El umbral relativo es lo que lo hace fácil: la misma perilla vale para una voz floja y para una gritada.
**Medido** con vocal y con «s» sintéticas a −12, −24 y −36 dB: la vocal cambia 0,00 dB y la «s» baja 7,9 en los
tres niveles. Falta probarlo con voz real.

**Latencia** 0. **Coste** 36-58 ns. **Clics**: la reducción va alisada. **Alias**: por eso el ataque no baja de
0,2 ms. **Reservas**: dos biquads y un SVF en pareja, seis bandas de 128.

**Dónde engancha.** Va dentro de la cadena vocal que ya existe (`packages/ui/src/editors/mixer/vocal-chain.ts`),
después del compresor y antes del brillo, y en «Para la voz» (`VOICE_FIRST`, `effect-groups.ts:44`).

**Ventana.** Los últimos 3 s de voz en gris con las eses en color de acento, y la reducción colgando del borde.
Publica: relación y reducción.

**Presets** (lo que no se dice, de fábrica):

| Preset | Para | Valores |
|---|---|---|
| **Voz de trap** · Trap vocal | trap | `freq` 6500 Hz · `threshold` −13 dB · `range` 9 dB |
| **Autotune brillante** · Bright tuned vocal | reggaetón | `freq` 7000 Hz · `threshold` −15 dB · `range` 10 dB · `release` 30 ms |
| **Rap grave** · Low rap voice | boom bap | `freq` 4800 Hz · `range` 7 dB |
| **Voz aguda** · High voice | voz | `freq` 7600 Hz · `threshold` −13 dB |
| **Hats que raspan** · Harsh hats | techno | `freq` 9000 Hz · `threshold` −6 dB · `range` 5 dB · `attack` 0,3 ms · `release` 60 ms |

---

### 5.6 · Orbit Multibanda (`multiband`) — subir lo flojo y bajar lo fuerte

La familia de OTT. Referencias:
[cortes de 88,3 Hz y 2,5 kHz](https://www.soundonsound.com/techniques/multiband-dynamics-plug),
[ratios y ganancias](https://www.edmprod.com/ott-plugin/),
[anchura de las ventanas](https://www.musicradar.com/music-tech/plugins/its-loud-in-your-face-and-got-more-punch-than-a-kangaroo-at-boxing-practice-what-is-ott-compression-and-how-do-you-use-it).

| Clave | Español · inglés | Rango | Fábrica | Qué hace |
|---|---|---|---:|---|
| `depth` | Cantidad · Amount | 0 a 1 | 0,4 | escala TODO en dB; no es una mezcla seco/mojado |
| `time` | Tiempo · Time | 0,1 a 10 x, *exp* | 1 | multiplica ataques y relajaciones |
| `up` | Subir lo flojo · Lift quiet | 0 a 1,3 | 1 |  |
| `down` | Bajar lo fuerte · Tame loud | 0 a 1 | 1 |  |
| `low` | Graves · Bass | −12 a 12 dB | 0 | nivel de la banda |
| `mid` | Medios · Mids | −12 a 12 dB | 0 |  |
| `high` | Agudos · Treble | −12 a 12 dB | 0 |  |
| `lowFreq` | Corte grave · Low split | 40 a 400 Hz, *exp* | 88 |  |
| `highFreq` | Corte agudo · High split | 1000 a 8000 Hz, *exp* | 2500 |  |
| `output` | Salida · Output | −12 a 12 dB | 0 |  |

**Constantes por banda** (entrada +5,2 dB en las tres):

| Banda | Umbral de arriba | Umbral de abajo | Ratio arriba | Ratio abajo | Ataque | Relajación | Ganancia |
|---|---:|---:|---:|---:|---:|---:|---:|
| Graves | −33,8 | −40,8 | 66,7:1 | 1:4,17 | 47,8 ms | 282 ms | +10,3 dB |
| Medios | −30,2 | −41,8 | 66,7:1 | 1:4,17 | 22,4 ms | 282 ms | +5,7 dB |
| Agudos | −35,5 | −40,8 | ∞ | 1:4,17 | 13,5 ms | 132 ms | +10,3 dB |

**Algoritmo**

1. Tres bandas LR4 con la grave compensada (C2).
2. Por banda, potencia media `½(L² + R²)` con un polo: ataque y relajación multiplicados por `time`.
   `nivel = 10·log10(e) + 5,2`.
3. Cada **4 muestras**:

```
si nivel > arriba:  r = (arriba − nivel)·(1 − 1/ratioArriba)·down
si nivel < abajo:   r = (abajo − nivel)·(1 − 1/4,17)·up
                    y por debajo de −66 dB se apaga: r ·= max(0, 1 − (−66 − nivel)/12)
ganancia (dB) = depth·(r + 5,2 + gananciaBanda) + nivelDeBanda
```

   El apagado evita subir 30 dB el ruido de fondo y la cola de la reverb. OTT no lo hace.
4. La ganancia va en rampa lineal entre puntos de control. Sumar las tres bandas. `output`.

`depth` escala **los decibelios**. No usar la mezcla del slot para eso: con cruce LR4 el seco y el mojado no están en
fase y se cancelan en los cortes. En esta ventana la perilla de mezcla se esconde.

**Latencia** 0. **Coste** 75-90 ns. **Alias y clics**: ganancia lenta y en rampa; no hace falta más.
**Reservas**: nueve biquads en pareja, seis bandas de 128.

**Medido.** Con `depth` 0, el nivel cambia 0,0000 dB. Medios a `depth` 1: −40 dB sale a −29, −20 a −24, −10 a −23. A
0,5: −40 sale a −34,5 y −20 a −22,9. El punto neutro está en unos −20 dBFS por banda.

**Ventana.** Tres columnas del ancho de su banda, con el nivel como relleno y la ganancia como barra que sube o baja.
Los cortes se arrastran. Publica: 3 niveles y 3 ganancias.

**Presets** (lo que no se dice, de fábrica):

| Preset | Para | Valores |
|---|---|---|
| **Melodía que brilla** · Shiny melody | trap | `depth` 0,35 · `low` −3 dB · `high` 1 dB |
| **Sinte de perreo** · Perreo synth | reggaetón | `depth` 0,45 · `time` 0,8 · `low` −4 dB · `mid` 1 dB |
| **Batería con aire** · Airy drums | boom bap | `depth` 0,2 · `time` 0,5 · `up` 0,8 · `low` 1 dB · `high` −1 dB |
| **Rave al máximo** · Full rave | techno y rave | `depth` 0,85 · `time` 0,4 · `high` −1 dB |
| **Voz al frente** · Vocal up front | voz | `depth` 0,18 · `time` 1,3 · `up` 0,7 · `low` −4 dB · `high` −2 dB · `lowFreq` 160 Hz · `highFreq` 4500 Hz |

---

### 5.7 · Orbit Placa (`plate`) — la reverb de voz y caja

La de hoy (`reverb`) es un Freeverb con entrada **mono**: lo que solo está en los lados sale en silencio. Esta es
la placa de Dattorro con entrada estéreo. Referencia:
[Effect Design, parte 1](https://ccrma.stanford.edu/%7Edattorro/EffectDesignPart1.pdf). La reverb que se agacha con
la voz sale de la mezcla de [Metro Boomin](https://www.soundonsound.com/techniques/inside-track-metro-boomin-heroes-villains).

| Clave | Español · inglés | Rango | Fábrica | Qué hace |
|---|---|---|---:|---|
| `decay` | Caída · Decay | 0,2 a 12 s, *exp* | 1,8 | RT60: los segundos que dura |
| `size` | Tamaño · Size | 0,5 a 1,6 | 1 | cambiarlo rehace la cola; *fijo* |
| `predelay` | Pre-retardo · Pre-delay | 0 a 200 ms | 20 |  |
| `lowCut` | Quitar graves · Low cut | 20 a 1000 Hz, *exp* | 180 |  |
| `highCut` | Quitar agudos · High cut | 1000 a 20000 Hz, *exp* | 9000 |  |
| `damp` | Apagar agudos · Damping | 1000 a 20000 Hz, *exp* | 6500 | dentro del lazo: los agudos mueren antes |
| `mod` | Movimiento · Motion | 0 a 1 | 0,5 |  |
| `width` | Anchura · Width | 0 a 1,5 | 1 |  |
| `duck` | Apartarse · Duck | 0 a 18 dB | 0 | la cola baja mientras suena la fuente |
| `duckRelease` | Volver · Duck release | 50 a 800 ms, *exp* | 250 |  |

**Algoritmo.** `e = sr/29761`. Los largos de los difusores se multiplican por `e`; los del tanque, por `e·size`.

1. Pre-retardo (anillo de 0,26 s) → paso alto `lowCut` → paso bajo `highCut`, ambos de 12 dB/oct.
2. **Cuatro difusores por canal**, con largos distintos a izquierda y derecha:

```
L: 142, 107, 379, 277     R: 151, 113, 389, 283     g: 0,75  0,75  0,625  0,625
D = linea[largo];  v = x − g·D;  linea ← v;  x = D + g·v
```

3. **Tanque**: dos mitades cruzadas. `mitad A` recibe el canal izquierdo; `mitad B`, el derecho.

```
v = entrada + decay·(salida de la OTRA mitad)
pasatodo modulado  672 (A) / 908 (B):   D = linea[largo + exc·lfo] (lectura lineal);  w = v + 0,7·D;  linea ← w;  v = D − 0,7·w
retardo            4453 / 4217
amortiguación      z = v + k·(z − v),  k = e^(−2π·damp/sr);   v = z·decay
pasatodo           1800 / 2656:         D = linea[largo];  u = v − g·D;  linea ← u;  v = D + g·u     g = clamp(decay + 0,15; 0,25…0,5)
retardo            3720 / 3163          → salida de esta mitad
```

   `lfo` = seno en A y coseno en B, a 0,9 Hz. `exc = 12·e·mod` muestras.
4. **Caída en segundos de verdad**: `decay = 10^(−0,5441·size/RT60)`. Medido: pedir 0,6 · 1,2 · 1,8 · 3,5 · 6 s da
   0,62 · 1,21 · 1,79 · 3,34 · 5,60.
5. **Tomas** (`A1`, `A2`, `A3` = retardos de 4453, 1800 y 3720; `B1`, `B2`, `B3` = 4217, 2656 y 3163):

```
yL = 0,6·( B1[266] + B1[2974] − B2[1913] + B3[1996] − A1[1990] − A2[187] − A3[1066] )
yR = 0,6·( A1[353] + A1[3627] − A2[1228] + A3[2673] − B1[2111] − B2[335] − B3[121] )
```

6. **Apartarse**: envolvente de la entrada (10 ms / `duckRelease`), en dB;
   `h = clamp((dB + 40)/20; 0…1)`; ganancia `10^(−duck·h²·(3 − 2h)/20)`.
7. Anchura en medio/lados: `S·width`.

**Medido.** Con señal solo en los lados, el nivel de salida es el mismo que en el centro (0,0 dB; la reverb de hoy da
−335). Con el mismo ruido, −3,1 dB: entre la Reverb y el Convolver de hoy.

**Latencia** 0. **Coste** 162-232 ns. **Alias**: ninguno. **Clics**: `size` cambia los largos, así que es `static` y
funde 10 ms: baja la salida a cero, cambia, sube. La lectura modulada es continua.
**Reservas**: unos 1 MB por instancia a 48 kHz (18 líneas de potencia de 2). El prototipo crea un array y una función
por muestra: al portarlo hay que escribir las tomas y las dos mitades a mano dentro del bucle.

**Ventana.** La caída dibujada en el tiempo: tres curvas (graves, medios, agudos). El principio se arrastra para el
pre-retardo y el final para la caída. Encima, cuánto se aparta. Publica: nivel de la cola y agache.

**Presets** (lo que no se dice, de fábrica):

| Preset | Para | Valores | Mezcla |
|---|---|---|---:|
| **Placa de voz** · Vocal plate | trap y voz | `decay` 1,4 s · `predelay` 35 ms · `lowCut` 250 Hz · `highCut` 8000 Hz · `duck` 6 dB | 0,22 |
| **Adlibs lejos** · Distant ad-libs | trap | `decay` 3,2 s · `size` 1,2 · `predelay` 60 ms · `lowCut` 350 Hz · `highCut` 6000 Hz · `duck` 3 dB | 0,45 |
| **Caja de dembow** · Dembow snare | reggaetón | `decay` 0,7 s · `size` 0,6 · `predelay` 8 ms · `lowCut` 300 Hz · `highCut` 10000 Hz · `mod` 0,3 | 0,25 |
| **Caja de sótano** · Basement snare | boom bap | `decay` 0,9 s · `size` 0,7 · `predelay` 12 ms · `lowCut` 400 Hz · `highCut` 5000 Hz · `damp` 3500 Hz · `width` 0,7 | 0,2 |
| **Nave industrial** · Warehouse | techno | `decay` 5 s · `size` 1,5 · `predelay` 10 ms · `lowCut` 250 Hz · `highCut` 5500 Hz · `damp` 4000 Hz · `mod` 0,7 · `width` 1,2 | 0,35 |

---

### 5.8 · Orbit Suave (`smooth`) — quitar durezas y hacer sitio a la voz

Dos plugins en uno porque el motor es el mismo:
[soothe2](https://oeksound.com/manuals/soothe2/) y
[Trackspacer](https://www.musictech.com/reviews/wavesfactory-trackspacer-review/). En la mezcla de Metro Boomin sale dos
veces: en la voz y en el bajo con el bombo en sidechain.

| Clave | Español · inglés | Rango | Fábrica | Qué hace |
|---|---|---|---:|---|
| `mode` | Modo · Mode | 0 Quitar durezas (Tame harshness) · 1 Hacer sitio (sidechain) (Make room (sidechain)) | Quitar durezas |  |
| `depth` | Cantidad · Amount | 0 a 1 | 0,5 |  |
| `tolerance` | Tolerancia · Tolerance | 1 a 9 dB | 3 | cuánto puede sobresalir un pico antes de tocarlo |
| `range` | Reducción máxima · Max reduction | 3 a 24 dB | 12 |  |
| `attack` | Ataque · Attack | 1 a 100 ms, *exp* | 10 | por debajo de 10,7 ms es inmediato (un marco) |
| `release` | Relajación · Release | 20 a 500 ms, *exp* | 80 |  |
| `from` | Desde · From | 60 a 2000 Hz, *exp* | 200 |  |
| `to` | Hasta · To | 2000 a 20000 Hz, *exp* | 12000 |  |
| `listen` | Oír lo quitado · Hear the cut | 0 Off · 1 On | Off |  |

**Algoritmo**

1. STFT de `N` = 2048 (4096 a 88-96 kHz), salto 512, ventana de Hann al analizar y al sintetizar, y `÷1,5`.
2. **Una sola FFT** para los dos canales: `x = L + i·R`. La ganancia es real e igual en `k` y en `N−k`, así que los
   canales no se mezclan.
3. Espectro en dB: `p[k] = 10·log10( ½·(|X[k]|² + |X[N−k]|²)·4/N² + 1e−14 )`.
4. `fino[k]` = media de `p` en ±1/24 de octava. `envolvente[k]` = media en ±1/2 octava. Las dos con sumas
   acumuladas: dos restas por banda.
5. Recorte por banda, en dB:

```
Quitar durezas:  c = min(range, max(0, fino − envolvente − tolerance)·depth·1,6)
Hacer sitio:     fino es el del sidechain;  ref = su máximo
                 c = (ref < −70) ? 0 : clamp((fino − (ref − 30))/24; 0…1)·depth·range
c ·= peso:       1 entre `from` y `to`, y baja a 0 en media octava por fuera
```

6. Un polo por marco: `cut = c + k·(cut − c)`, `k = e^(−1/max(0,05; t·sr/512))`, con `t` de ataque o relajación.
7. Suavizar `cut` en ±1/24 de octava, ganancia `g = 10^(−cut/20)`. «Oír lo quitado»: `1 − g`.

**Medido.** Con `depth` 0 devuelve la entrada con error 4,5e−8. Un pico de +12,3 dB baja a +9,1 / +6,1 / +2,3 dB con 30 /
60 / 100 %, y 1 kHz solo cambia de −0,3 a −0,9. Haciendo sitio a 6 dB: −5,3 a −5,9 dB entre 600 y 2500 Hz.

**Latencia** 2048 (43 ms). Se compensa sola en la mezcla, pero no vale para monitorizar: `notLive` (C7).
**Coste** 345-371 ns de media; concentrado, 0,18 ms en uno de cada cuatro bloques (el 7 % de su presupuesto).
**Alias y clics**: solapamiento del 75 %. **Reservas**: 11 `Float32Array` de 2048, 7 `Float64Array` de 1025 y 4 tablas de índices.
Usa `packages/engine/src/dsp/fft.ts`.

**Ventana.** El espectro con una cortina que cuelga donde recorta. El rango se arrastra por los bordes. En «Hacer sitio»,
el espectro del sidechain por detrás. Publica: 48 bandas.

**Presets** (lo que no se dice, de fábrica):

| Preset | Para | Valores |
|---|---|---|
| **El beat hace sitio a la voz** · Beat makes room for the vocal | trap y reggaetón | `mode` Hacer sitio (sidechain) (1) · `depth` 1 · `range` 4 dB · `attack` 15 ms · `release` 140 ms · `from` 250 Hz · `to` 8000 Hz |
| **El 808 hace sitio al bombo** · 808 makes room for the kick | trap | `mode` Hacer sitio (sidechain) (1) · `depth` 1 · `range` 8 dB · `attack` 1 ms · `release` 60 ms · `from` 60 Hz · `to` 2000 Hz |
| **Voz sin pitidos** · Vocal without whistles | reggaetón y voz | `depth` 0,45 · `range` 9 dB · `from` 800 Hz · `to` 9000 Hz |
| **Sample limpio** · Clean sample | boom bap | `depth` 0,35 · `tolerance` 4 dB · `range` 8 dB · `from` 1500 Hz |
| **Acid sin dolor** · Painless acid | techno | `depth` 0,6 · `tolerance` 2,5 dB · `attack` 5 ms · `release` 50 ms · `from` 1000 Hz |

---

### 5.9 · Orbit Glue (`glue`) — pegar la batería y el master

El compresor de bus, con pocos botones y todos por pasos. Referencia:
[manual del SSL 4000 G](https://help.uaudio.com/hc/en-us/articles/30847649785748-SSL-4000-G-Bus-Compressor-Manual) y
[cuánto comprimir](https://www.waves.com/how-to-use-ssl-bus-compressor-classic-mix-glue).

| Clave | Español · inglés | Rango | Fábrica | Qué hace |
|---|---|---|---:|---|
| `threshold` | Umbral · Threshold | −40 a 0 dB | −16 |  |
| `ratio` | Ratio | 0 1.5:1 · 1 2:1 · 2 4:1 · 3 10:1 | 2:1 | el codo va con él: 12, 10, 6 y 2 dB |
| `attack` | Ataque · Attack | 0 0.1 ms · 1 0.3 ms · 2 1 ms · 3 3 ms · 4 10 ms · 5 30 ms | 10 ms |  |
| `release` | Relajación · Release | 0 0.1 s · 1 0.3 s · 2 0.6 s · 3 1.2 s · 4 Auto | Auto | Auto: rápido tras un golpe, lento tras un tramo |
| `makeup` | Compensar · Makeup | 0 a 18 dB | 0 |  |
| `scHp` | Filtro del detector · Detector filter | 20 a 300 Hz, *exp* | 90 | 20 = apagado; que el 808 no lo dispare |

**Algoritmo**

1. Detector: el propio audio o el sidechain, por un paso alto de 12 dB/oct en `scHp` (Q 0,7071). `x = máximo(|L|,|R|)`.
2. Curva en dB. `ov = 20·log10(x) − threshold`, `s = 1 − 1/ratio`, codo `W` ligado al ratio: 12, 10, 6 y 2 dB.

```
2·ov > W:             c = s·ov
−W < 2·ov ≤ W:        c = s·(ov + W/2)² / (2W)
si no:                c = 0
```

3. Suavizar **la reducción en dB**, no la señal: `g = c + k·(g − c)`.
4. **Auto**: dos en paralelo y gana la mayor. La rápida, con el ataque elegido y 90 ms de soltada. La lenta, 250 ms y
   1,6 s. Medido: tras un golpe vuelve en 90 ms; tras un tramo largo, en 1354.
5. Salida = entrada · `10^((makeup − g)/20)`.

**Medido.** 2:1 con umbral −18: a −12, −6 y 0 dBFS reduce 2,4, 5,2 y 8,1 dB. A 4:1, 3,6, 7,9 y 12,2. El filtro del
detector es lo que lo salva en trap: con un 808 debajo, la caja baja 9,4 dB sin filtro, 2,7 a 90 Hz y 1,0 a 150.

**Latencia** 0. **Coste** 40 ns. **Alias**: con ataque de 0,1 ms deforma algo el grave, como el de verdad. **Clics**:
`makeup` en rampa. **Reservas**: un biquad en pareja y dos bandas de 128.

**Ventana.** Una aguja de 0 a 20 dB y, debajo, la reducción de los últimos 3 s. Publica: reducción.

**Presets** (lo que no se dice, de fábrica):

| Preset | Para | Valores | Mezcla |
|---|---|---|---:|
| **Batería de trap** · Trap drums | trap | `threshold` −14 dB · `ratio` 4:1 (2) · `release` 0.1 s (0) · `scHp` 120 Hz · `makeup` 1,5 dB | 1 |
| **Dembow pegado** · Glued dembow | reggaetón | `release` 0.3 s (1) · `scHp` 100 Hz · `makeup` 1 dB | 1 |
| **Bus boom bap** · Boom bap bus | boom bap | `threshold` −20 dB · `ratio` 4:1 (2) · `attack` 3 ms (3) · `release` 0.1 s (0) · `scHp` 60 Hz · `makeup` 4 dB | 1 |
| **Aplastar en paralelo** · Parallel smash | techno | `threshold` −30 dB · `ratio` 10:1 (3) · `attack` 0.1 ms (0) · `release` 0.1 s (0) · `scHp` 40 Hz · `makeup` 10 dB | 0,3 |
| **Master con calma** · Gentle master | todos | `threshold` −12 dB · `attack` 30 ms (5) · `makeup` 0,5 dB | 1 |

---

### 5.10 · Orbit Golpe (`transient`) — más pegada o menos cola

Da igual lo fuerte que suene: no tiene umbral. Referencia:
[SPL Transient Designer](https://www.soundonsound.com/reviews/spl-transient-designer).

| Clave | Español · inglés | Rango | Fábrica | Qué hace |
|---|---|---|---:|---|
| `attack` | Ataque · Attack | −1 a 1 | 0,3 | hasta +17 dB en los primeros 10 ms |
| `sustain` | Cuerpo · Sustain | −1 a 1 | 0 | la cola y la sala |
| `band` | Zona · Band | 0 Todo (Everything) · 1 Solo graves (Lows only) · 2 Solo agudos (Highs only) | Todo |  |
| `split` | Corte · Crossover | 60 a 5000 Hz, *exp* | 200 | con una zona elegida |
| `output` | Salida · Output | −12 a 12 dB | 0 |  |

**Algoritmo**

1. `d = 20·log10(máximo(|L|,|R|))`, con suelo en −90 dB.
2. Cuatro seguidores **en dB** (ataque / soltada en ms): `f1` 0,4 / 20 · `f2` 18 / 20 · `s1` 0,1 / 45 · `s2` 0,1 / 350.
3. `ga = clamp(f1 − f2; 0…24)` y `gs = clamp(s2 − s1; 0…24)`.
4. Ganancia de ataque: `attack·ga·0,75` dB, por un polo de 0,7 ms.
5. Ganancia de cuerpo: `min(12, sustain·gs)` dB. Hacia cero, polo de 0,1 ms; alejándose, de 4 ms. Sin esa diferencia el
   cuerpo se colaba en el golpe siguiente.
6. Si `s2 < −70`, las dos valen 0: no levanta el ruido entre golpes.
7. Zona: LR4 en `split`; el detector y la ganancia miran solo su banda.

**Medido.** `attack` +0,5 / −0,5 / +1: +8,6 / −8,2 / +17,3 dB en los primeros 10 ms. `sustain` +0,5: +5,8 dB entre 200 y
400 ms y solo +0,1 en el golpe. Zona de graves a +0,5: el bombo sube 1,8 dB y el hat, 0,0.

**Latencia** 0. **Coste** 35-47 ns. **Alias**: la ganancia se mueve en 0,7 ms, no hace falta sobremuestrear.
**Reservas**: un cruce de dos bandas y cuatro bandas de 128.

**Aviso.** Sube picos por definición (hasta +2,7 dBFS en los presets). La ventana ofrece «Añadir Clip detrás».

**Ventana.** El último golpe, antes en gris y después en acento, superpuestos. Se tira hacia arriba del ataque o de la cola.
Publica: nivel y las dos ganancias.

**Presets** (lo que no se dice, de fábrica):

| Preset | Para | Valores |
|---|---|---|
| **Bombo que pega** · Hard-hitting kick | trap | `sustain` −0,2 · `output` −1 dB |
| **808 más corto** · Shorter 808 | trap | `attack` 0 · `sustain` −0,5 |
| **Caja seca** · Dry snare | reggaetón | `attack` 0,25 · `sustain` −0,4 |
| **Loop con sala** · Roomy loop | boom bap | `attack` 0,1 · `sustain` 0,35 · `output` −1 dB |
| **Bombo redondo** · Rounded kick | techno | `attack` −0,25 · `sustain` 0,2 · `band` Solo graves (1) · `split` 180 Hz |

---

### 5.11 · Orbit Retro (`retro`) — sampler, vinilo y casete en uno

El sonido del boom bap y de las intros. Referencias:
[manual de RC-20](https://assets.xlnaudio.com/documents/rc-20-retro-color_manual.pdf) y
[el SP-1200](https://www.musicradar.com/news/sp950-emulates-the-gritty-sound-of-the-e-mu-sp-1200-sampler-in-a-plugin).
Junta `vinyl` y `bitcrush`, que siguen existiendo, y añade lo que falta: que el ruido **siga** a la música.

| Clave | Español · inglés | Rango | Fábrica | Qué hace |
|---|---|---|---:|---|
| `machine` | Muestreo · Sampling | 0 Limpio (Clean) · 1 12 bits a 26 kHz (12-bit 26 kHz) · 2 12 bits a 40 kHz (12-bit 40 kHz) · 3 8 bits a 22 kHz (8-bit 22 kHz) · 4 8 bits a 11 kHz (8-bit 11 kHz) | Limpio | convertidor antiguo |
| `drive` | Empuje · Drive | 0 a 18 dB | 4 |  |
| `noise` | Ruido · Noise | 0 a 1 | 0,3 |  |
| `noiseType` | Tipo de ruido · Noise type | 0 Vinilo (Vinyl) · 1 Cinta (Tape) · 2 Sala (Room) | Vinilo |  |
| `follow` | Seguir la música · Follow the music | 0 a 1 | 1 | 1 = sin música no hay ruido |
| `wow` | Vaivén · Wow | 0 a 1 | 0,25 | lento, hasta 26 cents |
| `flutter` | Temblor · Flutter | 0 a 1 | 0,15 | rápido, hasta 14 cents |
| `dropouts` | Huecos de cinta · Dropouts | 0 a 1 | 0 |  |
| `lowCut` | Quitar graves · Low cut | 20 a 1000 Hz, *exp* | 30 |  |
| `highCut` | Quitar agudos · High cut | 1000 a 20000 Hz, *exp* | 14000 |  |
| `magnitude` | Todo a la vez · Magnitude | 0 a 1,5 | 1 | escala empuje, ruido, vaivén, temblor y huecos juntos |
| `output` | Salida · Output | −12 a 12 dB | 0 |  |

**Algoritmo**, en este orden. `M = magnitude`.

1. **Vaivén y temblor.** Línea de 4096, lectura Hermite. Dos senos: 0,62 y 6,8 Hz.
   Profundidad en muestras `C·(ln2/1200)·sr/(2π·f)`, con `C = 26·wow·M` y `C = 14·flutter·M` cents. Retardo medio:
   4 + las dos profundidades.
2. **Empuje.** `k = 10^(drive·M/20)`; `y = u/√(1+u²)/k^0,6`, `u = k·x`. Suave: no necesita sobremuestreo hasta 18 dB.
3. **Ruido.** Xorshift distinto por canal. Vinilo: 900-7000 Hz. Cinta: 120-9000. Sala: 40-2500.
   Nivel `−66 + 42·noise` dB, `·M`.
   Solo Vinilo: chisporroteo. Cada muestra, con probabilidad `0,00016·noise·M·(48000/sr)` nace uno de amplitud
   `(0,3 + 0,7·|azar|)·6`; decae `·0,93` por muestra (a 48 kHz) y multiplica a otro azar.
4. **Seguir.** `ganancia del ruido = 1 − follow + follow·min(1, 4·env)`, `env` = pico de la entrada (5 / 180 ms). Vale para
   el ruido **y** el chisporroteo.
5. **Muestreo.** Convertidor con reparto de área. Es lo que evita el alias basto del `bitcrush`:

| Opción | Frecuencia | Bits | Reconstructor (Butterworth 6.º: Q 0,5176 · 0,7071 · 1,9319) |
|---|---:|---:|---:|
| 12 bits a 26 kHz | 26 040 | 12 | 10,9 kHz |
| 12 bits a 40 kHz | 40 000 | 12 | 17 kHz |
| 8 bits a 22 kHz | 22 050 | 8 | 9,2 kHz |
| 8 bits a 11 kHz | 11 025 | 8 | 4,8 kHz |

```
inc = frecuencia/sr;  q = 2^(bits−1);  ph += inc
si ph ≥ 1:  ph −= 1;  t = ph/inc                         (hace cuánto tocaba tomar la muestra)
            nuevo = round( (x + (x₁ − x)·t)·q ) / q       (la entrada en ese instante exacto)
            y = viejo + (nuevo − viejo)·t;  viejo = nuevo (reparte el escalón entre dos muestras)
si no:      y = viejo
```

6. **Huecos de cinta.** Cada 0,25-1,85 s, un hueco de 20-110 ms que baja hasta `1 − 0,7·dropouts·M·|azar|`, por un polo de
   12 ms.
7. Paso alto `lowCut`, paso bajo `highCut` (12 dB/oct) y `output` en rampa.

**Medido.** Desvío máximo 26,2 y 14,0 cents. Con «Seguir» a 1 y sin música, −200 dB; con 0, −64. El `vinyl` de hoy suena a
−43 dBFS con el transporte parado. Imágenes del muestreo: de −33 a −43 dB, que son parte del sonido.

**Latencia** 0. **Aviso**: el vaivén retrasa de media hasta 190 muestras con todo a tope (4 ms). No se declara, porque se
mueve. **Coste** 116-124 ns. **Reservas**: dos líneas de 4096, siete biquads en pareja, cuatro bandas de 128.

**Ventana.** Una tira de onda que pasa, con el ruido encima y una línea que ondula con el vaivén. Perilla grande de «Todo a la
vez». Publica: vaivén, nivel de ruido, hueco.

**Presets** (lo que no se dice, de fábrica):

| Preset | Para | Valores |
|---|---|---|
| **Sampler del 87** · 1987 sampler | boom bap | `machine` 12 bits a 26 kHz (1) · `drive` 5 dB · `noise` 0 · `wow` 0 · `flutter` 0 · `highCut` 12000 Hz |
| **Vinilo de mercadillo** · Flea-market vinyl | boom bap | `drive` 3 dB · `noise` 0,55 · `wow` 0,45 · `flutter` 0,2 · `lowCut` 60 Hz · `highCut` 9000 Hz |
| **Casete en el coche** · Car cassette | trap | `drive` 7 dB · `noiseType` Cinta (1) · `wow` 0,3 · `flutter` 0,4 · `dropouts` 0,25 · `lowCut` 90 Hz · `highCut` 8500 Hz |
| **Intro de teléfono** · Phone intro | reggaetón | `machine` 8 bits a 11 kHz (4) · `drive` 9 dB · `noise` 0,1 · `noiseType` Sala (2) · `wow` 0 · `flutter` 0 · `lowCut` 450 Hz · `highCut` 3400 Hz · `output` 5 dB |
| **Pad gastado** · Worn pad | techno | `noise` 0,2 · `noiseType` Cinta (1) · `wow` 0,6 · `flutter` 0,1 · `dropouts` 0,4 · `highCut` 7000 Hz |

---

### 5.12 · Orbit Doble (`doubler`) — la voz ancha sin grabar otra toma

Referencia: [MicroShift](https://www.soundonsound.com/reviews/soundtoys-microshift). Desafinación **constante**: no es un
chorus, no se oye girar.

| Clave | Español · inglés | Rango | Fábrica | Qué hace |
|---|---|---|---:|---|
| `voices` | Voces · Voices | 0 2 · 1 4 | 2 |  |
| `detune` | Desafinar · Detune | 0 a 30 cents | 9 | una voz sube y otra baja lo mismo |
| `delay` | Retardo · Delay | 5 a 40 ms | 14 |  |
| `lowKeep` | Grave intacto · Keep lows | 20 a 2000 Hz, *exp* | 150 | por debajo no se dobla: el centro queda firme |
| `width` | Anchura · Width | 0 a 1 | 1 |  |
| `level` | Nivel · Level | −24 a 6 dB | −6 | de los dobles; el original no se toca |

**Algoritmo.** Salida = **original + dobles·level**. El original no se retrasa ni se toca. En esta ventana no hay mezcla
seco/mojado.

1. Los dobles pasan por un paso alto de 24 dB/oct en `lowKeep`: el centro del grave queda firme.
2. Voces: desafinación `+c, −c, +0,55c, −0,55c`; retardo `delay × 1 / 1,31 / 1,83 / 2,27`; paneo
   `−1, +1, −0,5, +0,5 × width`. Con 2 voces, las dos primeras. Las voces 1 y 3 leen el canal izquierdo; 2 y 4, el
   derecho.
3. Cada voz, dos cabezas en una ventana de `W` = 30 ms:

```
f −= (2^(cents/1200) − 1)/W      (f vive en 0…1 y da la vuelta; empieza en 0 · 0,23 · 0,46 · 0,69)
cabeza 1 en  2 + delay + f·W          cabeza 2 en  2 + delay + frac(f + 0,5)·W
tri = f < 0,5 ? 2f : 2 − 2f;   z = clamp((tri − 0,25)·2; 0…1);   a = z²·(3 − 2z);   b = 1 − a
voz = a·cabeza1 + b·cabeza2           (lectura Hermite)
```

4. Paneo de potencia constante: `√(½(1−p))` y `√(½(1+p))`. Con 4 voces, `×0,7071`.

**Medido.** ±8,9 cents al pedir 9. Correlación entre los dos dobles, −0,001. En mono, los dobles bajan 4,6 dB y el original
queda entero: no se vacía la voz en un móvil.

**Latencia** 0. **Coste** 40 ns con 2 voces, 66 con 4. **Clics**: las ventanas suman 1; `delay` y `width` en rampa.
**Reservas**: dos anillos de 0,2 s, un paso alto doble.

**Ventana.** El campo estéreo visto desde arriba: el original en el centro y un punto por voz, que se arrastra (a los lados,
anchura; arriba, retardo). Publica: nivel de cada voz.

**Presets** (lo que no se dice, de fábrica):

| Preset | Para | Valores |
|---|---|---|
| **Estribillo ancho** · Wide hook | trap | `voices` 4 (1) · `detune` 12 cents · `delay` 16 ms · `level` −5 dB |
| **Coro de perreo** · Perreo chorus | reggaetón | `voices` 4 (1) · `delay` 20 ms · `lowKeep` 250 Hz |
| **Rap en el centro** · Centred rap | boom bap | `detune` 5 cents · `delay` 10 ms · `width` 0,5 · `level` −12 dB |
| **Doble discreto** · Subtle double | voz | `detune` 6 cents · `delay` 12 ms · `level` −10 dB |
| **Lead abierto** · Open lead | techno | `voices` 4 (1) · `detune` 18 cents · `delay` 8 ms · `lowKeep` 300 Hz · `level` −3 dB |

---

## 6. Los 17 de hoy: qué mejorar

Todo lo que cambia el sonido va en un **parámetro nuevo**. En las tablas, «hoy» es el valor por defecto (el de los
proyectos que ya existen) y «nuevo», con el que nace un efecto recién puesto (§7). Donde pone «igual», no hay
diferencia.

### 6.1 Arreglos sin parámetro (no tocan un proyecto en reposo)

| Qué | Cómo | Medido con el arreglo |
|---|---|---|
| **Encender y apagar** (`kernel-core.ts:2688`; PLG-07) | «Apagado» = mezcla 0. Llegar en 10 ms con `h = m²(3 − 2m)`; al llegar, dejar de procesar | EQ −83 dB, compresor −58, distorsión −59, limitador −65, Autotune −80. Hoy, −3 a +15 |
| **La línea del seco** (`alignDry`, `:3040`) | Si el efecto tiene latencia, escribir en ella **siempre**, también con mezcla 1. Si no, al apagarlo suena un hueco | sin esto: limitador −32, Autotune **−6 dB** |
| **Compensación de las demás pistas** (`PdcDelay`, `:236`) | Al cambiar `delay`: esperar a tener historia y fundir 10 ms entre las dos lecturas (Apéndice A.5) | −85 dB. Hoy, −9 y −7 |
| **Ganancias a escalones**: `limiter.gain`, `compressor.makeup`, `distortion.output` y `drive`, `stereo.gain` y `width` | Rampa lineal de un bloque entre el valor anterior y el nuevo. En el primer `setParams`, sin rampa: si no, el golden se mueve | en el limitador nuevo, +1 dB: −60 dB. Hoy, −18 |
| **Delay: `Time` sonando** (`effects.ts:435`) | Dos lecturas y 30 ms de fundido. Un cambio a mitad de fundido espera | salto 0,0122: el del propio tono. De golpe, 0,109 |
| **Cadena de ENTRADA** (`kernel-core.ts:4588-4612`; PLG-09) | Una línea de seco por ruta y hueco, creada en `rebuildInputChains` (`kernel-core.ts:3486`). Test en `input-fx-kernel.test.ts` | — |
| **Vinilo parado** (`effects.ts:380`) | Con el transporte parado, el ruido sigue a la música: `ganancia = min(1, 4·env)` | en Retro, −200 dB |
| **Phaser** (`effects.ts:663`, `:670`) | Coeficientes cada 8 muestras, con rampa. Golden a −81 dB: se acepta a sabiendas | de 93 a 35 ns |

Efectos con cola: una reverb apagada no debe sonar al volver a encenderla (PLG-08). `reset()` al acabar el fundido.

### 6.2 Orbit Limiter — la mejora que más se oye

| Clave | Español · inglés | Valores | Hoy | Nuevo |
|---|---|---|---|---|
| `mode` | Modo · Mode | Clásico, Suave · Classic, Smooth (fijo) | Clásico | **Suave** |

**Suave** (código en A.3): anticipación 96 muestras, mantenimiento 12 ms, dos medias móviles de 48, y soltada doble: la
rápida es `release`; la lenta sube en 300 ms y vuelve en 12·`release`. Latencia 96, o 104 con true peak. El detector de pico
real pasa de ×4 con 8 coeficientes a ×8 con 16.

| | Clásico (hoy) | Suave |
|---|---:|---:|
| THD de un 808 a +6 dB (35-100 Hz) | 1,75 % (50 Hz) | **0,000 %** |
| Mayor caída de ganancia por muestra | 3,51 dB | **0,16 dB** |
| Tras un golpe de 5 ms, vuelve en | — | 81 ms |
| Tras 1 s fuerte, vuelve en | — | 980 ms |
| Batería a +9 dB, techo −0,3 | — | pico −0,3000 dBFS |
| Sin llegar al techo | — | idéntico a la entrada |
| Coste | 14 ns | 23-37; con true peak, 55-349 |

Publica la reducción. Fuente del método: <https://signalsmith-audio.co.uk/writing/2022/limiter/>.

**Aparte: el master de techno y rave pasa de 0 dBTP** (+1,4 y +1,8, anotado en `docs/PLAN.md:45`). `LIMITER`
(`genres.ts:278`) no lleva true peak; los urbanos sí (`:283`). Con Suave y true peak queda entre −0,92 y −1,09 dBTP con
techo −1. Pide oído.

### 6.3 Orbit Drive (`distortion`) — sin alias y sin trampa de volumen

| Clave | Español · inglés | Valores | Hoy | Nuevo |
|---|---|---|---|---|
| `quality` | Calidad · Quality | 1x, 2x, 4x (fijo) | 1x | **4x** |
| `match` | Igualar volumen · Match level | Off, On | Off | **On** |

- `2x` y `4x` llevan ADAA y el FIR de C1. Latencia 32 y 36. Primitivas, sobre la señal ya multiplicada por `k`:

```
Soft:  F(u) = |u| + ln(1 + e^(−2|u|)) − ln 2                       (después, ÷ tanh(k/4) como hoy)
Hard:  F(u) = |u| ≤ 1 ? u²/2 : |u| − ½
Fold:  m = ((u + 1) mod 4) − 1;   F = m ≤ 1 ? m²/2 : 1 − (m − 2)²/2
```

| Alias con 5 kHz a −6 dBFS | hoy | 4x con ADAA |
|---|---:|---:|
| Soft 0,4 (fábrica) / 1 | −23,0 / −16,9 | **−120 / −78** |
| Hard 0,4 / 1 | −33,0 / −18,6 | **−84 / −81** |
| Fold 0,4 / 1 | −10,8 / **−0,3** | **−76 / −55** |

- Medido con `tone` a 4 kHz en Soft 0,4 (el de fábrica) y a 12 kHz en los demás.
- `match` es el `autoLevel` del informe 02 (PLG-26): un solo nombre, el que llevan también Clip y Satura. Es una ganancia fija
  calculada en `setParams`, como en Satura. Hoy, con Drive a 0, Soft sube 6,2 dB y Hard baja 12:
  se elige el que suena más fuerte, no el mejor.

### 6.4 Orbit EQ — siete bandas y pendientes

| Clave | Español · inglés | Valores | Hoy | Nuevo |
|---|---|---|---|---|
| `mid2Gain`, `mid2Freq`, `mid2Q` | Banda 2, Frec. 2, Q 2 · Band 2, Freq 2, Q 2 | ±18 dB · 40-18000 Hz exp · 0,2-18 | 0 · 300 · 1 | igual |
| `mid3Gain`, `mid3Freq`, `mid3Q` | Banda 3, Frec. 3, Q 3 · Band 3, Freq 3, Q 3 | igual | 0 · 3000 · 1 | igual |
| `hpSlope`, `lpSlope` | Pendiente HP, LP · HP, LP slope | 12, 24, 36, 48 dB/oct | 12 | igual |
| `bell` | Campanas · Bells | Clásicas, Igualadas · Classic, Matched | Clásicas | **Igualadas** |

- Con ganancia 0, la banda **no se procesa**: bit a bit como hoy. Siete bandas son las del Parametric EQ 2, el segundo más
  citado en las fichas (8 de 61).
- Pendientes: cascada de Butterworth. 12: el filtro de hoy, tal cual. 24: Q 0,5412 y 1,3066. 36: 0,5176, 0,7071 y 1,9319.
  48: 0,5098, 0,6013, 0,9000 y 2,5629.
- Igualadas (A.4): la campana no se encoge cerca de 20 kHz. Error máximo en 216 campanas normales, 1,80 dB; la de hoy,
  7,32. Método de Vicanek: <https://www.vicanek.de/articles/BiquadFits.pdf>. Las estanterías siguen como están.
- **Nodos que se arrastran.** La curva ya se dibuja (`Mixer.tsx:695`), pero no se agarra. Es el PLG-12.
- Después: una banda dinámica (el SVF de polos fijos del De-esser, que no recalcula coeficientes).

### 6.5 Orbit Comp

| Clave | Español · inglés | Valores | Hoy | Nuevo |
|---|---|---|---|---|
| `scHp` | Filtro del detector · Detector filter | 20-500 Hz exp; 20 = apagado | 20 | igual |
| `detector` | Detector · Detector | Pico, RMS (10 ms) · Peak, RMS | Pico | igual |
| `autoRelease` | Relajación automática · Auto release | Off, On | Off | igual |
| `lookahead` | Anticipación · Lookahead | 0-5 ms (fijo) | 0 | igual |
| `autoGain` | Ganancia automática · Auto gain | Off, On | Off | igual |

- El filtro es lo urgente. Medido en el compresor de hoy, con el detector filtrado por fuera (12 dB/oct, Q 0,7071): un 808
  baja la caja **9,9 dB**; con el filtro a 60 Hz, 6,5; a 90, 2,9; a 120, **0,9**.
- Relajación automática: las dos soltadas de Glue (90 ms y 1,6 s). Publica entrada, salida y reducción.
- Ganancia automática (PLG-28): suma a `makeup` `−0,7·threshold·(1 − 1/ratio)` dB. Medido en batería, voz y 808 con cinco ajustes de
  −12/2 a −30/8: el volumen queda entre −2,2 y +3,9 dB del original. Con el factor de siempre, ½, se queda hasta 7 dB corto.
- El codo ya existe (`knee`, 0-24 dB) y es correcto. No hay que tocarlo.

### 6.6 Espacio

| Efecto | Clave nueva | Valores | Hoy | Nuevo | Por qué |
|---|---|---|---|---|---|
| **Reverb** | `stereoIn` Entrada · Input | Suma, Estéreo | Suma | **Estéreo** | Lo de los lados desaparece (`reverb.ts:194`). `m = (L+R)·0,015`, `s = (L−R)·0,0105`; banco izquierdo ← `m+s`, derecho ← `m−s` |
| | `lowCut` Quitar graves · Low cut | 20-1000 Hz exp | 20 | igual | El 808 en la reverb embarra |
| | `duck`, `duckRelease` Apartarse, Volver | 0-18 dB, 50-800 ms | 0, 250 | igual | La de Metro Boomin. Código de Placa |
| **Delay** | `duck`, `duckRelease` | 0-24 dB, 50-800 ms | 0, 250 | igual | El eco se quita mientras canta y sale en los huecos |
| | `triplet` Figura · Feel | Recta, Tresillo | Recta | igual | `× 2/3`. **No** añadir opciones a `time` (§7) |
| | `unit`, `ms` Tiempo en, Milisegundos · Time in, Milliseconds | Compás o ms; 1-1000 ms exp | Compás, 250 | igual | Lo pide PLG-28. Cabe: la línea guarda 6 s (`effects.ts:419`) |
| | `lowCut` | 20-1000 Hz exp | 20 | igual | Dentro del lazo |
| | `stereoIn` Entrada | Suma, Estéreo | Suma | **Estéreo** | Ping-pong: lo del centro rebota como hoy y los lados pasan. `s = (L−R)·0,3536`; `C += s`, `D −= s` (`effects.ts:466`) |
| **Convolver** | `duck`, `lowCut` | como en Reverb | 0, 20 | igual | |
| | IR propia | un `.wav` del proyecto | — | — | «Cargar tu sala». El motor ya convoluciona; falta el sample en el slot |
| **Stereo** | — | | | | Solo la rampa de §6.1 |

**Entrada estéreo, medida** sobre copias de `reverb.ts` y `effects.ts`: con señal mono, los tres dan lo mismo que hoy, bit a bit. Los
lados salen a −3,1 dB del centro en la reverb, 0,0 en el ping-pong y −1,8 en el chorus de tres voces; hoy, silencio. Precio: un
sonido solo a la izquierda deja en la derecha del ping-pong un eco invertido 5 dB más flojo.

El Convolver tiene 128 muestras de retardo que no declara: su pre-retardo real es 2,7 ms más largo que el que marca. No
molesta; basta con restarlo de `predelay`.

### 6.7 Modulación

| Efecto | Clave nueva | Valores | Hoy | Nuevo |
|---|---|---|---|---|
| Chorus, Flanger, Phaser, Filter | `sync` Al tempo · Sync | Libre, 4, 2, 1 compás, 1/2, 1/4, 1/8, 1/16 | Libre | igual |
| Chorus | `smooth` Lectura · Reading | Lineal, Cúbica | Lineal | **Cúbica** |
| Chorus | `stereoIn` | Suma, Estéreo | Suma | **Estéreo**: cada voz lee `L·(1−p)/2 + R·(1+p)/2`, con `p` su paneo (−1…1) |

- Con `sync`, la fase sale del transporte (C3): `φ = frac(beat/duración)`. El barrido cae siempre en el mismo sitio y el
  export es idéntico a lo que se oyó.
- El chorus pierde 1,2 dB a 10 kHz y 2,6 a 15 con la lectura de hoy; con la cúbica, 0,3 y 1,1.
- Que cada voz lea según su paneo y no «pares e impares»: con tres voces, izquierda y derecha pesarían distinto (3 dB).

### 6.8 El resto

| Efecto | Qué |
|---|---|
| **Gate** | `range` Rango (0-80 dB; 80 = cierra del todo, como hoy), `hold` Espera (0-500 ms; 0), `hyst` Histéresis (0-12 dB; 0: cierra ese tanto por debajo del umbral) y sidechain (C7). Una puerta de techno disparada por el hat |
| **Crush** | Nada. Quien quiera el muestreo limpio tiene Retro; lo sucio es su gracia |
| **Vinyl** | `follow` Seguir la música (0-1). Hoy 0; nuevo, **1** |
| **Analizador** | Es un `PassthroughUnit` (`effects.ts:1009`) y su ventana dice «Sin parámetros.» Darle espectro, LUFS y correlación: PLG-25 |
| **Autotune** | Dos presets para lo de Little AlterBoy: «Voz grave» (`speed` 0, `vibrato` 0, `transpose` −12, `formant` −3) y «Formante arriba» (`speed` 8, `formant` 4). Van con el modo Formantes; el aviso ya existe |
| **Plugin JS** | `setTransport` (C3) |

---

## 7. Que ningún proyecto viejo suene distinto

### 7.1 La regla

> **El valor por defecto de un parámetro nuevo es, siempre, el sonido de hoy. Un efecto recién puesto nace con el valor
> bueno.**

```ts
export interface ParamSpec {
  // …
  /** Con qué NACE un efecto puesto a mano o por Claude. Sin él, `default`. */
  fresh?: number;
}
/** Las de fábrica y, encima, las `fresh`. */
export function freshEffectParams(kind: EffectKind): Record<string, number>;
```

- La usan `insertEffectParams` (`vocal-chain.ts:135`, que llaman el Mixer y el Editor de canal) y `add_effect` de Claude
  (`executor.ts:1270`).
- **No** la usan las plantillas (`templates.ts:96`), el compositor (`plan-commands.ts:130`), «Voz por encima»
  (`voice-over-beat.ts:211`, `:226`) ni el consejero de mezcla. Siguen sonando igual hasta que alguien los pase, uno a uno,
  por el oído.

**Por qué así y no al revés.** La otra opción es que el defecto sea el sonido nuevo y que una clave ausente signifique
«viejo». Funciona, pero obliga a tocar todos los sitios que leen `?? spec.default` (Mixer, Editor de canal, editor de
Automatización), y cambia de golpe el compositor y las plantillas.

**Comprobado.** En los 17 efectos, `setParams({})` y `setParams(todas las de fábrica)` dan el mismo audio, bit a bit. Una clave
que falta ya equivale a la de fábrica.

### 7.2 La trampa: no tocar un parámetro que ya existe

La automatización guarda cada punto **normalizado de 0 a 1** (`types.ts:240`) y lo convierte con el rango del parámetro
(`compile.ts:113`, `paramref.ts:192`). Los LFO, igual (`compile.ts:182-187`). Así que **nunca** se cambia, en un parámetro
que ya existe:

- `min`, `max` ni `curve`;
- el número de opciones de una lista. Añadir «1/8T» al final de `time` correría todas las curvas que ya lo mueven;
- `default`.

Lo nuevo va en una clave nueva. Conviene un test que congele la tabla: `packages/core/test/params-frozen.test.ts`, con los rangos
de la v3.24 escritos.

### 7.3 Tres sitios que hay que tocar antes

1. **Un LFO sobre una clave que falta no hace nada, sin avisar.** `paramRefNorm` devuelve `null` (`paramref.ts:261-264`),
   `compileLfo` lo descarta (`compile.ts:182-183`) y el kernel se lo salta. Pasará en cuanto alguien ponga un LFO en
   `duck` de un delay viejo. Arreglo: `compileEffect` (`compile.ts:69`) manda `{ ...defaultEffectParams(kind), ...slot.params }`
   y `paramRefNorm` usa `?? spec.default`.
2. **El consejero de mezcla** escribe las de fábrica encima de un efecto que ya existe (`mix-advisor.ts:861-872`). Devolvería un
   limitador Suave a Clásico. Que escriba solo lo que aconseja.
3. **Un `kind` que esta versión no conoce rompe el panel**: `EFFECT_PARAMS[kind]` es `undefined` y se lee `.length`
   (`Mixer.tsx:1013` y `:1038`, `FxTab.tsx:305`, `AutomationEditor.tsx:203`). El motor sí lo aguanta: pasa el audio limpio. Con
   `?? []` y un aviso «Efecto de una versión más nueva», la 4.0 ya abrirá proyectos de la 4.1. La 3.24 no tiene arreglo.
   `FORMAT_VERSION` se queda en 1: las claves nuevas son aditivas.

### 7.4 «Actualizar», efecto por efecto

- Si a un efecto le falta alguna clave con `fresh`, su ventana enseña «Hay una versión que suena mejor» con dos botones:
  **Actualizar** (escribe las `fresh` que falten) y **Dejarlo así** (escribe las de fábrica; el aviso no vuelve).
- Cada uno es un `setEffect`: un paso de deshacer. Con el A/B de la ventana se comparan antes de decidir.
- Es lo que hizo Ableton con el Compressor en Live 9: el viejo sigue como estaba hasta que se pulsa «Upgrade».
  <https://www.musicradar.com/news/tech/hands-on-with-ableton-live-9-effects-part-two-571578>,
  <https://forum.ableton.com/viewtopic.php?p=1795570>

### 7.5 Golden

- Los fixtures de hoy usan `{ ...defaultEffectParams(kind), ...params }` (`fixtures.ts:95`). Con la regla 7.1, **no debe moverse
  ni un hash**. Si uno se mueve, la mejora no era compatible.
- Cada modo nuevo lleva su fixture, con todas sus claves escritas a mano (`GOLDEN_SR` es 44 100). Se fija con
  `npm run golden:update -- --accept "<motivo>"`.
- Única excepción: el phaser. Cambia a −81 dB y se acepta diciéndolo.

---

## 8. Registrar un efecto, de punta a punta

| # | Archivo | Qué |
|---|---|---|
| 1 | `packages/core/src/model/types.ts:389-407` | El tipo en `EffectKind`. Desde aquí, TypeScript señala los `Record<EffectKind, …>` que faltan |
| 2 | `packages/core/src/model/params.ts:223`, `:369` | `EFFECT_PARAMS` y `EFFECT_LABELS` |
| 3 | `packages/core/src/model/entity-schema.ts:190-193` | Nada: `kind` es texto libre |
| 4 | `packages/engine/src/dsp/fx/<tipo>.ts` y `effects.ts:1016-1037` | La unidad y su `case` en `createEffect` |
| 5 | La propia unidad | `latency` en muestras. La compensación es sola: `updatePdc` (`kernel-core.ts:2883`), `alignDry` (`:3040`). Si depende de un parámetro, ese lleva `static: true` |
| 6 | `packages/ui/src/editors/mixer/effect-groups.ts:33-41`, `:47` | Familia y palabras de búsqueda. Familia nueva: `ritmo`, «Tiempo y ritmo · Time and rhythm». Su test exige que cada efecto esté en una |
| 7 | `packages/ui/src/editors/channel/param-labels.ts` | `EN_LABELS` y `EN_OPTIONS`: 62 y 32 entradas por los doce |
| 8 | `packages/core/src/model/effect-presets.ts` | Los cinco presets |
| 9 | La ventana común del informe 02 (`packages/ui/src/plugin-window/bodies/`) | La gráfica |
| 10 | `packages/engine/test/golden/fixtures.ts` y `baseline.json` | Un fixture por efecto y su línea en `docs/GOLDEN.md` |
| 11 | `packages/engine/test/` | `alloc-dsp-heap-v1` (tope de 40 KB/s), `audio-thread-alloc-v1`, `dsp-block-bitexact-v1` (añadir: igual en bloques de 128 y de 37), `dsp-denormal`, `pdc-v1`, `input-fx-kernel` |
| 12 | `packages/sound-library/src/composer/genres.ts:77` | Solo si el compositor lo usa |
| 13 | `docs/FEATURES.md`, `docs/PLAN.md` | Lo entregado |

**Nombres.** Sin marcas ajenas en etiquetas ni en presets. En las palabras de búsqueda sí: quien busca «gross beat» u «ott» debe
encontrar Tiempo y Multibanda.

**De paso.** En inglés, el EQ enseña «Medios»: falta en `EN_LABELS`.

**Mezcla al insertar.** Es el PLG-03 (`defaultEffectMix`). De los doce, solo **Placa** la necesita: 0,25. Multibanda y Doble
esconden la perilla: escalan por dentro.

---

## 9. Orden de construcción

Encaja con el informe 02 (§10): sus órdenes 1-4 no tocan DSP; esto es su orden 5, más lo del motor de su orden 2.

| Ola | Qué | Esfuerzo | En paralelo |
|---|---|---|---|
| **0 · Fallos** | §6.1 y §7.3: clics, escalones, peine de entrada, vinilo parado, LFO sin clave, `kind` desconocido, «Medios» | M | No: `kernel-core.ts` es de un solo agente |
| **1 · Piezas** | C1 sobremuestreo, C2 cruce, C3 transporte, C4 medidores, C6 `fresh`, C8 alta de los doce | M | C1 y C2 son archivos nuevos: sí |
| **2 · Lo que más se usa** | Tiempo, Bombeo, Clip, Satura, De-esser. Limitador Suave. Drive en 4x | L | Sí: un agente por efecto |
| **3 · Mezcla** | Multibanda, Placa, Glue, Golpe. EQ de siete bandas. Compresor con filtro. Delay y Reverb que se apartan | L | Sí |
| **4 · Carácter** | Suave, Retro, Doble. Modulación al tempo. Puerta. Presets de Autotune | M | Sí |
| **5 · Oído** | Crítico independiente con material real de los cuatro géneros y voz. Después, y uno a uno, pasar el compositor y las plantillas a los valores nuevos | M | — |

**Si solo cabe la mitad:** olas 0, 1 y 2. Con eso Orbit tiene los cinco que más se nombran, un limitador y una distorsión a la
altura, y ningún clic.

**Hecho cuando, por efecto:** suena igual en bloques de 37 y de 128; no reserva memoria; ningún salto por encima de 1,1 veces el
de la señal al mover cada perilla; las cifras de §5 a ±1 dB; sus cinco presets pasados por el oído.

---

## 10. No comprobado

- **Nadie ha escuchado nada.** Son medidas con señales sintéticas: senos, ruido, una batería y una «voz» fabricadas.
- **De-esser y Suave no han visto una voz real.** Son los que más lo necesitan.
- **Los prototipos no son el código final.** Las piezas del apéndice sí se midieron con el perfilador de memoria del repo; los
  prototipos de los demás efectos, no. El golden y los tests de los efectos nuevos no existen aún.
- **Los costes** se tomaron con la máquina ocupada; entre dos pasadas variaron hasta el doble.
- **Constantes de la multibanda.** Los cortes, los ratios y las ganancias salen de las fuentes citadas. Los umbrales y tiempos
  exactos coinciden con esas descripciones, pero no los leí en el propio dispositivo de Ableton.
- **Que el panel reviente con un `kind` desconocido**: leído en código, no provocado.
- **Retro, ruido «Sala»**, `delay` y `width` en rampa de **Doble**, el modo RMS y la anticipación del **compresor**, los milisegundos del
  **delay**, y el rango, la espera y la histéresis de la **puerta**: especificados, sin prototipo.
- **Dos fuentes solo se vieron en el buscador**, porque la página bloquea la lectura: el manual del SSL 4000 G y el hilo de
  Gearspace. Los pasos del compresor de bus (§5.9) salen de ahí.
- **Los recuentos tienen sesgo.** Image-Line solo nombra productos suyos. Equipboard es una comunidad y mezcla géneros.
- **Reggaetón**: sin una sesión publicada con la cadena vocal de un artista de primera línea.
- **Vicanek**: el PDF existe y tiene la sección (4.4), pero sus fórmulas no se pudieron leer con la herramienta. El código de A.4 se
  comprobó midiendo la respuesta, no contra el texto.

## Apéndice: código de referencia

Es el código que se midió, sacado de este mismo documento: compila en estricto y se puede copiar.

- **No deja basura.** Medido con la técnica de `alloc-dsp-heap-v1.test.ts`: con V8 caliente, de 0 a 2 KB por
  segundo cada pieza; el tope del repo es 40.
- **La trampa.** La primera versión tenía la curva, su primitiva y la lectura del anillo como funciones aparte. Sonaba igual, muestra a
  muestra, y dejaba de 0,8 a 10,5 MB por segundo: cada número con decimales que cruza una llamada se empaqueta. Por eso las curvas
  van dentro del bucle y `read()` recibe y devuelve por `IO`.

### A.1 Sobremuestreo ×2, ×4 y ×8

Fase lineal, estéreo, sin reservar nada en `sube` ni en `baja`. Latencia: 31, 36 y 37 muestras.

```ts
const BLK = 128;

function i0(x: number): number {
  let s = 1, t = 1;
  for (let k = 1; k < 40; k++) { t *= (x / (2 * k)) * (x / (2 * k)); s += t; if (t < 1e-18 * s) break; }
  return s;
}

/** Los M = 2k+2 coeficientes de índice PAR de un media banda de L = 4k+3 (el central vale 0,5). */
export function mediaBanda(k: number, atenuacion: number): Float64Array {
  const L = 4 * k + 3, c = 2 * k + 1, M = 2 * k + 2;
  const beta = 0.1102 * (atenuacion - 8.7);
  const h = new Float64Array(M);
  let suma = 0;
  for (let j = 0; j < M; j++) {
    const n = 2 * j, d = n - c;
    const r = (2 * n) / (L - 1) - 1;
    h[j] = (Math.sin((Math.PI * d) / 2) / (Math.PI * d)) * (i0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / i0(beta));
    suma += h[j]!;
  }
  for (let j = 0; j < M; j++) h[j]! *= 0.5 / suma; // ganancia DC exacta
  return h;
}

class Etapa {
  h: Float64Array; M: number; k: number;
  uL: Float64Array; uR: Float64Array;
  eL: Float64Array; eR: Float64Array; oL: Float64Array; oR: Float64Array;
  constructor(k: number, at: number, maxIn: number) {
    this.h = mediaBanda(k, at); this.M = 2 * k + 2; this.k = k;
    this.uL = new Float64Array(this.M - 1 + maxIn); this.uR = new Float64Array(this.M - 1 + maxIn);
    this.eL = new Float64Array(this.M - 1 + maxIn); this.eR = new Float64Array(this.M - 1 + maxIn);
    this.oL = new Float64Array(k + 1 + maxIn); this.oR = new Float64Array(k + 1 + maxIn);
  }
  sube(inL: Float64Array, inR: Float64Array, n: number, outL: Float64Array, outR: Float64Array): void {
    const h = this.h, M = this.M, H = M >> 1, k = this.k, uL = this.uL, uR = this.uR;
    for (let i = 0; i < n; i++) { uL[M - 1 + i] = inL[i]!; uR[M - 1 + i] = inR[i]!; }
    for (let i = 0; i < n; i++) {
      const p = M - 1 + i;
      let a = 0, b = 0;
      for (let j = 0; j < H; j++) { const c = h[j]!; a += c * (uL[p - j]! + uL[i + j]!); b += c * (uR[p - j]! + uR[i + j]!); }
      outL[2 * i] = 2 * a; outR[2 * i] = 2 * b;
      outL[2 * i + 1] = uL[p - k]!; outR[2 * i + 1] = uR[p - k]!;
    }
    uL.copyWithin(0, n, n + M - 1); uR.copyWithin(0, n, n + M - 1);
  }
  baja(inL: Float64Array, inR: Float64Array, n: number, outL: Float64Array, outR: Float64Array): void {
    const h = this.h, M = this.M, H = M >> 1, k = this.k, eL = this.eL, eR = this.eR, oL = this.oL, oR = this.oR;
    for (let i = 0; i < n; i++) {
      eL[M - 1 + i] = inL[2 * i]!; eR[M - 1 + i] = inR[2 * i]!;
      oL[k + 1 + i] = inL[2 * i + 1]!; oR[k + 1 + i] = inR[2 * i + 1]!;
    }
    for (let i = 0; i < n; i++) {
      const p = M - 1 + i;
      let a = 0, b = 0;
      for (let j = 0; j < H; j++) { const c = h[j]!; a += c * (eL[p - j]! + eL[i + j]!); b += c * (eR[p - j]! + eR[i + j]!); }
      outL[i] = a + 0.5 * oL[i]!; outR[i] = b + 0.5 * oR[i]!;
    }
    eL.copyWithin(0, n, n + M - 1); eR.copyWithin(0, n, n + M - 1);
    oL.copyWithin(0, n, n + k + 1); oR.copyWithin(0, n, n + k + 1);
  }
}

/** Latencia total (subir + bajar) en muestras base, entera, por factor. */
export const OS_LAT = { 1: 0, 2: 31, 4: 36, 8: 37 } as const;

export class Oversampler {
  s1 = new Etapa(15, 80, BLK);
  s2 = new Etapa(4, 80, BLK * 2);
  s3 = new Etapa(2, 65, BLK * 4);
  a2L = new Float64Array(BLK * 2); a2R = new Float64Array(BLK * 2);
  a4L = new Float64Array(BLK * 4); a4R = new Float64Array(BLK * 4);
  /** El bloque sobremuestreado: aquí escribe quien aplica la curva. */
  xL = new Float64Array(BLK * 8); xR = new Float64Array(BLK * 8);
  z2 = new Float64Array(2); // retardo de 1 muestra a 2x (factor 4)
  z4 = new Float64Array(2); // retardo de 1 muestra a 4x (factor 8)
  sube(l: Float64Array, r: Float64Array, n: number, f: number): void {
    if (f === 1) { for (let i = 0; i < n; i++) { this.xL[i] = l[i]!; this.xR[i] = r[i]!; } return; } // subarray crearía un objeto
    if (f === 2) { this.s1.sube(l, r, n, this.xL, this.xR); return; }
    this.s1.sube(l, r, n, this.a2L, this.a2R);
    if (f === 4) { this.s2.sube(this.a2L, this.a2R, 2 * n, this.xL, this.xR); return; }
    this.s2.sube(this.a2L, this.a2R, 2 * n, this.a4L, this.a4R);
    this.s3.sube(this.a4L, this.a4R, 4 * n, this.xL, this.xR);
  }
  baja(l: Float64Array, r: Float64Array, n: number, f: number): void {
    if (f === 1) { for (let i = 0; i < n; i++) { l[i] = this.xL[i]!; r[i] = this.xR[i]!; } return; }
    if (f === 2) { this.s1.baja(this.xL, this.xR, n, l, r); return; }
    if (f === 4) {
      this.s2.baja(this.xL, this.xR, 2 * n, this.a2L, this.a2R);
      this.retrasa(this.a2L, this.a2R, 2 * n, this.z2);
    } else {
      this.s3.baja(this.xL, this.xR, 4 * n, this.a4L, this.a4R);
      this.retrasa(this.a4L, this.a4R, 4 * n, this.z4);
      this.s2.baja(this.a4L, this.a4R, 2 * n, this.a2L, this.a2R);
    }
    this.s1.baja(this.a2L, this.a2R, n, l, r);
  }
  /** Una muestra de retardo, en sitio. */
  retrasa(l: Float64Array, r: Float64Array, n: number, z: Float64Array): void {
    const ul = l[n - 1]!, ur = r[n - 1]!;
    for (let i = n - 1; i > 0; i--) { l[i] = l[i - 1]!; r[i] = r[i - 1]!; }
    l[0] = z[0]!; r[0] = z[1]!; z[0] = ul; z[1] = ur;
  }
}
```

### A.2 Curvas con ADAA

`codoBlock` es la de Clip a 1x; `clipAdaa`, la misma con ADAA; `saturaAdaa`, los cuatro estilos. `k` es el peso del FIR que devuelve
los agudos (la `a` de C1; aquí `a` es el codo): 0,17 en ×2, 0,14 en ×4 y 0 en ×8. `empuje` es fijo por bloque: si la perilla se
mueve, se multiplica **antes** de subir, en rampa, y aquí se pasa 1.

```ts
/** Codo cuadrático en sitio, sin ADAA (Clip a 1x). Lineal hasta `a`, tangente al techo 1 en 2 − a; a = 1 → recorte duro. */
export function codoBlock(b: Float64Array, n: number, a: number): void {
  const e = 2 - a, w4 = 4 * (1 - a);
  for (let i = 0; i < n; i++) {
    const x = b[i]!, h = x < 0 ? -x : x, q = h - a, y = h <= a ? h : h >= e ? 1 : h - (q * q) / w4;
    b[i] = x < 0 ? -y : y;
  }
}

/**
 * El mismo codo con ADAA de primer orden y los agudos compensados, en sitio (Clip a 2x, 4x y 8x).
 * `z` guarda 3 doubles por canal: x[n-1], x[n-2] y la última entrada de la curva.
 * La curva y su primitiva F van DENTRO del bucle: como funciones aparte, cada llamada empaqueta un número.
 */
export function clipAdaa(b: Float64Array, n: number, a: number, k: number, z: Float64Array, c: number): void {
  const m = 1 + 2 * k, j = 3 * c, w = 1 - a, e = 2 - a, C = 0.5 * e * e - (2 / 3) * w * w;
  let x1 = z[j]!, x2 = z[j + 1]!, u1 = z[j + 2]!, F1 = 0;
  for (let i = -1; i < n; i++) { // la vuelta −1 solo calcula F de la última entrada: `a` puede haber cambiado
    const x0 = i < 0 ? 0 : b[i]!, u = i < 0 ? u1 : m * x1 - k * (x0 + x2), h = u < 0 ? -u : u, q = h - a;
    const F = h <= a ? 0.5 * u * u : h < e ? 0.5 * h * h - (q * q * q) / (12 * w) : C + (h - e);
    if (i >= 0) {
      const d = u - u1;
      if (d >= 1e-5 || d <= -1e-5) b[i] = (F - F1) / d;
      else { // casi iguales: la curva en el punto medio
        const p = 0.5 * (u + u1), g = p < 0 ? -p : p, r = g - a, y = g <= a ? g : g >= e ? 1 : g - (r * r) / (4 * w);
        b[i] = p < 0 ? -y : y;
      }
      x2 = x1; x1 = x0;
    }
    u1 = u; F1 = F;
  }
  z[j] = x1; z[j + 1] = x2; z[j + 2] = u1;
}

/**
 * Satura con ADAA de primer orden y los agudos compensados, en sitio, sobre el bloque ya sobremuestreado.
 * 0 Cinta: tanh u · 1 Tubo: tanh(u + 0,45) · 2 Consola: u / √(1 + u²) · 3 Transistor: codo(u + 0,12) con a = 0,35.
 * `k` = 0,17 en x2 y 0,14 en x4. `z` guarda 3 doubles por canal: x[n-1], x[n-2] y la última entrada de la curva.
 */
export function saturaAdaa(b: Float64Array, n: number, estilo: number, empuje: number, k: number, z: Float64Array, canal: number): void {
  const t = Math.tanh(0.45), s = estilo === 1 ? 0.45 : estilo === 3 ? 0.12 : 0;
  const fijo = estilo === 1 ? t : s; //                    lo que vale la curva en reposo
  const norm = estilo === 1 ? 1 / (1 - t * t) : 1; //      pendiente 1 en el origen
  const m = 1 + 2 * k, j = 3 * canal, a = 0.35, w = 1 - a, e = 2 - a, C = 0.5 * e * e - (2 / 3) * w * w;
  let x1 = z[j]!, x2 = z[j + 1]!, u1 = z[j + 2]!, F1 = 0;
  for (let i = -1; i < n; i++) {
    const x0 = i < 0 ? 0 : b[i]! * empuje, u = i < 0 ? u1 : m * x1 - k * (x0 + x2);
    const v = u + s, h = v < 0 ? -v : v, q = h - a;
    const F = estilo <= 1 ? h + Math.log1p(Math.exp(-2 * h)) - Math.LN2 // ln cosh v
      : estilo === 2 ? Math.sqrt(1 + v * v)
      : h <= a ? 0.5 * v * v : h < e ? 0.5 * h * h - (q * q * q) / (12 * w) : C + (h - e);
    if (i >= 0) {
      const d = u - u1;
      let y = 0;
      if (d >= 1e-5 || d <= -1e-5) y = (F - F1) / d;
      else {
        const p = 0.5 * (u + u1) + s, g = p < 0 ? -p : p, r = g - a;
        if (estilo <= 1) y = Math.tanh(p);
        else if (estilo === 2) y = p / Math.sqrt(1 + p * p);
        else { y = g <= a ? g : g >= e ? 1 : g - (r * r) / (4 * w); if (p < 0) y = -y; }
      }
      b[i] = (y - fijo) * norm;
      x2 = x1; x1 = x0;
    }
    u1 = u; F1 = F;
  }
  z[j] = x1; z[j + 1] = x2; z[j + 2] = u1;
}
```

### A.3 Limitador «Suave»

`LimiterGain` sirve también para Clip: `new LimiterGain(32, 32)`, `rel` = coef(0,02 s) y la lenta apagada.

```ts
const BLK = 128;
const lin = (db: number): number => Math.pow(10, db / 20);
const coef = (s: number, sr: number): number => Math.exp(-1 / (Math.max(1e-5, s) * sr));

/**
 * Ganancia de limitador sin escalones. En `g` entra lo que pide cada muestra, min(1, techo/pico), y sale lo que
 * hay que aplicar a la señal retrasada `look`. Mínimo de la ventana look+hold, soltada doble y dos medias de `box`.
 */
export class LimiterGain {
  private readonly win: number; private readonly cap: number;
  private readonly v: Float64Array; private readonly at: Int32Array; // cola monótona: valor y momento
  private readonly b1: Float64Array; private readonly b2: Float64Array; // las dos medias
  private readonly s: Float64Array; // rápida, lenta, suma 1, suma 2
  private head = 0; private len = 0; private t = 0; private p = 0;
  /** Coeficientes: soltada rápida; ataque y soltada de la lenta (1 = sin lenta). */
  rel = 0; slowAt = 1; slowRel = 1;

  constructor(look: number, hold: number, private readonly box = look >> 1) {
    this.win = look + hold; this.cap = this.win + 2;
    this.v = new Float64Array(this.cap); this.at = new Int32Array(this.cap);
    this.b1 = new Float64Array(box).fill(1); this.b2 = new Float64Array(box).fill(1);
    this.s = new Float64Array([1, 1, box, box]);
  }

  run(g: Float64Array, n: number): void {
    const { v, at, b1, b2, s, box, win, cap, rel, slowAt, slowRel } = this;
    let head = this.head, len = this.len, t = this.t, p = this.p;
    let e = s[0]!, slow = s[1]!, s1 = s[2]!, s2 = s[3]!;
    for (let i = 0; i < n; i++) {
      const q = g[i]!;
      // Mínimo de la ventana: fuera de la cola lo que ya no puede ser mínimo, y lo caducado.
      while (len > 0) { let k = head + len - 1; if (k >= cap) k -= cap; if (v[k]! < q) break; len--; }
      let w = head + len; if (w >= cap) w -= cap;
      v[w] = q; at[w] = t; len++;
      while (((t - at[head]!) | 0) > win) { head = head + 1 === cap ? 0 : head + 1; len--; }
      const m = v[head]!;
      // Soltada doble: manda la que más reduce.
      e = m < e ? m : m + rel * (e - m);
      slow = m < slow ? m + slowAt * (slow - m) : m + slowRel * (slow - m);
      if (e > 1 - 1e-9) e = 1;
      const x = slow < e ? slow : e;
      // Dos medias móviles: la ganancia llega en rampa suave y justo a tiempo.
      s1 += x - b1[p]!; b1[p] = x;
      const a = s1 / box;
      s2 += a - b2[p]!; b2[p] = a;
      p = p + 1 === box ? 0 : p + 1;
      g[i] = s2 / box;
      t = (t + 1) | 0; // da la vuelta sin problema: solo se usan diferencias
    }
    s[0] = e; s[1] = slow; s[2] = s1; s[3] = s2;
    this.head = head; this.len = len; this.t = t; this.p = p;
  }
}

const TP = 16; // coeficientes por fase
/** Siete fases intermedias (1/8 … 7/8) de un seno cardinal con ventana de Hann, normalizadas a ganancia 1 en continua. */
const TP_C = new Float64Array(7 * TP);
/** Cuánto puede crecer como mucho una señal entre muestras con estos coeficientes. */
let TP_MAX = 0;
for (let k = 1; k < 8; k++) {
  let suma = 0, abs = 0;
  for (let j = 0; j < TP; j++) {
    const d = j - (7 + k / 8);
    const c = (Math.sin(Math.PI * d) / (Math.PI * d)) * (0.5 * (1 + Math.cos((Math.PI * d) / 8)));
    TP_C[(k - 1) * TP + j] = c; suma += c;
  }
  for (let j = 0; j < TP; j++) { TP_C[(k - 1) * TP + j]! /= suma; abs += Math.abs(TP_C[(k - 1) * TP + j]!); }
  TP_MAX = Math.max(TP_MAX, abs);
}

const LA = new Float64Array(BLK), LB = new Float64Array(BLK), LG = new Float64Array(BLK);

/** Limitador «Suave», entero. */
export class SmoothLimiter {
  private readonly lim: LimiterGain;
  private readonly dl = new Float64Array(104); private readonly dr = new Float64Array(104); private dp = 0;
  private readonly hl = new Float64Array(2 * TP); private readonly hr = new Float64Array(2 * TP); private hp = 0;
  private gain = 1; private prev = NaN; private ceil = 1; private truePeak = false;

  constructor(private readonly sr: number) {
    this.lim = new LimiterGain(96, Math.round(0.012 * sr));
    this.lim.slowAt = coef(0.3, sr);
  }
  get latency(): number { return this.truePeak ? 104 : 96; }

  setParams(p: Record<string, number>): void {
    this.gain = lin(p['gain'] ?? 0); if (Number.isNaN(this.prev)) this.prev = this.gain;
    this.ceil = lin(p['ceiling'] ?? -0.3); this.truePeak = (p['truePeak'] ?? 0) >= 0.5;
    const r = p['release'] ?? 0.05;
    this.lim.rel = coef(r, this.sr); this.lim.slowRel = coef(12 * r, this.sr);
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const { hl, hr, dl, dr, ceil, truePeak } = this, lat = this.latency;
    let g = this.prev, hp = this.hp, dp = this.dp;
    const step = (this.gain - g) / n; this.prev = this.gain; // la perilla, en rampa
    for (let i = 0; i < n; i++) {
      g += step;
      const x = l[i]! * g, y = r[i]! * g; LA[i] = x; LB[i] = y;
      let pk = Math.max(Math.abs(x), Math.abs(y));
      if (truePeak) {
        // Historia doble: se lee seguida, sin módulo. El tramo interpolado va 8 muestras tarde: de ahí las 104.
        hl[hp] = hl[hp + TP] = x; hr[hp] = hr[hp + TP] = y; hp = hp + 1 === TP ? 0 : hp + 1;
        let max = 0;
        for (let j = hp; j < hp + TP; j++) { const a = Math.abs(hl[j]!), b = Math.abs(hr[j]!); if (a > max) max = a; if (b > max) max = b; }
        // Si ni en el peor caso pasa del techo, no hace falta interpolar.
        if (max * TP_MAX > ceil) for (let k = 0; k < 7 * TP; k += TP) {
          let a = 0, b = 0;
          for (let j = 0; j < TP; j++) { const c = TP_C[k + j]!; a += hl[hp + j]! * c; b += hr[hp + j]! * c; }
          a = Math.abs(a); b = Math.abs(b); if (a > pk) pk = a; if (b > pk) pk = b;
        }
      }
      LG[i] = pk > ceil ? ceil / pk : 1;
    }
    this.lim.run(LG, n);
    for (let i = 0; i < n; i++) {
      const x = dl[dp]!, y = dr[dp]!; dl[dp] = LA[i]!; dr[dp] = LB[i]!; dp = dp + 1 >= lat ? 0 : dp + 1;
      l[i] = x * LG[i]!; r[i] = y * LG[i]!;
    }
    this.hp = hp; this.dp = dp;
  }
}
```

### A.4 Campana igualada

Devuelve `[b0, b1, b2, a1, a2]`. Medido de 20 Hz a 18 kHz, Q 0,2 a 18 y ±24 dB: ninguna inestable.
Mientras V8 la calienta deja 60-90 KB/s por banda en movimiento; tras unos 15 000 bloques, cero. Su fixture necesita el calentamiento
largo (`warmBlocks`, `alloc-dsp-heap-v1.test.ts:65`).

```ts
export function matchedBell(hz: number, q: number, gainDb: number, sr: number, c: Float64Array): void {
  const A = Math.pow(10, gainDb / 40), G2 = A * A * A * A; // |H|² en el centro
  const w = (2 * Math.PI * hz) / sr, z = 1 / (2 * q * A), e = Math.exp(-z * w);
  const a1 = z <= 1 ? -2 * e * Math.cos(Math.sqrt(1 - z * z) * w) : -2 * e * Math.cosh(Math.sqrt(z * z - 1) * w), a2 = e * e;
  const A0 = (1 + a1 + a2) ** 2, A1 = (1 - a1 + a2) ** 2, A2 = -4 * a2;
  const p1 = Math.sin(w / 2) ** 2, p0 = 1 - p1, p2 = 4 * p0 * p1;
  const R1 = (A0 * p0 + A1 * p1 + A2 * p2) * G2, R2 = (-A0 + A1 + 4 * (p0 - p1) * A2) * G2;
  const B0 = A0, B2 = (R1 - R2 * p1 - B0) / (4 * p1 * p1), B1 = R2 + B0 - 4 * (p0 - p1) * B2;
  const r0 = Math.sqrt(B0), r1 = Math.sqrt(Math.max(0, B1)), W = 0.5 * (r0 + r1);
  c[0] = 0.5 * (W + Math.sqrt(Math.max(0, W * W + B2))); c[1] = 0.5 * (r0 - r1); c[2] = -B2 / (4 * c[0]!); c[3] = a1; c[4] = a2;
}
```

### A.5 Compensación de latencia que cambia sin clic

Sustituye a `PdcDelay` (`kernel-core.ts:236`). Con un retardo que no cambia da lo mismo que el de hoy, bit a bit. Cambiando a
mitad de un fundido, la esquina se queda en −80 dB; hoy está en −9.

```ts
/**
 * Compensación de latencia que cambia sin clic: espera a tener historia y funde `fade` muestras entre las dos lecturas.
 * `live` = nace con el audio ya sonando: empieza en 0 y llega a `delay` fundiendo. Si no, empieza en `delay`, como hoy.
 */
export class PdcDelay {
  private readonly l: Float32Array; private readonly r: Float32Array; private readonly m: number;
  private w = 0; private filled = 0; private from = 0; private to = 0; private k = 0;
  /** Se puede cambiar en cualquier momento: si hay un fundido en marcha, el cambio espera. */
  delay = 0;

  constructor(max: number, private readonly fade: number, private readonly live: boolean) {
    let size = 4096; while (size < max + BLK) size <<= 1;
    this.l = new Float32Array(size); this.r = new Float32Array(size); this.m = size - 1;
  }
  process(bl: Float32Array, br: Float32Array, n: number): void {
    const { l, r, m, fade } = this;
    if (this.filled === 0 && !this.live) this.from = this.to = this.delay;
    for (let i = 0; i < n; i++) {
      const w = this.w; l[w & m] = bl[i]!; r[w & m] = br[i]!;
      if (this.k === 0) this.to = this.delay;
      const a = (w - this.from) & m, b = (w - this.to) & m;
      let x = l[a]!, y = r[a]!;
      if (a !== b && this.filled >= this.to) {
        const q = ++this.k / fade, h = q * q * (3 - 2 * q);
        x += (l[b]! - x) * h; y += (r[b]! - y) * h;
        if (this.k >= fade) { this.from = this.to; this.k = 0; }
      }
      bl[i] = x; br[i] = y; this.w = (w + 1) | 0; if (this.filled <= m) this.filled++;
    }
  }
}
```

### A.6 Orbit Tiempo

El efecto entero, menos «Grave intacto», que es un LR4 por fuera (C2).

```ts
const CHUNK = [0.125, 0.25, 1 / 6, 0.5, 1 / 3, 1]; // beats de 1/32 · 1/16 · 1/16T · 1/8 · 1/8T · 1/4
const SPEED = [0.5, 2 / 3, 0.25];
const EVERY = [1, 2, 4, 8]; // compases de cada grupo, según «Cuándo»
/** Entran desfase y ganancia; se acumulan izquierda y derecha. Así ningún double cruza una llamada: sería basura. */
const IO = new Float64Array(4);

export class TimeFxRef {
  private readonly bl: Float32Array;
  private readonly br: Float32Array;
  private readonly m: number;
  private w = 0;
  /** beat, beats por muestra, rueda, inicio del loop, largo del loop (0 = sin loop), beats por compás. */
  private tr: Float64Array = new Float64Array([0, 1, 0, 0, 0, 4]);
  private mode = 0; private length = 2; private c = 0.25; private when = 0; private fire = false;
  private open = 0.5; private brake = 1; private smooth = 1; private kGate = 0;
  private fade = 0; private fadeLen = 1; private ver = 0; private fired = false;
  /**
   * Lo que pasa de un bloque a otro. Cabeza que suena: desfase, cuánto crece por muestra y ganancia; las mismas tres de
   * la que se va; puerta; tramo en curso; beat que toca; beat del disparo a mano.
   */
  private readonly s = new Float64Array([0, 0, 1, 0, 0, 1, 1, -1, 0, 0]);

  constructor(private readonly sr: number) {
    const size = 1 << Math.ceil(Math.log2(10 * sr));
    this.m = size - 1; this.bl = new Float32Array(size); this.br = new Float32Array(size);
  }
  bindTransport(t: Float64Array): void { this.tr = t; }

  setParams(p: Record<string, number>): void {
    const mode = p['mode'] ?? 0, length = p['length'] ?? 2, c = CHUNK[p['chunk'] ?? 1]!;
    if (mode !== this.mode || length !== this.length || c !== this.c) this.ver++; // obliga a fundir
    this.mode = mode; this.length = length; this.c = c; this.when = p['when'] ?? 0;
    this.fire = (p['fire'] ?? 0) >= 0.5; this.open = p['open'] ?? 0.5; this.brake = p['brake'] ?? 1;
    const ms = p['smooth'] ?? 12;
    this.smooth = Math.max(16, Math.round((ms / 1000) * this.sr));
    this.kGate = Math.exp(-1 / ((ms / 4000) * this.sr));
  }

  /** Suma a IO[2] e IO[3] lo que entró hace IO[0] muestras, por IO[1]. Hermite de 4 puntos. */
  private read(): void {
    const d = IO[0]!, g = IO[1]!, i = Math.floor(d), t = d - i, m = this.m, p = this.w - i, bl = this.bl, br = this.br;
    const p0 = (i > 0 ? p + 1 : p) & m, p1 = p & m, p2 = (p - 1) & m, p3 = (p - 2) & m;
    const w0 = ((1 - 0.5 * t) * t - 0.5) * t * g, w1 = ((1.5 * t - 2.5) * t * t + 1) * g;
    const w2 = ((2 - 1.5 * t) * t + 0.5) * t * g, w3 = (0.5 * t - 0.5) * t * t * g;
    IO[2]! += w0 * bl[p0]! + w1 * bl[p1]! + w2 * bl[p2]! + w3 * bl[p3]!;
    IO[3]! += w0 * br[p0]! + w1 * br[p1]! + w2 * br[p2]! + w3 * br[p3]!;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const tr = this.tr, beat = tr[0]!, spb = tr[1]!, rolling = tr[2]! > 0, loopStart = tr[3]!, loopLen = tr[4]!, bar = tr[5]!;
    const S = 1 / spb, mode = this.mode, c = this.c, m = this.m, bl = this.bl, br = this.br, s = this.s, kGate = this.kGate;
    let L = this.length === 0 ? 1 : this.length === 1 ? 2 : this.length === 2 ? bar : 2 * bar;
    while ((mode === 5 ? 2 : 1) * L * S > m - 8192) L /= 2; // no cabe en el anillo: medio tramo
    const fadeNew = Math.min(this.smooth, Math.round((mode === 3 ? 0.5 * c : 0.25 * L) * S));
    const every = this.when > 0 && this.when < 4 ? Math.max(1, Math.round((EVERY[this.when]! * bar) / L)) : 1;
    let d0 = s[0]!, v0 = s[1]!, g0 = s[2]!, dA = s[3]!, vA = s[4]!, gA = s[5]!, gate = s[6]!, last = s[7]!, t0 = s[9]!;
    let fade = this.fade, fadeLen = this.fadeLen, ver = this.ver;
    if (rolling && Math.abs(beat - s[8]!) > 1e-6) ver++; // salto del transporte
    if (this.fire && !this.fired) t0 = Math.ceil(beat * 4 - 1e-9) / 4; // «A mano»: al 1/16 siguiente
    this.fired = this.fire;
    let wrapped = false, b = beat;
    for (let i = 0; i < n; i++) {
      bl[this.w] = l[i]!; br[this.w] = r[i]!;
      b = beat + i * spb;
      if (loopLen > 0 && b >= loopStart + loopLen) { b -= loopLen; if (!wrapped) { wrapped = true; ver++; if (this.fire) t0 = loopStart; } }
      // ¿Dónde estamos y toca actuar?
      const x = this.when === 4 ? b - t0 : b, cyc = Math.floor(x / L), t = x - cyc * L;
      const on = rolling && (this.when === 4 ? this.fire && x >= 0 : cyc % every === every - 1);
      const key = on ? ver * 1e7 + cyc * 64 + (mode === 3 ? Math.floor(t / c) : 0) : -1;
      if (key !== last && fade === 0) { dA = d0; vA = v0; gA = g0; fade = fadeLen = fadeNew; last = key; }
      let d = 0, v = 0, g = 1, open = 1;
      if (key !== last) { v = v0; d = d0 + v; g = g0; } // aún fundiendo: sigue igual y espera
      else if (on) {
        if (mode <= 2) { v = 1 - SPEED[mode]!; d = v * t * S; }
        else if (mode === 3) d = Math.floor(t / c) * c * S;
        else if (mode === 4) {
          const u = 1 - t / L, q = Math.pow(u, this.brake);
          v = 1 - q; d = (t - (L / (this.brake + 1)) * (1 - q * u)) * S; g = Math.min(1, 12 * u);
        } else if (mode === 5) { v = 2; d = 2 * t * S; }
        else open = t % c < this.open * c ? 1 : 0;
      }
      gate = open + kGate * (gate - open);
      IO[2] = 0; IO[3] = 0;
      let h = 0;
      if (fade > 0) { // la cabeza que se va
        const k = fade / fadeLen; h = k * k * (3 - 2 * k);
        dA += vA; fade--; IO[0] = dA; IO[1] = h * gA; this.read();
      }
      IO[0] = d; IO[1] = (1 - h) * g; this.read();
      d0 = d; v0 = v; g0 = g; l[i] = IO[2]! * gate; r[i] = IO[3]! * gate; this.w = (this.w + 1) & m;
    }
    s[0] = d0; s[1] = v0; s[2] = g0; s[3] = dA; s[4] = vA; s[5] = gA; s[6] = gate; s[7] = last; s[9] = t0;
    s[8] = rolling ? b + spb : beat;
    this.fade = fade; this.fadeLen = fadeLen; this.ver = ver;
  }
}
```
