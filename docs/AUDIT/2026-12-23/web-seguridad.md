# Auditoría de seguridad de la web (23-dic-2026)

Alcance: `apps/web` y lo que sale de `npm run web:build`. La web todavía no está publicada: se ha probado en
local, con la vista previa que aplica las mismas cabeceras que llevará. Piso de comprobación: las nueve áreas de
la skill `seguridad-apps`.

## Mapa de exposición

- **Qué escucha.** Nada. Son archivos en Cloudflare, sin código en el servidor (`wrangler.jsonc`, sin `main`).
- **Quién entra.** Cualquiera. No hay cuentas, formularios ni panel.
- **Qué guarda.** El tema elegido (`orbit-tema`, en `localStorage`). El micro se procesa en la página y no sale de ella.
- **Qué se paga por uso.** Nada: Cloudflare no cobra las peticiones a archivos sin código.
- **Qué llega de fuera.** Tres cosas: el enlace de un beat (`#beat=…`), el micro y el tema guardado.

## Resultado

Ningún fallo crítico ni alto en la web. Dos avisos, y los dos son de otra parte del repo o de la publicación.

### 🟠 Fuera de la web: dependencias con fallos conocidos en el puente de Claude y en el servidor de salas

`npm audit --omit=dev` cuenta 11 avisos: 2 críticos, 4 altos y 5 moderados. Ninguno de esos paquetes viaja en la
página: lo comprueba `npm run web:check` mirando de qué módulos sale cada archivo construido.

| Paquete | Gravedad | Qué dice el aviso |
|---|---|---|
| `cross-spawn` | crítica | Inyección de órdenes en Windows al lanzar archivos por lotes |
| `proxy-addr` | crítica | Suplantar la IP con direcciones IPv4 dentro de IPv6 |
| `ws` | alta | Agotar la memoria con respuestas automáticas |
| `@modelcontextprotocol/sdk` | alta | Tareas experimentales sin atar a su sesión |
| `body-parser` | alta | Denegación de servicio con un cuerpo comprimido |
| `zod` | alta | Agotar la memoria al validar colecciones muy grandes |

`ws` lo usan directamente `packages/claude-bridge` y `apps/server`; el resto llega con el SDK de MCP. No se ha
comprobado si Orbit llega a usar el código afectado. **Arreglo:** `npm audit fix`, que da por
arreglables los once sin cambios de versión mayor, y repetir las pruebas del puente y de las salas. No se ha hecho aquí
porque cambia el `package-lock.json` de todo el repo.

### 🟡 Al publicar: comprobar las cabeceras en el dominio de verdad

La vista previa lee `public/_headers` como lo hace Cloudflare, pero no es Cloudflare. El primer día se repite la
sonda contra la dirección pública, y se mira también que `http` lleve a `https`.

## Las nueve áreas

| Área | Estado | Evidencia |
|---|---|---|
| 1. Secretos | ✅ | `gitleaks` sin hallazgos en `apps/web/src`, en lo construido y en los 32 commits que tocan `apps/web`. No hay `.env` ni variables públicas con claves. `test/empaquetado.test.ts` falla si lo construido lleva una clave, un mapa del código o una ruta de un PC |
| 2. Sesiones | n/a | No hay cuentas |
| 3. Permisos | n/a | No hay datos de nadie en un servidor |
| 4. Entrada | ✅ | Ver «El enlace de un beat» |
| 5. Abuso y gasto | ✅ | Sin funciones, correo ni IA: no hay nada caro que llamar. Los límites de Cloudflare son los de su plan |
| 6. Configuración | ✅ | Ver «Cabeceras» |
| 7. Datos | n/a | No hay base de datos. La web entera se reconstruye desde el repo |
| 8. Agentes de IA | n/a | No hay |
| 9. Privacidad | ✅ | Sin cookies, analítica ni terceros; las letras son propias. La página de privacidad lo cuenta. Se usa con teclado |

### El enlace de un beat

Es la única entrada que otra persona puede escribir por ti. `src/compositor/enlace.ts`:

- Solo vale si casa entera con una forma fija: un género de la lista, dos números y dos grupos de 48 bits. Si sobra
  un carácter, se descarta y sale la portada de siempre.
- De ella no sale ningún texto: el nombre del beat lo pone la página.
- Lo más grande que cabe es un beat normal. No hay longitudes ni repeticiones que se puedan pedir.
- Va detrás de `#`, así que el navegador no se lo manda al servidor.

`test/llevar.test.ts` prueba quince direcciones malas (con código, con saltos de línea, con `__proto__`, con números
fuera de rango), y que un enlace bueno devuelve el mismo beat.

### Cabeceras

La sonda contra la vista previa da todo en verde: política de contenido sin `unsafe-inline`, nadie puede meter la web
en un marco, `nosniff`, `Referrer-Policy`, `Permissions-Policy` (micro solo para la propia web; cámara, ubicación y
pagos, cerrados), sin CORS para otros y sin archivos de más. `test/cabeceras.test.ts` lo mantiene.

El motor compila los plugins de usuario con `new Function` (`packages/engine/src/kernel-core.ts`). En la web no se
cargan plugins, y la política (`script-src 'self'`, sin `unsafe-eval`) no deja: probado en la página, `new Function`
falla con un `EvalError`.

### El HTML

El único HTML que se escribe sin escapar es la ficha para buscadores (`src/piezas/Cabeza.tsx`). Se hace al construir,
con datos del repo, y cambia cada `<` por su código. En el navegador no se usa `innerHTML`: los textos entran con
`textContent`.

### El micro

Se pide solo al pulsar el botón, y al apagarlo se cierra. La voz no se guarda ni se manda. El proyecto que se
baja sale sin la pista de la voz: `test/llevar.test.ts`.

### La descarga

El botón lleva a la versión publicada en GitHub. La página de descarga da la huella SHA-256 y cómo comprobarla. El
instalador no va firmado, y se dice.

## Cómo repetirla

```bash
npm run web:check       # pruebas, cabeceras y paquetes
npm run web:build && npm run web:preview
# y la sonda de cabeceras contra http://127.0.0.1:5191
```
