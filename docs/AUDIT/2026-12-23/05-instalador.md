# 05 · El instalador y el primer arranque

Auditoría para la v4.0 · 2026-12-23 · prefijo **INS** · código en solo lectura (v3.24.0).
Prototipo, capturas y guiones de este informe: `out/v4/instalador/` (no se versiona).

La pregunta: cómo hacer que instalar, abrir, actualizar y quitar Orbit esté a la altura de la app, sin
romper nada a quien ya la tiene.

## Índice

1. [Lo esencial](#1-lo-esencial)
2. [Qué hay hoy](#2-qué-hay-hoy)
3. [Las opciones, comparadas](#3-las-opciones-comparadas)
4. [La recomendación](#4-la-recomendación)
5. [Pantalla a pantalla](#5-pantalla-a-pantalla)
6. [Configuración y guion NSIS](#6-configuración-y-guion-nsis)
7. [Qué pasa según lo que haya instalado](#7-qué-pasa-según-lo-que-haya-instalado)
8. [Desinstalar](#8-desinstalar)
9. [Firma, SmartScreen y antivirus](#9-firma-smartscreen-y-antivirus)
10. [Pantalla de carga](#10-pantalla-de-carga)
11. [El icono](#11-el-icono)
12. [Actualizar desde la app](#12-actualizar-desde-la-app)
13. [Orden de construcción y puertas del crítico](#13-orden-de-construcción-y-puertas-del-crítico)
14. [Ítems](#14-ítems)
15. [No comprobado](#15-no-comprobado)
16. [Fuentes](#16-fuentes)

---

## 1. Lo esencial

1. **Una recomendación: NSIS por dentro y una ventana propia por fuera, en el mismo `.exe`.** La ventana pesa
   116 KB, está hecha en WPF (viene con Windows) y dibuja en vectores. Se ve nítida a cualquier escala y se
   anima de verdad (§4).
2. **Ya existe y funciona.** Hay 12 pantallas en dos idiomas y un instalador de prueba que instala, actualiza
   y cancela. Si la ventana falla, sale el asistente de siempre y Orbit se instala igual (§4.3).
3. **No se toca lo que ya tiene la gente.** Mismo identificador, misma carpeta, mismos accesos, mismo
   `.orbit` y mismas descargas parciales (§7).
4. **Hoy se ve una barra que llega al final y vuelve atrás.** Borrosa a 125 y 150 %. Y si el equipo va justo, antes
   sale un cuadrito en inglés: «verifying installer: 88%» (§2).
5. **Dos fallos importan más que el aspecto.** Con Orbit abierto, el instalador lo mata sin que llegue a
   preguntar «¿Guardar?» (INS-08). Y al actualizar quita la versión vieja antes de saber si cabe la nueva
   (INS-23).
6. **Al abrir Orbit no se ve nada durante segundos.** Con la máquina al 100 % medí 8,0 s de mediana hasta la
   primera imagen. El logo puede salir 0,1 s después de que Electron esté listo (§10).
7. **Actualizar desde la app: sí.** De la 3.23 a la 3.24 cambian 13,5 MB de 202. Entre versiones normales, de
   2 a 4 MB (§12).
8. **El icono no aguanta.** En una barra de tareas clara las ondas se quedan en 1,39 a 1 de contraste. Hay dos
   propuestas dibujadas (§11).
9. **El aviso azul de Windows no lo quita ningún diseño.** Lo quita una firma con reputación, o la Store. El
   certificado caro ya no es un atajo (§9).

| Decisión | Valor |
|---|---|
| Motor | NSIS de electron-builder, `oneClick: false`, `perMachine: false`, mismo `appId` |
| Ventana | `OrbitSetup.exe`: WPF sobre .NET Framework 4.8, 115.712 bytes, compilada con el `csc.exe` de Windows |
| Tamaño en pantalla | 440 × 560 puntos: 440 × 560 px a 100 %, 660 × 840 a 150 %, 880 × 1120 a 200 % |
| Letra | Inter recortada: 167 signos, tres pesos, unos 24 KB cada uno |
| Idioma | Español si Windows tiene español entre sus idiomas. Si no, inglés. Se cambia en la primera pantalla |
| Pantallas | 12, con el anillo del logo como barra de progreso |
| Plan B | El asistente normal de NSIS |

**Lo que tiene que decidir el dueño:** icono azul o noche · firmar con Certum (49 €), **que enseña su nombre real**
(§9.2), o seguir sin firma · una sola letra para todo, porque la app va con Inter (DIS-02) y la web propone
Mona Sans (WEB-14).

---

## 2. Qué hay hoy

«Plantilla» es `node_modules/app-builder-lib/templates/nsis/` (electron-builder 26.17.0).

### 2.1 Lo que ve la persona

| Momento | Qué ve | Cómo lo sé |
|---|---|---|
| Doble clic | El aviso azul de SmartScreen: sin firma y casi sin descargas no hay reputación | §9 |
| Primeros segundos, en un equipo lento u ocupado | «verifying installer: 88%», un cuadro gris de 249 × 42, en inglés | NSIS lo enseña [si comprobarse le lleva más de un segundo](https://raw.githubusercontent.com/kichik/nsis/master/Source/exehead/fileform.c). Visto con un NSIS vacío de 200 MB y la CPU llena; sin la verificación no sale. El instalador 3.24.0 la lleva activa y contiene ese texto |
| Instalando | Una barra sobre gris. Llega al 100 %, baja y vuelve a subir | Plantilla `installSection.nsh:20` y [electron-builder #10501](https://github.com/electron-userland/electron-builder/pull/10501) |
| Con Orbit abierto | «Orbit Studio está activa. Haz clic en Aceptar para cerrarla». Y lo mata | Plantilla `messages.yml:58`, `allowOnlyOneInstallerInstance.nsh:120-141` |
| Al terminar | Orbit se abre solo. Segundos sin nada en pantalla | §10 |
| Al quitar | «¿Seguro que quieres desinstalar Orbit Studio?». No dice qué se queda | Plantilla `uninstaller.nsh:22` |

Todo sale **borroso a 125 y 150 %**: los manifiestos de los instaladores 3.18 a 3.24 no declaran `dpiAware`, y
Windows estira la ventana como una foto.

### 2.2 Medidas

| Qué | Medida |
|---|---|
| Instalador 3.24.0 | 201.785.600 bytes (3.22: 192,2 MB; 3.23: 192,3 MB). Los «192 MB» que se citan son de la anterior |
| App instalada | 497.816.557 bytes, 439 archivos |
| Lo que se escribe al instalar | 1,4 GB: paquete (201 MB) + extraído (498) + copia final (498) + copia del instalador (202) |
| Copia del instalador que hoy nadie usa ni borra | 202 MB en `%LOCALAPPDATA%\@orbitdesktop-updater\` |
| Carpeta | `%LOCALAPPDATA%\Programs\@orbitdesktop` |
| Editor en «Aplicaciones instaladas» | Vacío. En las propiedades de `Orbit Studio.exe` pone «GitHub, Inc.» |
| Primera imagen al abrir | 6,5 · 6,7 · 8,0 · 10,7 · 13,6 s, con la CPU al 100 % |
| Versiones públicas | Unas 60 entre agosto y diciembre de 2026, con 1 a 5 descargas cada una |

### 2.3 Los dos fallos de verdad

**Mata a Orbit (INS-08).** El botón dice «cerrar», pero la plantilla llama a `Stop-Process`
(`allowOnlyOneInstallerInstance.nsh:94`), que termina el proceso. Orbit no recibe un cierre normal, así que no salta su
«Guardar y salir / Salir sin guardar / Cancelar» (`apps/desktop/src/main/index.ts:938`). Queda el último
autoguardado. En una actualización ni siquiera pregunta: espera 1,3 s y lo mata (líneas 108-118).

**Quita la vieja antes de saber si cabe la nueva (INS-23).** `installSection.nsh:52` desinstala la versión
anterior y la línea 66 empieza a extraer la nueva. La extracción no se comprueba (`extractAppPackage.nsh:97`). Si el disco se llena, la
copia falla cinco veces y sale «No se puede cerrar Orbit Studio. Por favor cierra la aplicación»
(líneas 107-116), que no tiene nada que ver. Resultado: sin la vieja, sin la nueva y con un mensaje falso.
Leído en el guion; no lo provoqué.

---

## 3. Las opciones, comparadas

### 3.1 Qué aspecto permite de verdad

| Opción | Color | Forma y transparencia | Animación | Texto a 150 % |
|---|---|---|---|---|
| A · NSIS de un clic (hoy) | Solo el icono de la barra | Cuadro estándar | Una barra, que retrocede | Borroso |
| B · NSIS asistido con MUI2 | Fondo y texto planos en cabecera, bienvenida y final. Imágenes BMP de 24 bits, sin alfa | Marco estándar de 503 × 390 | Ninguna | Nítido con `ManifestDPIAware`. Las imágenes se estiran |
| C · NSIS con páginas dibujadas a mano | Libre, a base de Win32 | Sin marco posible. Sin alfa por elemento | A mano, con temporizador | Nítido si se calcula cada píxel |
| **D · NSIS + ventana WPF dentro** | **Libre** | **Sin marco, esquinas y sombra de Windows, alfa real** | **Vectores, por fotograma** | **Nítido: comprobado a 100, 150 y 200 %** |
| E · Bootstrapper HTML por fuera (`/S`) | Libre | Libre | CSS | Nítido |
| F · Velopack | Una imagen de portada: JPEG, PNG o GIF | Sin páginas ni opciones | La del GIF | No comprobado |
| G · Inno Setup 7.1 | Estilo oscuro de fábrica, bien hecho | Marco estándar | Ninguna | Nítido |
| H · MSIX | Acento, fondo, letra y logo | La ventana la pinta Windows | Ninguna propia | Nítido |

### 3.2 Qué pasa con todo lo demás

| Opción | Actualizar sobre la 3.24 | SmartScreen y antivirus, sin firma | Añade | Mantenimiento |
|---|---|---|---|---|
| A | Bien | Aviso azul | 0 | Nada |
| B | Bien: mismo identificador y carpeta | Como A | Dos BMP | Bajo |
| C | Bien | Como A | Poco | Alto: hay que copiar la plantilla y seguirla en cada versión |
| **D** | **Bien: identificador, carpeta, `.orbit`, accesos y parches, los mismos** | **Como A. Defender analizó la ventana: sin amenazas** | **Unos 0,1 MB (0,05 %)** | **Medio-bajo: 320 líneas de NSIS y, por ahora, 270 de C#** |
| E | Bien por dentro, con dos `.exe` y dos archivos por versión. `/S` no cuenta cómo va | Peor: un programa sin firma que suelta otro de 200 MB y lo ejecuta en silencio | Desde 0,6 MB | Alto |
| F | Otra carpeta y otro registro. Hay que migrar accesos, anclados y `.orbit`, y quitar la vieja | Como A | No medido | Alto al principio |
| G | Otro desinstalador. Hay que quitar la vieja a mano y se pierde electron-updater | Como A | De 75 a 220 KB por estilo | Medio |
| H | Es otra app. Lo grabado iría a una carpeta privada que se borra al quitarla | Sin firma no se instala con doble clic | — | Alto |

### 3.3 Por qué no las otras

- **A con portada propia.** No existe. El `splashImage` de electron-builder es solo para el formato portable
  (`NsisTarget.js:266`). En un clic solo se cambia el icono de la barra (`:429`).
- **B.** Es lo que hace casi todo el mundo y se nota: una tira de 164 × 314 en un asistente de hace veinte años. Los
  [campos de MUI2](https://nsis.sourceforge.io/Docs/Modern%20UI%202/Readme.html) no llegan a la página que instala, que es la que se mira.
- **C.** Hay [quien lo ha hecho](https://github.com/enadot/yanuka-db/pull/5) y cuenta el precio: copiar las plantillas de electron-builder y mantenerlas.
- **E.** Se parece demasiado a lo que hace un programa malicioso: uno pequeño sin firma que ejecuta otro escondido. Y duplica lo
  que se publica. La versión buena de esta idea es D: la ventana va **dentro** y NSIS manda.
- **F.** [Velopack](https://docs.velopack.io/packaging/installer) instala de un clic, sin páginas, en `%LocalAppData%\{id}`. Para empezar de cero sería buena
  opción. Aquí obliga a migrar a todos a cambio de una imagen.
- **G.** [Inno Setup](https://jrsoftware.org/inno-setup/documentation/topic_setup_wizardstyle.htm) es el segundo. Su asistente oscuro es el mejor de los estándar, pero sigue siendo un asistente.
- **H.** Un MSIX sin firmar [solo se instala con PowerShell](https://learn.microsoft.com/en-us/windows/msix/package/unsigned-package). Lo que la app crea en `AppData`
  [va a una carpeta privada](https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-behind-the-scenes) y se borra al desinstalar: ahí viven hoy las grabaciones. De su ventana
  [se cambian colores, letra y logo](https://learn.microsoft.com/en-us/windows/msix/app-installer/how-to-create-custom-app-installer-ux), nada más. Tiene sentido como segundo canal, por la Store (§9).
- **`nsis-web`.** Baja el paquete al instalar. No cambia el aspecto y exige conexión.

**¿Por qué WPF y no HTML dentro de NSIS?** También se puede: [un proyecto lo hace con WebView2](https://github.com/trelakor/ligma/pull/102), con 570 KB y el mismo plan B. WPF gana en tres
cosas. Está en todos los Windows que Orbit soporta desde [la 1903 de Windows 10](https://learn.microsoft.com/en-us/dotnet/framework/install/versions-and-dependencies). No arranca un navegador para enseñar un botón. Y se
compila sin instalar nada: el compilador también viene con Windows.

---

## 4. La recomendación

### 4.1 Cómo encaja

```
Orbit-Studio-Setup-4.0.0.exe        NSIS de electron-builder. El mismo de siempre
 ├─ OrbitSetup.exe     116 KB       la ventana. Lo único nuevo que se ve
 ├─ app-64.7z          201 MB       la app
 └─ Uninstall Orbit Studio.exe      NSIS. Lleva la misma ventana dentro
```

```
NSIS     saca OrbitSetup.exe a su carpeta temporal y lo abre
Ventana  pinta la primera pantalla                                  → Lista
NSIS     vuelve transparente su asistente y espera
Ventana  mira el paquete, el sitio libre y si Orbit está abierto
Persona  pulsa Instalar                                             → Adelante
NSIS     descomprime, copia, registra
Ventana  mide cuánto hay escrito y mueve el anillo
NSIS     termina                                                    → Fin (o Fallo)
Ventana  cierra el anillo: «Todo listo». Abrir Orbit                → Abrir
NSIS     abre Orbit con permisos normales y limpia
```

NSIS hace lo difícil, que ya funciona. La ventana solo mira, pregunta y dibuja.

### 4.2 Los avisos entre los dos

Eventos de Windows con nombre `Local\OrbitSetup<ventana de NSIS><Nombre>`. Los crea NSIS, salvo el último de la tabla.

| Evento | De → a | Significa |
|---|---|---|
| `Lista` | ventana → NSIS | Ya pinté. Escóndete |
| `Adelante` | ventana → NSIS | Instala |
| `Salir` | ventana → NSIS | Cancelado. No se ha tocado nada |
| `Fin` · `Fallo` | NSIS → ventana | Terminó bien · no pudo |
| `Abrir` | ventana → NSIS | Abre Orbit al salir |
| `Local\OrbitSetupDelante` | otra copia → ventana | Ya estoy abierta: paso delante |

Si `Lista` no llega en 20 s, o la ventana muere, NSIS sigue con su asistente.

Códigos de salida: `0` bien · `1` cancelado · `2` no se pudo quitar la versión vieja · `3` el desinstalador
rechazó la carpeta · `5` Orbit seguía abierto.

### 4.3 Qué probé

El NSIS real de electron-builder, con un paquete de 48 MB, sin tocar el registro, en un escritorio oculto y con la CPU
al 100 %.

| Prueba | Resultado |
|---|---|
| Instalar | Código 0. 12 de 12 archivos. El asistente nunca llega a verse. El anillo cierra 0,7 s después del final |
| Actualizar | Sigue sola y pide reabrir la app. Código 0, 12 de 12 archivos |
| Cancelar | 0 archivos escritos |
| Ventana rota, como si la borrara un antivirus | Sale el asistente normal e instala 12 de 12 |
| Aviso de NSIS a media copia | Queda por encima de la ventana: ningún error se esconde |
| Restos en la carpeta temporal | Ninguno |
| Segunda copia | La primera pasa delante (probado del lado de la ventana) |
| Guion de §6.4 con las plantillas reales, avisos como errores | Compila con NSIS 3.0.4 (el de hoy) y con 3.12 |
| Windows Defender, firmas del 22-12-2026 | Sin amenazas |
| Tiempo hasta ver la ventana | 0,3 s en caliente. De 4 a 17 s en frío con la CPU al 94-100 %. En reposo, sin medir |

### 4.4 Qué falta para que sea la de verdad

El prototipo instala y actualiza. Las demás pantallas están dibujadas, no conectadas.

1. Conectar «Opciones», «Ya tienes Orbit», «Orbit está abierto», los errores y el desinstalador.
2. Escribir `orbit.ini` en **UTF-16 con BOM**. Sin él, NSIS lee mal una carpeta con eñes o tildes.
3. Comprobar antes de «Adelante»: sitio libre (§5.4) y SHA-512 del paquete. El paquete se encuentra dentro del
   instalador en 10 ms y verificarlo cuesta de 0,9 a 1,9 s, mientras se lee la bienvenida (medido en el 3.23.0 y el 3.24.0).
4. «Cerrar Orbit y seguir»: `WM_CLOSE` a la ventana principal. Orbit pregunta «¿Guardar?» y la ventana espera. **Nunca matar.**
5. Bloquear el apagado de Windows mientras copia (`ShutdownBlockReasonCreate`).
6. Avance también en la barra de tareas (`TaskbarItemInfo`, viene con WPF).
7. Respetar «sin animaciones» y el contraste alto de Windows. Nombres y avance para el lector de pantalla. En «Quitar», foco
   en Cancelar y sin botón por defecto: el prototipo aún no lo hace.
8. Registro propio en `%TEMP%\OrbitSetup.log`: pasos, tamaños y códigos. Es lo que abre «Ver el registro».
9. Calibrar el reparto 62/34/4 del progreso con el paquete real.

El compilador que trae Windows es de C# 5: sin `?.` ni `$"…"`.

---

## 5. Pantalla a pantalla

Las doce, montadas: `out/v4/instalador/render/hoja-es-100.png` y `hoja-en-100.png`. Cada una a 100, 150 y 200 % en la
misma carpeta. Se regeneran en segundos con `OrbitSetup.exe --render <carpeta>`.

### 5.1 La ventana

Medidas en puntos (1 punto = 1 px a 100 %, 1,5 px a 150 %).

| Elemento | Medida |
|---|---|
| Ventana | 440 × 560. Sin marco. Esquina de 8 y sombra de Windows 11; recta en Windows 10 |
| Franja de arriba | 44. Se arrastra. Idioma a la izquierda (solo en la bienvenida), cerrar a la derecha |
| Márgenes | 28 a los lados, 22 abajo |
| Emblema | 136, a 84 del borde. Pequeño: 72, a 56. Con progreso: 168, a 68 |
| Dos órbitas muy tenues | Radios 104 y 148, blanco al 8 % y al 4 % |
| Título | Inter 700, 28/34. En pantallas con lista, 22/28 |
| Texto | Inter 450, 15/22, máximo 344 de ancho, líneas equilibradas. Con lista, 13/18 |
| Porcentaje | 40, cifras del mismo ancho |
| Pie | 12/16 |
| Botón principal | 384 × 44, redondo (22), letra 15 seminegra |
| Botón secundario | 32 de alto, letra 13. Su hueco se reserva siempre: el principal no salta |
| Lista | Radio 12, filas de 44 o 48, líneas de 1 desde el margen de 16 |
| Interruptor | 40 × 22, pulgar de 22 × 18 |
| Al pasar y al pulsar | Aclara un 7 %. Oscurece un 13 % y encoge a 0,965 |

Colores, los de la v4 en oscuro (informe 03). Contrastes calculados:

| Uso | Color | Contraste |
|---|---|---|
| Fondo · lista | `#0E0F12` · `#1B1C21` | — |
| Texto · texto tenue | `#F1F2F5` · `#AEB2BD` | 17,1 · 9,0 |
| Botón | blanco sobre `#2276B0` | 4,9 |
| Botón secundario | `#64B3F0` | 8,4 |
| Desinstalar | `#FF8580` sobre rojo al 18 % | 6,7 |
| Anillo | de `#3E93DA` a `#8FD0FF` | de 5,8 a 11,5 |

**Solo en oscuro.** La app nace en oscuro, y un tema claro doblaría la revisión de una ventana que se ve un minuto.

### 5.2 El anillo es la barra de progreso

En una rejilla de 64: anillo de radio 26 y trazo 4, satélite de radio 5 en la cabeza, hueco de 22,9° a cada lado. Cinco ondas
en x 20, 26, 32, 38 y 44, de alto 10, 18, 26, 14 y 8.

| Momento | Qué pasa | Duración |
|---|---|---|
| Empieza | El logo se vacía hacia atrás y deja la pista | 0,5 s |
| Avanza | El satélite tira del anillo. Persigue el dato real con un filtro de 0,22 s. **Nunca retrocede** | — |
| Mientras copia | Las ondas laten, cada una a su ritmo | — |
| Termina | El satélite cierra la vuelta y el anillo vuelve a ser el logo | 0,6 s |
| Sin animaciones en Windows | El anillo avanza de punto en punto. Sin latido | — |

El dato es real: bytes escritos en disco. Hasta el 62 %, lo extraído. Hasta el 96 %, lo copiado. El resto, registrar.

La web termina con el anillo cerrándose hasta ser el icono (informe 09, §6.10). El instalador empieza justo ahí.

### 5.3 Textos

| # | Español | English |
|---|---|---|
| **1 · Bienvenida** | **Orbit Studio** | **Orbit Studio** |
| | Haz el beat, graba la voz y saca el máster. Todo en el mismo sitio. | Make the beat, record the vocal and export the master. All in one place. |
| | Versión 4.0.0 · 498 MB · sin permisos de administrador | Version 4.0.0 · 498 MB · no admin rights needed |
| | [Instalar] · Opciones · (arriba) English | [Install] · Options · (top) Español |
| **1b · Ya hay una anterior** | **Ya tienes Orbit 3.24.0** | **You have Orbit 3.24.0** |
| | Esta es la 4.0.0. Tus proyectos, tus voces y tus ajustes se quedan como están. | This is 4.0.0. Your projects, vocals and settings stay as they are. |
| | [Actualizar a la 4.0.0] · Ahora no | [Update to 4.0.0] · Not now |
| **1c · La misma** | **Ya tienes esta versión** | **You already have this one** |
| | Si algo no va bien, repararla vuelve a poner los archivos de Orbit. Lo tuyo no se toca. | If something is off, repairing puts Orbit's files back. Your work isn't touched. |
| | [Reparar] · Dejarlo así | [Repair] · Leave it |
| **1d · Una más nueva** | **Tienes una más nueva** | **Yours is newer** |
| | En tu PC está la 4.1.0 y este instalador es la 4.0.0. | Your PC has 4.1.0 and this installer is 4.0.0. |
| | [Seguir con la 4.1.0] · Volver a la 4.0.0 | [Keep 4.1.0] · Go back to 4.0.0 |
| **2 · Opciones** | **Opciones** | **Options** |
| | Carpeta · *(ruta)* · Cambiar | Folder · *(path)* · Change |
| | Icono en el escritorio | Desktop shortcut |
| | Abrir los .orbit con Orbit · Doble clic en un proyecto y se abre aquí | Open .orbit files with Orbit · Double-click a project to open it here |
| | [Instalar] · Volver | [Install] · Back |
| **3 · Orbit abierto** | **Orbit está abierto** | **Orbit is open** |
| | Hay que cerrarlo para seguir. Si tienes algo sin guardar, Orbit te preguntará antes. | It needs to close first. If anything is unsaved, Orbit will ask you before closing. |
| | [Cerrar Orbit y seguir] · Cancelar | [Close Orbit and continue] · Cancel |
| **4 · Instalando** | **64 %** · Preparando los archivos / Copiando Orbit / Últimos detalles · 312 MB de 498 MB | **64%** · Unpacking / Copying Orbit / Finishing up · 312 MB of 498 MB |
| **4b · Actualizando sola** | **38 %** · Actualizando a la 4.1.0 · Se abre solo al terminar | **38%** · Updating to 4.1.0 · It reopens by itself |
| **5 · Final** | **Todo listo** | **You're all set** |
| | Orbit Studio 4.0.0 ya está en tu PC. | Orbit Studio 4.0.0 is on your PC. |
| | [Abrir Orbit] · Cerrar | [Open Orbit] · Close |
| **6 · Error** | Ver §5.4 | See §5.4 |
| **7 · Quitar** | **Quitar Orbit Studio** | **Remove Orbit Studio** |
| | Tus proyectos .orbit no se tocan. Elige qué más se queda. | Your .orbit projects stay where they are. Choose what else to keep. |
| | Conservar grabaciones y copias · 9,6 GB · voces, autoguardados y versiones | Keep recordings and backups · 9.6 GB · vocals, autosaves and versions |
| | Conservar ajustes, plugins y packs · 41 MB | Keep settings, plugins and packs · 41 MB |
| | Conservar modelos de IA y caché · 1,1 GB · se vuelven a bajar solos | Keep AI models and cache · 1.1 GB · downloaded again if needed |
| | [Desinstalar] · Cancelar | [Uninstall] · Cancel |
| **8 · Quitado** | **Orbit se ha quitado** | **Orbit was removed** |
| | Tus proyectos y tus grabaciones siguen en su sitio. | Your projects and recordings are still where they were. |
| | *Si quitó las grabaciones:* Tus proyectos siguen en su sitio. Las grabaciones están en la Papelera. | *If recordings went:* Your projects are still where they were. The recordings are in the Recycle Bin. |
| | [Cerrar] | [Close] |

Títulos de ventana: «Instalar / Actualizar / Quitar Orbit Studio» · “Install / Update / Remove Orbit Studio”.

- «Opciones» no sale al actualizar: la carpeta ya está decidida.
- «Cambiar» abre el selector de carpetas de Windows y **siempre añade `\Orbit Studio`**. Así nadie instala encima
  de su carpeta de música, y el desinstalador nunca borra algo que no es suyo. Una carpeta ajena con archivos se rechaza.
- Mientras copia no hay botón de cancelar: a esas alturas la versión vieja ya no está.

### 5.4 Los errores

Todos llevan abajo «Tus proyectos y grabaciones no se han tocado.» / “Your projects and recordings were not touched.”

| Cuándo | Español | English | Botones |
|---|---|---|---|
| No cabe. Se mira **antes** de tocar nada | **No se pudo instalar.** No hay sitio en el disco: hacen falta 1,4 GB libres y quedan 640 MB. | **Couldn't install.** Not enough disk space: 1.4 GB needed, 640 MB free. | Reintentar · Ver el registro |
| Paquete dañado. También antes | **La descarga llegó mal.** Vuelve a bajar el instalador. Tu PC sigue como estaba. | **The download is damaged.** Download the installer again. Your PC is unchanged. | Ir a la descarga · Cerrar |
| Orbit no se cerró en 60 s | **Orbit sigue abierto.** Ciérralo y vuelve a probar. La versión que tenías está entera. | **Orbit is still open.** Close it and try again. The version you had is intact. | Reintentar · Cancelar |
| Fallo al copiar | **No se pudo instalar.** Otro programa, quizá el antivirus, tiene ocupados los archivos de Orbit. | **Couldn't install.** Another program, maybe your antivirus, is holding Orbit's files. | Reintentar · Ver el registro |

El sitio que hace falta: 0,7 GB en el disco de la carpeta temporal y 0,7 GB en el de destino. Si es el mismo, 1,4 GB.

### 5.5 Teclado y accesibilidad

`Intro` pulsa el botón principal. `Escape` cierra, salvo mientras copia. `Tab` recorre: contenido, principal, secundario,
idioma, cerrar. Cada interruptor lleva su nombre. El avance se anuncia cada 10 %. En «Quitar Orbit Studio» el foco
inicial va en **Cancelar**, y `Intro` no desinstala: es la única pantalla sin botón por defecto.

### 5.6 Imágenes, con su medida exacta

| Archivo | Medida | Formato | Para qué |
|---|---|---|---|
| `resources/icon.ico` | 16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128, 256 | PNG dentro del ICO, 32 bits | App, instalador, desinstalador, accesos |
| `resources/documento.ico` | Los mismos | Igual | Archivos `.orbit` |
| `resources/portada.png` · `@1.5x` · `@2x` | 128, 192 y 256 px | PNG con alfa | Pantalla de carga (§10) |
| `instalador/cabecera.bmp` | 150 × 57 | BMP de 24 bits, sin alfa, fondo blanco | Solo el plan B |
| `installerSidebar` | 164 × 314 | BMP de 24 bits | **No se usa:** el plan B no tiene bienvenida ni final |
| Emblema, órbitas, botones, iconos | — | Vectores en el código | Todo lo demás |
| Captura para la web | 880 × 1120 | PNG de `--render` | Página de descarga (WEB-12) |

---

## 6. Configuración y guion NSIS

### 6.1 Carpetas

```
apps/desktop/
  instalador/              se versiona
    installer.nsh          §6.4
    OrbitSetup.cs          la ventana
    Estilos.xaml           colores y estilos
    OrbitSetup.exe.manifest    asInvoker, PerMonitorV2
    letra/                 Texto.ttf · Fuerte.ttf · Titulo.ttf · OFL.txt
    cabecera.bmp
  build/OrbitSetup.exe     se genera. No se versiona
```

**Ojo:** `.gitignore:6` ignora `build/`, que es donde electron-builder busca sus recursos por defecto. Si las fuentes van
ahí, nunca llegan al repo y nadie se entera. Por eso van en `instalador/`.

La letra es Inter recortada (OFL 1.1) y renombrada «Orbit Texto» y «Orbit Titulo». La licencia va al lado y en `NOTICE`.

### 6.2 `apps/desktop/electron-builder.yml`

```yaml
toolsets:
  nsis: "1.2.1"                 # NSIS 3.12. Sin esto se usa el 3.0.4
nsis:
  oneClick: false               # con true, el desinstalador saca su caja gris antes que nada
  perMachine: false
  artifactName: Orbit-Studio-Setup-${version}.exe
  shortcutName: Orbit Studio
  include: instalador/installer.nsh
  installerLanguages: [es_ES, en_US]
  removeDefaultUninstallWelcomePage: true
  installerHeader: instalador/cabecera.bmp
fileAssociations:
  - ext: orbit
    name: Orbit Studio Project
    description: Proyecto de Orbit Studio
    icon: resources/documento.ico
    role: Editor
publish:                        # §12: genera latest.yml y app-update.yml sin subir nada
  provider: github
  owner: <dueño>
  repo: Orbit-Studio
```

No poner `allowToChangeInstallationDirectory`: añade una página de NSIS. La carpeta la lleva «Opciones».

### 6.3 `apps/desktop/package.json`

```jsonc
"author": "Orbit Studio",       // Editor en Windows. Hoy sale vacío y «GitHub, Inc.»
"description": "…",             // los mismos que ya tiene el package.json de la raíz
"homepage": "…",
"scripts": { "dist": "electron-vite build && node ../../tools/instalador/compilar.mjs && electron-builder --win --x64 --publish never" }
```

**Nunca añadir `productName` aquí ni cambiar `name`:** moverían la carpeta de datos y la gente perdería de vista sus ajustes y grabaciones.

`compilar.mjs` llama a `%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe` con `-target:winexe -optimize+`, el manifiesto, el icono, las
cuatro piezas como recursos (`Estilos.xaml` y las tres letras) y las referencias de WPF. La orden exacta está en
`out/v4/instalador/proto/compilar.sh`. Si falta el compilador, el empaquetado **falla con un mensaje claro**: nunca sale un instalador sin ventana.

### 6.4 `apps/desktop/instalador/installer.nsh`

Completo. Compila con las plantillas reales y `-WX`, en NSIS 3.0.4 y 3.12.

```nsis
; apps/desktop/instalador/installer.nsh  (electron-builder.yml → nsis.include)
; La ventana de Orbit encima del instalador NSIS de electron-builder (oneClick: false).
; NSIS sigue haciendo el trabajo: descomprimir, registro, accesos, .orbit,
; desinstalador y actualización. Lo que se ve es OrbitSetup.exe (WPF).
; Si la ventana no puede abrirse, queda el asistente normal: SIEMPRE se instala.
; electron-builder pone este archivo al principio de sus DOS compilaciones.

ManifestDPIAware true     ; sin esto Windows estira el asistente y sale borroso
AutoCloseWindow true
CRCCheck off              ; adiós al cuadrito «verifying installer: 88%»: el
                          ; paquete lo comprueba la ventana, con SHA-512
!define ORBIT_UI "${PROJECT_DIR}\build\OrbitSetup.exe"

!ifdef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_UNGUIINIT un.orbitVentana
!else
  !define MUI_CUSTOMFUNCTION_GUIINIT orbitVentana
!endif

; ── Páginas: ninguna de NSIS salvo la que trabaja ───────────────────────────
!macro customInstallMode            ; solo este usuario, sin administrador
  StrCpy $isForceCurrentInstall "1"
!macroend
!macro customFinishPage
!macroend
!macro customUninstallPage          ; se aplica a la página FINAL, que va después
  !define MUI_PAGE_CUSTOMFUNCTION_PRE un.orbitSaltarPagina
!macroend
!macro customPageAfterChangeDir     ; se aplica a la página que instala
  !define MUI_PAGE_CUSTOMFUNCTION_PRE orbitAntesDeInstalar
!macroend

; Una segunda copia trae delante la primera. Sin esto la plantilla activaría el
; asistente, que está escondido, y parecería que no pasa nada.
!macro preInit
  !ifndef BUILD_UNINSTALLER
    ${IfNot} ${Silent}
      System::Call 'kernel32::OpenEventW(i 2, i 0, w "Local\OrbitSetupDelante") p .r0'
      ${If} $0 <> 0
        System::Call 'user32::AllowSetForegroundWindow(i -1)'
        System::Call 'kernel32::SetEvent(p r0)'
        Quit
      ${EndIf}
    ${EndIf}
  !endif
!macroend

; Lo elegido la primera vez. Se lee AQUÍ porque el desinstalador de la versión
; vieja borra la clave entera (uninstaller.nsh:254) antes de customInstall.
!macro customInit
  ReadRegStr $orbitIdioma HKCU "${INSTALL_REGISTRY_KEY}" "Idioma"
  ReadRegStr $orbitAsociar HKCU "${INSTALL_REGISTRY_KEY}" "Asociar"
!macroend

; ── Piezas pequeñas ─────────────────────────────────────────────────────────
!macro ORBIT_EVENTO NOMBRE VAR
  System::Call 'kernel32::CreateEventW(p 0, i 1, i 0, w "Local\OrbitSetup$HWNDPARENT${NOMBRE}") p .s'
  Pop ${VAR}
!macroend
!macro ORBIT_ESPERA ASA MS SALIDA   ; 0 = ya ocurrió
  System::Call 'kernel32::WaitForSingleObject(p ${ASA}, i ${MS}) i .s'
  Pop ${SALIDA}
!macroend
!macro ORBIT_AVISA VAR              ; en silencio no hay ventana a la que avisar
  ${If} $orbitUi <> 0
    System::Call 'kernel32::SetEvent(p ${VAR})'
  ${EndIf}
!macroend

; ── Lo común al instalador ("" y ".") y al desinstalador ("un." y "un.") ────
!macro ORBIT_COMUNES UN AVISO
  ; Abre la ventana, espera a que pinte, esconde el asistente y espera la orden.
  Function ${UN}orbitVentana
    InitPluginsDir
    StrCpy $orbitUi 0
    ClearErrors
    File "/oname=$PLUGINSDIR\OrbitSetup.exe" "${ORBIT_UI}"
    !insertmacro ORBIT_EVENTO "Lista" $orbitEvLista
    !insertmacro ORBIT_EVENTO "Adelante" $orbitEvAdelante
    !insertmacro ORBIT_EVENTO "Salir" $orbitEvSalir
    !insertmacro ORBIT_EVENTO "Fin" $orbitEvFin
    !insertmacro ORBIT_EVENTO "Fallo" $orbitEvFallo
    !insertmacro ORBIT_EVENTO "Abrir" $orbitEvAbrir
    !ifdef BUILD_UNINSTALLER
      StrCpy $2 "desinstalar"
    !else
      ReadRegStr $3 HKCU "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
      ${If} ${isUpdated}
        StrCpy $2 "actualizar"      ; la pidió la app: sigue sola y reabre
      ${ElseIf} $3 != ""
        StrCpy $2 "encima:$3"       ; ya hay una: Actualizar, Reparar o avisar
      ${Else}
        StrCpy $2 "instalar"
      ${EndIf}
    !endif
    StrCpy $2 '"$PLUGINSDIR\OrbitSetup.exe" $HWNDPARENT $2 ${VERSION} "$INSTDIR" "$PLUGINSDIR" ${ESTIMATED_SIZE} "$EXEPATH" ${APP_64_HASH}'
    System::Alloc 68                ; STARTUPINFOW de 32 bits
    Pop $0
    System::Call '*$0(i 68)'
    System::Alloc 16                ; PROCESS_INFORMATION
    Pop $1
    System::Call 'kernel32::CreateProcessW(p 0, w r2, p 0, p 0, i 0, i 0, p 0, p 0, p r0, p r1) i .r3'
    ${If} $3 <> 0
      System::Call '*$1(p .s, p .r4)'
      Pop $orbitUi
      System::Call 'kernel32::CloseHandle(p r4)'
    ${EndIf}
    System::Free $0
    System::Free $1
    ${If} $orbitUi = 0
      Return                        ; no arrancó: asistente normal
    ${EndIf}
    StrCpy $0 0
    ${Do}
      !insertmacro ORBIT_ESPERA $orbitEvLista 50 $1
      ${If} $1 = 0
        ${Break}
      ${EndIf}
      !insertmacro ORBIT_ESPERA $orbitUi 0 $1
      IntOp $0 $0 + 1
      ${If} $1 = 0
      ${OrIf} $0 > 400              ; murió, o 20 s sin pintar: asistente normal
        System::Call 'kernel32::TerminateProcess(p $orbitUi, i 1)'
        System::Call 'kernel32::CloseHandle(p $orbitUi)'
        StrCpy $orbitUi 0
        Return
      ${EndIf}
    ${Loop}
    ; Transparente, sin botón en la barra de tareas y sin robar el foco.
    System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -20) i .r0'
    IntOp $0 $0 | 0x08080080
    System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -20, i r0)'
    System::Call 'user32::SetLayeredWindowAttributes(p $HWNDPARENT, i 0, i 0, i 2)'
    ${Do}
      !insertmacro ORBIT_ESPERA $orbitEvAdelante 50 $1
      ${If} $1 = 0
        ${Break}
      ${EndIf}
      !insertmacro ORBIT_ESPERA $orbitEvSalir 0 $1
      !insertmacro ORBIT_ESPERA $orbitUi 0 $2
      ${If} $1 = 0
      ${OrIf} $2 = 0
        SetErrorLevel 1             ; cancelado antes de tocar nada
        Quit
      ${EndIf}
    ${Loop}
  FunctionEnd

  ; Orbit abierto: se ESPERA, nunca se mata y sin PowerShell. La ventana (o la
  ; propia app) ya pidió el cierre por las buenas, y Orbit pregunta «¿Guardar?».
  Function ${UN}orbitEsperarCierre
    Push $R0
    Push $R1
    StrCpy $R1 0
    ${DoWhile} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      ClearErrors
      FileOpen $R0 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" a
      ${IfNot} ${Errors}
        FileClose $R0
        ${Break}
      ${EndIf}
      IntOp $R1 $R1 + 1
      ${If} $R1 > 240               ; 60 s: la versión de antes sigue entera
        !insertmacro ORBIT_AVISA $orbitEvFallo
        SetErrorLevel 5
        Quit
      ${EndIf}
      Sleep 250
    ${Loop}
    ClearErrors
    Pop $R1
    Pop $R0
  FunctionEnd

  Function ${AVISO}onGUIEnd
    ${If} $orbitUi <> 0
      ; La ventana vive en $PLUGINSDIR: se la espera para poder limpiar.
      !insertmacro ORBIT_ESPERA $orbitUi -1 $1
      !ifndef BUILD_UNINSTALLER
        !insertmacro ORBIT_ESPERA $orbitEvAbrir 0 $1
        ${If} $1 = 0
          StrCpy $2 ""
          ${If} ${isUpdated}
            StrCpy $2 "--updated"
          ${EndIf}
          ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$2"
        ${EndIf}
      !endif
    ${EndIf}
  FunctionEnd
!macroend

!macro customHeader
  Var orbitUi                       ; asa de la ventana; 0 = no hay
  Var orbitEvLista
  Var orbitEvAdelante
  Var orbitEvSalir
  Var orbitEvFin
  Var orbitEvFallo
  Var orbitEvAbrir
  !ifdef BUILD_UNINSTALLER
    !insertmacro ORBIT_COMUNES "un." "un."
    Function un.orbitSaltarPagina
      ${If} $orbitUi <> 0
        Abort
      ${EndIf}
    FunctionEnd
    Function un.onUninstSuccess
      !insertmacro ORBIT_AVISA $orbitEvFin
    FunctionEnd
    Function un.onUninstFailed
      !insertmacro ORBIT_AVISA $orbitEvFallo
    FunctionEnd
  !else
    Var orbitIdioma
    Var orbitAsociar
    !insertmacro ORBIT_COMUNES "" "."
    Function orbitAntesDeInstalar
      ; Carpeta de «Opciones», solo en la primera instalación. La ventana ya la
      ; validó y siempre termina en «\Orbit Studio».
      ReadINIStr $0 "$PLUGINSDIR\orbit.ini" "opciones" "carpeta"
      ${If} $0 != ""
        StrCpy $INSTDIR $0
      ${EndIf}
    FunctionEnd
    Function .onInstSuccess
      !insertmacro ORBIT_AVISA $orbitEvFin
    FunctionEnd
    Function .onInstFailed
      !insertmacro ORBIT_AVISA $orbitEvFallo
    FunctionEnd
  !endif
!macroend

!macro customCheckAppRunning
  !ifdef BUILD_UNINSTALLER
    Call un.orbitEsperarCierre
  !else
    Call orbitEsperarCierre
  !endif
!macroend

!macro customInstall
  ; Idioma: el de la ventana; en una actualización en silencio, el guardado.
  ReadINIStr $1 "$PLUGINSDIR\orbit.ini" "opciones" "idioma"
  ${If} $1 == ""
    StrCpy $1 $orbitIdioma
  ${EndIf}
  ${If} $1 != "en"
    StrCpy $1 "es"
  ${EndIf}
  WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "Idioma" "$1"
  WriteINIStr "$INSTDIR\resources\instalacion.ini" "orbit" "idioma" "$1"
  ; «Abrir los .orbit con Orbit» apagado: se quita, y se recuerda.
  ReadINIStr $0 "$PLUGINSDIR\orbit.ini" "opciones" "asociar"
  ${If} $0 == ""
    StrCpy $0 $orbitAsociar
  ${EndIf}
  ${If} $0 == "0"
    WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "Asociar" "0"
    !insertmacro APP_UNASSOCIATE "orbit" "Orbit Studio Project"
  ${Else}
  ; electron-builder deja la ruta sin comillas y el verbo siempre en inglés.
  ${If} $1 == "en"
    StrCpy $2 "Orbit Studio project"
    StrCpy $3 "Open with Orbit Studio"
  ${Else}
    StrCpy $2 "Proyecto de Orbit Studio"
    StrCpy $3 "Abrir con Orbit Studio"
  ${EndIf}
  WriteRegStr SHELL_CONTEXT "Software\Classes\Orbit Studio Project" "" "$2"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Orbit Studio Project\shell\open" "" "$3"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Orbit Studio Project\shell\open\command" "" '"$appExe" "%1"'
  ${EndIf}
  ; Icono del escritorio desmarcado en «Opciones».
  ReadINIStr $0 "$PLUGINSDIR\orbit.ini" "opciones" "escritorio"
  ${If} $0 == "0"
    WinShell::UninstShortcut "$newDesktopLink"
    Delete "$newDesktopLink"
  ${EndIf}
!macroend

; Antes de que la plantilla haga RMDir /r "$INSTDIR": ¿es de verdad la carpeta
; de Orbit? Ni vacía, ni una raíz, ni una carpeta del sistema o del usuario.
!macro ORBIT_NO_ES RUTA
  ${If} "$INSTDIR" == "${RUTA}"
    StrCpy $0 "no"
  ${EndIf}
!macroend
!macro customUnInit
  StrCpy $0 "si"
  GetFullPathName $1 "$INSTDIR"     ; resuelve «..» y nombres cortos
  ${If} $1 == ""
    StrCpy $0 "no"
  ${Else}
    StrCpy $INSTDIR $1
  ${EndIf}
  StrLen $1 "$INSTDIR"
  ${If} $1 < 8
    StrCpy $0 "no"
  ${EndIf}
  !insertmacro ORBIT_NO_ES "$PROFILE"
  !insertmacro ORBIT_NO_ES "$APPDATA"
  !insertmacro ORBIT_NO_ES "$LOCALAPPDATA"
  !insertmacro ORBIT_NO_ES "$LOCALAPPDATA\Programs"
  !insertmacro ORBIT_NO_ES "$DESKTOP"
  !insertmacro ORBIT_NO_ES "$DOCUMENTS"
  !insertmacro ORBIT_NO_ES "$MUSIC"
  !insertmacro ORBIT_NO_ES "$PROGRAMFILES"
  !insertmacro ORBIT_NO_ES "$PROGRAMFILES64"
  !insertmacro ORBIT_NO_ES "$WINDIR"
  ${IfNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${AndIfNot} ${FileExists} "$INSTDIR\resources\app.asar"
    StrCpy $0 "no"
  ${EndIf}
  ${If} $0 == "no"
    SetErrorLevel 3
    Quit                            ; no se borra NADA
  ${EndIf}
!macroend
```

Tres cosas que no se ven a simple vista:

- **Orden en el desinstalador.** `customUninstallPage` va después de la página que borra, así que solo salta la página final.
- **El idioma se lee en `customInit`.** El desinstalador de la versión vieja borra la clave entera
  (`uninstaller.nsh:254`) antes de llegar a `customInstall`. En mi primer borrador se perdía en cada actualización.
- **`CRCCheck off` quita el cuadro «verifying installer».** La integridad no se pierde: la ventana comprueba el paquete con SHA-512, y
  electron-updater comprueba el instalador entero. Un archivo cortado lo sigue detectando NSIS por el tamaño. Solo queda
  sin SHA-512 un `/S` lanzado a mano.

### 6.5 `orbit.ini`

La ventana lo escribe en la carpeta temporal antes de «Adelante».

```ini
[opciones]
carpeta=D:\Programas\Orbit Studio   ; vacío: la de siempre
escritorio=1
asociar=1
idioma=es
```

---

## 7. Qué pasa según lo que haya instalado

| En el PC | Cómo se abre | Pantallas | Qué queda |
|---|---|---|---|
| Nada | Doble clic | 1 → 4 → 5 | `%LOCALAPPDATA%\Programs\Orbit Studio`. Con nombre de verdad, no `@orbitdesktop` |
| 3.24 o anterior | Doble clic | 1b → 4 → 5 | La misma carpeta de antes. Accesos, anclados y `.orbit`, los mismos |
| 3.24 y abierta | Doble clic | 1b → 3 → 4 → 5 | Orbit pregunta «¿Guardar?» y se cierra |
| La misma versión | Doble clic | 1c → 4 → 5 | Archivos nuevos en la misma carpeta |
| Una más nueva | Doble clic | 1d | Nada cambia, salvo que elija volver |
| 4.0, y sale la 4.1 | Desde la app | 4b, sola | Se cierra, se actualiza y se reabre |
| Cualquiera | `/S` | Ninguna | Como hoy, para guiones. Con Orbit abierto espera 60 s y sale con código 5, sin tocar nada |
| Otra copia del instalador abierta | Doble clic | — | La primera pasa delante |

Por qué encaja sin migrar nada, leído en las plantillas:

- **Identificador.** Sale de `appId`. No cambia, así que Windows ve la misma app.
- **Carpeta.** `multiUser.nsh:21-54` lee `InstallLocation` del registro. La carpeta `@orbitdesktop` se respeta en quien ya la tiene.
- **Accesos.** Si existían, se conservan. Si la persona borró el del escritorio, no se vuelve a crear (`include/installer.nsh`, `addDesktopLink`).
- **Datos.** Están en `%APPDATA%\@orbit\desktop`. El instalador no los toca.
- **Parches.** Mismo formato de archivo y mismo `.blockmap`: las descargas parciales siguen valiendo.

---

## 8. Desinstalar

Tres reglas: **los `.orbit` no se tocan nunca**, lo que es trabajo se conserva por defecto, y lo que se puede volver a bajar se va.

| Fila | Por defecto | Qué incluye (dentro de `%APPDATA%\@orbit\desktop`) |
|---|---|---|
| Grabaciones y copias | Se queda | `recordings` · `autosave` · `versions` · `collab-rooms` |
| Ajustes, plugins y packs | Se queda | `settings.json` · `Local Storage` · `Preferences` · `Local State` · `Network` · `Session Storage` · `plugins` · `packs` · `logs` |
| Modelos de IA y caché | Se va | `models` · `Cache` · `Code Cache` · `GPUCache` · `DawnGraphiteCache` · `DawnWebGPUCache` · `blob_storage` · `Shared Dictionary` · `SharedStorage` · `DIPS`, y `%LOCALAPPDATA%\@orbitdesktop-updater` |

En un equipo con meses de uso, la tercera fila son 1,1 GB. Los tamaños se miden en segundo plano y aparecen al llegar.

**Quién borra.** NSIS solo quita el programa. Los datos los borra la ventana, después de «Fin», así:

1. La raíz es fija: `%APPDATA%\@orbit\desktop`, resuelta a su ruta real. Si no existe, no hay nada que hacer.
2. Se borran **nombres de la lista**, uno a uno. Nunca «todo menos».
3. Cada ruta se resuelve y su carpeta padre tiene que ser exactamente la raíz. Se rechazan vacío, `.`, `..` y nombres con barras.
4. Un enlace o unión se quita como enlace. Lo que hay detrás no se toca.
5. Lo de la primera fila va **a la Papelera**. Lo demás se borra.
6. Si algo no cuadra, se para, lo apunta en el registro y dice qué se quedó.

**El programa.** La plantilla acaba en `RMDir /r $INSTDIR` sin mirar qué es (`uninstaller.nsh:187`). `customUnInit` (§6.4) resuelve la ruta y sale sin borrar
nada si es corta, una raíz, una carpeta del sistema o del usuario, o si dentro no está Orbit.

**Pruebas obligatorias antes de darlo por bueno**, con carpetas temporales nuevas: `..`, vacía, raíz de disco, con espacios y tildes, una unión que apunta fuera, un
archivo abierto y una carpeta de datos que no existe.

---

## 9. Firma, SmartScreen y antivirus

### 9.1 Lo que hay que saber

- **Sin firma, cada versión empieza de cero.** Lo dice [Microsoft](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation), y habla de «varias semanas y cientos de instalaciones limpias». Firmando
  siempre con la misma identidad, la confianza pasa de una versión a otra. Orbit saca una versión cada dos días y medio, con 1 a 5 descargas. Así no llega nunca.
- **El certificado EV ya no da paso inmediato,** desde 2024. También [Microsoft](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options). `docs/FIRMA.md` líneas 62-66, 82-86, 137-138 y 147-149 dicen
  lo contrario y hay que corregirlas (INS-15, igual que WEB-22).
- **Control inteligente de aplicaciones bloquea** lo que no tiene firma ni buena reputación, [venga de internet o no](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation). No hay excepción por app. Con él activado
  tampoco funcionaría actualizar desde dentro: solo lo arregla firmar.
- **El aviso azul sale al abrir algo bajado con el navegador**, porque lleva una marca de internet. Lo que baja la propia app no la lleva: actualizar desde
  dentro no lo enseña. Es [el comportamiento previsto](https://textslashplain.com/2016/04/04/downloads-and-the-mark-of-the-web/), y obliga a verificar por nuestra cuenta (§12.3).

### 9.2 Las vías

| Vía | Precio | Quita el aviso | Para Orbit |
|---|---|---|---|
| Seguir sin firma | 0 | No | Lo de hoy. Que la web lo cuente (WEB-12) |
| **Certum, código abierto, en la nube** | [49 €](https://shop.certum.eu/open-source-code-signing-on-simplysign.html) | Con el tiempo. Se ve el nombre del editor desde el primer día | **La que recomiendo, con una condición.** Se firma desde el PC, sin Actions. Pide identificarse, y Windows enseñaría «Open Source Developer» y el nombre real del dueño. Si no quiere eso, mejor la Store |
| Azure Artifact Signing | Unos 10 USD al mes | Igual | Particulares, solo de EE. UU. y Canadá |
| SignPath | Gratis | Igual | [Exige compilar en un servidor automático](https://signpath.org/terms.html). Las Actions están apagadas |
| **Microsoft Store** | [Gratis para particulares](https://blogs.windows.com/windowsdeveloper/2025/09/10/free-developer-registration-for-individual-developers-on-microsoft-store/) | **Sí, desde el primer día** | Segundo canal más adelante, en MSIX, que firma Microsoft (WEB-23). Antes hay que sacar las grabaciones de `AppData` |

### 9.3 Lo que ayuda ya, sin pagar

1. Rellenar editor, descripción y web (INS-05). Un archivo sin editor da mala impresión.
2. Menos versiones públicas. Agrupar: reputación y confianza crecen con las descargas de cada una.
3. SHA-256 en la web y firma propia de las actualizaciones (§12.3).
4. Con la ventana nueva: ni PowerShell ni `Stop-Process`. Hoy el instalador lanza entre dos y cuatro PowerShell seguidos.

---

## 10. Pantalla de carga

### 10.1 Qué se ve hoy entre abrir y usar

**Nada.** La ventana nace oculta (`index.ts:661`) y solo se enseña en `ready-to-show` (`:992`), cuando la página ya ha pintado. Y la página no pinta
hasta que carga y corre un archivo de 1,97 MB: `index.html` es un `#root` vacío. Además, `createWindow()` es lo **último** de `whenReady`
(`:2455-2475`), detrás de los permisos, los avisos entre procesos, la IA y el puente de Claude.

`docs/PLAN.md:1609` tenía prevista una portada y no se hizo. La auditoría anterior anotó que el arranque no se había medido nunca
(`docs/AUDIT/2026-12-17/04-shell-estado.md:110` y `:398`).

| Cinco arranques, app compilada, CPU al 100 % | Mediana |
|---|---|
| Hasta la primera imagen | 8,0 s |
| De eso, tiempo en que la ventana ya podía enseñar algo | 3,7 s |
| Con el logo nativo (§10.2): desde que Electron está listo hasta verlo | 0,12 s |

Son cifras infladas por la carga. En reposo está sin medir. La proporción es lo que importa.

### 10.2 Qué construir

**Antes de la página: el logo lo pinta el proceso principal.** Electron trae [`ImageView`](https://www.electronjs.org/docs/latest/api/image-view): una imagen nativa sobre la ventana, sin esperar a la página.
Probado en la 43.7.7, la de la app.

```ts
// apps/desktop/src/main/portada.ts
import { ImageView, nativeImage, type BrowserWindow } from 'electron';

const LADO = 128;

/** Pone el logo en el centro antes de que exista la página. Devuelve cómo quitarlo. */
export function ponerPortada(win: BrowserWindow, png: string): () => void {
  const vista = new ImageView();
  vista.setImage(nativeImage.createFromPath(png)); // coge solo @1.5x y @2x
  const centrar = (): void => {
    const [w = 0, h = 0] = win.getContentSize();
    vista.setBounds({ x: Math.round((w - LADO) / 2), y: Math.round((h - LADO) / 2), width: LADO, height: LADO });
  };
  centrar();
  win.contentView.addChildView(vista);
  win.on('resize', centrar);
  return () => {
    if (win.isDestroyed()) return;
    win.off('resize', centrar);
    win.contentView.removeChildView(vista);
  };
}
```

**Orden nuevo en `whenReady`:**

1. `acceptLaunchPath`, menú, CSP y permisos. Son rápidos.
2. Crear la ventana, aplicar el tema, poner la portada y **enseñarla**: maximizada o a pantalla completa si tocaba. Con `qa.offscreen`, no se enseña.
3. `registerIpc()`, IA y puente de Claude.
4. Cargar la página. Tiene que ir después del paso 3, o el renderer llamaría a algo que aún no existe.
5. En `ready-to-show`: `gate.settle`, y quitar la portada nativa.

**En la página: el mismo logo, en el mismo sitio.** `index.html` lleva un `#arranque` hermano de `#root`, con el SVG y un estilo en línea. La CSP lo permite
(`style-src 'unsafe-inline'`, `index.ts:258`); no hace falta ningún guion. Al quitar la imagen nativa no se nota el cambio.

**`main.tsx` queda en cuatro líneas:** espera dos fotogramas y pide el resto con `import()`. Así el logo se pinta antes de analizar 2 MB. Medido: el contenido llega de 0,5 a 1,6 s después del logo.

**Al estar lista,** el logo se funde en 220 ms. **La portada nunca alarga la carga:** si la app está, se quita.

| Tiempo | Qué se ve |
|---|---|
| 0 | Clic |
| Electron listo + 0,1 s | Ventana en su sitio y a su tamaño, con el fondo del tema y el logo |
| La página pinta | Lo mismo |
| React listo | El logo se va en 220 ms y aparece la mesa |

### 10.3 Dos cosas que salieron al mirar

- **`nativeTheme` no se usa en ningún sitio.** Orbit en claro sobre un Windows oscuro mezcla temas en lo que pinta Chromium. En `applyWindowTheme` (`index.ts:220`):
  `nativeTheme.themeSource = theme === 'light' ? 'light' : 'dark'`. Con el tema automático de DIS-25, `'system'` (INS-22).
- **El primer arranque es siempre en español** (`packages/core/src/i18n.ts:52`), aunque Windows esté en inglés. Propuesta en INS-12.

---

## 11. El icono

**Veredicto: el dibujo es bueno, el icono no.** El anillo con su satélite y las ondas es propio y se reconoce. Pero son líneas grises sin fondo, y eso depende
de lo que haya detrás. Hoja comparada: `out/v4/instalador/icono/hoja.png`.

| Fondo | Anillo `#8A93A6` | Ondas `#C8CEDA` |
|---|---|---|
| Blanco | 3,09 | **1,58** |
| Barra de tareas clara | **2,72** | **1,39** |
| Explorador claro | **2,93** | **1,50** |
| Barra de tareas oscura | 5,28 | 10,32 |
| Escritorio azul | **2,16** | 4,22 |

El mínimo para un gráfico es 3. En claro se pierden las ondas, que son la mitad del logo. Además no usa el color de la marca, a 16 px las cinco barras se
empastan, y al `.ico` le faltan 20, 30, 36, 40, 60, 72, 80 y 96: con la pantalla a 125 o 150 %, Windows reescala.

### Las dos propuestas

| | **Azul** (recomendada) | **Noche** |
|---|---|---|
| Placa | De `#46A6F2` a `#1450A8` | De `#2A303C` a `#12151B` |
| Anillo | Blanco | De `#3E93DA` a `#8FD0FF` |
| Ondas y satélite | Blancos | `#EEF2F8` y blanco |
| A favor | Se ve igual en claro y oscuro. Destaca entre los demás | Es la misma imagen que el instalador |
| En contra | Menos sobrio | La placa se pierde en la barra oscura |

Placa de esquina continua (superelipse de exponente 5) con 2,5 de margen en la rejilla de 64. Anillo de radio 19,5 y trazo 3,6.

**Tres dibujos, no uno:** cinco ondas desde 30 px; tres ondas y trazo más gordo a 20 y 24; a 16, sin anillo, tres barras de 2 px con el satélite de 3 px.

**`.orbit` con su propio icono:** una hoja con el emblema. Hoy usa el de la app y no se distingue un proyecto de un acceso directo.

Se cambia `tools/qa/rasterize-icon.mjs:17` (tamaños) y `packages/ui/src/icons/app-icon.svg`. En «Acerca de» sale el signo «◍» en vez del logo
(`AboutDialog.tsx:134`): que use el SVG.

---

## 12. Actualizar desde la app

**Sí, conviene.** Hoy una tarjeta pequeña dice «Hay una versión nueva» y lleva a GitHub (`packages/ui/src/App.tsx:430-476`). Desde ahí: bajar 202 MB, pasar el aviso azul,
cerrar Orbit y seguir el asistente. Con una versión cada dos días y medio, es mucho pedir.

### 12.1 Cuánto se baja

Comparé los `.blockmap` de los instaladores reales.

| Salto | Se baja | De |
|---|---|---|
| 3.18 → 3.19 · 3.19 → 3.20 · 3.20 → 3.21 | 3,5 · 2,2 · 2,3 MB | 221,6 MB |
| 3.21 → 3.22 · 3.22 → 3.23 | 4,1 · 3,4 MB | 192 MB |
| 3.23 → 3.24 | 13,5 MB | 201,8 MB (6,7 %) |
| 3.18 → 3.24, de golpe | 15,6 MB | 201,8 MB |

Usa la copia del instalador que hoy ocupa 202 MB para nada (INS-06).

### 12.2 Qué se ve

La tarjeta de hoy, con más cuerpo: 360 de ancho, radio 12, letra de 13 y 15, abajo a la derecha. Nunca tapa y nunca salta sonando o grabando.

| Estado | Español | English |
|---|---|---|
| Hay versión | **Orbit 4.1.0 está lista.** [Actualizar] · Novedades · Más tarde | **Orbit 4.1.0 is ready.** [Update] · What's new · Later |
| Bajando | Bajando · 2,1 MB de 3,4 MB *(el anillo avanza)* | Downloading · 2.1 MB of 3.4 MB |
| Bajada | **Lista para instalar.** Orbit se cierra, se actualiza y vuelve con tu proyecto. [Reiniciar ahora] · Más tarde | **Ready to install.** Orbit closes, updates and comes back with your project. [Restart now] · Later |
| Sonando, grabando o exportando | Se instala cuando pares | It will install when you stop |
| Falló | **No se pudo bajar.** Sigues con la 4.0.0. [Reintentar] · Bajarla de la web | **Couldn't download.** You're still on 4.0.0. [Try again] · Get it from the website |
| Después | **Ya estás en la 4.1.0.** Qué hay de nuevo | **You're on 4.1.0.** See what's new |

Nada se baja ni se instala sin pulsar. «Más tarde» calla hasta la siguiente versión, como hoy.

### 12.3 Cómo, por dentro

1. **`electron-updater` 6.8** en el proceso principal, con el proveedor de GitHub. `autoDownload: false`, `autoInstallOnAppQuit: false`, `allowDowngrade: false`.
2. **`latest.yml` en cada publicación**, junto al `.exe` y su `.blockmap`. Con `publish` en la configuración se genera aunque no se suba nada (leído en
   `PublishManager.js`). Hoy se publica sin él.
3. **Firma propia.** Sin certificado, electron-updater solo comprueba el SHA-512 que dice `latest.yml`: quien controle la cuenta de GitHub controla los dos. Se firma
   `latest.yml` con ECDSA P-256, el mismo tipo de clave que ya usa la galería de plugins (`tools/gallery-sign.ts`), y se sube `latest.yml.sig`. La app lleva la clave pública y
   **no baja nada** si la firma falla o si el SHA-512 no es el mismo. La privada la genera y la guarda el dueño, fuera del repo y con copia. Microsoft
   [pide lo mismo](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options): que ningún agente cree ni toque claves de publicación.
4. **El orden al instalar.** `quitAndInstall()` [lanza el instalador y luego cierra la app](https://unpkg.com/electron-updater@6.8.11/out/BaseUpdater.js). Con cambios sin guardar, el instalador ya estaría corriendo mientras Orbit pregunta. Por eso: primero
   «¿Guardar?», luego cerrar las ventanas y **solo entonces** `quitAndInstall(false, true)`.
5. **Volver al proyecto.** Se guarda la ruta abierta antes de salir. Orbit arranca con `--updated` y la reabre.

Va en `update-check.ts`, que ya limita dominio, tiempo y tamaño. Su cabecera dice «Esto NO es un autoUpdater» (línea 3): se actualiza el comentario con esta decisión.

**Un solo guion para publicar** (`tools/publicar.mjs`), que hoy no existe: compila la ventana, empaqueta, firma, sube los cuatro archivos y escribe el `release.json` que pide la web
(informe 09, §11). Un guion, no dos.

---

## 13. Orden de construcción y puertas del crítico

Cada línea es un commit que deja el árbol sano.

1. `fix(dist)`: editor, descripción y web en Windows. INS-05
2. `chore(dist)`: NSIS 3.12. INS-16
3. `feat(icon)`: icono con placa, tres dibujos, todos los tamaños e icono de `.orbit`. INS-10, 11, 13, 18
4. `feat(desktop)`: portada nativa, orden nuevo de arranque y `nativeTheme`. INS-09, 22
5. `test(qa)`: `tools/qa/arranque.mjs`, que mide y avisa si empeora. INS-09
6. `feat(instalador)`: la ventana, que compila y se pinta con `--render`. INS-01
7. `feat(instalador)`: guion NSIS, comprobaciones previas y cierre educado. INS-01, 08, 14, 21, 23
8. `feat(instalador)`: desinstalar con elección, y sus pruebas con rutas malas. INS-07, 06
9. `test(instalador)`: guion compilado con las plantillas y casos en escritorio oculto. INS-19
10. `feat(core)`: idioma del primer arranque. INS-12
11. `feat(dist)`: `latest.yml`, firma propia y guion de publicar. INS-03, 04
12. `feat(desktop)`: actualizar desde la app. INS-02
13. `feat(ui)`: la tarjeta y las novedades. INS-20
14. `docs`: `FIRMA.md`. INS-15

| Puerta | Cuándo | Qué mira el crítico |
|---|---|---|
| A · Aspecto | Tras el 6 | Las 12 pantallas, dos idiomas, tres escalas. Textos sin cortar, el botón siempre en el mismo sitio, contraste. Al lado, la app y la web: que parezcan de la misma casa |
| B · Seguridad | Tras el 8 | Las pruebas de §8. Con una sola que borre algo de más, no pasa |
| C · Instalación real | Tras el 9 | En un Windows limpio, no en el PC del dueño: nueva, 3.24 → 4.0, reparar, abierta con cambios sin guardar, disco lleno, `/S`, quitar conservando y sin conservar |
| D · Antes de publicar | Tras el 12 | 4.0.0-beta.1 → beta.2 desde la app. Con la firma cambiada a propósito, tiene que negarse. Copia de los datos del dueño antes de su primera actualización |

Para la puerta C, Windows 11 Pro trae Windows Sandbox, un Windows de usar y tirar. No miré si está activado en esta máquina.

---

## 14. Ítems

Valor: 5 = se nota en cada sesión. Esfuerzo: S, M, L.

| Id | Título | Tipo | Valor | Esf. | Existe |
|---|---|---|---|---|---|
| INS-01 | Ventana propia sobre el instalador de siempre | diseño | 4 | M | no |
| INS-02 | Actualizar desde la app, bajando solo lo que cambia | función | 4 | M | parcial |
| INS-03 | `latest.yml` y un solo guion para publicar | tecnología | 3 | S | no |
| INS-04 | Actualizaciones firmadas con clave propia | tecnología | 3 | S | parcial |
| INS-05 | Editor vacío y «GitHub, Inc.» en las propiedades | fallo | 2 | S | no |
| INS-06 | 202 MB del instalador guardados que nadie usa ni borra | fallo | 2 | S | no |
| INS-07 | Desinstalador que pregunta qué se queda, con tamaños | función | 3 | M | no |
| INS-08 | El instalador mata a Orbit sin «¿Guardar?» | fallo | 4 | S | no |
| INS-09 | Pantalla de carga: ventana y logo desde el primer momento | mejora | 5 | M | no |
| INS-10 | Icono con placa y color de marca | diseño | 4 | M | no |
| INS-11 | Al `.ico` le faltan ocho tamaños | fallo | 3 | S | parcial |
| INS-12 | Primer arranque en el idioma de Windows | mejora | 2 | S | no |
| INS-13 | `.orbit`: ruta con comillas, textos en su idioma, icono propio | fallo | 2 | S | parcial |
| INS-14 | Carpeta «Orbit Studio» en instalaciones nuevas | mejora | 1 | S | no |
| INS-15 | `docs/FIRMA.md` da por bueno un atajo que ya no existe | fallo | 3 | S | no |
| INS-16 | NSIS 3.12 en vez de 3.0.4 | tecnología | 2 | S | no |
| INS-17 | Instalar escribe 1,4 GB para dejar 0,5 | mejora | 2 | M | no |
| INS-18 | El logo de verdad en «Acerca de» | diseño | 1 | S | no |
| INS-19 | Pruebas del instalador sin instalar nada | tecnología | 3 | M | parcial |
| INS-20 | Tarjeta de versión nueva y novedades al volver | función | 3 | S | parcial |
| INS-21 | Instalador borroso, y un cuadro en inglés si el equipo va justo | fallo | 3 | S | no |
| INS-22 | Lo que pinta Chromium sigue al tema de Orbit | mejora | 2 | S | no |
| INS-23 | Actualizar borra la versión vieja sin saber si cabe la nueva | fallo | 4 | S | no |

### Detalle de los que no tienen sección propia

**INS-12 · Idioma.** Español si hay alguna variante `es` en `app.getPreferredSystemLanguages()`; si no, inglés. Lo elegido en el instalador llega por
`resources/instalacion.ini`. El proceso principal lo pasa al preload con `webPreferences.additionalArguments`, y el `main.tsx` pequeño de §10.2 llama a `setLocale()` antes de pedir el resto. Así `core` sigue sin
saber nada de Electron. **Solo si no hay ajustes previos:** a quien ya usa Orbit no se le cambia el idioma. No basta con mirar el idioma de Windows: en el equipo de prueba está en inglés, con español como segundo, y mi primer prototipo salió en inglés.

**INS-13 · `.orbit`.** electron-builder registra el programa sin comillas y el verbo «Open with Orbit Studio» fijo en inglés (`NsisTarget.js:662-663`). Sin comillas, una carpeta con espacios depende de que Windows acierte.
`customInstall` (§6.4) reescribe las tres claves.

**INS-14 · Carpeta.** Sale sola con `oneClick: false`: electron-builder pasa a usar el nombre del producto. Solo en instalaciones nuevas. Mover las que ya existen rompería accesos y anclados a cambio de nada.

**INS-17 · 1,4 GB.** NSIS extrae a una carpeta temporal y luego copia. Mover en vez de copiar ahorraría 498 MB escritos, pero obliga a cambiar la plantilla. **No en la v4.0.** Lo que se nota, la barra que retrocede, lo arregla INS-01.

**INS-19 · Pruebas.** Tres, todas sin instalar: compilar `installer.nsh` con las plantillas reales y `-WX` (`out/v4/instalador/nsis/compilar.cjs`, menos de un minuto); `--render` en dos idiomas, con aviso si
un texto no cabe; y los casos de §4.3 en un escritorio oculto (`proto/Escritorio.cs`, `prueba.nsi`, `casos-malos.sh`). `tools/qa/package-smoke.mjs` comprueba además que el `.exe` declara `dpiAware`, que lleva editor
y que contiene la ventana.

---

## 15. No comprobado

- El guion de §6.4 **compilado, no ejecutado** de principio a fin. Escribiría claves reales de Orbit en el registro del dueño. La mecánica se probó con un instalador pequeño sin registro.
- El tiempo de arranque y de la ventana con la máquina en reposo. Todas las cifras salieron con la CPU al 94-100 %.
- Si el cuadro «verifying installer» llega a salir en un equipo desocupado. Depende de que comprobar 200 MB pase de un segundo.
- La fluidez del anillo en un escritorio normal. En el oculto y con la CPU llena, de 5 a 8 imágenes por segundo: no es representativo.
- Que los avisos de NSIS tomen el foco en un escritorio normal. En el oculto quedaban por encima.
- Windows 10: la ventana sale con esquinas rectas según la documentación. No lo vi.
- El disco lleno a mitad de actualización: leído en las plantillas, no provocado.
- SmartScreen y Control inteligente de aplicaciones con el instalador nuevo. Otros antivirus que no sean Defender.
- `electron-updater` de punta a punta con Orbit, y la firma propia.
- La imagen de `ImageView` a ojo: comprobé tiempos, tamaño y que se quita sin fallar. Tampoco vi que elija la versión `@2x`.
- El efecto de `nativeTheme.themeSource` en los menús de la app.
- Que Certum acepte al dueño, cuánto tarda y cuánto dura el certificado: su tienda no lo dice. Tampoco confirma la firma desde Windows con `SignTool`.
- Qué nombre de editor deja poner la Store a un particular.
- Si Windows avisa cuando las grabaciones no caben en la Papelera. Hay que probarlo antes de publicar.

---

## 16. Fuentes

**electron-builder y NSIS.** [Opciones de NSIS](https://www.electron.build/docs/nsis/) · [Toolsets](https://www.electron.build/docs/toolsets/) · [Cambios](https://www.electron.build/changelog/) · [Migrar a la 27](https://github.com/electron-userland/electron-builder/blob/master/MIGRATION.md) ·
[Barra que retrocede](https://github.com/electron-userland/electron-builder/pull/10501) · [MUI2](https://nsis.sourceforge.io/Docs/Modern%20UI%202/Readme.html) · [Cambios de NSIS](https://nsis.sourceforge.io/Docs/AppendixF.html) · [CRCCheck](https://nsis.sourceforge.io/Reference/CRCCheck) · [cómo arranca un instalador NSIS](https://raw.githubusercontent.com/kichik/nsis/master/Source/exehead/fileform.c)

**Precedentes.** [WebView2 sobre NSIS escondido](https://github.com/trelakor/ligma/pull/102) · [Páginas NSIS dibujadas a mano](https://github.com/enadot/yanuka-db/pull/5)

**Alternativas.** Velopack: [instalador](https://docs.velopack.io/packaging/installer), [órdenes](https://docs.velopack.io/reference/cli/content/vpk-windows), [ganchos](https://docs.velopack.io/integrating/hooks) ·
Inno Setup: [estilos](https://jrsoftware.org/inno-setup/documentation/topic_setup_wizardstyle.htm), [novedades](https://issrc.innosetup.nl/whatsnew.htm) ·
MSIX: [sin firmar](https://learn.microsoft.com/en-us/windows/msix/package/unsigned-package), [AppData](https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-behind-the-scenes), [ventana](https://learn.microsoft.com/en-us/windows/msix/app-installer/how-to-create-custom-app-installer-ux)

**Firma.** [Opciones, según Microsoft](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options) · [Reputación de SmartScreen](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) ·
[Marca de internet](https://textslashplain.com/2016/04/04/downloads-and-the-mark-of-the-web/) · [Control inteligente de aplicaciones, sin excepciones](https://www.itechtics.com/smart-app-control/) · [Certum](https://shop.certum.eu/open-source-code-signing-on-simplysign.html) ·
[SignPath](https://signpath.org/terms.html) · [Store gratis](https://blogs.windows.com/windowsdeveloper/2025/09/10/free-developer-registration-for-individual-developers-on-microsoft-store/) ·
[Falsos positivos de antivirus](https://github.com/electron-userland/electron-builder/issues/6474)

**Actualizar y arrancar.** [electron-updater](https://www.electron.build/docs/features/auto-update/) · [BaseUpdater 6.8.11](https://unpkg.com/electron-updater@6.8.11/out/BaseUpdater.js) · [NsisUpdater 6.8.11](https://unpkg.com/electron-updater@6.8.11/out/NsisUpdater.js) ·
[ImageView](https://www.electronjs.org/docs/latest/api/image-view) · [Tamaños de icono](https://learn.microsoft.com/en-us/windows/apps/design/iconography/app-icon-construction) · [.NET Framework en Windows](https://learn.microsoft.com/en-us/dotnet/framework/install/versions-and-dependencies) · [Inter](https://rsms.me/inter/)
