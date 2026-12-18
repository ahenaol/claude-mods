# Changelog

Todos los cambios relevantes de `cache-guardian`. El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto usa [versionado semántico](https://semver.org/lang/es/).

## [4.0.1] - 17/12/2026

### Corregido

- La leyenda de `/guardian` daba el cambio de modelo y la compactación como ejemplos de fallos que avisan. Esos dos se anotan sin aviso; los ejemplos pasan a ser las herramientas y el prompt del sistema.
- El título de `/guardian` repetía `cache-guardian:`, que Claude Code ya antepone.

## [4.0.0] - 17/12/2026

### Agregado

- Detector de fallos de caché: una petición que reescribe la mitad o más de su entrada con la caché tibia. Si nadie lo pidió, un aviso dice la causa que informa Claude Code y lo que costó; `/guardian` lista los fallos de la conversación. Un cambio de modelo o una compactación se anotan sin aviso.

### Cambiado

- El vencimiento de la caché, su TTL y los tokens que reescribiría el próximo mensaje salen de lo que informa Claude Code (`promptCache`), no de una estimación. Justo al retomar una conversación, antes de su primera petición, Claude Code no lo informa y el mod mide desde la última respuesta, con el último TTL visto.
- El handoff automático se vuelve a agendar si una petición corrió el vencimiento mientras esperaba.

### Eliminado

- La opción `ttl` y el aprendizaje del TTL a partir de las pausas. Es un cambio incompatible: quien la tenía fijada en `/config` ya no la ve.

## [3.15.1] - 17/12/2026

### Cambiado

- Las filas de la franja terminan en los datos: se quita la regla `────` que las completaba hasta el borde derecho. Sobraba a la derecha de los datos y podía quedar pegada a la línea de la caja de texto. El título de cada zona (`── CUOTA ──`, `── SESIÓN ─`) se queda.

## [3.15.0] - 17/12/2026

### Cambiado

- Look retro en la terminal: cada zona de la franja abre con su título sobre una regla que llega al borde, `── CUOTA ── 5h ━━━▼─── … ────` y `── SESIÓN ─ opus-5-5 │ 118k/400k 30% │ … ────`. El tramo `━` de la barra, el tiempo transcurrido, pasa de neutro al color de acento del tema. Fuera de la terminal no hay reglas, porque la letra no es de ancho fijo.
- Las dos ventanas de cuota comparten fila desde 120 columnas (antes 100). Por debajo, la semanal baja a su propia fila, alineada con la de 5 h.
- El guardián del regreso se abre en un cuadro de doble línea, en el color de la caché fría.
- El déficit dice `sin cuota 1d 19h` en vez de `−1d 19h`, y la cota inferior `sin cuota ≥4d 4h` en vez de `−4d 4h+`. El signo menos no se entendía sin leer la leyenda.

### Corregido

- Con `weeklyDays` en `workdays`, el tiempo sin cuota se cuenta en tiempo hábil, igual que el ideal. Antes se contaba en tiempo corrido: llegar a 100 % el viernes en la noche con renovación el lunes a las 9:00 salía en rojo como `−2d 11h`, aunque el fin de semana no se trabaja.

## [3.14.0] - 17/12/2026

### Agregado

- Opción `weeklyDays`: con `workdays`, el ritmo de la semanal se mide solo sobre los días hábiles de su ventana, de lunes a viernes. El ideal no sube el sábado, el domingo ni los festivos, y el tiempo sin cuota (`−1d 4h`) se calcula igual. Con `all`, el valor por defecto, todo sigue como antes.
- Opción `holidays`: fechas `AAAA-MM-DD`, separadas por coma, que con `workdays` no cuentan como hábiles. Si una ventana no tiene ningún día hábil, se vuelve al tiempo corrido.

## [3.13.2] - 17/12/2026

### Cambiado

- La marca de tu consumo en la barra de cuota pasa de `∆` a `▼`: `5h ━━━▼─────── 28%`. `▼` dice lo que la marca significa, "usted está aquí", como en un mapa; `∆` se leía como "incremento". Con una fuente que no trae `▼`, la terminal la toma de otra y puede quedar corrida: Iosevka, Menlo, Cascadia Mono, JetBrains Mono, Monaspace y Fira Code la traen.

## [3.13.1] - 16/12/2026

### Cambiado

- La marca de tu consumo en la barra de cuota pasa de `●` a `∆`: `5h ━━━∆─────── 28%`. Muchas fuentes de ancho fijo (IBM Plex Mono, por ejemplo) no traen el círculo ni los triángulos geométricos (`▶ ▼`); la terminal los toma de otra fuente y quedan corridos sobre la línea. `∆` está en las fuentes de programación comunes, así que alinea con `━` y `─`. El círculo de la caché (`● ◕ ◑ ◔`) no cambia.

## [3.13.0] - 02/12/2026

### Cambiado

- El contexto se mide contra el umbral en que Claude Code compacta solo, no contra la ventana del modelo. Claude Code ahora puede compactar mucho antes de llenar la ventana (por ejemplo, a los 400k en un modelo de 1M), así que `118k/1M 12%` pasa a ser `118k/400k 30%`. El umbral se lee del desglose de `/context` al arrancar, tras compactar, tras `/model` y tras `/autocompact`. Si la compactación automática está apagada o Claude Code no da el umbral, se sigue usando la ventana del modelo.
- `fullPercent` pasa de 70 a 85 y se mide sobre ese umbral: el rojo y el aviso `compacta o retoma limpio` salen cuando falta poco para la compactación automática, con margen para un handoff. Con la medida anterior (70 % de 1M, unos 700k) el aviso no llegaba a salir, porque la compactación saltaba antes.

## [3.12.2] - 28/11/2026

### Corregido

- En la app de escritorio las barras de cuota no arrancaban en el mismo punto: "5h" y "sem" ocupan anchos distintos con una letra que no es de ancho fijo. Ahora las etiquetas van en una columna aparte y las dos barras quedan alineadas y apiladas, aunque la ventana sea ancha.
- En la app de escritorio la fila de botones quedaba pegada a la línea de datos. Ahora lleva un espacio arriba.

## [3.12.1] - 28/11/2026

### Corregido

- En la app de escritorio los botones de la franja (**Actualizar handoff**, **Retomar limpio**) se salían por la derecha y quedaban cortados. La app mide en píxeles y la fila pensada para la terminal no cabía. Fuera de la terminal los botones van ahora en su propia fila, debajo de los datos, y los datos y el aviso de caché fría pasan a la línea siguiente en vez de cortarse.

## [3.12.0] - 13/11/2026

### Corregido

- Con `ttl` en `auto`, una sola pausa seguida de una reescritura completa dejaba el TTL en 5 min para siempre, aunque la cuenta tuviera caché de 1 h. Esa reescritura también ocurre con la caché viva cuando cambia el inicio de la conversación (un MCP que conecta, otras herramientas, un `CLAUDE.md` editado, otro modelo), y la franja contaba 5 min desde la primera respuesta de cada sesión. Ahora una medición de 1 h basta, porque solo es posible con la caché viva, y 5 min pide dos mediciones seguidas. Lo aprendido con la regla anterior (`cg.ttl`) se descarta y el mod vuelve a asumir 1 h hasta medir de nuevo.

## [3.11.0] - 31/10/2026

### Cambiado

- Un `/clear` escrito a mano ya no actualiza el handoff antes de limpiar (esa consulta aparte gastaba tokens) ni lo deja ofrecido en la conversación nueva: arranca limpia, y si había un handoff ofrecido, también se retira. El handoff guardado no se gasta y se ofrece de nuevo la próxima vez que abras Claude en la carpeta. Para empezar con handoff están **Retomar limpio** y `/retomar`, que no cambian.

## [3.10.1] - 23/10/2026

### Corregido

- Los colores de la franja eran nombres fijos de terminal (`yellow`, `red`, `green`, `cyan`, `gray`) y no seguían el tema: con el tema claro de la app el amarillo de contexto pesado (`153k/1M 15%`), del esfuerzo alto o del ritmo de cuota casi no se leía. Ahora usan las claves del tema (`warning`, `error`, `success`, `suggestion`, `inactive`), que cada tema pinta con buen contraste. Las etiquetas con fondo (texto negro sobre amarillo o rojo) se quedan igual porque ya contrastan en los dos temas.

## [3.10.0] - 21/10/2026

### Corregido

- La ventana semanal se quedaba en verde y sin flecha durante su primer 20 % (~1d 10h) aunque el consumo fuera alto: 50 % al día siguiente del reinicio no avisaba nada, porque sin proyección el color salía del % real contra el umbral de 90 %.

### Cambiado

- La proyección ya no se apaga al inicio de la ventana. Es la misma regla de tres, con un piso en el denominador: antes del 5 % (5 h) o del 20 % (semanal) del tiempo, divide como si ya hubiera pasado ese tramo. El resultado es una cota inferior, marcada `≥55%` o `−4d 4h+`: una ráfaga inicial no se exagera (11 % en 9 h da `≥55%`, verde) y un consumo alto sí se ve (50 % en 30 h da `−4d 4h+`, rojo). No supone horario laboral ni ningún patrón de uso.
- `/guardian` explica el `≥` y el `+`.

## [3.9.0] - 20/10/2026

### Cambiado

- La ventana semanal no proyecta hasta que pase el 20 % de la semana (~1d 10h). Antes lo hacía desde el 5 % (~8 h), y 11 % usado en las primeras 9 h daba `→ −3d 18h` en rojo: una ráfaga inicial extrapolada a toda la semana. Mientras no hay proyección, la franja muestra solo el %, el punto en verde y el `↻`, sin flecha.
- La ventana de 5 h mantiene su umbral de 5 % (15 min).
- `/guardian` explica por qué a veces no hay flecha.

## [3.8.0] - 18/10/2026

### Cambiado

- Cuando a este ritmo la cuota se acaba antes del reinicio, la flecha dice cuánto tiempo quedarías sin ella en vez del % proyectado: `sem ━━━━━──●─── 71% → −1d 19h · ↻ 3d 7h`. Un 135 % no decía mucho y por encima de 200 % se quedaba fijo en `>200%`; el tiempo sigue siendo útil a cualquier ritmo. Con holgura la flecha sigue con el %.
- Un déficit menor al 5 % de la ventana (15 min en la de 5 h, unas 8 h en la semanal) se toma como ruido de la proyección: queda en amarillo y con el % (`→ 103%`), no en rojo.
- `/guardian` explica el nuevo caso con un ejemplo de la ventana semanal.

## [3.7.0] - 16/10/2026

### Cambiado

- La cuota se comparte entre tus sesiones. Solo llega con las respuestas de la API, así que una sesión quieta se quedaba con el % de su última respuesta y mostraba otro número que la sesión activa. Ahora cada sesión publica lo que mide y las demás lo toman en menos de un minuto. La marca `~` sale solo cuando ninguna sesión ha recibido respuestas en 15 minutos.

### Agregado

- La franja dice cuándo la caché la renovó el handoff: `◑ caché vence en 24m · renovada por el handoff`. Escribir el handoff lee la caché y eso la renueva. Sin la etiqueta, el plazo parecía saltar hacia atrás con la sesión quieta, como si el indicador estuviera congelado.

## [3.6.0] - 08/10/2026

### Cambiado

- La barra de cuota invierte sus significados: la barra `━` es ahora el tiempo transcurrido de la ventana (el ritmo ideal), en neutro, y el punto `●` es tu consumo real, en el color del ritmo. El punto aislado es lo primero que mira el ojo, así que ahora lleva el dato que importa. Dentro de la barra vas por debajo del ritmo; más allá de su final, por encima.

## [3.5.0] - 08/10/2026

### Agregado

- Con la caché fría, la línea roja dice cuánto de tu ventana de 5 h cuesta el próximo mensaje: `▲ Tu próximo mensaje cuesta ≈6% de tu 5h: reescribe 221k tokens de contexto`. El mismo dato sale en el panel del guardián y en los avisos de caché fría.
- El mod lo aprende de tu propio consumo, sin llamadas de red: compara cuánto sube la ventana de 5 h con el costo de la sesión y, por modelo, el costo de cada turno con sus tokens. Mientras no tiene 5 muestras de cuota y 3 de precio del modelo activo, la línea dice solo los tokens, como antes.
- `/guardian` dice cuánto le falta al aprendizaje (`aprendiendo (cuota 2/5, precio de opus-5-5 3/3)`).

## [3.4.1] - 08/10/2026

### Cambiado

- El chulo del handoff pasa de `✓` (U+2713) a `✔︎` (U+2714 con el selector de texto U+FE0E). Se ve igual en cualquier fuente y nunca se dibuja como emoji de doble ancho.

## [3.4.0] - 08/10/2026

### Agregado

- La alerta de caché escala con la urgencia, y solo cuando hay contexto grande:
  - El círculo se vacía con la vida de la caché (`● ◕ ◑ ◔`).
  - Pasa a amarillo en los últimos 5 minutos.
  - En el último minuto, la caché se muestra como pastilla con cuenta regresiva en segundos (`VENCE EN 0:48`).
- Con la caché fría aparece una línea roja con el costo del próximo mensaje (`▲ Tu próximo mensaje reescribe 221k tokens…`). El resto de la línea de sesión se atenúa para que no compita con la alerta.
- La acción recomendada se destaca como botón principal: **Actualizar handoff** en el último minuto y **Retomar limpio** (o **Compactar**, si no hay handoff) con la caché fría.

### Cambiado

- La caché fría pasa de amarillo a rojo. El amarillo queda para "por vencer" y el rojo para "te cuesta cuota ahora", el mismo significado que tiene en la cuota y en el contexto.
- Con un TTL de 5 minutos, los umbrales de "por vencer" y "último minuto" se acotan a 75 y 37 segundos.

## [3.3.0] - 08/10/2026

### Corregido

- El handoff pendiente ya no se pierde tras `/clear`: la conversación nueva conserva la fila del comando y antes se confundía con una conversación con historia.
- El atraso del handoff (`+N`) cuenta solo los turnos respondidos, no las filas de los comandos.

## [3.2.2] - 08/10/2026

### Corregido

- Al retomar una conversación ya no se adopta el handoff de carpeta de la versión anterior.

## [3.2.1] - 08/10/2026

### Agregado

- El modelo y el esfuerzo se actualizan en la franja apenas termina `/effort` o `/model`.

## [3.1.0] - 07/10/2026

### Agregado

- Primera versión pública del diseño actual: franja de dos zonas (cuota y sesión), cuota de 5 h y semanal con proyección al renovar, reloj de caché, handoff preventivo y guardián del regreso.

[4.0.1]: https://github.com/ahenaol/claude-mods/releases/tag/cache-guardian-v4.0.1
[4.0.0]: https://github.com/ahenaol/claude-mods/releases/tag/cache-guardian-v4.0.0
[3.15.1]: https://github.com/ahenaol/claude-mods/releases/tag/cache-guardian-v3.15.1
[3.15.0]: https://github.com/ahenaol/claude-mods/releases/tag/cache-guardian-v3.15.0
[3.14.0]: https://github.com/ahenaol/claude-mods/releases/tag/cache-guardian-v3.14.0
[3.13.2]: https://github.com/ahenaol/claude-mods/releases/tag/cache-guardian-v3.13.2
[3.13.1]: https://github.com/ahenaol/claude-mods/releases/tag/cache-guardian-v3.13.1
[3.13.0]: https://github.com/ahenaol/claude-mods/tree/abd8a1c/mods/cache-guardian
[3.12.2]: https://github.com/ahenaol/claude-mods/tree/92e789a/mods/cache-guardian
[3.12.1]: https://github.com/ahenaol/claude-mods/tree/17dfad8/mods/cache-guardian
[3.12.0]: https://github.com/ahenaol/claude-mods/tree/01101a2/mods/cache-guardian
[3.11.0]: https://github.com/ahenaol/claude-mods/tree/beaa903/mods/cache-guardian
[3.10.1]: https://github.com/ahenaol/claude-mods/tree/6660785/mods/cache-guardian
[3.10.0]: https://github.com/ahenaol/claude-mods/tree/ee378ab/mods/cache-guardian
[3.9.0]: https://github.com/ahenaol/claude-mods/tree/46f07df/mods/cache-guardian
[3.8.0]: https://github.com/ahenaol/claude-mods/tree/084cd09/mods/cache-guardian
[3.7.0]: https://github.com/ahenaol/claude-mods/tree/9cbfc7d/mods/cache-guardian
[3.6.0]: https://github.com/ahenaol/claude-mods/tree/2ec867b/mods/cache-guardian
[3.5.0]: https://github.com/ahenaol/claude-mods/releases/tag/cache-guardian-v3.5.0
[3.4.1]: https://github.com/ahenaol/claude-mods/releases/tag/cache-guardian-v3.4.1
[3.4.0]: https://github.com/ahenaol/claude-mods/releases/tag/cache-guardian-v3.4.0
[3.3.0]: https://github.com/ahenaol/claude-mods/tree/2dd3f54/mods/cache-guardian
