# Firmas: el instalador y las actualizaciones

Son dos cosas distintas y ninguna sustituye a la otra.

| | Quién la mira | Qué consigue | Hoy |
|---|---|---|---|
| **Firma de editor** (Authenticode) | Windows | Que el aviso azul diga quién lo hace y, con el tiempo, que deje de salir | No hay |
| **Firma de actualizaciones** | Orbit | Que la app solo se actualice con lo que publicó el dueño de la clave | Hecha, apagada hasta que haya clave |

Orbit se publica desde el PC con `tools/publicar.mjs`. Las GitHub Actions están
apagadas: `release.yml` sigue en el repo, pero nadie lo ejecuta.

## Qué ve la gente hoy

El instalador sale sin firma de editor. La primera vez, SmartScreen enseña
«Windows protegió su PC»: hay que pulsar *Más información* y *Ejecutar de todas
formas*. Con el Control inteligente de aplicaciones activado, Windows lo bloquea y
no hay excepción por app. Ningún diseño del instalador cambia eso.

Sin firma, además, cada versión empieza de cero: la reputación es del archivo. Con
firma, la va juntando la identidad de quien firma, de una versión a la siguiente.
[Microsoft](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)
habla de varias semanas y cientos de instalaciones limpias.

## Un certificado caro ya no quita el aviso

Este documento decía que un certificado EV, o el servicio de firma de Azure, daban
confianza inmediata. **Ya no es así.** Desde 2024 los EV juntan reputación como
cualquier otro
([Microsoft](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options)),
y pagar de más por uno no compra nada para esto.

## Opciones

Precios y condiciones consultados en diciembre de 2026: confírmalos antes de pagar.

| Opción | Precio | ¿Quita el aviso? | A tener en cuenta |
|---|---|---|---|
| Seguir sin firma | 0 | No | Lo de hoy |
| [Certum, código abierto, en la nube](https://shop.certum.eu/open-source-code-signing-on-simplysign.html) | 49 € | Con el tiempo | Se firma desde el PC. Pide identificarse, y Windows enseña **el nombre real** de quien firma |
| Azure Artifact Signing (antes Trusted Signing) | unos 10 USD al mes | Con el tiempo | A particulares, solo de Estados Unidos y Canadá |
| [SignPath](https://signpath.org/terms.html) | 0 | Con el tiempo | Exige compilar en un servidor automático, y las Actions están apagadas |
| OV o EV de una autoridad clásica | desde unos 70 USD al año | Con el tiempo | La clave vive en un USB o en la nube de la autoridad: ya no se vende como archivo |
| [Microsoft Store](https://blogs.windows.com/windowsdeveloper/2025/09/10/free-developer-registration-for-individual-developers-on-microsoft-store/) | 0 para particulares | **Sí, desde el primer día** | Es otro paquete (MSIX) y otro canal. Antes habría que sacar las grabaciones de `AppData`, que ahí se borran al quitar la app |

**Lo que se recomienda:** Certum, si a quien firma no le importa que se vea su
nombre. Si le importa, la Store como segundo canal. Es una decisión suya, no
técnica, y mientras no la tome se sigue publicando sin firma.

### El día que haya certificado

electron-builder firma solo si encuentra `CSC_LINK` (la ruta del certificado) y
`CSC_KEY_PASSWORD` en el entorno. Los certificados en la nube no van por ahí: se
firma con `signtool` y se configura en `win.signtoolOptions` de
`electron-builder.yml`. En los dos casos:

1. La contraseña no va en el repo, ni en la línea de órdenes, ni en un registro.
2. Se firma con sello de tiempo: sin él, la firma caduca con el certificado.
3. Se firma también `OrbitSetup.exe`, la ventana que viaja dentro del instalador.
4. Se comprueba en PowerShell:
   `Get-AuthenticodeSignature .\Orbit-Studio-Setup-<versión>.exe` tiene que decir
   `Valid`.
5. Se prueba en un Windows limpio, sabiendo que el aviso puede seguir saliendo
   unas semanas.

## La firma de las actualizaciones

Orbit puede actualizarse desde la propia app, pero solo con una versión firmada con
la clave de quien publica. Mientras no haya clave, está apagado: Orbit avisa de que
hay versión nueva y lleva a su página. Es ECDSA P-256, la misma firma que ya usa la
galería de plugins, y no cuesta nada.

**Encenderla**, una sola vez:

1. En la terminal, desde la raíz del repo, crea la pareja de claves **fuera** de él:
   `npx tsx tools/gallery-sign.ts keygen > <carpeta fuera del repo>\orbit-actualizaciones.json`
2. Guarda dos copias en sitios distintos: un gestor de contraseñas y un USB, por
   ejemplo. Ese archivo no se manda por correo ni por chat, ni se pega en ningún sitio.
3. Copia solo el valor de `publicKey` en `apps/desktop/src/main/update-key.ts` y haz
   el commit. La pública puede verla cualquiera.
4. Al publicar, di dónde está la privada con `--clave <ruta>` o con la variable
   `ORBIT_CLAVE_ACTUALIZACIONES`. `tools/publicar.mjs` se niega si está dentro de un
   repositorio o si no es la pareja de la pública, y nunca la enseña.

La primera versión con la clave dentro se instala a mano, como hasta ahora. Desde la
**siguiente**, se actualiza desde la app.

**Si se pierde**, las versiones instaladas ya no aceptan ninguna más: habrá que bajar
la siguiente a mano, con una clave nueva dentro. **Si la ve alguien más**, haz otra y
publica una versión firmada con la vieja que lleve la nueva; quien la instale deja de
aceptar la vieja.

## Comprobar una descarga

La página de descarga enseña el SHA-256 del instalador, y GitHub, al lado de cada
archivo de la versión. En PowerShell:

```powershell
Get-FileHash .\Orbit-Studio-Setup-<versión>.exe
```

Sirve para saber que el archivo llegó entero y es el publicado. No quita el aviso.
