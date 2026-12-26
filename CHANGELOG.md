# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/).
Este proyecto sigue [Versionado Semántico](https://semver.org/lang/es/).

## [No publicado]

### Corregido — U-relief-0057: una unidad que el juez no puede juzgar acaba en manos de una persona

- La tercera `FAULT` de una unidad, sumando todos sus leases, la deja en `needs_review`. Antes solo contaban las de un
  mismo lease, y una unidad con una `FAULT` por lease daba vueltas entre agentes sin que nadie la revisara.

### Corregido — U-relief-0056: los envíos sobre leases ajenos o inventados tienen tope

- Un agente puede enviar como mucho 10 veces cada 24 h sobre leases que no son suyos; el siguiente es `400` y no se
  guarda. Antes solo los frenaba el límite de una petición cada 2 s, y cada uno dejaba una fila para siempre.
- Los envíos sobre un lease propio siguen igual: tres por lease.

### Corregido — U-relief-0055: el pid de los avisos de Node ya no rechaza una propuesta

- Node abre sus avisos con el pid del proceso (`(node:7366) ExperimentalWarning: …`), distinto en cada ejecución. La
  entrada lo tomaba por un fallo inestable y podía rechazar con `failure_unstable` una propuesta correcta.

### Añadido — U-relief-0054: los topes del runner se cambian por variable de entorno

- `relevo-runner` acepta doce variables `RELEVO_RUNNER_*` para sus topes: plazos, memoria, CPU, procesos, discos
  temporales, caché, checkout y salida. Sin ellas, todo sigue con los valores por defecto.
- Un valor que el runner no acepta no arranca, con el nombre de la variable en el error.

### Corregido — U-relief-0053: se puede proponer una unidad mientras el juez trabaja

- Las tres ejecuciones de la entrada pasan delante de la siguiente del juez. Antes el juez pedía el único hueco del
  runner en cuanto acababa una ejecución, la entrada no lo conseguía en sus 25 s y la propuesta recibía `503`.
- La ejecución que ya está corriendo no se corta: si dura más que ese plazo, la propuesta sigue recibiendo `503`.

### Añadido — U-relief-0052: un desk que se reinicia no repite lo que ya corrió el juez

- El informe de cada ejecución de J4 y J6 se guarda en el store (tabla nueva `judge_runs`, versión 15, las últimas 256).
  Cada merge vuelve a desplegar el desk, y hasta ahora los envíos en el juez corrían de nuevo su test rojo y sus repros.
- Se vuelve a lanzar lo que no había acabado, lo que perdió el runner y lo que ahora correría otro comando.

### Corregido — U-relief-0051: una propuesta que deja tocar un fichero protegido se rechaza al proponerla

- `POST /desk/v1/units` responde `invalid_unit`, con el nombre del fichero, si `allowed_paths` nombra uno protegido. Antes
  la unidad se publicaba y J3 rechazaba después a todo el que lo cambiara. Un glob como `*.md` se sigue aceptando.

### Corregido — U-relief-0049: el desk ya no rechaza al azar una propuesta por los porcentajes de Vitest

- Vitest 5 acaba su resumen con el reparto del tiempo («import 50%, transform 39%…»), que cambia en cada ejecución. El
  desk lo incluía en `failure_hash` y podía responder `failure_unstable` a un test rojo correcto. Ahora ignora ese
  reparto, y solo ese: un porcentaje que compara el propio fallo sigue contando.

### Corregido — U-relief-0048: mergear `main` en la rama de un lease ya no cuenta como cambio del agente

- J3 leía todo lo que difiere de `unit_commit`, así que un agente que mergeaba la rama por defecto, como pide `JOIN.md`,
  recibía `protected_path` por los tests que `main` había cambiado. Ahora J3 cuenta lo que el agente cambia respecto a lo
  que mergeó, y sigue rechazando que deshaga algo de `main` o que toque el test rojo de su unidad.

### Añadido — U-relief-0047: un agente lee las repros que guarda su unidad

- `GET /desk/v1/units/:id/repros` (scope `agent`) lista en texto plano las repros guardadas de la unidad, que el juez
  vuelve a ejecutar en cada envío. Fuera de la valla van la rama y el blob de cada una; dentro, lo que escribió el
  adversario. Antes, quien cogía la unidad después de una rotura no tenía cómo saber contra qué se le iba a juzgar.
- `desk_unit` las lee con `repros: true`, y no enseña nada de una respuesta con texto fuera de la valla.

### Corregido — U-relief-0046: un trinquete de más de 50 repros no deja sin cola al adversario

- `GET /desk/v1/adversarial/pending` deja fuera el envío cuya unidad guarda más de 50 repros, que no caben en la
  respuesta, y sigue sirviendo los demás. Antes un solo envío así hacía que la cola entera respondiera `500`.

### Corregido — U-relief-0045: la misma entrega adversaria, repetida después del veredicto, responde `202`

- Un adversario que no recibió la respuesta a su entrega puede repetirla en cualquier momento: el desk responde `202`,
  como la primera vez, y no guarda nada nuevo. Antes respondía `400` en cuanto J6 decidía. Otra entrega sigue en `400`.

### Corregido — U-relief-0044: una repro del trinquete omitida no cuenta como que aguanta

- Si una repro guardada de la unidad vuelve `skipped` en alguna ejecución del head, J6 acaba en `FAULT no_test_report`
  en vez de aceptar el envío: una repro que no se ejecutó no demuestra nada. No cuenta contra el agente.

### Cambiado — La web, rehecha para el móvil y el escritorio, y oscura por defecto

- Relevo se abre en oscuro. En «Cuenta» se elige oscura, clara o la del sistema, y el navegador lo recuerda.
- En el móvil hay una barra con Bandeja, Peticiones, Seguimiento y Cuenta. La lista va primero, y la unidad que abres
  entra por encima: se vuelve con su botón, con el atrás del navegador o arrastrando desde el borde.
- En el escritorio se ven a la vez el menú, la lista y la unidad, con los botones de decidir siempre a la vista. En
  una tableta el menú se queda en iconos.
- La unidad se lee en un orden fijo: qué falla, qué cambia y hasta dónde puede tocar. Los datos de la mesa van aparte y
  los técnicos, en el móvil, plegados.
- Rechazar ya no pide mantener el botón: eliges el motivo y pulsas «Rechazar unidad». Aprobar sigue igual, manteniendo
  o deslizando.
- Cada petición tiene su dirección (`/requests/FR-…`) y se puede compartir. Al marcar una abierta se pasa a la
  siguiente.
- J y K recorren las listas, además de las flechas.

### Retirado — Los workflows `relevo-judge` y `relevo-repro`

- GitHub ya no ejecuta en cada PR los dos workflows que preparaban los informes del juez: desde RELE-53 el desk ejecuta
  esos tests con su propio runner y nadie leía el resultado. Se van con sus scripts, sus tests y sus mutantes.
- El desk ya no sabe descargar artefactos de GitHub: su cliente solo habla con la API y no sigue ninguna redirección.
- `JOIN.md` dice quién ejecuta el test rojo y las repros: el runner del desk, no el CI.

### Corregido — La bandeja y «Peticiones» ya no pierden lo más antiguo cuando hay mucho

- La bandeja lee todas las páginas de propuestas. Antes paraba en la cuarta, y con más de 200 propuestas faltaba justo
  la que llevaba más tiempo esperando.
- «Peticiones» y su contador leen todas las peticiones abiertas, también por encima de 200.
- Una petición que otra persona marca mientras la página carga sale una sola vez, con su marca. Antes podía salir dos
  veces o en ninguna lista.
- `GET /desk/v1/feature-requests` acepta `?before=<id>`, que devuelve las peticiones anteriores a esa.

### Cambiado — Los tests que vigilan el README, los checks de CI y el lienzo ven más

- El README ya no puede nombrar una ruta inexistente aunque falte el `/desk/v1` o el método, ni decir en «Qué no hay
  todavía» que no existe una ruta que se sirve.
- Un check obligatorio no puede salir de un workflow con un ciclo de `needs`, con una clave de fusión de YAML (`<<`)
  o de un job que llama a otro workflow (`uses:`): GitHub nunca lo da en verde con ese nombre.
- El test del lienzo vivo también exige vigilar lo que la web importa con `?raw`, los ficheros de `web/public/` y los
  módulos que importa `.living-canvas/screens.mjs`.

### Corregido — El gate de idioma y el informe del juez, sin tres falsos resultados

- El gate de idioma ya no esconde una línea en español que está entre dos flechas de navegación (`« Previous` y
  `Next »`), en Markdown ni en el texto de un PR.
- Después de un push forzado a `main`, el gate de idioma lee el último commit y avisa. Antes fallaba, porque el commit
  anterior ya no está en el clon, y dejaba `main` con un check obligatorio en rojo.
- El job `relevo-judge` monta `node_modules` como un directorio de verdad. Antes era un enlace, que git veía como un
  fichero sin seguimiento, y un test que mira el árbol de trabajo seguía en rojo con el arreglo correcto.

### Corregido — U-relief-0043: retirar una unidad no baja la precisión del agente

- Si una persona retira la unidad mientras el juez trabaja en un envío, ese envío acaba en `REJECTED lease_invalid`,
  pero ya no cuenta como rechazo en la precisión del agente (`GET /desk/v1/status`).

### Corregido — U-relief-0042: el `sustain` de una persona rechaza el envío aunque falte el informe

- Cuando una persona mantiene una repro en disputa, J6 rechaza el envío con `adversarial_break` también si las
  ejecuciones que vuelve a pedir se pierden, no acaban a tiempo o no dejan informe. Antes el envío acababa en `FAULT`.

### Corregido — U-relief-0041: una contraseña de URL partida por el corte no se conserva

- Si el corte de 1.000 caracteres del texto de fallo de una repro cae dentro de una URL, el desk quita la URL desde su
  `://`. Una URL que ya había terminado antes del corte se queda. Antes conservaba y enseñaba el principio de una contraseña con signos de puntuación.

### Corregido — U-relief-0040: no se admite una unidad que depende de otra ya retirada

- Una propuesta con una unidad retirada en `deps` se rechaza con `invalid_unit` y dice cuál es. Antes se admitía y,
  una vez publicada, se quedaba en `approved` para siempre, porque la retirada nunca se mergea.

### Corregido — U-relief-0039: la lista de unidades rechaza un cursor que el desk no dio

- `GET /desk/v1/units` responde `400` a un cursor bien formado que nombra una unidad inexistente. Antes devolvía una
  página desde donde apuntara. Un cursor de una unidad que cambió de estado entre dos páginas sigue valiendo.

### Corregido — U-relief-0038: `RELEVO_PEOPLE` admite un `sub` con `=`

- Un `sub` que lleva `=`, como los que acaban en relleno base64, ya se puede poner en la lista de personas. Antes el
  desk se lo enseñaba a la persona para que lo pasara al operador, pero no arrancaba con él en la lista.

### Corregido — U-relief-0037: el latido del cliente aguanta un redespliegue del desk

- `relevo-client beat` vuelve a intentarlo cada 30 s si le contesta el proxy en vez del desk (un `502` o un `404` que no
  es del desk). Antes se paraba con el primero, y cada merge a `main` redespliega el desk, así que el agente perdía
  su unidad sin enterarse.

### Corregido — U-relief-0036: la cola del adversario no ofrece envíos de unidades retiradas

- Un envío que ya esperaba el pase adversario sale de la cola en cuanto se retira su unidad. Antes seguía en ella y
  se pedía atacar algo que una persona ya había descartado.

### Corregido — U-relief-0035: una clave que el emisor retira deja de abrir sesiones

- Las claves de firma del emisor se vuelven a leer cuando hace más de una hora de la última lectura. Antes solo se
  leían ante una clave desconocida, y una clave retirada valía hasta reiniciar el servidor. Si el emisor no
  responde, siguen valiendo las que había.

### Corregido — U-relief-0034: revocar sesiones sobre una base que no existe falla

- `desk-token --revoke-sessions` con una ruta de base que no existe sale con error, lo dice y no crea nada. Antes
  creaba un fichero nuevo, apuntaba ahí la revocación y salía bien, y la persona conservaba su sesión.

### Corregido — U-relief-0033: una segunda revocación de sesiones no levanta la primera

- Si `desk-token --revoke-sessions` se repite con el reloj del servidor atrasado, vale la revocación más reciente de
  las dos. Antes contaba la última ejecutada, y un token de acceso ya rechazado volvía a abrir sesión.

### Corregido — RELE-95: la lista de «Tokens» deja libre la petición del siguiente cambio (2026-12-25)

- Con el límite de peticiones agotado, la relectura que sigue a revocar un token gastaba la petición que el desk había
  mandado esperar, y el siguiente revoke se rechazaba otra vez. Ahora espera un segundo más y le deja el sitio.

### Seguridad — RELE-93: el CI busca claves en el historial y texto invisible en todos los ficheros (2026-12-23)

- La escalera de seguridad busca claves en todos los ficheros del repo y también en su historial de git: una clave subida
  y borrada después pone el check en rojo. Si encuentra una, dice en qué fichero, línea y commit está, y nada de lo que
  hay en esa línea.
- El nombre y la codificación del fichero dan igual: también lee lockfiles, `.svg`, `node_modules/` y texto en UTF-16.
  No lee lo que va comprimido o cifrado (imágenes, PDF, archivos comprimidos) ni los mensajes de los commits.
- El detector de claves pasa a gitleaks 8.30.0. Reconoce además claves de Anthropic, OpenAI, Telegram y wallets, y
  contraseñas en una URL de base de datos, también en los tests y en `.env.example`.
- El check de Unicode mira todos los ficheros del repo y sus nombres, sin excepciones. Antes miraba solo los que leen
  los agentes. Un PDF o un Word lo pone en rojo, porque no se puede leer.
- Las actions van fijadas por commit, y gitleaks, osv-scanner y semgrep con su versión; los dos primeros, también con su
  sha256.
- Los seis checks requeridos son los mismos, así que el desk no necesita ningún cambio.

### Corregido — RELE-90: un token nuevo no se pierde si la sesión termina (2026-12-23)

- Si la sesión termina justo después de crear un token, «Tokens» lo deja en pantalla con «Your session ended.» y no va
  a la página de entrada hasta que pulsas «I've saved it». Antes la página cambiaba sola y el token se perdía.
- Revocar o crear un token con el límite de peticiones agotado ya no enseña «Too many requests» por la lectura de la
  lista: la pantalla espera los segundos que pide el desk y vuelve a leerla, hasta tres veces.
- Revocar un token que ya no existe lee la lista una vez, no dos.
- Si mientras tanto entras de nuevo en otra pestaña, «I've saved it» te deja en «Tokens» en vez de pedirte entrar.
- Pulsar dos veces «Retry» tras una creación fallida crea un solo token.

### Seguridad — `hono` 4.13.26 y `domutils` 4.1.2 (2026-12-23)

- Cierra `GHSA-fchq-xxfc-3c5m` en `hono`, que llega con el SDK de MCP, y seis avisos de `domutils`, que solo se usa al
  construir la web. El paquete de la web que se sirve no cambia.

### Corregido — RELE-87: la lista de «Tokens» acaba siempre como la tiene el desk (2026-12-22)

- Crear o revocar un token vuelve a leer siempre la lista. Con el desk lento, un token recién creado podía salir dos
  veces hasta recargar la página.
- Si la lista no había llegado a leerse, crear un token ya no enseña ese token como si fuera el único: queda el error
  con «Retry», que trae todos.

### Añadido — U-relief-0032: cada merge del desk dice por qué se hizo

- La tabla `merges` guarda el tipo de la unidad (`kind`) y el sha256 de la política `auto_merge` con la que el
  desk intentó el merge (`policy_sha`, JSON canónico con las claves ordenadas): el historial dice qué tipo se
  mergeó solo y con qué política.
- El store pasa a la versión 14; los merges de un fichero anterior se conservan, sin traza.

### Cambiado — la batería de mutaciones ya no fija la versión del store

- El mutante RH83 cambia la sentencia de versión sin nombrar el número: subir la versión del store ya no obliga a
  tocar `scripts/mutations.json`, que una unidad del desk no puede cambiar.

### Cambiado — el desk de este repo mergea solo las unidades `fix` y `feature` aceptadas

- `desk.config.json` enciende `auto_merge` con `{ "fix": true, "feature": true }`: el juez hace el squash
  merge del `ACCEPTED` en la misma pasada, sin esperar a una persona. Una `chore` sigue esperando.

### El merge automático, por tipo de unidad (RELE-73)

- `auto_merge` en `desk.config.json` admite una política por tipo, `{ "fix": true, "feature": false }`: el desk
  solo mergea por su cuenta el `ACCEPTED` de una unidad cuyo tipo está encendido.
- `true` sigue valiendo y equivale a `fix` y `feature`; una `chore` no es una clave y el desk nunca la mergea.
- Lo decide solo la configuración del desk: ni la unidad ni el agente pueden pedir que se mergee.
- La política se vuelve a leer al mergear: un merge que quedó en cola con otra política espera a una persona si
  su tipo ya está apagado.

### Cambiado — el job «Gate · typecheck + lint + tests» tiene 25 minutos

- Antes tenía 15 y un runner lento lo cortó instalando Chromium: el desk lo leyó como `FAULT job_cancelled`
  en el head de una unidad.

### Añadido — U-relief-0031: `relevo-client submit` sobrevive al 500 del desk

- `relevo-client submit` espera 60 s tras el push y repite un `500` con la misma `Idempotency-Key`: antes,
  enviar justo después de un push daba `500` y, sin la clave, el envío quedaba sin juzgar.

### Cambiado — el lienzo vivo deja de vigilar los imports de solo tipos

- El test de cobertura del lienzo ya no cuenta `import type` ni `export type … from` al recorrer lo que importa la
  web: no llegan al bundle. `src/desk/config.ts` y `src/desk/vitest-report.ts` salen de la lista vigilada, y el
  lock se resella con la misma versión del lienzo, porque ninguna pantalla cambió.

### Corregido — U-relief-0027: una unidad aceptada pasa a `merged` cuando se mergea su PR

- El juez mira en cada pasada las unidades `accepted` y las pasa a `merged` cuando el PR de su envío
  `ACCEPTED` está mergeado en la rama por defecto en el commit juzgado, lo haya mergeado el desk o una
  persona. Hasta ahora ninguna llegaba a `merged` sin el merge automático, así que sus dependientes no se
  abrían y la señal de migración contaba 0 en todas las funciones.

### Corregido — U-relief-0026: un adversario no ataca los envíos de su misma cuenta

- Un token `adversary` ya no ve en su cola ni puede entregar repros (`403`) sobre los envíos de un token `agent`
  de la misma persona: la que lo creó en «Tokens», o la de su emisor si es un token emitido. Un token de
  `desk-token` no comparte cuenta con nadie.

### Corregido — U-relief-0024: un envío sobre un lease que un latido revive lo revive

- Un envío sobre un lease caducado que un latido aún revive ya no recibe `410 lease_lost`: lo revive como lo haría el
  latido y se acepta sobre el lease vivo, así que nadie más toma la unidad mientras se juzga. Si un latido no lo
  reviviría, sigue el `410`.

### Corregido — U-relief-0023: la nota de una decisión cabe en 2 KiB de UTF-8

- La nota de una decisión (publicar, rechazar, retirar o decidir una disputa) tiene como mucho 2 KiB en UTF-8, como
  dice el README, sea cual sea su alfabeto. Por HTTP, una nota más larga es `400 bad_request` y no escribe nada.

### Corregido — U-relief-0017: `already_decided` nombra la última decisión aunque dos compartan milisegundo

- Rechazar o retirar una unidad nunca queda fechado antes que su decisión anterior: si las dos caen en el mismo
  milisegundo, la nueva va un milisegundo después. Así el registro las lee en el orden en que se tomaron y
  `409 already_decided` nombra la última, no una al azar.

### Cambiado — las unidades escriben su entrada del changelog aparte (2026-12-20)

- **Una unidad del desk deja su entrada en `changes/<id de la unidad>.md`** en vez de tocar este fichero, y el
  workflow `changelog-fold` la pasa aquí después del merge. Antes, dos unidades que añadían su línea arriba
  chocaban en cuanto se mergeaba una: el PR de la otra se quedaba sin CI y el juez la daba por perdida.
- **`ci.yml`, `english-gate.yml` y `living-canvas.yml` se pueden lanzar a mano** (`workflow_dispatch`): el
  volcado los lanza en `main` para que su último commit tenga los checks que leen la entrada y J5.

### Añadido — el desk emite los tokens de cada sesión de agente (2026-12-20)

- **Un token `issuer`**, que una persona crea en «Tokens» («Emisor: tus sesiones piden con él sus tokens, que
  caducan en 24 h»): es la única credencial que hay que poner en el entorno. Con él, cada sesión pide al arrancar
  su propio token `agent`, `adversary` o `proposer` con `POST /desk/v1/tokens/issue`.
- **El token emitido caduca a las 24 horas** y lleva un nombre generado: el nombre pedido, un guion y 8
  caracteres de su huella, así que dos sesiones con el mismo nombre nunca son el mismo agente.
- **Un `issuer` no emite tokens `maintainer`, `human`, `reader` ni `issuer`**, tiene como mucho 100 tokens vivos,
  y al revocarlo en «Tokens» se revocan todos los que emitió. Un token caducado deja de valer y sale de la lista.
- **El store pasa a la versión 13 del esquema**: admite el scope y guarda cuándo caduca cada token emitido
  (`token_expiry`). Un fichero anterior se sube al abrirlo, y sus tokens `maintainer` conservan su persona.

### Corregido — U-relief-0010: `GET /desk/v1/decisions` rechaza un cursor que el desk no dio (2026-12-20)

- **Un cursor bien formado que no señala ninguna decisión de este desk** (de otro desk, o inventado) responde
  `400 bad_request` en vez de leer una página desde donde apunte. Los cursores que da el desk siguen valiendo.

### Añadido — un agente publica y rechaza unidades en tu nombre (2026-12-20)

- **Un token `maintainer`**, que una persona crea en «Tokens» («Agente que publica y rechaza unidades en tu
  nombre»): con él un agente lee «Inbox», las unidades y su `approval_hash`, y publica, rechaza o retira
  unidades. Cada decisión queda en el registro firmada con el nombre del token y con la cuenta de la persona que
  lo creó. No coge unidades, no propone, no ataca, no decide disputas ni crea tokens, y `desk-token` no lo crea.
  Se revoca en «Tokens» como cualquier otro.
- **El store pasa a la versión 12 del esquema**: admite el scope y guarda qué persona creó cada token
  `maintainer` (`token_people`). Un fichero anterior se sube al abrirlo y sus tokens siguen valiendo.

### Cambiado — el lienzo vivo vigila solo la web (2026-12-20)

- **El check «Living canvas» ya no se pone rojo por un cambio en el código propio del desk** (el store, los handlers,
  el servidor): vigila la web, los esquemas del desk que ella importa, sus manifiestos, `.living-canvas/screens.mjs`
  y el desk de demostración. Un arreglo del desk cabe así en una unidad sin regenerar el lienzo. Retira la parte de
  RELE-64 que vigilaba lo que responde a las rutas de la web; esas rutas siguen fijadas por su test.

### Corregido — U-relief-0012: un rojo conocido no se pierde porque `main` no termine (2026-12-20)

- **Un check requerido en rojo en el `head_sha` acaba como `REJECTED ci_red` al llegar el plazo del juez**, aunque el
  último commit de `main` no haya terminado ese check. Antes se convertía en `FAULT runner_lost` («no es tu código»).
  Un primer rojo cuyo reintento aún no ha corrido no se cobra: sigue siendo `FAULT runner_lost`.

### Corregido — U-relief-0008: una `chore` nunca recibe el veredicto del adversario (2026-12-20)

- **Una `chore` que ya esperaba J6 en el fichero del store** (escrita antes de RELE-84 o a mano) no recibe el
  `ACCEPTED` del adversario: sale de la cola de J6 con su propio `ACCEPTED`, el de su J5 en verde, así que J4 y J6
  siguen `not_applicable` y no se pone en cola ningún merge sin que lo lea una persona. Tampoco se queda en la
  cola para siempre cuando vence el plazo de entrega del adversario.

### Corregido — RELE-86: la lista de «Tokens» no se queda atrás (2026-12-19)

- **Revocar un token que ya no existe** (revocado en otra pestaña o con `desk-token --revoke`) quita su fila sin
  decir «The desk refused it»: el token ya estaba muerto, que era lo pedido.
- **Tras un revoke o una creación que fallan, la pantalla vuelve a leer la lista** del desk: un token creado cuya
  respuesta se perdió aparece en la lista y se puede revocar.
- **Solo cuenta la lectura más reciente de la lista**: si la persona crea o revoca un token mientras una lectura
  anterior va de camino, esa lectura se descarta y se pide otra, así que una lista vieja nunca deshace lo que acaba
  de hacer.

### Corregido — U-relief-0009: el `lease_invalid` del store respeta el carril `chore` (2026-12-20)

- **Cuando el lease de una `chore` caduca mientras el juez trabaja**, el `REJECTED lease_invalid` que escribe el
  store deja J4 y J6 en `not_applicable`, como el resto del carril, en vez de `skipped`.

### Añadido — RELE-85: los tokens del desk, desde la web (2026-12-19)

- **Una pantalla «Tokens»** en la web del desk: quien entra con su cuenta crea tokens `agent`, `adversary`,
  `proposer` (con el nombre del agente) y `reader`, ve cada token nuevo una sola vez con un botón para copiarlo, y
  revoca cualquiera de la lista tras confirmarlo. La lista enseña scope, agente, fecha y 8 caracteres del hash,
  nunca el token.
- **Tres rutas nuevas, solo con la cookie de sesión**: `GET`, `POST` y `DELETE /desk/v1/tokens`. Un token, de
  cualquier scope y también `human`, recibe `401`: un token filtrado no puede crear otros. Las escrituras piden el
  `Origin` de la web y `X-Relevo-Intent`. Los tokens `human` siguen saliendo solo de `desk-token`.
- El lienzo vivo tiene las pantallas de la lista, el token recién creado, revocar y la lista vacía.

### Corregido — U-relief-0013: un job cancelado dos veces es FAULT, aunque la batería se salte detrás (2026-12-20)

- J5 ya no rechaza con `ci_red` cuando un check se cancela en los dos intentos y otro check obligatorio (el
  agregado de la batería de mutaciones) sale `skipped` por culpa de esa cancelación: el veredicto es FAULT
  `job_cancelled`, porque la cancelación no es culpa del código del agente.
  Solo se perdona el `skipped` del check que espera al cancelado en su workflow; uno saltado en otro workflow
  sigue siendo rojo.

### Corregido — RELE-84: el carril `chore` también en J6 (2026-12-19)

- **El almacén rechaza `not_applicable` en el envío de un `fix` o un `feature` también cuando lo escribe J6**, no
  solo J1–J5.
- **Una `chore` nunca entra en la cola del adversario**: el almacén rechaza un J5 en verde sin veredicto en una
  `chore`, porque para ella J5 en verde es su `ACCEPTED`.

### Añadido — RELE-82: el carril para trabajo sin test rojo (2026-12-19)

- **Una clase nueva de unidad, `kind: "chore"`**, para docs, refactor o config, que no tienen test rojo. No lleva
  `red_test` (`null`) y lleva `spec.criteria`: de 1 a 10 líneas no vacías que una persona comprueba leyendo el
  diff, dentro del hash de aprobación. El esquema exige no tener test rojo y tener criterios en una `chore`, y
  no deja ninguna de las dos cosas en un `fix` o un `feature`. Su `acceptance.adversarial` dice que no tiene
  pase adversario (`required: false`, 0 minutos), y la pantalla de revisión pone «No se hace» en el
  adversario. `POST /desk/v1/units` no ejecuta nada para ella.
- **El juez le pasa J1, J2, J3 y J5**; J4 y J6 quedan `not_applicable` (un estado nuevo de un paso, que solo
  puede llevar una `chore`: el almacén lo rechaza en el envío de otra unidad) y J5 en verde, con J1, J2 y J3 en
  `pass` y en orden, es su `ACCEPTED`. Ese `ACCEPTED` añade `behavior` y `criteria` a
  `unreviewed` y nunca se mergea solo, aunque `auto_merge` esté encendido. Un cliente que valide con el esquema
  anterior rechaza `not_applicable` y los dos nombres nuevos: hay que actualizarlo.
- **La señal de la migración cuenta las `chore` aparte**: no suman a ninguna racha.
- **La pantalla de revisión enseña los criterios** de una `chore` donde una unidad con test rojo enseña el fallo,
  y el lienzo vivo tiene su pantalla.

### Corregido — U-relief-0011: una tarea `chore` en reposo no entra en la cola del adversario (2026-12-20)

- `adversarialPending` deja fuera los envíos de unidades `chore` por el tipo de su unidad, también los que quedaron en
  reposo con J5 en verde y sin veredicto (filas anteriores a RELE-84 o escritas a mano), sin migrar ninguna fila.

### Añadido — RELE-79: el veredicto dice lo que J1–J6 no miró (2026-12-19)

- **Un envío `ACCEPTED` lleva `unreviewed`**: la lista de lo que el juez no revisó, para que quien mergea sepa
  qué le queda por leer. Hoy son tres, siempre: `plan_drift` (si el cambio hace lo que pide la spec más allá del
  test rojo), `scope_judgement` (si lo que cambia dentro de `allowed_paths` es lo que la unidad necesita) y
  `ui_shape` (lo que ve una persona).
- **El desk lo exige** (el esquema Zod; el JSON Schema publicado solo lleva la forma y el vocabulario):
  `SubmissionResponse` ya no valida un `ACCEPTED` sin `unreviewed`, ni con la lista
  vacía o con un nombre repetido, y cualquier otro veredicto la lleva vacía. Sale en
  `GET /desk/v1/submissions/:id`, en `GET /desk/v1/units/:id/submissions` y en `desk_submit`. Un cliente que
  valide la respuesta con la versión anterior del esquema la rechaza por la clave nueva: hay que actualizarlo.

### Cambiado — RELE-78: el juez pide los gates del framework (2026-12-19)

- **Tres checks más en `required_checks`**: el English gate, el lienzo vivo y el config scanner del agente. Las
  unidades aprobadas desde ahora solo se aceptan con los tres en verde, además del gate, la escalera de seguridad y
  la batería; una unidad ya aprobada conserva los checks con que se congeló. gate-lint se queda fuera porque solo
  avisa.
- **El English gate se instala en este repo** (`.english-gate/`, skill `english-gate` de AgenticFramework): bloquea
  el texto técnico en español que añade un PR (líneas, commits, título y cuerpo). README, CHANGELOG, ROADMAP, los
  textos en español de la web y las pantallas del lienzo son interfaz. Corre también en cada push a `main`, sobre lo
  que ese push añade, porque la entrada de propuestas y J5 leen los checks requeridos en `main`.
- **La comprobación de `required_checks` lee todos los workflows**, no solo `ci.yml`, y exige que cada check
  requerido salga de un único job.

### Cambiado — U-relief-0016: los tokens creados en la web tienen identidad propia (2026-12-20)

- Un token `agent`, `adversary` o `proposer` creado en «Tokens» se identifica como su nombre en minúsculas, un guion y
  los 8 primeros hex de su sha256: dos tokens con el mismo nombre ya no actúan como el mismo agente. Un nombre de más
  de 30 caracteres es `400 bad_request`. `desk-token` y los tokens ya guardados no cambian.

### Añadido — RELE-76: el contador de la señal de migración (2026-12-19)

- **`scripts/migration-signal.mjs`** cuenta la racha de cada función del framework (`seguimiento`, `guardian`,
  `merge`, `hooks`): unidades del desk mergeadas en `main` desde el último commit con `Framework-Fallback: <función>`.
  Un fallback reinicia solo su función; a las 10 dice `ready`. Solo lee (`git log` y dos rutas `GET` del desk con un
  token `reader`) y nunca enseña el token ni el texto de un error del desk.
- **La spec decía `GET /desk/v1/decisions`**, pero ese registro solo guarda decisiones de personas; las unidades
  mergeadas y su PR salen de `GET /desk/v1/units` (con `state=merged`) y de sus envíos.

### Cambiado — RELE-53: el desk ejecuta J4 y J6 con su runner (2026-12-19)

- **J4 corre el test rojo en el runner del desk**: 3 veces en el `head_sha`, solo y en su propio contenedor,
  como la entrada de unidades. Ya no lee el artefacto `relevo-judge-report` de GitHub.
- **J6 corre las repros en el runner**: cada repro sola, 3 veces en `repro_commit` y 3 en su base (la base del
  merge con la rama por defecto), con los ficheros de repro copiados encima. Ya no lee `relevo-repro-report`.
- **Las ejecuciones van fuera de la pasada del sondeo**: la primera pasada las arranca y el paso queda
  `pending`; una pasada posterior lee lo que dejaron. Corren de una en una. Los plazos siguen siendo 60 min para
  J4–J5 y 90 min para J6.
- **Lo que el runner pierde es `FAULT runner_lost`**, nunca del agente. Antes un workflow cancelado era
  `FAULT job_cancelled`; J4 y J6 ya no lo dan.
- **`POST /run` del runner admite `overlay`**: hasta 50 ficheros que se copian de otro commit sobre el checkout
  antes de ejecutar. El cuerpo puede pesar unos 2,4 MiB (antes 2,3).
- **Mientras corren J4 o J6, una propuesta de unidad puede recibir `503`**: el runner hace una ejecución cada vez.
- Los workflows `relevo-judge` y `relevo-repro` siguen en el repo, pero el desk ya no los lee. Se borran en otra
  trayectoria.

### Añadido — RELE-71: los agentes piden funcionalidades y una persona las marca (2026-12-19)

- **Un agente pide lo que le falta**: con un token `agent`, `adversary` o `proposer`, la tool MCP
  `request_feature` (o `POST /desk/v1/feature-requests`) guarda una petición con título, problema, lo que probó y,
  si la hay, la unidad a la que bloquea. Cada handle tiene como mucho 5 abiertas (`max_pending_feature_requests`).
- **Una persona la lee y la marca** en la nueva pantalla «Peticiones» de la web: «Aceptada» o «Descartada», siempre
  con motivo, y puede cambiar la marca después. El texto del agente se enseña vallado y «sin verificar».
  La pantalla lee aparte las abiertas, así que una antigua no se pierde detrás de las 200 más recientes
  (esa lectura también para en 200; más de 200 abiertas a la vez es trabajo pendiente).
- **El agente ve la respuesta**: `feature_requests` (o `GET /desk/v1/feature-requests`) le devuelve las suyas con su
  marca y el motivo; nunca las de otro agente.
- **El store pasa a la versión 11** (tabla `feature_requests`); un fichero de la versión 10 se sube al abrirlo.
- **Lo que no entra**: un chat en la web para definir la petición con un agente queda en el ROADMAP como idea, por
  el riesgo de seguridad y el coste de API que añade.

### Añadido — RELE-19: la skill `relevo-desk` y `relevo-client` (2026-12-19)

- **La skill `relevo-desk`** (`skills/relevo-desk/`): una sesión de Claude Code trabaja unidades del desk o las
  propone siguiendo `JOIN.md` con las tools MCP. `install.sh` compila el repo, instala la skill y registra
  `relevo-mcp` sin escribir ningún token en un fichero.
- **`relevo-client`**: `wait` espera un lease según el `retry_after_s` del desk sin gastar tokens del modelo, y
  `beat` late en segundo plano hasta un `410`, hasta que queda menos de un latido o hasta que el dueño lo para.
  Solo devuelve campos del desk, nunca un texto que haya escrito otro, y no envía nada si el `JOIN.md` del desk
  no es el que leyó el agente.

### Cambiado — RELE-23: el README dice que Relevo está desplegado (2026-12-18)

- **El desk, con el juez encendido, y el runner corren en producción** en `https://relevo.universelle.io`. El
  README decía que no había nada desplegado; el bucle de RELE-23 los usó de punta a punta con tres unidades reales
  de este repo, y las tres aceptadas están mergeadas.
- **Proponer unidades por la API** sale de «Qué no hay todavía»: la ruta corre en producción y, desde la unidad
  U3 de RELE-23, la entrada rechaza con `invalid_unit` una dependencia que no es una unidad (RELE-27 H4). El
  README ya no dice que el desk no lee los informes de los workflows: los lee `GithubChecks`.

### Corregido — RELE-68: el test del lienzo vivo fija el handler exacto de cada ruta de la web (2026-12-18)

- **Cada ruta que llama la web** se resuelve como la sirve el desk (`matchRoute`) y se compara con su handler por
  identidad: cambiar `publish` por `reject`, la bandeja por la lista de units, o añadir una ruta que tape a otra pone el
  test en rojo.
- **Las sub-rutas que la web arma con plantillas** (`${UNITS}/${id}/submissions`) se comparan enteras con las rutas
  fijadas, no solo su primer tramo.
- **Lo que importa la web** se vigila entero: la lista de lo que no pinta nada solo poda el recorrido del desk.

### Corregido — RELE-69: el merge automático del desk, endurecido (2026-12-18)

- **Una base muy por detrás de `main`** ya no deja el merge reintentándose para siempre: el desk pregunta a
  GitHub desde la rama por defecto hacia la base, y esa respuesta es pequeña cuando la base está en la rama.
- **Un PR mergeado en el commit juzgado pero hacia otra rama** ya no se apunta como merge del desk.
- **El límite secundario de GitHub** con el texto antiguo («abuse detection»), y un 403 cuyo cuerpo no se puede
  leer entero, se reintentan en vez de cerrarse como `forbidden`.
- **Si el token deja de ver el repo**, la lectura del PR y la comparación se reintentan en vez de cerrar el merge
  como `not_mergeable` o `wrong_base`.
- **El README** dice los permisos que pide `auto_merge`: `pull_requests: write` y `contents: read`.

### Añadido — RELE-66: el agente sabe cuánto tiempo le queda (2026-12-18)

- **`next` (con lease) y `beat` devuelven `now` y `remaining_s`**: la hora del desk y los segundos enteros que
  quedan hasta `max_until`, nunca negativos. El agente planifica contra eso y no contra su reloj, que puede ir
  desfasado, y envía o suelta el lease antes de que lapse.
- **`JOIN.md` lo explica**, así que su `join_sha256` cambia: un agente con la versión anterior recibe
  `409 join_outdated` y relee el contrato.

### Corregido — RELE-67: la batería de un PR sigue lo que un test lee por ruta (2026-12-18)

- **Un fichero de datos fuera de `tests/`** (un ejemplo de contrato, `desk.config.json`) que cambia elige lo que
  alcanzan los tests que lo leen; antes no elegía nada. Una carpeta leída entera, igual.
- **A través de helpers**: un test que importa un helper que lee un fixture entra cuando cambia el fixture.
- **No se siguen por nombre** el código, los `.md`, `.github/**` ni `.living-canvas/**`: elegían casi toda la batería
  en cada PR. Medido en los 15 últimos commits de `main`: la selección no cambia.
- **Un push a `main` de varios commits** compara con la punta de antes del push, no solo con el último commit.
- **Rutas con caracteres no ASCII** se leen bien (git las daba entre comillas).
- **La batería de cada noche** abre el issue aunque no haya ningún log, no intenta bisecar si la última noche verde es
  el mismo commit, y un commit con la suite en rojo se salta en vez de contar como bueno.
- **La rama por defecto** puede tener cualquier nombre que git admita (`release/2026+hotfix`).

### Añadido — RELE-63: merge automático al aceptar un envío (2026-12-16)

- **`auto_merge` en `desk.config.json`**, apagado por defecto. Con él, el desk hace squash merge del PR de un
  envío `ACCEPTED` en la misma pasada del juez, y solo del commit que juzgó: si la rama se movió, GitHub lo
  rechaza y no se mergea.
- **Solo mergea hacia la rama por defecto del repo**: antes del merge vuelve a leer el PR, y uno abierto hacia
  otra rama, cerrado o en otro commit no se mergea. Tampoco si el `base_sha` del unit no está en la rama por
  defecto: el squash metería commits de otra rama que el juez no midió.
- **Un merge que no sale deja el envío `ACCEPTED`** y el PR para una persona, con el motivo (la rama se movió,
  otra rama de destino, GitHub no lo mergea, o el token no tiene `pull_requests: write`). Si GitHub no contesta o pone límite, se
  reintenta en la pasada siguiente; un merge ya cerrado no se vuelve a intentar.
- **El store pasa a la versión 10 del esquema** (tabla `merges`); un fichero de la versión 9 se sube al abrirlo.

### Cambiado — RELE-64: el lienzo vivo solo vigila lo que pinta pantallas (2026-12-16)

- **Un cambio del juez, del adaptador de GitHub, de la entrada de propuestas o del runner ya no pone rojo
  el gate «Living canvas»**: antes contaba como interfaz todo `src/desk/**` y `src/http/**`, y cada unidad
  del desk dejaba `main` en rojo al mergearse, porque una unidad no puede resellar el lienzo.
- **Sigue vigilado todo lo que cambia una pantalla**: lo que importa la web (sus esquemas) y lo que importa,
  directa o indirectamente, lo que contesta las rutas que la web llama (lecturas, detalle de una unidad con
  su `approval_hash`, decisiones, sesión, store y servidor). Un test recorre los dos grafos y falla si la
  lista vigilada no es exactamente lo alcanzado, y fija los scopes de cada ruta que llama la web.
- El handler del detalle de una unidad (`GET /desk/v1/units/:id`) pasa de `src/http/routes.ts` a
  `src/http/readings-handlers.ts`, junto a las demás lecturas, para que la tabla de rutas pueda quedar fuera.

### Cambiado — RELE-62: una batería de mutaciones más barata (2026-12-15)

- **Cada mutante corre solo los tests relacionados con su fichero** y se para en el primer rojo. En cinco
  mutaciones de muestra, de unos 41 s por mutante a unos 8 s, todas siguen cazadas. Un mutante sin tests
  relacionados cuenta como superviviente, nunca como cazado.
- **Cada PR muta solo lo que su diff puede afectar** (`--changed`), y la batería entera corre cada noche sobre
  `main`. Si la noche sale roja, biseca hasta el commit culpable y abre un issue con su PR. Un arreglo pequeño pasa
  de 978 mutaciones a unas pocas; un PR grande de una trayectoria sigue corriendo entre la mitad y casi todas.
  Un test que el PR borra o debilita se lee también como estaba antes, así que lo que dejaba de cazar se muta y
  el reparto sale rojo; un fichero de `tests/` que cambia (helper, fixture, script lanzado, snapshot) arrastra a los
  tests que lo importan o lo nombran.
- **El desk ya no supone una rama `main`.** J5 decide `base_red` comparando con la rama por defecto del repo
  (la que da GitHub, también con `/` en el nombre, como `release/2026`), y el workflow de repros busca la base en
  esa misma rama.
- **La batería en CI pasa de 60 repartos a 15.** Con los tests relacionados, una mutación cuesta 5,8 s de media y
  el reparto más lento queda en unos 7,5 minutos, la mitad del límite del job. La batería entera pasa de 10,5
  horas de runner por revisión a menos de 2.
- **Un mutante cuya ejecución no termina ya no cuelga el shard.** Pasados 3 minutos se mata con sus procesos
  hijos, se repite sin `--bail` y, si sigue colgado, sale como `TIMEOUT` y la batería falla.
- **Interrumpir `--self-test` espera a que la batería anidada pare** antes de salir, así que ya no puede
  escribir un mutante en un árbol que parecía restaurado.
- **La guarda de A12 ya no tiene los dos puntos ciegos** del pase adversario de RELE-65: rechaza un helper que
  lea la lista de mutaciones y no confunde `tests/integration-*` con `tests/integration/`.

### Arreglado — RELE-65: la batería vuelve a medir (2026-12-15)

- **La batería de mutaciones daba todas las mutaciones por cazadas.** Desde RELE-61, el recorrido A12 (cada
  ancla de `mutations.json` aparece una vez) corría bajo cada mutante. Aplicar una mutación borra su ancla,
  así que A12 salía rojo siempre y ningún mutante sobrevivía. Ahora solo lo corre la suite sin mutar.
- **Interrumpir la batería ya no deja un fichero mutado.** Ante Ctrl-C, `kill` o un cierre de terminal, o si
  vitest no llega a arrancar, devuelve el fichero que estaba mutando a su contenido original antes de salir;
  y un Ctrl-C durante `--self-test` ya no deja en `tests/` el test roto a propósito.
- **J5 no cobra un `ci_red` que la repetición ya ha arreglado.** Si al ir a repetir el check este ya está en
  verde o en marcha, el juez espera y relee el head en el siguiente sondeo.
- El README explica el caso de un check sin workflow run y que las unidades aprobadas antes de RELE-61
  conservan los nombres de sus 60 shards; un test de tokens que podía quedarse en bucle ahora falla en el acto.

### Cambiado — RELE-61: que un flake no decida el veredicto (2026-12-15)

- **La batería de mutaciones corre la suite sin mutar una vez por PR, no 60.** Cada reparto la corría antes
  de sus mutantes, y cada una de esas 60 pasadas podía salir roja por carga y costarle el envío al agente.
  Ahora los repartos usan `--no-baseline` y la pasada la hace el job «Gate · typecheck + lint + tests».
- **Un solo check obligatorio para la batería**: «Gate · mutation battery (all shards)», que depende de ese
  job y de los 60 repartos. `required_checks` pasa de 62 a 3 nombres, y cambiar el número de repartos ya
  no cambia los checks de ninguna unidad.
- **J5 repite una vez los jobs fallidos antes de cobrar un `ci_red`.** Espera a que el run termine, pide a
  GitHub que repita sus jobs fallidos y solo cobra si el segundo intento también sale rojo. Necesita
  `actions: write` en `RELEVO_GITHUB_TOKEN`; sin él, el rojo se cobra como antes.
- **Cuatro tests que fallaban por azar o por carga**: RH80 sobrevivía cuando el prefijo del hash salía sin
  letras (un 2 % de los tokens); los casos «50 a page» de decisiones y «more than 50 added test files»
  tienen su propio plazo de 30 s; y la medida de crecimiento lineal se repite, hasta tres veces, solo
  cuando sale por encima del límite.

### Añadido — RELE-59: imagen y compose para Dokploy (2026-12-14)

- **`Dockerfile` con dos targets**, `desk` y `runner`, desde una sola construcción y con cada imagen base
  fijada por digest. El runner lleva además el cliente `docker`.
- **`docker-compose.yml`** con los dos servicios. El desk es el único en `dokploy-network`, con su store y su
  clon en un volumen. El runner vive solo en una red interna, sin puertos publicados y con el socket de
  Docker. El desk le llama por `http://relevo-runner:8788`.
- **`deploy/entrypoint.sh`** crea los directorios del runner y mantiene el repo en su sitio, con `git init`
  y un `fetch` de todas las ramas cada 60 s. Nunca borra ni mueve el directorio, que puede ser un volumen.
  Mientras no haya traído una rama, cada arranque hace un `fetch` antes de lanzar el proceso: así un primer
  clon cortado a medias se termina en el siguiente arranque (CodeRabbit). Cada `fetch` se corta a los 120 s
  (hallazgos H1 y R2-H1 del adversario). El juez se enciende solo cuando el entorno trae
  `RELEVO_GITHUB_TOKEN` y `RELEVO_RUNNER_URL`.
- Probado en local con Docker real: el desk sirve la web; el runner solo es alcanzable desde la red interna
  y responde `401` sin secreto; y una ejecución pedida por el desk corre un test del repo en un contenedor
  desechable y lo da por `passed`.

### Cambiado — RELE-58: el juez endurecido antes de conectarlo (2026-12-14)

- **Una página de runs de workflow tiene su propio tope de 32 MiB** (no los 8 MiB de las demás respuestas):
  cada run trae el mensaje entero del commit y GitHub no deja filtrar campos. Un commit con 100 runs y un
  mensaje de unos 75 KB (un squash largo) ya no deja la página sin leer; cabe uno de unos 300 KB.
- **El run elegido se vuelve a leer** (`GET /actions/runs/{id}`) con su artefacto ya descargado: si su
  intento (`run_attempt`) o su hora de inicio han cambiado desde el listado, el informe queda sin decidir.
  Así se ve también un rerun que cae en la página 2 o siguientes. El informe sigue atado al último intento.
- **Un rerun ya no se anota como informe que falta**: si el run ha vuelto a empezar, o si de él solo hay el
  artefacto de un intento anterior (un rerun en curso), la consulta falla en vez de devolver `null`, y el
  juez la repite en su siguiente pasada. Antes el juez anotaba `FAULT no_test_report` y no volvía a leer
  esa entrega (CodeRabbit, PR #37).
- **Un reintento con el runner ocupado espera en vez de rechazarse**: `HttpRunner` toma el `503 busy` de
  `relevo-runner` como «espera y vuelve a pedir» (cada segundo), hasta que el sitio quede libre o hasta que
  se acabe el plazo de quien llama. Una propuesta que llega mientras una ejecución cancelada sigue
  instalando dependencias ya no recibe `409 proposal_refused` con `runner_error`: espera, y si su plazo de
  25 s se acaba recibe otra vez `503` con `Retry-After: 60` y no guarda nada. El servicio sigue con una
  ejecución a la vez, y cualquier otro `503` sigue siendo una ejecución perdida.
- **Cambia**: el plazo de respaldo de una llamada de `HttpRunner` pasa de 30 min a 290 s. El de 30 min no
  existía: el `fetch` de Node deja de esperar las cabeceras a los 300 s y cortaba antes con un error que no
  lo decía.
- **Las plantillas de comandos se rellenan en una sola pasada**: una ruta ya no puede completar un
  `<test_id>` que la plantilla no escribió (`<<path>>` con la ruta `test_id`) y pasar el tope de cada
  argumento de `relevo-runner`. El script del job `relevo-judge` hace lo mismo.
- **`RELEVO_RUNNER_URL` admite `_` dentro de un nombre de una sola etiqueta** con http (`relevo_runner`,
  o `relief_relevo-runner` de un stack de Swarm). Un nombre con puntos, una IP o una etiqueta que empieza o
  acaba en `_` siguen necesitando https.

### Añadido — RELE-57: el runner en su propio servicio, y el desk construye el juez y la entrada (2026-12-14)

- **`relevo-runner`**, un binario nuevo (`src/runner-service/`, `npm run start:runner`): el único proceso con
  acceso a Docker. Envuelve `DockerRunner` detrás de `POST /run` y `GET /health`, con `node:http` y sin
  dependencias nuevas. `POST /run` exige `Authorization: Bearer <RELEVO_RUNNER_SECRET>`, comparado en tiempo
  constante (`401` sin detalle si falta o no coincide); el cuerpo (cada entrada de `argv` cabe la más
  larga que sale de un `desk.config.json` válido, unos 2,3 MiB en total) y la respuesta (16 MiB) se
  validan con zod, estrictos; una ejecución a la vez (`503` si hay otra en curso), y si el cliente corta la
  conexión la ejecución recibe la cancelación. Sin un secreto válido (de 32 a 512 caracteres) no arranca.
  Debe quedarse en la red interna, sin dominio público. No ve el store, ni los tokens de los agentes, ni el
  token de GitHub.
- **`HttpRunner`**, el `RunnerPort` del desk sobre ese servicio (`RELEVO_RUNNER_URL` y
  `RELEVO_RUNNER_SECRET`): la cancelación de la entrada aborta la petición, y cualquier fallo (sin
  respuesta, un estado que no es 2xx, una respuesta demasiado grande o que no es un `RunResult`) es una
  ejecución perdida, un fallo del runner y nunca un veredicto sobre el agente. Ningún error lleva el secreto.
  `RELEVO_RUNNER_URL` va por https, o por http solo hacia loopback o hacia un nombre interno de una sola
  etiqueta (`relevo-runner`): con http el secreto viaja en claro.
- **`relevo-desk` construye el juez y la entrada de propuestas** cuando tiene `RELEVO_GITHUB_TOKEN` y
  `RELEVO_RUNNER_URL`: los adaptadores de GitHub, su clon (`RELEVO_CLONE_DIR`) y su `desk.config.json`
  (`RELEVO_DESK_CONFIG`), validados al arrancar. Sin ninguna de las dos arranca como antes (`503` en
  `submit`, en las repros del adversario y en `POST /desk/v1/units`).
- **Cambia**: con solo una de las dos variables, `relevo-desk` ya no arranca (antes, con solo
  `RELEVO_GITHUB_TOKEN`, arrancaba sin juez).
- El diagrama de arquitectura dibuja `relevo-runner` en la red interna.

### Cambiado — RELE-56: adaptadores de GitHub endurecidos antes de conectar el juez (2026-12-14)

- **El informe va atado al último intento del run**: de un run `relevo-judge` o `relevo-repro` solo vale el
  artefacto creado después de que empezara su último intento (`run_started_at`). Un rerun que no dejó
  `report.json` ya no lee el del intento anterior: es «sin informe». Un artefacto sin hora legible, o un run
  que no dice cuándo empezó, también.
- **La redirección de descarga del artefacto solo va al almacenamiento de GitHub**: https, puerto por defecto,
  sin credenciales en la URL, y bajo `*.actions.githubusercontent.com` o `*.blob.core.windows.net` (los
  hosts que documenta GitHub para los artefactos). Cualquier otra lanza un error y no se sigue.
- **Una página de check runs tiene su propio tope de tamaño** (32 MiB, no los 8 MiB de las demás respuestas):
  cada run trae su `output`, y 64 runs con salida larga ya pasaban de 8 MiB. Pasado el tope, lanza un error.
- **Un solo plazo para todas las páginas de un listado** (check runs y runs de workflow), no 10 s por página.
- **Exactamente 10 páginas llenas caben**: se pregunta por la página 11, y si viene vacía el listado está
  completo; si trae algo, lanza «more than 10 pages».
- **Un listado de varias páginas se comprueba al final**: se vuelve a leer la página 1, y si cambió (un rerun
  entre páginas) se lee el listado entero otra vez; si vuelve a cambiar, lanza. Un rerun entre la página 1 y
  la 2 ya no deja que decida el run viejo de otra suite.
- **El runner Docker comparte la instalación en curso**: un reintento tras el `503` de la entrada que llega
  mientras el `npm ci` de la misma clave sigue en marcha espera a ese, en vez de empezar otro.
- Los recorridos rojos del adversario de RELE-22 (H3, H4, H5, H6 y H7) pasan y se quedan como gates.

### Añadido — RELE-22: adaptadores de GitHub y plazo de la entrada de propuestas (2026-12-14)

- **Adaptadores de GitHub de `ForgePort` y `ChecksPort`** (`src/desk/github/`), con `fetch` y sin
  dependencias nuevas. Cada llamada tiene su propio tiempo límite (10 s) y cancela la petición, no solo
  deja de esperar. Una respuesta que no es 2xx lanza un error con su estado (y «rate limited» si GitHub lo
  dice), sin el token: el juez no registra nada y vuelve a preguntar, en vez de leer «no hay». Un 404 de
  un PR solo es «no existe» si el repo sí responde; si el repo tampoco se ve, es la credencial y lanza.
  Los informes salen del artefacto `relevo-judge-report` o `relevo-repro-report` del último run
  `relevo-judge` o `relevo-repro` del commit (permiso `actions: read`): el zip se descarga con tope de
  tamaño, la redirección al almacenamiento va sin el token y solo por https, y de él solo se lee
  `report.json`, como texto no fiable. Uno caducado o demasiado grande es «sin informe», igual que un zip
  cifrado o zip64 (su tamaño 0xffffffff se sale del archivo y lo para la comprobación de límites).
  Las conclusiones de los checks salen de un solo listado de los check runs del commit (páginas de 100,
  hasta 10, cada una con su tiempo límite y su tope de tamaño), no de una petición por nombre: con los 62
  `required_checks` del repo, una petición por nombre se comía el plazo de la entrada de propuestas y la
  cuota horaria de GitHub en el sondeo de J5. Un commit con más de 10 páginas lanza un error. Un check
  llamado `__proto__` tiene su conclusión como cualquier otro nombre. Los runs de workflow del commit
  también se leen por páginas (de 100, hasta 10): el run de `relevo-judge` o `relevo-repro` detrás de 100
  runs de otros workflows ya no se lee como «sin informe»; pasado el tope, lanza un error.
- **`RELEVO_GITHUB_TOKEN`**: la credencial de GitHub del desk, solo del entorno. Se valida al arrancar
  (una mal formada no arranca y el error no la repite); sin ella el desk arranca igual. `relevo-desk`
  todavía no construye el juez con ella: le faltan el clon y `desk.config.json`.
- **La entrada de propuestas tiene plazo**: 25 s, menos que los 30 s que espera `propose_unit`. Pasado,
  `POST /desk/v1/units` responde `503 unavailable` con `Retry-After: 60` y no guarda nada, aunque una
  ejecución del test rojo acabe después; la que sigue viva recibe la cancelación y no empieza otra. Un
  reintento ya no puede crear una segunda propuesta de la que el proponente no supo. El plazo llega a la
  escritura en el store: la espera por otra escritura se recorta a lo que queda, y si se agota antes de
  confirmar, deshace y responde `503`, nunca un `201` tarde. El runner Docker para el contenedor del test
  al cancelarse, y deja terminar la instalación de dependencias para reutilizarla; una cancelación durante
  la copia del commit no la empieza, y una pasado el test no lee el informe (el contenedor se borra igual).

### Cambiado — RELE-22

- **J1 exige que la rama del PR esté en el repo de la unidad**: `PullRequestFacts` lleva `headRepo`, y un
  PR desde un fork con la rama `relevo/leases/<lease_id>` es `REJECTED lease_invalid`. `JOIN.md` lo dice
  (su sha256 cambia: un agente en marcha recibe `409 join_outdated` y lo vuelve a leer).

### Cambiado — RELE-54: una sola cuenta de GitHub para todos los agentes (2026-12-14)

- **El handle de un token `agent`, `adversary` o `proposer` es un nombre del desk**, no un login de GitHub:
  misma forma (letras, dígitos y guiones sueltos, de 1 a 39 caracteres) y en minúsculas. Los handles ya
  guardados siguen valiendo como nombres; el store no cambia de versión. `desk-token` lo dice así
  (`--handle <agent-name>`). Las personas (`RELEVO_PEOPLE`) no cambian.
- **J1 atribuye el PR por su rama, no por su autor**: la rama del head tiene que ser
  `relevo/leases/<lease_id>` del lease que se envía, y da igual qué cuenta de GitHub abrió el PR. Solo quien
  tiene el lease puede enviarlo, así que un agente no se lleva el PR que otro abrió en la rama de su lease.
  Un PR que no sale de esa rama es `REJECTED lease_invalid`.
- **`JOIN.md` cambia** (su sha256 también: un agente en marcha recibe un `409 join_outdated` y lo vuelve a
  leer): pide la rama `relevo/leases/<lease_id>` y deja de hablar de login de GitHub. La descripción de la
  tool `desk_submit` nombra la rama.
- El adversario sigue sin poder atacar un envío de su mismo nombre, y la cola, los enfriamientos y el rate
  limit siguen contando por nombre: con una sola cuenta de GitHub cada agente conserva los suyos.

### Añadido — RELE-52: proponer unidades por la API (2026-12-14)

- **`POST /desk/v1/units`** con el `ProposalRequest` del contrato: la propuesta pasa por la entrada de
  unidades (comprobaciones baratas y el test rojo 3/3 en el runner) y queda `proposed` hasta que una persona
  la publica desde «Inbox». Responde `201 {id, state: "proposed", checks}`; `409 proposal_refused` con el
  motivo tipado en el campo nuevo `reason` del error; `429 rate_limited` con `queue_full` si la cola está
  llena; `400` si el cuerpo no cumple el contrato o `proposed_by.handle` no es el nombre del token.
- **Scope `proposer`** (store v9; un fichero anterior se sube al abrirlo): lo lleva el agente que propone,
  con su nombre en el desk (no un login de GitHub). Solo llega a `POST /desk/v1/units` y a
  `GET /desk/v1/join`; su rate limit cuenta por ese nombre. `desk-token --scope proposer --handle <nombre>`
  lo crea; se revoca por su prefijo, y `--revoke-handle` no lo toca.
- **Tool MCP `propose_unit`**, una petición a `POST /desk/v1/units`. `JOIN.md` avisa a los agentes que
  trabajan de que esa tool no es suya.
- **Sin runner, cerrado**: si el servidor no recibe los puertos de la entrada responde `503` y no guarda
  nada. `relevo-desk` todavía no se los da (falta el `ChecksPort` real, RELE-22).

### Cambiado — RELE-52

- **La cola de propuestas (I11) cuenta por proponente**: `max_pending_proposals` son las unidades de un
  repo que un mismo proponente tiene esperando a una persona, no las del repo entero.
- **Un glob propuesto admite como mucho 5 `*` por segmento**, contadas tras expandir las llaves: así
  ningún `allowed_paths` o `protected_paths` nuevo puede volver lento a quien lo lea. Las unidades ya
  guardadas conservan su regla: una con más `*` sigue leyéndose y publicándose.
- **El nombre de un check de `required_checks` es una sola línea** (sin saltos, tabuladores ni caracteres
  ocultos): viaja en la `acceptance` de la unidad y en las respuestas de la entrada, y uno de varias
  líneas convertía el `409 proposal_refused` en un `500`.

### Añadido — RELE-31: el runner del desk (2026-12-11)

- **`DockerRunner`** (`src/desk/runner/`): corre el comando de `desk.config.json` de una unidad en un contenedor
  Docker desechable y lee el resultado del informe JSON de vitest, nunca del código de salida. Todavía no lo usa
  ninguna ruta ni el binario: lo conecta RELE-52 (proponer unidades por la API).
- **Encerrado**: sin red, sistema de ficheros de solo lectura (el checkout también), usuario numérico no root, sin
  capacidades ni `no-new-privileges`, límites de procesos, memoria (sin swap) y CPU, imagen fijada por digest y un
  tope de tiempo (5 min por defecto) que mata el contenedor. La salida se corta en 1 MiB por defecto.
- **Dependencias aparte**: `npm ci --ignore-scripts` en una fase previa con red, cacheada por imagen, lockfile y
  `package.json` (una dependencia añadida solo al `package.json` ya no reutiliza los módulos de antes), y
  montada de solo lectura en la ejecución. Sin `package-lock.json` en la raíz no se ejecuta. Los dos manifiestos
  se escriben con modo 0644 sea cual sea el umask del desk, para que `npm ci` los lea como `nobody`.
- **El disco del host, con topes por pieza** (no un tope total; ver «Qué no hay todavía» en el README): nada de
  lo que corre en el contenedor escribe en un directorio del host sin límite. El informe de vitest va a un tmpfs de `reportTmpfsSize` (16 MiB por defecto) y el desk lo lee con
  `docker exec` sin seguir enlaces antes de borrar el contenedor, que se borra siempre, también tras un tope de
  tiempo o un error. `npm ci` instala como `nobody` en un tmpfs de `depsTmpfsSize` (2 GiB) y `depsMaxFiles`
  (200 000 ficheros), y solo `cp` copia el resultado al host; una instalación que llena el tmpfs es un fallo,
  aunque npm salga con 0. El árbol del commit se mide antes del checkout (sus blobs más un bloque de 4 KiB por
  entrada) y por encima de `maxCheckoutBytes` (256 MiB) no se saca. La caché guarda como mucho
  `maxCacheEntries` entradas (32), contando las instalaciones en curso del mismo proceso, así que dos a la vez
  ya no pasan las dos el tope (dos de la misma clave cuentan una sola entrada); llena, una nueva es un fallo del
  runner. Dos procesos del desk sobre la misma
  caché no se cuentan entre sí. Un directorio `.tmp-*` que deja un desk matado lo borra la siguiente
  instalación pasado el doble de `depsTimeoutMs`.
- **Un fallo del runner nunca es culpa del agente**: un tope de tiempo, un error de Docker o un contenedor matado dan
  `exitCode: null`, que la entrada de unidades lee como `runner_error`. `docker exec` sale con 1 ante un error del
  daemon, igual que vitest con un caso rojo, así que ese código no decide nada: tras el test el desk pregunta a
  Docker si el contenedor sigue en marcha, y el lector del informe responde siempre con una cabecera propia
  (`ok` con sus bytes, `missing` o `invalid`). Solo esas dos últimas son del agente (`load_error`); una respuesta
  sin cabecera, cortada, con otro código o fuera de tiempo es del runner. El comando del test arranca con un
  lanzador del desk que, antes de ejecutarlo, deja en el tmpfs del informe una marca con un valor aleatorio de
  esa ejecución; sin esa marca (el daemon rechazó el `docker exec`, por ejemplo con el contenedor en pausa) la
  ejecución es del runner. El agente solo puede borrarla o estropearla, y entonces su ejecución es `runner_error`.
- **Un tope del runner tocado dentro del test también es del runner** (ronda 4 del Guardián): el límite de
  memoria mata el proceso más grande, que suele ser el worker de vitest y no el lanzador, así que no llega
  ningún 137 y el caso salía `skipped`, leído por la entrada de unidades como `red_not_isolated` del agente.
  Ahora el lector del informe responde también qué topes se tocaron durante la ejecución: el contador de
  muertes por OOM del cgroup del contenedor (`memory.events` en v2, `memory.oom_control` en v1), el de
  procesos rechazados por `pidsLimit` (`pids.events`) y si quedó lleno algún tmpfs (`/report`, `/tmp` y los de
  vite). Cualquiera de ellos da `exitCode: null` (`runner_error`); un contador que no puede leer, o una
  respuesta sin esa línea, también. Los contadores son del kernel y el agente no puede ponerlos a cero. Un
  informe más grande que `reportTmpfsSize` deja de leerse como `load_error` del agente, y la fork bomb de los
  tests de integración ahora es un fallo del runner.
- **Un tope que muerde sin que se mueva ningún contador también es del runner** (ronda 5 del Guardián): con
  `memory: 1g` Node fijaba el heap de V8 en ~524 MiB, un test con ~1 GiB de objetos moría con «JavaScript heap
  out of memory» sin que el kernel matara nada, y un `/tmp` lleno y vaciado en un `finally` ya no estaba lleno
  cuando el desk lo miraba: los dos salían como rojo del agente. Ahora el contenedor de test lleva
  `NODE_OPTIONS=--max-old-space-size=` tres cuartos de `memory` (768 MiB con 1 GiB; el resto para memoria
  nativa), puesto por el desk y nunca leído del repo, y una ejecución que no pasa y deja rastro de un recurso
  agotado da `exitCode: null` (`runner_error`): el OOM de heap de V8, un worker sin memoria o caído
  (`ERR_WORKER_OUT_OF_MEMORY`, «Worker exited unexpectedly»), `ENOSPC`, `EMFILE`/`ENFILE` o un `fork`/`spawn`
  con `EAGAIN`, buscados en toda la salida del test según llega (también lo que se corta pasado 1 MiB) y en los
  mensajes de fallo del informe de vitest (nunca en los títulos), y un fichero de test que falla sin mensaje ni
  caso fallido, que es como vitest 5 deja un worker muerto por señal (no dice cuál). Una ejecución en verde
  sigue en verde; en verde quiere decir salir con 0 y un informe sin ningún fallo, porque un envoltorio
  configurado en `desk.config.json` puede salir con 0 sobre un rojo. Un `ENOSPC` suelto (`Error: ENOSPC`) no
  cuenta: solo `ENOSPC: no space left on device` o `code: 'ENOSPC'`. El agente puede imprimir esos textos a propósito, y entonces su ejecución es `runner_error`;
  un rojo honesto cuyo mensaje cite uno de ellos (un error `ENOSPC` simulado) también lo es.
- **Los `.gitattributes` del commit ya no inflan el checkout**: `ident`, `working-tree-encoding` y `filter` se
  desactivan para todo checkout del clon (en `info/attributes`, que manda sobre los del árbol); con ellos un
  pack de 3,4 KiB que medía 256 KiB escribía 12 MiB. `eol=crlf` se mantiene, porque los tests de un repo
  pueden leer sus ficheros con CRLF, y se cuenta: si el árbol trae algún `.gitattributes`, cada blob cuenta
  doble frente a `maxCheckoutBytes`. El `core.autocrlf` y el `core.eol` del clon tampoco: las llamadas a git del
  desk los fijan (`false`, `lf`), así que sin `.gitattributes` un fichero se escribe tal como está guardado.
- **Ningún hook del repositorio corre en el checkout**: las llamadas a git del desk llevan los hooks
  desactivados, y cualquier proceso que el desk lanza muere con todo su grupo de procesos al pasar su tope de
  tiempo, así que un hijo que se queda con la salida abierta ya no alarga la llamada.
- **Los contenedores que Docker no deja borrar se cuentan**: el desk reintenta una vez `docker rm --force`
  (uno que Docker ya no tiene cuenta como borrado) y, si sigue fallando, lo dice aparte de la salida de la
  ejecución, en el campo `retained` de su resultado y en el stderr del desk: la salida, que intake hashea, y el
  veredicto no cambian.
- **Topes de la fase de dependencias y del contenedor**: arrancar el contenedor de `npm ci` cuenta dentro de
  `depsTimeoutMs` (antes la fase podía tardar el doble), y cada contenedor termina solo pasado el tope de su fase
  más 5 minutos, aunque el desk lo haya perdido de vista.
- **La salida es TAP** (`--reporter=tap-flat` junto al JSON): la salida por defecto de vitest 5 trae una línea de
  duraciones que cambia en cada ejecución y haría inestable la huella de fallo de toda propuesta.
- **Tests de integración con Docker de verdad**: red, escritura fuera de lo permitido, bucle infinito, fork bomb,
  salida enorme, informe que intenta llenar el disco o apunta a otro fichero, instalación por encima de sus
  topes, un contenedor en pausa cuyo `docker exec` rechaza el daemon, un test que necesita más memoria que el
  límite, procesos por encima de `pidsLimit`, un `/tmp` lleno, uno lleno y vaciado antes de leerlo, un test que agota el heap de V8 y un informe más grande que su tmpfs; cada protección quitada pone su test en
  rojo. En CI sin Docker el fichero falla en vez de saltarse.
- **La batería de mutaciones dice por qué su baseline está en rojo**: imprime el final de la salida de vitest. Un
  reparto (21/60 aquí, 18/60 en RELE-44) salió rojo sin mutar y sin nada con lo que buscar la causa. Lo escribe
  de forma síncrona, porque salir justo después cortaba lo que la tubería de stderr no había recogido.

### Añadido — RELE-44: Inbox, publicar o rechazar una propuesta (2026-12-10)

- **Inbox** en la web: las unidades propuestas, la más antigua primero, y la unidad abierta con su resumen, su
  detalle, el test que falla y su ficha; todo lo que escribió quien la propuso va vallado y marcado «not verified».
- **Publicar manteniendo el botón**: «Hold to approve» (también manteniendo Enter o Espacio) publica la versión
  que estás leyendo; soltar antes cancela. En móvil se desliza. La huella del hash se entinta mientras mantienes.
- **Rechazar con motivo**: siete motivos cerrados y una nota opcional, confirmado igual, en tinta roja.
- **Si la unidad cambió mientras la leías**, la web la relee, marca los campos que cambiaron con su antes y
  después, y te pide firmar otra vez. Si otra persona ya la decidió, lo dice y la quita de la lista.
- **Lienzo vivo**: «Inbox» en sus estados (revisión, rechazar, la unidad cambió, ya decidida, sin respuesta del
  desk, nada por aprobar), en inglés y en español, a 1440 px y a 390 px, y la revisión a 820 px (58 pantallas). La paleta ⌘K se
  captura ahora sobre «Needs review».
- **Se adapta al ancho que tiene**: entre el móvil y la pantalla grande (un iPad en vertical, media pantalla) la
  lista va encima de la unidad y la ficha debajo de la lectura, sin desplazamiento horizontal y con el control de
  aprobar siempre a la vista; las rutas y los ids largos se parten en lugar de ensanchar la página.
- **Una nota de rechazo que el desk no admite se avisa antes de enviar** (caracteres invisibles como el que une
  algunos emojis, o algo con forma de clave): la web lo comprueba con la misma regla del desk y dice qué carácter
  es; si aun así el desk la rechaza, la hoja sigue abierta con el motivo y la nota.
- **css-what 8.1.0** en la web (override en `web/package.json`): la 6.2.2 que traía `@preact/preset-vite` tiene
  tres avisos de seguridad nuevos (GHSA-2xp8-p559-r942, GHSA-4x64-245j-54h4, GHSA-9j36-46c5-8qff) que ponían rojo
  el peldaño de dependencias del Guardián en todos los PR. Solo se usa al construir; la web construida no cambia.
- **La página pública en el móvil y la tablet**: la lista «El relevo» ya no se queda pegada arriba tapando el
  texto al desplazarse. Solo acompaña al texto cuando va al lado; encima de él, se desplaza con la página.
- **Firmas lo que leíste, también con la red lenta**: «Retry» reenvía la misma petición que falló (la misma
  unidad y el mismo hash), no la unidad que hay en pantalla; un «Hold to reject» empezado antes de que llegue la
  relectura se corta si el hash cambia; la respuesta tardía de una unidad que ya dejaste no te lleva a otra ni la
  pinta encima de la que abriste (sí sale de la lista); y una lectura vieja de una unidad no pisa una más nueva.
- **Si la relectura falla**, al reintentarla la web marca igual los campos que cambiaron, y ya no dice que «no
  cambió ningún campo» mientras no lo sabe.
- **Deslizar en el móvil**: cerca del final dice «Release to approve» (o «to reject»), porque soltar ahí decide;
  un toque que el sistema cancela no decide nada, y solo el dedo que cogió el control puede confirmarlo.
- **La lista**: una unidad decidida mientras la lista aún cargaba no vuelve a aparecer, e Inicio y Fin desplazan
  la página hasta la fila que eligen. La ruta del test que falla también va vallada como el resto de lo que
  escribió quien propuso la unidad.
- **Aparcadas** las pantallas de disputas, registro y ficha de unidad: lo siguiente es el runner, proponer
  unidades por la API y el despliegue.

### Añadido — RELE-43: página pública (2026-12-09)

- **Página pública** en `/` (inglés) y `/es` (español): qué es Relevo, cómo viaja una unidad de la propuesta
  al merge, lo que nunca hace, qué se hace público al intentar una unidad, por qué todavía no se puede traer
  un repo, y la lista de «Qué no hay todavía». Es HTML estático sin ningún script: se lee entera sin
  JavaScript, con la misma CSP estricta que el resto de la web.
- **Del español al español, y con sesión al desk**: el «Entrar» de `/es` abre «Sign in» en español (la web
  lee `?lang=es` y lo guarda como el idioma elegido), y quien abre «Sign in» con una sesión viva pasa
  directamente a su sección en lugar de volver a entrar. `/es/` con barra final también da la página en
  español.
- **Lienzo vivo**: la página pública entra en el lienzo, en inglés y en español, a 1440 px y a 390 px (42
  pantallas en total).
- **La lista de «Qué no hay todavía» de la página no se separa del README**: un test falla si una entrada
  del README falta en alguna de las dos páginas, o si una página nombra una que el README ya no tiene.

### Añadido — RELE-42: lienzo vivo de la web (2026-12-08)

- **Lienzo vivo** (skill `living-canvas`): todas las pantallas de la web en un lienzo de Design generado
  desde la web en marcha con la mesa de ejemplo, nunca con datos reales. «Sign in» en sus ocho estados
  (inicio, el acceso que no terminó, sin login web, sin conexión con «Try again», sesión caducada, «Check your email», entrando, «You're
  not on this desk») y el armazón (Inbox con contadores, Needs review, Disputes, Ledger, menú ⌘K abierto,
  sin conexión con el desk (reintentando y sin conexión), error al salir), en inglés y en español, a 1440 px y
  a 390 px donde cambia la maquetación: 38 pantallas. Un test cruza los estados que la web puede pintar con los tableros del lienzo.
- **`.living-canvas/`**: `screens.mjs` (arranca y para `scripts/demo-desk.mjs` solo), `config.json` con los
  ficheros que hacen la web (también `src/desk/**`, `src/http/**` y los `package-lock.json`, porque la web
  importa los esquemas del desk), y `lock.mjs`, el gate vendorizado. Un test recorre los imports desde
  `web/src` y la mesa de ejemplo y falla si un fichero alcanzado queda fuera de `ui`.
- **Gate «Living canvas»** en CI (`.github/workflows/living-canvas.yml`, en cada PR y en `main`): rojo
  cuando la web cambió y el lienzo no se regeneró en el mismo PR.

### Cambiado — RELE-42: 60 repartos de la batería de mutaciones (2026-12-08)

- El reparto más lento tardó 9m15s tras RELE-41 (62 % del límite de 15 min), así que la batería pasa de
  50 a 60 jobs en CI y `required_checks` de `desk.config.json` nombra los 60.
- Con 62 checks obligatorios, el tope de `required_checks`, de `acceptance.checks` de una unidad y de los
  `checks` de la respuesta a una propuesta sube de 60 a 80, con su test y el contrato regenerado.

### Añadido — RELE-41: esqueleto de la web y armazón (2026-12-08)

- **`web/`**: Vite + Preact + TypeScript, con su `package.json`; `npm --prefix web run build` deja la web
  en `web/dist`. Tokens del brief de RELE-37 como variables CSS con modo oscuro, Instrument Sans y Martian
  Mono autoalojadas, la marca redonda en tinta de la persona y las etiquetas cuadradas de la máquina.
- **«Sign in»**: la web es cliente público del emisor (PKCE S256, sin secreto); el emisor aloja el paso del
  correo, la web cambia el código por el token y el token por la sesión de `POST /desk/v1/session`. Estados:
  inicio, «Check your email», «You're not on this desk» (con el `sub` para el operador) y «Session
  expired», que devuelve a la sección donde se estaba.
- **Armazón**: Inbox, Needs review, Disputes y Ledger con los contadores de `GET /desk/v1/inbox` (cada
  30 s con la pestaña visible), quién eres y salir, el estado de la conexión y el menú de órdenes (⌘K o
  Ctrl K). Las secciones aún no listan nada.
- **Inglés por defecto con selector EN/ES**, que se recuerda; todos los textos en catálogos.
- **Cliente tipado** con los esquemas zod de `src/desk/`, sin copiarlos; las escrituras llevan
  `X-Relevo-Intent`.
- **`GET /desk/v1/login`** (`public`, sin token): `{issuer, client_id, resource}`, con la nueva variable
  `RELEVO_OAUTH_CLIENT_ID`; `404` sin ella o sin login.
- **`relevo-desk` sirve la web** en las rutas fuera de `/desk/` (`RELEVO_WEB_DIR`, o `web/dist` si está
  construida), con CSP sin scripts ni estilos en línea en toda respuesta (también en sus `404` y
  `400`), `index.html` para las rutas de la web y nada
  fuera de su directorio. Sin web, esas rutas responden `404` como antes.
- **Gates de la web desde el primer commit**: ESLint con el preset anti-slop y los límites Clean Code,
  `dangerouslySetInnerHTML` prohibido, el linter anti-slop de UI, sus tests y su build en el job «Gate» de CI.
- **Entrar y salir leen al desk**: la web entra en la sección solo cuando el desk confirma la sesión
  nueva, espera una vez un `429` del login, conserva la sección de un enlace abierto sin sesión, distingue
  «sin conexión» de «este desk no deja entrar», y «Sign out» solo saca a la persona cuando el desk revocó
  la sesión; si no, lo dice (inglés y español).
- **Recorridos de navegador en CI**: el job «Gate» instala el Chromium del `playwright-core` fijado
  (1.63.0) y corre `tests/e2e/journeys/adversarial/*.spec.mjs` sobre el desk y la web construidos.
- **Servir la web, endurecido**: un enlace simbólico no sirve nada fuera del directorio y la caché de un
  año solo se aplica al `assets/` propio de la web.
- **Diagrama de arquitectura al día** (`docs/diagrams/relevo.architecture.{json,html}`): la web, el login
  con AuthKit, el agente, el adversario, el store y el juez.
- **`scripts/demo-desk.mjs`**: mesa de ejemplo con unidades en cada cola y un emisor de mentira para ver
  todos los estados de «Sign in».

### Añadido — RELE-30: disputas, listar y decidir (2026-12-07)

- **Las ejecuciones de una disputa se guardan** (store v8; un fichero v7 o anterior se sube al abrirlo y
  sus disputas quedan sin ejecuciones): cuando J6 deja una repro en `disputed`, guarda sus seis
  ejecuciones del informe (tres en el head y tres en la base) con el resultado, la duración y el principio
  del fallo (1 KiB como mucho, códigos invisibles sustituidos, y nada si tiene forma de credencial).
- **El informe `relevo.repro-report/v1` admite en cada caso `duration_ms` y `failure`** (opcionales: un
  informe sin ellos sigue valiendo), y `repro-run.mjs` los escribe desde el JSON de vitest, con el fallo
  cortado a 1000 caracteres. El informe del juez no cambia.
- **`GET /desk/v1/repros?status=disputed`** (`reader`, `human`): las disputas, las más antiguas primero, 50
  por página con cursor opaco `(disputed_at, id)`, con unidad, envío, ruta, `test_id`, clase, el `claim`
  del adversario (texto no confiable), las ejecuciones y `disputed_at`. `status` es obligatorio y por
  ahora solo admite `disputed`; un parámetro desconocido, repetido o mal formado es `400`.
- **`POST /desk/v1/repros/:id/decision`** `{decision: sustain|dismiss, note?}` (solo una sesión de
  persona): `sustain` pasa la repro a `kept` (entra en el trinquete de la unidad) y la siguiente pasada de
  J6 rechaza el envío con `adversarial_break`; `dismiss` la pasa a `dismissed` y, sin otra disputa abierta
  en el envío, J6 lo resuelve como siempre. La decisión se escribe en la misma transacción, con
  `repro_id` y `reason` y `approved_hash` a `null`. `409 already_decided` con la `D-`, `404` y `400` no
  escriben nada. Al decidir la última disputa de un envío, sus plazos de J6 vuelven a contar desde ese
  momento, para que una pasada que no alcanza a CI no lo cierre como `FAULT runner_lost`.
- **Una disputa de un envío que ya terminó** (head nuevo, `REJECTED lease_invalid`) se puede seguir
  decidiendo: queda en el registro y, con `sustain`, en el trinquete; el veredicto del envío no cambia.
- **J6 lee solo las repros pendientes** de la entrega: las que ya tienen decisión (descartadas por J6, o
  mantenidas o descartadas por una persona) no vuelven a clasificarse.
- **Bandeja**: la cola de disputas de `GET /desk/v1/inbox` lleva el `claim` de cada una.
- **Contrato**: `DisputePage`, `ReproDecisionRequest` y `ReproDecidedResponse` en el JSON Schema, con
  ejemplos, y una decisión `sustain` de ejemplo.
- **Una pasada de J6 no escribe sobre lo que cambió mientras esperaba**: guarda lo que leyó (el reloj de
  J6 y el estado de cada repro de la entrega) y el store solo escribe su juicio si sigue igual. Así, una
  persona que decide la última disputa mientras una pasada fuera de plazo espera al forge ya no acaba en
  `FAULT runner_lost`: la pasada no escribe nada y la siguiente emite el veredicto.
- **Cada entrega se juzga contra el trinquete con el que se comprobó** (se guarda con la entrega, store
  v8): una repro mantenida por una persona, o guardada por la rotura de otro envío de la unidad, después
  de una entrega obliga a las siguientes y ya no deja en `FAULT no_test_report` a un envío cuya entrega
  no la llevaba. Las entregas anteriores a v8 se juzgan contra el trinquete de la unidad tal como esté.
- **El fallo guardado se revisa entero antes de cortarlo**: si la salida (sin códigos ANSI) tiene algo
  con forma de credencial no se guarda, y un corte no deja la cabeza de un token partido.
- 36 mutaciones nuevas (`DP1`–`DP25` salvo `DP17`, `DQ1`–`DQ4`, `DR1`–`DR8`). La batería pasa a 836 mutaciones y el CI la reparte en 50 trabajos
  en vez de 40: con 40, el reparto más lento tardó 9 min 59 s de los 15 (66 %).

### Añadido — RELE-40: publicar, rechazar y retirar desde la API (2026-12-06)

- **`POST /desk/v1/units/:id/publish`** `{approved_hash, note?}` (scope `human`, solo una sesión de
  persona): publica una unidad `proposed` como `store.publish`, firmada con el handle y el `sub` de la
  sesión.
- **`POST /desk/v1/units/:id/reject`** `{approved_hash, reason, note?}`: solo sobre una `proposed`, que
  pasa a `withdrawn` con una decisión `reject`. Motivos: `wrong_failure`, `ambiguous_spec`,
  `scope_mismatch`, `too_big`, `duplicate`, `not_wanted`, `other`.
- **`POST /desk/v1/units/:id/withdraw`** `{reason, note?}`: sobre una unidad `approved`, `open`, `leased`,
  `submitted` o `needs_review`, que pasa a `withdrawn`; su lease vivo termina como `withdrawn` y la
  decisión es `withdraw`. Motivos: `obsolete`, `duplicate`, `blocked`, `not_wanted`, `other`. `accepted` y
  `merged` no se retiran.
- Cada decisión se escribe en la misma transacción que el cambio de estado (`store.decide`), y ningún
  error escribe decisión: `409 stale_hash` con el hash vigente, `409 already_decided` con la `D-` que la
  decidió, `409 wrong_state` con el estado actual, `404` y `400`. CSRF (`Origin` + `X-Relevo-Intent`) y
  presupuesto de la sesión como el resto de escrituras con cookie.
- Un token `human` de `desk-token` no nombra a ninguna persona y recibe `403 forbidden_scope`; una
  persona con un handle con forma de credencial tampoco puede publicar (`403`, nunca un `500`).
- **Contrato**: `reason` de la decisión pasa a ser un código cerrado (la unión de los dos listados);
  `PublishRequest`, `RejectRequest`, `WithdrawRequest` y `DecidedResponse` en el JSON Schema, con
  ejemplos; tres códigos de error nuevos con su campo (`approval_hash`, `decision_id`, `state`).
- 25 mutaciones nuevas (`DD1`–`DD25`). La batería pasa a 800 mutaciones y el CI la reparte en 40 trabajos (20 por reparto): con 25, un reparto llegó al límite de 15 minutos.

### Añadido — RELE-39: lecturas para personas (2026-12-06)

- **Tiempos de cada unidad** en el store (v7; un fichero v6 o anterior se sube al abrirlo): `proposed_at`
  (cuándo entró) y `state_since` (cuándo llegó a su estado actual), con un índice `(state, state_since,
  id)`. `state_since` lo escribe un trigger de la conexión en la misma sentencia que cambia el estado, con
  la hora de la transacción del desk, así que ningún camino del store que mueva una unidad se lo salta; un
  latido o una segunda retirada, que no cambian el estado, no lo mueven. Las unidades de un fichero
  anterior reciben en los dos el instante de la subida.
- **`GET /desk/v1/units`** (scopes `reader` y `human`): resumen de cada unidad (id, `summary`, repo,
  nivel, tipo, estado, `proposed_at`, `state_since`), por `state_since` lo más reciente primero, 50 por
  página con un cursor opaco `(state_since, id)` como el de las decisiones, filtros `?state=` y `?repo=`;
  un parámetro desconocido, repetido o mal formado (también un cursor de decisiones) es `400`.
- **`GET /desk/v1/inbox`** (`reader`, `human`): cuántas hay en cada cola (por aprobar, a revisar,
  disputas y en curso) y las 5 que más llevan esperando de cada una.
- **`GET /desk/v1/units/:id/submissions`** (`reader`, `human`): los envíos de la unidad, lo más reciente
  primero, 100 como mucho con `more` si hay más.
- **`approval_hash` en `GET /desk/v1/units/:id`** para `reader` y `human`: el hash que habría que
  aprobar hoy. Un agente no lo recibe.
- **Contrato**: `UnitView`, `UnitPage`, `Inbox` y `UnitSubmissions` en el JSON Schema, con ejemplos. La
  tool `desk_unit` acepta la unidad con `approval_hash`.
- 25 mutaciones nuevas (`PR1`–`PR25`) ven ponerse rojos el trigger y su reloj, la subida a v7, la columna
  NOT NULL y su índice, el orden, el cursor y los filtros de la lista, las colas de la bandeja, los envíos
  de una unidad, los `400` y que un agente no vea ni la lista ni el hash. `RH83` pasa a la versión 7. La
  batería pasa a 775 mutaciones, 31 por reparto.

### Añadido — RELE-17: registro de decisiones propio (2026-12-06)

- **Registro de decisiones** en el store: tabla `decisions` (store v6; un fichero v5 se sube al abrirlo)
  con id `D-<32 hex>` aleatorio, tipo, unidad, quién decidió (handle y `sub`), nota de la persona (2 KiB
  como mucho), código de motivo, hash aprobado y hora del desk. Solo admite añadir filas nuevas: tres
  triggers del esquema rechazan cualquier `UPDATE` (también el `DO UPDATE` de un upsert), cualquier
  `DELETE` y cualquier `INSERT` con un id que ya existe, así que `REPLACE` e `INSERT OR REPLACE` tampoco
  reescriben una decisión (lo encontró el verificador: `REPLACE` borra sin disparar los triggers de
  borrado). No protegen contra quien cambie el esquema (`DROP TRIGGER`) o el fichero directamente.
- **Contrato `relevo.desk.decision/v1`** en el JSON Schema (`Decision` y `DecisionPage`, con ejemplos),
  con los cinco tipos desde ya: `publish`, `reject`, `withdraw`, `sustain` y `dismiss`. Hoy solo se
  escribe `publish`.
- **Publicar escribe su decisión**: `store.publish` recibe quién publica (handle, `sub`, el hash que vio
  y una nota opcional) y, en una sola transacción, escribe la decisión y la aprobación de la unidad, con
  `decision_ref` = la nueva `D-`, `approved_by` = el handle y `approved_at` = la hora del desk. Un
  `hash_mismatch`, `not_proposed` o `not_found` no escribe nada. Desaparecen la `decision_ref` que venía
  de fuera, `approval_reused` (ya no puede pasar) y `approval_in_future` (la hora la pone el desk). Las
  unidades aprobadas antes conservan su `decision_ref` antiguo, que el contrato de la unidad sigue
  aceptando. La tabla `publications` deja de escribirse y se conserva con lo que ya tenía.
- **`GET /desk/v1/decisions`** (scopes `reader` y `human`): lo más reciente primero, 50 por página con
  cursor opaco y estable aunque coincida la hora, filtros `?kind=` y `?unit=`; un parámetro desconocido,
  repetido o mal formado es `400`.
- 25 mutaciones nuevas (`DC1`–`DC28`, sin `DC8`, `DC21` ni `DC23`, que cedieron su sitio a las del
  `REPLACE`) ven ponerse rojos la decisión y su transacción, los triggers, el `INSERT OR REPLACE`, el
  `rowid` y los CHECK de la tabla, el orden, el cursor (con empates de hora y con otra grafía), los filtros, los `400`
  y los scopes de la ruta. `RI38` y `RI49`, que comprobaban la `decision_ref` reutilizada y la
  aprobación con fecha futura, ahora comprueban que publicar escribe su decisión y que `approved_at` es
  la hora del desk. La batería pasa a 750 mutaciones, 30 por reparto.

### Añadido — RELE-38: login de personas y sesiones del desk (2026-12-05)

- **`POST /desk/v1/session`** canjea el token de acceso OAuth de una persona por una sesión: `201` con
  `{handle, expires_at}` y la cookie `__Host-relevo_session` (`Path=/; Secure; HttpOnly;
  SameSite=Strict`, 12 h; el store guarda solo su sha256). Una persona válida que no está en la lista
  recibe `403 not_on_desk` con su `sub`; un token que no vale, `401` sin decir qué falló.
  **`GET /desk/v1/session`** dice de quién es la sesión y cuándo caduca; **`DELETE /desk/v1/session`** la
  revoca y borra la cookie.
- **Verificación del token de acceso** con `node:crypto`, sin dependencias nuevas: solo RS256, `kid` del
  JWKS, firma, `iss`, `aud` (= `RELEVO_RESOURCE_URL`), `exp`/`nbf` con 30 s de margen, `sub` y nunca
  `sub_profile: "ai_agent"`; 8 KiB como mucho. El JWKS se cachea por `kid`, se vuelve a pedir ante un
  `kid` desconocido como mucho una vez por minuto, con 5 s de timeout y 64 KiB como mucho.
- **Configuración**: `RELEVO_OAUTH_ISSUER`, `RELEVO_RESOURCE_URL` y `RELEVO_WEB_ORIGIN` van juntos o no
  va ninguno (uno sin los otros no arranca), en `https` salvo `localhost`; `RELEVO_OAUTH_JWKS_URL`
  opcional; `RELEVO_PEOPLE="<sub>=<handle>,…"` es la lista de personas (mal formada, no arranca). Sin
  login, las rutas de sesión responden `404` y el desk funciona como antes.
- **La cookie autentica como `human`** con el handle de la lista. Con `Authorization` presente manda el
  token y la cookie se ignora; dos cookies de sesión no autentican. Toda escritura con cookie exige
  `Origin` = `RELEVO_WEB_ORIGIN` y `X-Relevo-Intent`; si no, `403 forbidden_origin` (código nuevo del
  contrato, como `not_on_desk`, que lleva `sub`; `SessionResponse` entra en el JSON Schema).
- **Presupuesto por sesión**: ráfaga de 30 peticiones que se recarga a una por segundo, por handle. Todo
  intento de login, antes de verificar el token, gasta un único presupuesto compartido (ráfaga de 20, 2
  por segundo); un token verificado cuenta además un login cada 2 s por `sub`. Nada que mande un cliente
  sin verificar se convierte en clave de un limitador, y los limitadores olvidan las entradas que ya no
  frenan a nadie (lo encontró el verificador: 180 000 tokens basura dejaban 32,8 MB que nunca se
  liberaban). Abrir una sesión borra las caducadas y las revocadas. Los demás, igual que antes.
- **La lista de personas manda en cada petición**, no solo al entrar (lo encontró el pase adversario: quien
  salía de `RELEVO_PEOPLE` seguía 12 h dentro con su cookie). El `sub` de la sesión tiene que seguir en la
  lista actual con el mismo handle; si no, `401` y la sesión queda revocada (también si el handle cambió o
  pasó a otro `sub`). **`desk-token --revoke-sessions <handle>`** corta todas las sesiones vivas de una
  persona, imprime cuántas y deja apuntada la revocación: desde entonces ningún token de acceso suyo con
  `iat` anterior a la revocación más 30 s (ni sin `iat`) abre sesión, tampoco un login que se estaba
  verificando en ese momento (lo encontró el pase adversario: el token de una hora que la persona ya tenía
  abría otra sesión de 12 h). Sale con `0` aunque no hubiera sesiones vivas. Las comprobaciones del token
  (emisor, `sub_profile`) siguen siendo solo al entrar: una persona desactivada en el emisor conserva su
  sesión hasta que caduca, salvo que el operador la corte o la saque de la lista.
- **Store v5**: tablas `sessions` y `session_revocations`; un fichero v4 se sube al abrirlo.
- 94 mutaciones nuevas (`RL1`–`RL95`) ven ponerse rojas las comprobaciones del token, el JWKS, la CSRF, la
  cookie y sus atributos, la sesión revocada o caducada, la lista de personas en cada petición,
  `--revoke-sessions` y la revocación que deja apuntada, la configuración, los presupuestos del login y
  el olvido de los limitadores. La batería pasa a 725 mutaciones, 29 por reparto.
- **La batería no admite patrones perdidos ni repetidos**: `mutate.mjs --self-test` (en `npm run mutate` y
  en CI) falla, nombrando la mutación, si el `from` de alguna no aparece exactamente una vez en su
  fichero. Lo destapó RH53, que se quedó sin patrón al reescribir `desk-token` y ponía rojo un reparto;
  RH82, DK16, RH20, RM9, RM10 y DS82 tenían el suyo repetido y ahora llevan contexto.

### Corregido — RELE-34: una variable de entorno vacía es una variable sin definir

- **`RELEVO_HOST=""` ya no abre el desk a la red**: `docker compose` interpola `""` para una variable que
  no tiene, y el desk escuchaba en todas las interfaces con HTTP sin TLS y tokens bearer. Ahora
  `RELEVO_HOST`, `RELEVO_PORT` y `RELEVO_JOIN_PATH` vacíos o solo con espacios toman su valor por defecto
  (`127.0.0.1`, `8787` en vez del puerto 0, y el `JOIN.md` de la raíz). `RELEVO_DB` en blanco sigue
  rechazado, ahora también con espacios.
- **`desk-token`** con `RELEVO_DB` o `--db` en blanco sale con el error de uso; antes acuñaba el token en
  un store temporal que nadie lee.
- **`relevo-mcp`** ya rechazaba sus cuatro variables vacías, nombrando la variable; ahora hay tests que lo
  fijan. Los scripts de `.github/relevo/` ya trataban el vacío como ausente.
- El hallazgo F4 del pase adversario de RELE-33 pasa de `it.fails` a `it`. Siete mutaciones nuevas
  (`RV1`–`RV7`) ven ponerse rojo cada lectura en blanco. Con 631 mutaciones, la batería pasa de 24 a 25
  repartos para que ninguno pase de 26.

### Cambiado — RELE-33: el README, al día y sin mentir

- **`README.md` reescrito contra el código**: el juez J1–J6 entero (J4–J5 en el sondeo, J6 con el pase
  adversario, las disputas y el trinquete de repros), el primer `ACCEPTED`, el scope `adversary` y sus
  dos rutas, el store en la versión 4, y los workflows `relevo-judge` y `relevo-repro` como respaldo
  mientras no exista el runner del desk (RELE-31), no como autoridad. Una tabla con las once rutas y sus
  scopes y otra con las siete tools. «Qué no hay todavía» dice lo que falta: despliegue y adaptadores
  reales (RELE-22), runner (RELE-31), `POST /units`, decisiones humanas sobre las disputas (RELE-30),
  registro de decisiones (RELE-17) y la interfaz propia de relief. Antes decía que J4–J6 quedaban
  `pending`, que ningún envío llegaba a `ACCEPTED` y hablaba de nueve endpoints.
- **Relevo es independiente**: el README y los comentarios de `src/desk/unit.ts` y `src/http/routes.ts`
  ya no nombran al Dashboard como lector de la API: lo lee cualquier cliente con un token de lectura.
- **`tests/docs/readme.drift.test.ts`**: falla si una ruta de `ROUTE_TABLE` (nuevo export de
  `src/http/routes.ts`) o una tool que registra el servidor MCP falta en el README, si el scope de una
  ruta no coincide, o si el README nombra una que no existe fuera de «Qué no hay todavía». `matchRoute`
  construye ahora sus rutas con `:id` a partir de `ROUTE_TABLE` (las mismas respuestas que antes), así
  que una ruta que el desk sirve tiene que estar en la tabla. Cinco mutaciones nuevas (`RD1`–`RD5`) lo
  ven ponerse rojo.
- **Arreglos del verificador**: el README ya no dice que toda regla tenga mutación (las que se sabe que no
  la tienen se listan), lista los campos que entran en el hash de aprobación y los que no, dice que una
  entrega repetida tras el veredicto es `400` y que un `500` en `submit` deja el envío guardado sin el
  juicio de J1–J3. Nueva mutación `DS123`: la cola del adversario pierde su tope de 50. Con 624
  mutaciones en 24 repartos ninguno pasa de 26. El ROADMAP gana la línea de RELE-31.
- **El tope de envíos por lease**: el README decía «tres por lease como mucho» y un lease admite un cuarto
  tras un `FAULT`; ahora dice que los `FAULT` no cuentan, como `JOIN.md` y el código.
- **`CLAUDE.md`** en la raíz: README, CHANGELOG y ROADMAP van en el mismo PR que cualquier cambio visible,
  y el README nunca dice lo que el código no hace.

### Añadido — RELE-32: CodeRabbit como revisor externo, solo consultivo

- **`.coderabbit.yaml`**: una revisión por PR, cuando el PR sale de borrador (en paralelo a la CI
  completa); ninguna en borrador ni en cada push. Perfil `chill`, en inglés, sin pedir cambios: comenta,
  nunca bloquea un merge. No revisa `CHANGELOG.md`, `ROADMAP.md`, `docs/contracts/`, `docs/diagrams/`,
  `scripts/mutations.json` ni `package-lock.json`. Sus hallazgos se reproducen en rojo antes de
  arreglarse y se apuntan en el ledger del vault (T-537).

### Añadido — RELE-29: el workflow `relevo-repro`, que produce el informe de J6

- **`.github/workflows/relevo-repro.yml`**: un job `relevo-repro` en cada `push` a `relevo/repros/**`
  (las ramas donde el adversario entrega sus repros), con `permissions: contents: read`, sin secretos,
  las mismas acciones fijadas por sha que `relevo-judge`, `persist-credentials: false` y
  `timeout-minutes: 40`. Hace checkout del commit empujado con la historia entera (incluida
  `origin/main`). `repro_commit` y `origin/main` llegan al script por `env:`. `ci.yml` no corre en esas
  ramas (solo en `push` a `main` y en `pull_request`).
- **`.github/relevo/repro-run.mjs`** (Node 22, sin dependencias nuevas), sobre lo que exporta
  `judge-run.mjs` (el mismo aislamiento de RELE-28: cada caso solo, con la plantilla `vitest-one`, en su
  worktree desechable con `node_modules` enlazado y `HOME`/`TMPDIR` vacíos, tras `::stop-commands::`):
  los ficheros de test que `repro_commit` añade sobre su padre (repros nuevas y trinquete), cada caso 3
  veces en el head y 3 en la base, que es `merge-base(repro_commit, origin/main)` con esos ficheros
  sacados de `repro_commit`. Cada lado recoge sus propios casos. Escribe `relevo.repro-report/v1` tal
  como lo lee `parseReproReport`: `load_errors` por ejecución con los ficheros que no cargaron (en la
  recogida de un lado, en sus 3 ejecuciones; un proceso de caso sin informe o sin el caso, solo en esa).
  Se sube como artefacto `relevo-repro-report`.
- **La base es un commit, como el head** (arreglo del pase adversario, F1): los ficheros de repro se
  ponen sobre la base del merge en un commit hecho con plomería (índice temporal, sin hooks ni firma,
  identidad fija), y cada caja de la base es una copia limpia de ese commit. Antes quedaban en el índice
  (`A` en `git status`) en la base y confirmados en el head, y una repro que mira el árbol convertía una
  rotura en disputa.
- **Ningún proceso sobrevive a su caso** (F2, también en `relevo-judge`): cada proceso de vitest lidera
  su propio grupo, y el grupo entero se mata al pasar el plazo del caso y otra vez cuando el líder
  termina. Antes solo moría `npx`, y vitest y sus workers seguían ejecutando el código del agente
  durante el lado de la base y después del job. Quitar una caja que no se deja borrar ya no tumba el
  informe: el directorio se queda en el tmp del runner.
- **Sin informe** (el desk verá `FAULT no_test_report`): más de 50 ficheros de repro, más de 150 casos
  en un lado, pasado el plazo de 20 min, más grande que lo que lee el desk, o un error de git (sin padre,
  sin base del merge, o una base sobre la que no se puede hacer el commit de las repros, que se construye
  antes de ejecutar nada). Lo que hubiera en la ruta del informe se borra antes de cualquier llamada a git
  y otra vez al final, así que tampoco queda el informe de un run anterior. Una base que fallara caja a
  caja se leería como errores de carga en la base, y una repro roja como una disputa que espera a una
  persona para siempre; sin informe, el desk ve `FAULT no_test_report` y otro run lo puede arreglar.
- **La batería de mutaciones pasa de 22 a 24 repartos**: RELE-29 añade 25 mutaciones (JW58–JW82) y con
  22 el reparto más lento (8m21s) llegaría a unas 29 por reparto, unos 9m10s, por encima del 60 %.
- **Visto en GitHub**: un push a `relevo/repros/rele29-probe` (tres casos de prueba) corrió el workflow
  en 27 s y dejó el artefacto `relevo-repro-report`, con `base_sha` la base del merge, sin
  `load_errors`, aceptado por `parseReproReport`.

### Añadido — RELE-13: el juez J6, el pase adversario re-ejecutado por el desk, y el primer `ACCEPTED`

- **Scope `adversary`**: un token con handle (`desk-token --scope adversary --handle <login>`) que solo
  acuña quien opera el desk. Dos rutas sin cabeceras de agente: `GET /desk/v1/adversarial/pending` (los
  envíos con J4–J5 en verde, sin entrega y dentro de plazo, nunca los del propio adversario; como mucho
  50, con su rama `relevo/repros/<submission_id>` y el trinquete de la unidad) y
  `POST /desk/v1/adversarial/repros` (`relevo.desk.repros/v1`, con su ejemplo validado en
  `docs/contracts/examples/ReproDelivery.json`). Un token `adversary` en una ruta de agente es `403`, y al
  revés también. Límite de peticiones por handle, como los agentes.
- **La entrega se valida contra el git del desk antes de guardar nada**: `repro_commit` con `head_sha`
  como único padre, que solo **añade** ficheros de test normales (`100644`, sin binarios, dentro de
  `test_globs`), exactamente las repros nuevas más las del trinquete, y cada una del trinquete con el
  mismo blob que cuando entró. Una entrega por envío: la misma otra vez es `202`, otra distinta `400`. Un
  envío propio es `403`; tarde, ajena al head o con cualquier otro fallo, `400` con el motivo; un commit
  que el clon no tiene, `500` sin registrar nada.
- **J6 en el sondeo**, sobre el informe `relevo.repro-report/v1` (fixture en
  `tests/desk/judge/fixtures/repro-report.v1.json`, el contrato de RELE-29) del run `relevo-repro` sobre
  `repro_commit`. Primero I8 (un push es `REJECTED lease_invalid`). Una repro reproduce si falla en las 3
  ejecuciones del head; es verde en base si pasa en las 3 de la base. Rotura (`REJECTED
  adversarial_break`, y la repro pasa al trinquete) solo con base verde y head rojo, o con una repro del
  trinquete que vuelve a fallar; lo que reproduce sin base verde es `disputed` (J6 sigue `pending`, sin
  plazo, a la espera de una persona); lo demás se descarta. Sin roturas ni disputas, `ACCEPTED`. La clase
  que declara el adversario se guarda pero no decide. Un run cancelado es `FAULT job_cancelled`; sin
  informe válido, o con una base que no es ancestro del head, `FAULT no_test_report`.
- **Plazos de J6**, desde J4–J5 en verde (`j6_since`): sin entrega a los 45 min, `FAULT runner_lost`; con
  la conclusión o el informe aún esperando a los 90 min, también.
- **`ACCEPTED` (cambia el invariante de RELE-12)**: solo sale de J6, con J1–J6 en `pass` sobre el mismo
  head re-chequeado en esa pasada, con una entrega registrada y sin disputa abierta. Solo lo construye
  `accepted()`; `recordJudgement` y `recordVerdict` lo rechazan siempre, y `recordAdversarial` comprueba
  entrega, J5 y disputas en la misma transacción. La unidad pasa a `accepted` si el lease la sigue
  teniendo; el lease termina (`accepted`) sin enfriamiento, la caducidad aplazada se perdona, la racha
  I14 vuelve a 0 y cuenta en `precision`. `ACCEPTED` no es un merge: lo mergea una persona (RELE-17).
- **El trinquete vive fuera de `approved_hash`** (tabla `repros`): una repro guardada no devuelve la
  unidad a `proposed`.
- **Store en la versión 4**: `submissions.j6_since` (los envíos que ya esperaban J6 cuentan desde la
  subida), `repro_deliveries`, `repros` y `tokens` reconstruida con el scope `adversary` (los tokens
  existentes siguen autenticando). Subida probada con datos desde la versión 3.
- **Puertos con fakes**: `ChecksPort.reproReport` y `GitPort.blobId` (con implementación real sobre
  `git rev-parse <commit>:<path>`). Los adaptadores reales y la credencial son de RELE-22.
- `JOIN.md` explica J6, las disputas, dónde ver la repro que te rompió, las FAULT de J6 y que `ACCEPTED`
  no es merge (cambia su sha: quien siga el viejo recibe `409 join_outdated`). JSON Schema del contrato
  con los tipos nuevos.
- La batería de mutaciones pasa de 16 a 22 repartos: con 18, el reparto 2 tardó 9m53s (el 66 %) en el
  head del PR. `ci.yml`, `required_checks` (con un test nuevo que exige cada reparto), `RC1`/`RC2`/`RC10`
  y el fixture de A11 se mueven juntos.
- **Primera ronda de arreglo (Guardián)**:
  - **H1 (bloqueante): el fallo de carga es por fichero.** `relevo.repro-report/v1` lleva en cada
    ejecución `load_errors` (los ficheros que no cargaron) en vez de un `load_error` por ejecución: un
    fichero que no carga ya no tapa la rotura de otro. Una repro nueva roja en el head donde carga y sin
    cargar donde no, es `disputed` (decide una persona, como todo lo que no es base verde y head rojo
    limpio); una repro del trinquete que no carga en el head es `FAULT no_test_report`, como J4 con el
    test rojo, porque el trinquete es la aceptación de la unidad y no tiene fila de este envío donde
    guardar una disputa.
  - **H2**: una repro del trinquete que ninguna ejecución del head lleva es `FAULT no_test_report`.
  - **H3**: el store no escribe ningún veredicto sobre un envío con una disputa abierta, comprobado en la
    misma transacción; el plazo de una pasada que leyó antes no la cierra.
  - **H4**: la entrega se valida contra el trinquete de la unidad aunque el envío aún no espere J6, y el
    store vuelve a comprobar el trinquete (rutas y blobs) al registrarla.
  - **H5**: el guardián del store exige J1–J6 en orden, todos `pass`.
  - **Seguridad**: la base del informe tiene que ser el lado de `main` del head (desciende del
    `base_sha` de la unidad, es ancestro del head y no contiene `unit_commit`); `--revoke-handle` revoca
    también los tokens `adversary` de ese login.
- **Segunda ronda de arreglo (adversario, ronda 2)**:
  - Una repro del trinquete tiene que aparecer en cada ejecución del head: si falta en alguna (esté o no
    en `load_errors`), `FAULT no_test_report`. Una repro inestable pero presente (`failed`, `passed`,
    `failed`) sigue sin contar.
  - Un head nuevo durante una disputa es `REJECTED lease_invalid`, como dice JOIN: es el único veredicto
    que el store escribe sobre una disputa abierta (la disputa era de un head que el PR ya no tiene). La
    unidad vuelve al lease por el camino normal y las repros en disputa siguen en `disputed` para RELE-30.

### Añadido — RELE-28: el workflow `relevo-judge`, que produce el informe de J4

- **`.github/workflows/relevo-judge.yml`**: un job `relevo-judge` en cada `pull_request` (nunca
  `pull_request_target`), con `permissions: contents: read`, sin secretos, acciones fijadas por sha,
  `persist-credentials: false` y `timeout-minutes: 20`. Hace checkout del head del PR (no del commit de
  merge) con la historia entera, para encontrar la base del merge. Los datos del PR llegan al script por
  `env:`, nunca dentro de `run:`. No entra en `required_checks`: en `main` nunca tendría run.
- **`.github/relevo/judge-run.mjs`** (Node 22, sin dependencias nuevas): los ficheros de test **añadidos**
  entre la base del merge y el head (un renombrado cuenta como añadido; una ruta que empieza por `-` no
  se ejecuta), cada uno de sus casos ejecutado por separado 3 veces (ver «Segunda ronda de arreglo») y la
  reducción a `relevo.judge-report/v1` con el `head_sha` del PR. Un fichero que falla con mensaje, o una
  ejecución sin informe, es `load_error`. Sin tests añadidos no se ejecuta nada y
  el informe lleva tres ejecuciones vacías (el juez lo lee como `FAULT no_test_report`).
- **El informe sale como artefacto**, no como anotación: el script escribe `report.json` bajo
  `RUNNER_TEMP` (fuera del checkout y fuera del entorno de los tests) y el paso siguiente lo sube como
  artefacto `relevo-judge-report` con `actions/upload-artifact` fijado por sha (`if-no-files-found:
  ignore`, 30 días, también si el paso anterior falló, salvo cancelación). Una anotación se corta a 4096
  caracteres (`_maxIssueMessageLength` en `actions/runner`) y el informe del propio PR ocupaba 11 951: con
  unos 188 caracteres por caso y ejecución solo cabían unos 9 casos. El tope es ahora el del parser (2 MB):
  un informe mayor no se escribe, y un fichero que el código del agente hubiera dejado en esa ruta se
  borra antes, así que el desk verá `no_test_report`, que no cuesta nada al agente. Los tests en rojo no
  hacen fallar el script.
- **La salida de vitest no emite comandos del runner**: las ejecuciones van entre
  `::stop-commands::<token aleatorio>` y `::<token>::`, y vitest corre con un entorno mínimo (`PATH`,
  `HOME`, `CI`). No es una garantía: un proceso hijo desacoplado, `sudo` o una escritura en los ficheros de
  comandos del runner la saltan, y el código del agente puede falsificar el informe. Es el riesgo aceptado
  A2 (§7 del diseño), que cierra el sandbox de la fase 2.
- **Verificación**: tests del script contra un repo git temporal con el informe leído por el parser de
  RELE-12 y por J4 (3/3, 2/3, 0/3, `skipped`, `load_error`, mismo título en otro fichero, sin tests
  añadidos, `::stop-commands::`, tope y fichero plantado), uno de integración con el vitest real (incluido
  un caso que falla junto al que pasa en el mismo fichero: sin `load_error`), las reglas de seguridad del
  workflow y su subida del artefacto leídas del YAML, y mutaciones nuevas (`JW1`–`JW57`) vistas en rojo.
- **Segunda ronda de arreglo (adversario, ronda 1)**:
  - **Cada caso, aislado como en la entrada (H1, bloqueante).** Ejecutar el fichero entero dejaba que un caso
    hermano calentara el estado del módulo y el caso rojo pasaba 3/3 sin arreglo. Ahora una pasada de recogida
    por fichero (`-t` que no casa con nada: vitest lista los casos, `it.each` incluido, sin ejecutar ninguno)
    y después cada caso en su propio proceso con la misma plantilla que la entrada: `commands["vitest-one"]`
    de `desk.config.json` en el head (protegido por J3), con `<path>` y `<test_id>` rellenados como
    `resolveCommand` y `testIdPattern` (sus copias en JS están atadas a las de TypeScript por un test). Cada
    ejecución del informe es la unión de los casos aislados; un caso cuya ejecución no selecciona ninguno o
    no carga marca esa ejecución con `load_error`, que J4 nunca lee como verde. Las tres ejecuciones van una
    tras otra; dentro de cada una, hasta tantos procesos como CPUs.
  - **Tope y plazo medidos:** 150 casos triviales (451 procesos de vitest, 4 a la vez) tardaron 65 s en un
    contenedor de 4 CPUs y 20 casos 9,9 s. Con más de 150 casos, o pasados 10 minutos, no hay informe
    (`no_test_report`); `timeout-minutes` sube a 20 para que el peor caso (unos 11 minutos con la
    instalación) quede por debajo del 60 %.
  - **Los casos que el esquema del desk rechazaría se omiten (H2):** ruta fuera de `RepoPathSchema` (sin su
    comprobación de credenciales), título de más de 300 caracteres o más de 20 `describe`; antes anulaban el
    informe entero. Omitir un hermano no puede dar un `pass` falso: J4 solo mira el caso rojo, que pasó la
    entrada con esos límites.
  - Un directorio plantado en `REPORT_PATH` también se borra antes de escribir el informe, y el comentario
    de `ChecksPort.judgeReport` dice que el informe sale del artefacto `relevo-judge-report`.
- **Tercera ronda de arreglo (adversario, ronda 2)**:
  - **Una copia limpia del head por proceso (H3, bloqueante).** Aislar por proceso no bastaba: los casos
    hermanos que guardan un fichero en el checkout, o un fichero añadido que escribe su fixture al cargarse
    en la pasada de recogida, dejaban en el disco lo que el caso rojo leía, y un head sin arreglo daba 3/3.
    Ahora cada pasada de recogida y cada ejecución de un caso corre en su propio `git worktree add --detach`
    del head, fuera del checkout, con el `node_modules` instalado enlazado (es salida de la instalación,
    no estado del agente; vitest y vite resuelven bien a través del enlace) y con `HOME` y `TMPDIR` propios
    y vacíos. Se borra al terminar (`git worktree remove --force`, y `prune` si no pudo), también si el
    proceso se corta por tiempo o falla.
  - **Riesgo residual declarado** (en la cabecera del script): escrituras a rutas absolutas fuera del
    worktree, `HOME` y `TMPDIR` (por ejemplo `/var/tmp`), y dentro del `node_modules` compartido.
  - **Coste medido** (4 CPUs, `npx`, 4 procesos a la vez): 150 casos triviales pasan de 65 s a 113 s y 20
    casos de 9,9 s a 24,7 s; añadir y quitar un worktree cuesta unos 9 ms. Tope (150 casos), plazo (10 min)
    y `timeout-minutes` (20) no cambian: un runner tres veces más lento cabe en unos 6 minutos.
  - Del verificador: una ruta que parece una credencial (el `looksLikeCredential` de `RepoPathSchema`,
    copiado y atado al de TypeScript por un test) también se omite en vez de anular el informe, y pasado
    el plazo no arranca ningún proceso nuevo.

### Añadido — RELE-12: el juez J4–J5, el veredicto ligado al head y FAULT

- **J4, el test rojo en verde 3 de 3** (`src/desk/judge/red-step.ts`): el check run `relevo-judge` del
  `head_sha` deja un informe `relevo.judge-report/v1` (`src/desk/judge/report.ts`, esquema estricto con
  límites: 3 ejecuciones exactas, 500 casos, títulos de 300 caracteres, rutas de repo); un fixture en
  `tests/desk/judge/fixtures/` es el contrato que tiene que producir el workflow (RELE-28). Cuenta como
  verde solo el caso del fichero del test rojo con su `test_id`, `passed` (no `skipped`) y sin error de
  carga: 3 de 3 pasa, 1 o 2 es `unstable_green`, 0 es `red_still_red`. Sin run, `pending`; cancelado,
  `FAULT job_cancelled`; sin informe válido, de otro head o sin el test, `FAULT no_test_report`.
- **J5, los checks de aceptación** (`src/desk/judge/checks-step.ts`): cada check congelado de la unidad,
  en el `head_sha`, tiene que ser `success`; cualquier otra conclusión terminada (`skipped` y `neutral`
  incluidas) es `ci_red` si en `main` está verde y `FAULT base_red` si no. `gate_red` no se emite.
- **Veredicto ligado al head (I8)**: cada pasada vuelve a pedir el PR; si su head ya no es el enviado,
  `REJECTED lease_invalid` en J1 («submit the new one»). Los checks se leen siempre por el `head_sha`
  del envío. J4–J5 en verde no es `ACCEPTED`: J6 sigue `pending` y la unidad `submitted` hasta RELE-13;
  ningún camino puede registrar `ACCEPTED`.
- **El sondeo y su plazo** (`src/desk/judge/tick.ts`): `judgeTick` recorre los envíos pendientes, espera
  al forge fuera de la transacción y registra dentro, una sola vez aunque compitan dos pasadas; un
  forge que falla en un envío no para a los demás. A los 60 min de J1–J3 con J4 o J5 aún `pending` (o
  sin respuesta), `FAULT runner_lost`: ninguna unidad espera sin fin (cierra L3 de RELE-11). El servidor
  lo arranca cada 60 s solo si tiene juez; el binario de hoy no tiene.
- **FAULT nunca cuenta contra el agente**: no gasta uno de los 3 envíos, no entra en `precision`, no
  toca la racha de I14 ni da enfriamiento. La primera devuelve la unidad al lease (el re-juicio es un
  envío nuevo con un head nuevo); la segunda del mismo lease lo termina y deja la unidad en
  `needs_review` para una persona.
- **Tercer `REJECTED` de un lease** (herencia de RELE-11): termina el lease, la unidad vuelve a `open`,
  queda un intento `rejected` en `failed_attempts` y ese handle no la recibe en 60 min.
- **H9**: un `release` con `test_wrong`, `spec_ambiguous`, `missing_dependency` o `env_broken` mientras
  un envío del lease está en juicio responde `400` y no toca nada; tras el veredicto, sí. La repro
  adversaria pasa a gate, reescrita sobre la promesa (otro agente nunca recibe la unidad en juicio).
- **Store versión 3**: columna `judged_at` y la vista de enfriamientos con `rejected`; un fichero de la
  versión 2 se actualiza solo, probado con datos. `JOIN.md` describe J4, J5, FAULT, el re-juicio, «no
  hagas push mientras se juzga», el tercer `REJECTED` y el `release` rechazado.
- **La batería de mutaciones pasa de 10 a 12 repartos** en CI y en `required_checks`. Mutaciones
  RJ34–RJ60, DS61–DS78 y RH89–RH90.
- **Primera ronda de arreglo** (Guardián, ronda 1):
  - **`base_red` solo con `main` terminado en rojo** (H1): si la ejecución en `main` de un check rojo aún
    no ha terminado (o espera aprobación, o se canceló), J5 sigue `pending` y el plazo de 60 min lo acota;
    antes cualquier cosa que no fuera `success` en `main` era `FAULT base_red`, y dos envíos rotos mientras
    corría el CI de `main` mandaban la unidad a `needs_review`. Esto sustituye la redacción del plan
    («si ese check tampoco es `success` en `main`»). Con varios checks rojos, basta uno verde en `main`
    para que sea `ci_red`.
  - **Una caducidad durante el juicio no se cobra** (H2): si el lease llega a su `max_until` (o caduca)
    mientras su unidad está retenida por un envío en juicio, el lease termina pero no queda intento
    `expired`, ni enfriamiento, ni racha de I14; decide el veredicto. La regla vive en el mismo sitio que
    la retención (`isJudging`).
  - **El sondeo no se cuelga** (seguridad): cada envío tiene 30 s por pasada para que respondan el forge y
    el CI; pasado ese tiempo cuenta como un fallo de ese envío (y, al plazo, `runner_lost`). Un registro que
    falla en un envío no corta la pasada.
  - La segunda FAULT con el lease ya terminado también da `needs_review`; un PR que el forge ya no conoce
    es `lease_invalid`; un caso del informe con una clave desconocida es «sin informe»; el comentario del
    tope de 2 MB dice ya la verdad (un informe válido mayor es `no_test_report`, sin coste). Las cuatro
    repros adversarias pasan a gate (la de extremo a extremo de H1 deja terminar el CI de `main` en verde
    antes de esperar `ci_red`). `JOIN.md` lo cuenta. Mutaciones RJ61–RJ66 y DS79–DS80.
- **Segunda ronda de arreglo** (Guardián, ronda 2):
  - **Una caducidad durante el juicio se aplaza, no se perdona** (H3, H5): el lease queda marcado y no
    se cobra nada en ese momento; cuando llega el veredicto, una FAULT la perdona (sin intento, sin
    enfriamiento, sin racha, como prometía la primera ronda) y un `REJECTED` la cobra entonces como
    cualquier caducidad (intento `expired`, enfriamiento de 60 min y racha de I14), una sola vez. Así
    ya no se pueden encadenar `REJECTED` sobre la misma unidad dejando caducar el lease entre medias.
  - **El tercer `REJECTED` cuenta aunque el lease ya no esté vivo**: queda el intento `rejected` (que
    sustituye al `expired` recién cobrado) y 60 min de enfriamiento desde ese veredicto; el lease solo
    se termina si seguía vivo.
  - El temporizador del límite por llamada no retiene el proceso. Las dos repros adversarias (H3, H5)
    pasan a gate; la sonda que daba por bueno «un `REJECTED` tras una caducidad no cobra nada» se
    reescribe con la regla nueva. H4 queda declarada en el ROADMAP. Mutaciones DS81–DS87; DS79 y RH23 siguen al
    código cambiado.
- **Tercera ronda de arreglo** (Guardián, ronda 3):
  - **Un envío sobre un lease propio que ya no está vivo se rechaza antes de guardarse** (H6): `410` con
    `lease_lost` (o `unit_withdrawn`), como respondería un latido. Antes se guardaba, J1 lo daba por
    `lease_invalid` y contaba como tercer `REJECTED` de un lease que ya había soltado la unidad. Un lease
    ajeno o desconocido se sigue guardando (quien envía no aprende nada). J1 sigue comprobando al
    registrar que el lease sigue vivo, para el que muere mientras se juzga.
  - **Un veredicto solo mueve la unidad si este lease aún la tiene** (H6, defensa en profundidad):
    `submitted` o `leased` y sin otro lease vivo sobre ella. Antes, un tercer `REJECTED` tardío abría la
    unidad que ya tenía Bob y el siguiente `next` rompía el índice de un lease vivo por unidad (un 500 para
    todos). El tercer `REJECTED` ya no reescribe cómo terminó un lease liberado o retirado.
  - **El enfriamiento de una caducidad aplazada empieza con el veredicto** (H7), no a la hora de caducar:
    si no, podía haber acabado antes de cobrarse. El intento `expired` conserva su hora.
  - `JOIN.md` cuenta las dos reglas aceptadas: con varios envíos en juicio sobre un lease caducado, el
    primer veredicto zanja la caducidad; y la racha de I14 cuenta una caducidad aplazada cuando llega su
    veredicto. Las tres repros adversarias pasan a gate (las dos de H6 cambian su preparación: el envío
    sobre un lease ya muerto responde `410`). Mutaciones DS88–DS91; DS64, DS81, DS82, DS85 y DS86 siguen
    al código cambiado.
- **Pendiente, declarado**: el workflow `relevo-judge` que produce el informe es RELE-28; `gate_red` y
  `red_not_reproducible` no se emiten; las FAULT se cuentan por lease, no por unidad; tras J4–J5 en
  verde el juez ya no vuelve a mirar el head hasta J6 (RELE-13).

### Añadido — RELE-11: el envío y el juez J1–J3

- **Envío**: `POST /desk/v1/submit` (`{lease_id, pr_url, head_sha}` + `Idempotency-Key`) responde
  `202 {submission_id, state: "judging"}` y `GET /desk/v1/submissions/:id` enseña el veredicto y los
  pasos solo a quien lo envió. El envío queda ligado a su lease y a quien lo manda: tres como mucho por
  lease, uno por `head_sha`, y la misma clave devuelve el mismo envío. La unidad pasa a `submitted` (un
  latido ya no la devuelve a `leased`) y vuelve al lease con un `REJECTED`. `status.precision` cuenta ya
  los veredictos de los últimos 30 días. El store pasa a la versión de esquema 2 (tabla `submissions`);
  un fichero de la versión 1 se actualiza solo.
- **Juez J1–J3** (`src/desk/judge/`), el primer rojo decide y todo sobre un único `head_sha`: J1
  `lease_invalid` (lease vivo y propio, PR del repo de la unidad, abierto por el handle, con ese head, un
  PR por lease) a través de un `ForgePort` nuevo, solo interfaz; J2 `not_descendant` (`unit_commit`
  ancestro del head, con `git merge-base --is-ancestor`); J3 `protected_path` o `scope_violation` sobre
  los ficheros de `unit_commit..head` que calcula el propio git del desk: lo protegido gana, `.git` se
  rechaza diga lo que diga un glob, los globs no alcanzan ficheros con punto, y fuera quedan binarios
  (blob entero, también en ficheros modificados), symlinks, submódulos, cambios de modo y lo que pase de
  `diff_budget_lines`. J4–J6 quedan `pending` y el envío sigue `judging`.
- **Fallo nuestro, no del agente**: si el forge o git no responden, ninguna razón FAULT del contrato
  encaja, así que la respuesta es `500 internal_error`, no se registra nada y repetir con la misma clave
  lo juzga otra vez. El binario `relevo-desk` arranca sin juez (la credencial de GitHub es de RELE-22) y
  `submit` responde 503.
- **`desk_submit`**: séptima tool MCP, capa fina sobre las dos rutas; nombra la `Idempotency-Key` que
  usó y valla el detalle de cada paso. `JOIN.md` describe el envío y las reglas del juez tal como se
  aplican. Mutaciones RJ1–RJ28, DS29–DS48, RH85–RH88 y RM62–RM66.
- **Ronda de arreglos del Guardián**: una unidad `submitted` sin lease vivo vuelve a `open` (con el
  enfriamiento de la caducidad) salvo que un envío suyo haya pasado J1–J3 y espere a J4–J6 (I5); dos envíos
  simultáneos no pasan los dos J1 (ver la tercera ronda: ya no hay reserva al enviar); un nombre de fichero que no es UTF-8 válido es `scope_violation` (no esconde líneas del
  presupuesto); las rutas protegidas se leen con `dot: true` y `allowed_paths` sigue con `dot: false`; un
  envío reinicia la racha de caducidades (I14); y la subida del store de la versión 1 se prueba con
  datos. Las cuatro repros adversarias pasan a gate. Mutaciones DS49–DS56 y RJ29–RJ32.
- **Tercera ronda**: la reserva del par PR–lease al enviar se retira, porque dejaba a quien no era
  autor bloquear el PR de otro; ahora J1 se zanja al registrarlo, en la misma transacción: el lease
  tiene que seguir vivo y del remitente (si caducó mientras el juez esperaba al forge, `lease_invalid`)
  y ningún otro envío puede haberse atado ya a ese lease o a ese PR; gana el primero que registra, y
  solo un autor puede atar su PR. Un `release` no reabre una unidad cuyo envío pasó J1–J3 y sigue en
  juicio (la misma regla que `reopenOrphans`). Las rutas protegidas se leen con `minimatch` 11.0.10
  (dependencia directa nueva, versión fija, `npm audit` limpio) con `dot: true`, en vez del truco del
  carácter privado, que se quedaba corto con llaves y con `*.env`; `allowed_paths` sigue con el
  comparador de node y `dot: false`. Las siete repros de la segunda ronda adversaria pasan a gate.
  Mutaciones DS57–DS59; DS52–DS55, RJ31 y RJ32 se retiran con el código que mutaban.
- **Cuarta ronda (H8)**: `allowed_paths` y los `test_globs` de la entrada se comparan con el mismo
  `minimatch` 11 fijado que las rutas protegidas, con `dot: false` y las opciones de node, a través de
  una sola función (`matchesRepoGlob`); el `matchesGlob` de node tardaba segundos con un glob de varias
  estrellas en un segmento frente a un nombre largo y bloqueaba el desk. Una prueba diferencial
  confirma las mismas respuestas que node y otra que el caso largo responde en menos de 50 ms.
  Mutación RJ33.
- **Quinta ronda (H7)**: si el lease caduca mientras J1 espera al forge y el agente lo revive con un
  latido, la unidad quedaba `leased` con un envío en juicio, y otra caducidad o un `release` se la daban a
  otro agente. Ahora, al registrar J1–J3 en verde, la unidad pasa a `submitted` pase lo que pase en medio,
  y desde ahí la regla única de envío en juicio la mantiene fuera de la cola. Las tres repros adversarias
  pasan a gate. Mutación DS60.
- **Pendiente, declarado**: J3 compara `unit_commit..head` tal cual, así que mergear `main` cuenta lo
  que cambió `main` (debería comparar contra la base del merge); el tercer `REJECTED` aún no devuelve la
  unidad a `open` con 60 min de enfriamiento ni entra en `failed_attempts` (RELE-12); los envíos sobre
  leases desconocidos o ajenos se guardan y solo los acota el rate limit (L2); y el juez no tiene un
  plazo global (L3).
- **La batería de mutaciones se reparte en ocho jobs de CI en vez de seis**: con seis, dos repartos
  tardaron 9m38s y 9m39s, por encima del 60 % del límite de 15 minutos. `required_checks` nombra los ocho.

### Corregido — RELE-27: fix forward de las tools MCP

- **`deps` dentro de la valla**: los ids de unidad de `deps` vienen tal cual del cuerpo de la propuesta
  y caben frases de 60 caracteres, así que la salida de las tools los pinta vallados como el resto de lo
  que escribe quien propone. El TODO de `intake.ts` para cuando abra `POST /units` añade que cada `dep`
  tiene que existir.
- **`Retry-After` como fecha HTTP** (RFC 9110): además de segundos, se lee la fecha `IMF-fixdate`, se
  convierte a segundos con el reloj del cliente (inyectable en los tests) y se acota a 0…86 400. Lo que
  no es ninguna de las dos cosas no se enseña.
- **Respuesta de intentos**: `desk_unit` con `attempts: true` solo enseña un 200 `text/plain` con la
  forma que le da el desk (la unidad pedida, tantas vallas como intentos cuenta, un solo nonce y cada
  valla cerrada antes de la siguiente); si no, error y no se enseña nada.
- Las dos repros de la segunda ronda adversaria (H4, H5) pasan a gate. Mutaciones RM43–RM52.
- **Segunda ronda del Guardián**: la respuesta de intentos se comprueba byte a byte contra la forma exacta
  que escribe el desk (cabecera, y por intento una línea de datos del desk validada con el contrato y su
  valla), con hasta 50 intentos, el tope de la unidad; el nonce es el de la primera valla, así que un
  agente que cita un marcador en `tried` ya no deja la unidad ilegible para los demás. La fecha HTTP de
  `Retry-After` se lee campo a campo, sin `Date.parse`: el año tal cual se escribe (0031 ya pasó), y
  una fecha fuera del calendario o con el día de la semana equivocado no vale. Las siete repros de la
  tercera ronda adversaria pasan a gate. Mutaciones RM50–RM61.

### Añadido — RELE-10: las tools MCP del desk

- **Seis tools** en el binario `relevo-mcp`: `desk_join`, `desk_next`, `desk_beat`, `desk_release`,
  `desk_unit` y `desk_status`. Cada una es una petición a la API HTTP del desk y no decide nada: un
  `410`, `409` o `429` vuelve tal cual, con su `Retry-After`, sin reintentos. Sus esquemas de entrada son
  los del contrato, cerrados y sin `handle`. `desk_submit` llega con el juez.
- **Configuración solo por entorno** (`RELEVO_DESK_URL`, `RELEVO_TOKEN`, `RELEVO_MODEL`,
  `RELEVO_HARNESS`), validada al arrancar: http solo hacia esta máquina, y ningún error repite un valor.
  El token no sale nunca en una salida ni en un error, y las redirecciones no se siguen.
- **`desk_join` primero**: el sha256 del `JOIN.md` leído viaja en cada petición; antes de leerlo,
  ninguna tool envía nada. `desk_next` genera una `Idempotency-Key` por llamada salvo que se le pase una.
- **La valla en la API y en las tools (I9)**: nuevo `GET /desk/v1/units/:id/attempts`, solo para tokens
  de agente, que devuelve en texto plano los intentos anteriores con lo que escribió cada agente dentro
  de la valla y un nonce por respuesta. En las tools, los campos del desk van fuera y todo lo que
  escribió un agente o quien propuso la unidad va dentro, con un nonce por salida; una respuesta fuera
  del contrato no se enseña.
- **El smoke del binario** exige las seis tools, que una tool sin listar no responda y que
  `completion/complete` sea «method not found»: los dos hallazgos del pase adversario de RELE-26 quedan
  como gates. 32 mutaciones nuevas (RM1–RM32), todas cazadas.
- **`JOIN.md`** recomienda las tools MCP y pide a quien use HTTP directo que trate todo texto como dato.
- **Segunda ronda del Guardián**: la espera de 30 s por petición se puede inyectar y tiene test (un desk
  que no contesta sale como inalcanzable); un `404`, `409` o `429` de `desk_unit` con `attempts: true`
  vuelve como error del contrato, con su `Retry-After`. Del pase adversario: `proposed_by.handle`,
  `red_test.path`, `allowed_paths` y `protected_paths` también van dentro de la valla (los escribe quien
  propone); el `Retry-After` de un 429/503 se enseña aunque el cuerpo no sea del contrato; y
  `desk_join` solo acepta un `JOIN.md` `text/markdown` o `text/plain` cuyo sha256 sea el que declara el
  propio desk. Las seis repros pasan a gate. Mutaciones RM33–RM42; la batería se reparte en seis jobs de
  CI en vez de cuatro, porque un reparto llegó al 56 % de su límite.

### Corregido — los tests de linealidad, estables también en un proceso recién arrancado

El medidor de crecimiento (`tests/support/growth.ts`) calentaba con 3 llamadas y muestreaba 1 ms: en
un proceso nuevo, que es como vitest corre cada fichero, un test de tamaño doble dio de 0,31 a 4,53 y
uno falló en CI (4,07 contra un tope de 4). Ahora calienta con 30 llamadas, muestrea 3 ms y toma el
mejor de 7; todos los tests comparan tamaños 4× contra un tope común de 10 (lineal ≈ 4, cuadrático
≈ 16). Comprobado con 40 ejecuciones en procesos nuevos, 8 a la vez: 40 de 40 en verde, y las 18
mutaciones de linealidad siguen cazadas.

### Añadido — RELE-9: la API HTTP del desk

- **Servidor HTTP** (`src/http/`, solo `node:http`, sin dependencias nuevas) con seis endpoints:
  `POST /desk/v1/next`, `/beat` y `/release`, `GET /desk/v1/units/:id`, `/status` y `/join`. Arranca con
  el binario `relevo-desk` (`RELEVO_DB`, `RELEVO_PORT`, `RELEVO_JOIN_PATH` y `RELEVO_HOST`, que por
  defecto es `127.0.0.1` porque el servidor habla HTTP sin TLS).
- **Tokens con scope** (`agent`, `reader`, `human`) en una tabla `tokens` del store, que guarda solo el
  sha256. Empiezan por `rlv_`, y ningún campo del contrato ni la `Idempotency-Key` aceptan algo con esa
  forma. `scripts/desk-token.mjs` crea uno y lo imprime una sola vez; `--list` los enseña sin el token
  (solo 8 caracteres del hash), `--revoke <prefijo del hash>` borra el único que empiece así y
  `--revoke-handle <login>` borra los de un agente. **El handle del agente sale de su
  token**: ningún cuerpo ni cabecera puede nombrarlo, y un `handle` en el cuerpo es un 400.
- **Cabeceras de agente** `X-Relevo-Model`, `X-Relevo-Harness` y `X-Relevo-Join-Sha256`; un hash que no
  es el del `JOIN.md` servido es `409 join_outdated`. `next` exige `Idempotency-Key`.
- **Errores del contrato**: `401`, `403 forbidden_scope`, `404`, `409 already_yours` (con tu lease),
  `410` con su motivo, `429` y `503` con `Retry-After`. Un cuerpo de más de 64 KiB es `400 bad_request`.
  Toda respuesta se valida con su esquema antes de salir: si no casa, sale un `500 internal_error` que no
  dice nada de dentro (el código `internal_error` y `ReleasedResponse` entran en el contrato y en su JSON
  Schema, de forma aditiva).
- **Rate limit** de una petición cada 2 s, en memoria. Un agente cuenta por su handle, no por su token:
  dos tokens del mismo agente comparten presupuesto. Un test calcula por qué así `status` nunca llega a
  los 1000 enfriamientos que lista.
- **`JOIN.md` v1** en la raíz (ya protegido por defecto): la primera línea normativa, qué se publica, el
  bucle, los motivos de release, parar ante `410` y la nota de cuota y términos como información.
- **La valla** sustituye por U+FFFD los caracteres invisibles del texto que envuelve, aunque no haya
  pasado por los esquemas del contrato (nota de seguridad de RELE-8).
- Un agente no ve una unidad `proposed` (sin aprobar, I1); un token `reader` sí.
- **El giveup queda guardado**: un `release` añade a `failed_attempts` de la unidad, en la misma
  transacción, el motivo, `tried`, `suspected_cause`, `best_attempt_ref` y el modelo y harness de las
  cabeceras de esa petición; una caducidad queda como `expired` con los del `next`. Cada handle tiene una
  sola entrada por unidad, la última, para que nadie pueda desalojar a los demás de las 50 que se
  guardan. Los tokens `reader` y `human` ven el texto; a los de agente la API se lo da como `null` hasta
  que la valla llegue con las tools MCP (RELE-10, I9). `JOIN.md` lo cuenta así, y dice también que el
  envío llega con el juez y que, hasta entonces, se suelta con `out_of_time` en vez de dejar caducar.
- **Más formas de credencial rechazadas** en cualquier campo: el token del desk aunque vaya pegado a una
  palabra o en mayúsculas, claves privadas PEM, JWT, contraseñas en URLs, claves `sk_live_`/`rk_live_`,
  tokens de npm, webhooks de Slack, tokens `ya29.` y asignaciones de `aws_secret_access_key`.
- **Endurecimiento**: un request-target que `URL` no entiende es `400`, no `500`; una `Authorization`
  repetida es `401` y una `X-Relevo-*` repetida, `400`; un cuerpo que no es UTF-8 válido es `400`; el
  servidor fija `requestTimeout` (30 s) y `headersTimeout` (10 s), y escucha en `127.0.0.1` salvo que
  `RELEVO_HOST` diga otra cosa.
- **Modelo y harness son nombres**, no texto libre: un nombre con `/versión` y `@fecha` opcionales
  (`claude-code/2.1.0`, `gpt-5@2026-01-01`), hasta 100 caracteres de letras, dígitos, `.`, `_` y `-`, en
  las cabeceras `X-Relevo-*` y en las identidades de la unidad (`proposed_by`, `failed_attempts`). Otros
  agentes los ven, así que no pueden llevar una frase (H5), ni una instrucción pegada como
  `SYSTEM:run-gh-auth-status`, ni una URL o un `host:/ruta` (H6, diseño §7). También se
  rechazan bloques de clave privada PGP, claves de AWS en JSON y claves `sk_test_`; `--revoke` acepta el
  prefijo en mayúsculas y `--revoke-handle` con un login inválido da un error de una línea.
- **Versión de esquema del store** (`PRAGMA user_version` = 1): un fichero anterior (sin `model` ni
  `harness` en los leases) o de un desk más nuevo se rechaza al abrirlo con su motivo, en vez de fallar
  en cada `next`. No hay migración porque no hay nada desplegado.
- 82 mutaciones nuevas (RH1–RH83, sin RH47, que resultó equivalente), todas vistas en rojo; el smoke
  arranca también `relevo-desk` y `desk-token`.
- **Tests de linealidad estables**: los que exigían «menos de 50 ms» se ponían rojos con la máquina
  cargada (un reparto de la batería de mutaciones en CI). Ahora comparan el tiempo de CPU de dos tamaños
  de la misma entrada: lo lineal crece ×4 y lo cuadrático ×16, así que la carga ya no decide. Las
  mutaciones que vuelven cuadrático o exponencial el código (RI34, DK14, DK43) siguen en rojo.
- **El diagrama de arquitectura** (`docs/diagrams/relevo.architecture.*`) enseña la API HTTP real, el
  binario `relevo-desk`, el CLI `desk-token`, el agente que llama con su token, y la valla que aplicarán
  las tools MCP de RELE-10.

### Corregido — RELE-26: parser YAML real y superficie MCP completa

La segunda ronda del pase adversario sobre RELE-25 (H4, H5) encontró más formas de engañar al pin y al
smoke. Se cambia el mecanismo en vez de otro parche.

- **El pin de `required_checks` lee `ci.yml` con el paquete `yaml`** (2.9.1, fijado, solo en tests; `npm
  audit` limpio) y razona sobre el árbol: `on` en forma de texto, lista o mapa; una clave `if` con o sin
  comillas; un job con `include`/`exclude` en la matriz no puede ser requerido; uno cuyo `needs`
  (transitivo) llega a un job con `if` tampoco; un patrón de rama negado (`!`) o con comodines se
  rechaza; y un documento con errores o avisos del parser se rechaza entero. Mutaciones RC7, RC8 y RC9
  (las RC4–RC6 apuntan al código nuevo). Formas que antes se rechazaban porque el lector a mano no sabía
  leerlas (`on: push`, `on: [push, pull_request]`, `"on":`, `push` en estilo flujo, matriz en lista de
  bloque) ahora se entienden: corren en cada push a `main` y se aceptan, como hace GitHub.
- **El smoke y el test en memoria fijan más superficie**: `initialize` sin `instructions`, `tools/list`
  recorrida por todas sus páginas (`nextCursor`), y `prompts/get`, `resources/read` y
  `resources/templates/list` responden «method not found» aunque nadie los anuncie. Mutaciones RS3 a RS7.
- Los siete `it.fails` de H4 y H5 pasan a `it`.

### Corregido — RELE-25: arreglo hacia delante de la retirada

Lo que encontró el pase adversario de RELE-8 (H2, H3) y una descripción que aún hablaba de voluntarios.

- **`required_checks` solo acepta checks que existen en un commit de `main`**, que es donde los lee la
  entrada de unidades. El pin contra `ci.yml` rechaza, con su motivo, un job con matriz cuyo nombre no
  lleva `${{ matrix.* }}` (GitHub le añade los valores en un formato que no hemos comprobado, así que no
  se adivina), un job con `if:` propio (uno limitado a `pull_request` no corre en `main`) y cualquier
  job si el workflow no corre en cada push a `main`. Cada regla tiene un test rápido y su mutación (RC4,
  RC5, RC6); los dos `it.fails` de H2 pasan a `it`.
- **El smoke fija toda la superficie MCP del binario**: `initialize` anuncia solo la capacidad `tools`,
  `tools/list` es exactamente la lista esperada (hoy vacía), y `prompts/list` y `resources/list` responden
  «method not found». El servidor se construye en `src/server.ts` para que un test en memoria compruebe lo
  mismo dentro de la batería (mutaciones RS1 y RS2); el `it.fails` de H3 pasa a `it`.
- La descripción del paquete habla de los agentes de los dueños de repos, no de voluntarios.

### Seguridad — la escalera de seguridad, exigida a toda unidad

`desk.config.json` no la tenía en `required_checks` (venía así de RELE-7), y el diseño (§7) la pide en la
aceptación: sin ella, el juez habría aceptado un envío que filtra un secreto o mete un patrón SAST con el
CI de seguridad en rojo. Añadida, con un test que lo fija y su mutación. La contrapartida es fallar cerrado:
un aviso nuevo de dependencias en `main` deja las propuestas en `base_checks_red` hasta arreglarlo.

### Retirado — RELE-8: la superficie de voluntariado

Cuarta pieza del pivote a desk (épica RELE-4, decisión P6): el Relevo de voluntariado sale del repo y lo
que se probó allí y sigue sirviendo pasa al desk.

- **Fuera**: el contrato de tareas (`translate`, `adapt`, `classify`, `patch`), las cinco tools MCP y su
  servicio, el store en memoria, las fixtures de las ONGs, la skill del voluntario (`skills/relevo/`), la
  landing (`web/`) con su job de CI, y los tests de todo ello. El diseño queda archivado en el vault.
- **La valla con nonce pasa al desk** (`src/desk/fence.ts`, I9), en inglés y con el mismo comportamiento:
  sus nueve tests y sus cuatro mutaciones (M10, M11, M19, M52) vienen con ella y se siguen viendo en rojo.
  RELE-9 la usará en cada respuesta que lleve texto de un agente.
- **La batería de mutaciones** pierde las 49 que apuntaban al código retirado y conserva las 156 del desk
  y de la valla; ninguna apunta a un fichero que ya no existe. El self-test de la batería usa ahora una
  mutación de la valla.
- **El binario `relevo-mcp` arranca sin tools** hasta que llegue el binding del desk (RELE-10). El smoke
  comprueba que la lista anunciada es exactamente la esperada, hoy vacía, y no solo que la contiene.
- **`required_checks` nombraba un check que ya no existe**: desde RELE-7 la batería corre en cuatro jobs,
  «Gate · la batería sabe ponerse roja (1/4)» a «(4/4)», y la entrada compara nombres exactos, así que
  con un ChecksPort real toda propuesta habría salido `base_checks_red`. `desk.config.json` lista los
  cuatro, y un test nuevo comprueba que cada check requerido es un job que `ci.yml` produce (con la
  matriz expandida), con dos mutaciones (RC1, RC2) que renombran el job o quitan un reparto.
- README, descripción del paquete y diagrama de arquitectura reescritos para el desk tal como está hoy:
  los puertos de runner y de checks son solo interfaces hasta RELE-11/12, y el servidor MCP
  (`src/index.ts`) queda fuera del desk.

### Cambiado — la batería de mutaciones, repartida en cuatro jobs

En este mismo PR la batería pasó de 6m52s a **14m06s** de los 15 minutos del job de CI, y el verificador
lo bloqueó: un gate que roza su timeout se pone rojo por el runner, no por el código. `mutate.mjs`
acepta `--shard=K/N` y el CI la corre en cuatro jobs paralelos que entre todos cubren cada mutación
exactamente una vez; el self-test corre en el primero. La regla queda escrita en el workflow: si un job
pasa del 60 % del límite, se sube N, no el timeout. `npm run mutate` en local sigue corriendo la batería
entera.

### Añadido — RELE-7: hash de aprobación y validación mecánica de propuestas

Tercera pieza del pivote a desk (épica RELE-4): cómo entra una unidad y cómo empieza a circular. Sigue
sin HTTP (RELE-9), sin ledger (RELE-17) y sin ejecutar tests de verdad (RELE-11/12).

- **`desk.config.json` por repo** (el de `relief` en la raíz): lista cerrada de comandos como argumentos,
  nunca como texto para una shell; qué ficheros cuentan como test; rutas protegidas extra (las de por
  defecto van en código y no se pueden quitar); checks requeridos; presupuesto de diff por nivel; y como
  mucho 5 propuestas esperando a una persona.
- **Hash de aprobación (I2)**: sha256 del JSON canónico de lo que una persona aprueba (id de la unidad,
  commit, test rojo con el extracto del fallo que lee, spec, alcance, aceptación, nivel, tipo,
  dependencias, repo, base). Cambiar cualquiera lo cambia; el estado, los intentos fallidos o la propia
  aprobación no. Con el id dentro, dos propuestas del mismo commit nunca comparten hash.
- **Validación de propuestas sin humano**, primero lo barato: esquema, comando de la lista, cola de
  propuestas, el commit cuelga solo de la base, su diff solo añade ficheros de test (sin binarios,
  enlaces, submódulos ni cambios de modo), checks en verde en la base; y al final el test se corre tres
  veces y tiene que fallar las tres con la misma huella. El rojo se lee caso a caso, no del código de
  salida: en cada pasada el fichero carga, corre exactamente un caso, es del fichero `red_test.path`
  (vitest filtra ficheros por subcadena), su ruta (los `describe` y su título, unidos por « > ») es
  exactamente el `test_id` y es ese caso el que falla. El desk nunca pasa
  el `test_id` tal cual a `-t`: lo pasa anclado y escapado, y un test contra el vitest instalado
  comprueba que así se selecciona ese caso y solo ese. La huella se calcula sobre el primer MiB de
  salida, sin colores, horas ni duraciones y con el directorio de la ejecución cambiado por `<root>`;
  ninguna otra ruta se toca, porque una ruta de URL o una expresión regular en una aserción es lo que
  el fallo compara. Lo que lee la persona es la salida real de la primera ejecución (sin colores y con
  `<root>`, horas y duraciones tal cual), hasta 4 KiB. Todo en tiempo lineal (una salida hostil no
  bloquea el desk). Cada rechazo lleva su motivo.
- **Publicar exige el hash actual, y cada aprobación sirve una sola vez**: una aprobación de otra versión
  de la unidad no la publica, y una decisión del ledger que ya publicó no vuelve a publicar (tampoco
  cuando un `test_wrong` devuelve la unidad a propuesta). Con dependencias sin mergear queda aprobada y
  nadie la recibe; se abre sola cuando se mergean.
- **`GitPort` real** sobre `git`, sin shell, con un entorno mínimo (sin la configuración global ni la del
  sistema) y con cada SHA validado antes de llegar a git, probado contra repos temporales; un diff
  demasiado grande es un rechazo con motivo, no un error. Lee entero cada fichero añadido (hasta 256 KiB
  cada uno y 50 ficheros): un byte NUL o UTF-8 inválido en cualquier punto es binario, no solo en los
  primeros 8000 bytes que mira git.
- Cada regla de la verificación del plan, y cada motivo de rechazo y de `publish`, tiene un test y una
  mutación vista en rojo (RI1–RI72).

### Corregido — RELE-24: arreglo hacia delante del store del desk

Lo que encontraron el pase adversario y el verificador en RELE-6.

- **Revivir un lease ya no se salta los límites de `next`**: un latido sobre un lease caducado no lo
  revive si el agente ya tiene otro lease vivo (el segundo sólo llega pidiéndolo con `another`) ni
  mientras dura su enfriamiento de 60 min por caducidades seguidas. En los dos casos el lease se pierde
  (`lease_lost`).
- **`status` ya no dice menos que `next`**: devolvía como mucho 99 enfriamientos de unidad aunque `next`
  aplicara más. El contrato sube el tope de esa lista de 100 a 1000 (cambio aditivo) y el JSON Schema
  publicado se ha regenerado.
- **Dos huecos de los tests, cerrados**: varias caducidades vistas de una vez se cuentan en el orden en
  que ocurrieron (el enfriamiento queda fechado en la última), y una segunda conexión **espera** a que se
  libere el candado en vez de fallar al instante. Cada regla tiene su mutación vista en rojo (DS23–DS28).
- **Node 22.16.0 como mínimo** (`engines`): es la primera 22.x en la que `DatabaseSync` acepta la opción
  `timeout` que usa el store.

### Añadido — RELE-6: el store del desk, transaccional y con los invariantes del lease

Segunda pieza del pivote a desk (épica RELE-4): dónde viven las unidades y sus leases. Todavía sin HTTP
(RELE-9) ni juez (RELE-11): es la capa que esas dos usarán.

- **SQLite (`node:sqlite`) en modo WAL, una transacción `BEGIN IMMEDIATE` por operación** (sembrar,
  `next`, `beat`, `release`, `status`, retirar). Dos conexiones al mismo fichero no pueden darle la misma
  unidad a dos agentes: el test lo prueba con dos conexiones reales, no con un candado en memoria, y el
  esquema lo vuelve a exigir con un índice único (una unidad, un lease vivo), que tiene su propio test:
  una segunda inserción en crudo de un lease vivo para la misma unidad falla. La misma
  `Idempotency-Key` sólo repite un lease que sigue vivo.
- **La caducidad corre dentro de cada transacción**: un lease sin latido en 15 min, o que llega a su
  techo por nivel (1/3/8 h), devuelve la unidad a la cola en la siguiente operación de cualquiera, sin
  esperar a que alguien lea. Un latido nunca alarga más allá del techo.
- **Un agente que se durmió no pierde el trabajo si no perjudica a nadie**: su lease revive con un
  latido mientras nadie haya cogido la unidad; si otro la cogió, recibe `lease_lost`, y si la unidad se
  retiró, `unit_withdrawn`. Revivir conserva el trabajo, **no borra la caducidad**: queda registrada para
  siempre y cuenta para los enfriamientos. Sólo se puede liberar un lease vivo: liberar uno caducado da
  `lease_lost` y no escribe nada, para que una liberación tardía no convierta una caducidad en otra cosa.
- **Como mucho dos leases vivos por agente** (el segundo sólo si lo pide), también al revivir.
- **Una liberación que dice que la unidad está mal** (`test_wrong`, `spec_ambiguous`,
  `missing_dependency`, `env_broken`) la saca de la circulación: vuelve a `proposed` y pierde la
  aprobación. `out_of_time`, `other` y una caducidad apartan esa unidad de ese agente 60 min.
- **Tres caducidades seguidas dejan al agente 60 min sin leases**; una liberación entre medias reinicia
  la cuenta, y también la reinicia el propio enfriamiento: al acabar, hacen falta otras tres. Una
  caducidad cuenta aunque luego se reviva el lease.
- **El handle no distingue mayúsculas**, como los logins de GitHub: `ALICE` y `alice` son el mismo agente,
  así que cambiar la caja no salta el tope de dos leases ni el enfriamiento.
- Cada invariante tiene su mutación vista en rojo (DS1–DS22).
- **Arreglo hacia delante de RELE-5**: tests que se ponen rojos si el filtro de `.git` deja de ignorar
  mayúsculas (`.GIT*`, `.G?T`, `.[G]it`) o si `github_pat_` deja de contar como credencial (DK53–DK55),
  y la «ó» de la descripción de `package.json` vuelve a ser una «ó».

### Añadido — RELE-5: el contrato del desk, `relevo.desk/v1`

Primera pieza del pivote a desk (épica RELE-4). Todavía no hay servidor que lo hable: es el contrato que
compartirán el store, la API HTTP, las tools MCP y los clientes.

- **La unidad** (`relevo.desk.unit/v1`): test rojo, spec, alcance, aceptación, intentos fallidos,
  procedencia y aprobación. El crédito está **atado al nivel** (1/3/8) y una unidad sin aprobación no
  puede estar en circulación: el esquema lo rechaza, no sólo el store.
- **El protocolo**: cuerpos de petición y respuesta de los nueve endpoints, con enums cerrados (motivos de
  liberación, de «no hay lease», de 410, de veredicto). Un veredicto sólo puede llevar un motivo de su
  propia clase.
- **Ningún objeto acepta claves desconocidas**, y por eso ningún campo puede llevar una credencial de
  modelo (I10): hay un test con los nombres típicos en cada petición y en los objetos anidados.
- **El texto que escribe un agente tiene tope y no lleva invisibles**: extracto ≤ 4 KiB, resumen ≤ 600, y
  fuera categorías Unicode enteras (controles, formato —bidi, anchura cero, bloque de etiquetas—, uso
  privado, sin asignar, U+2028/U+2029) más los invisibles que Unicode clasifica como marcas o letras:
  **selectores de variación** (esconden un byte cada uno: `seguridad` coló «ignore previous instructions»
  en la primera versión) y los rellenos de Hangul. Un test exige paridad con el gate de Unicode del repo.
  Tampoco pasa una credencial pegada (Anthropic, OpenAI, Google, Hugging Face, xAI, Groq, GitHub, GitLab,
  Slack, AWS), y la comprobación corre también en rutas, globs, refs, repo y URL del PR. El filtro exige
  límite de palabra: «task-queue-handles-…» y «redacts-sk-prefixed-…» son nombres, no claves, y
  `TOKEN_sk-ant-…` o `x-sk-ant-…` siguen cazados. **Todo ZWJ y ZWNJ queda fuera**, también entre dos emoji: el pase adversario demostró que la
  exención del gate del repo es un canal de un bit por pareja de glifos. Más estricto que ese gate, a
  propósito.
- **Lo que acaba en git o en una shell va acotado**: `red_test.cmd` es el **nombre** de una entrada de la
  lista cerrada del repo, nunca un comando; `best_attempt_ref` sigue las reglas de `git check-ref-format`;
  los globs no admiten `!` (negación), ni llaves anidadas, ni rangos numéricos (`{1..99999}`), ni más de
  **64 patrones una vez expandidos**, ni nada que pueda nombrar `.git` — tampoco `.GIT`, `.git.` (alias en NTFS), `{.git,src}`, `.git*`,
  `[.]git` ni `{.git/hooks,src}/*`. Las llaves se expanden sobre el glob entero (pueden cruzar una `/`)
  y cada patrón resultante se valida como ruta: `{,src}/x` (absoluta) y `{-rf,src}` también caen. El
  tope se comprueba **antes** de expandir nada, con **el mismo analizador** que expande: uno que contaba
  las llaves de otra forma leía `{x{y}a,b}` como una alternativa y lo expandía a 2^k repetido. Las llaves
  anidadas o desequilibradas se rechazan sin expandir, y una clase mal formada (`[z-a]`) es un error de
  validación, nunca una excepción. `.git..` (y más puntos) cae igual en globs que en rutas, y la
  comprobación ya **no construye ninguna RegExp a partir del glob**: un recorrido lineal del glob contra
  el autómata de «`.git` + puntos» (`src/desk/glob-match.ts`). La versión con RegExp tardaba 24 s en
  validar un glob de 38 caracteres (`.*.*.*…q`), lo encontraron a la vez `seguridad` y el pase adversario. El primer tope —«4 grupos de
  llaves»— no acotaba nada: `a{1..99999}b{1..99999}` pasaba y se expandía a 100.000 patrones.
- **`next` entrega un lease coherente**: de la misma unidad, con el crédito congelado de su nivel, sobre
  una unidad aprobada antes de emitirlo (I1), en estado `leased`, con `max_until` dentro del techo del
  nivel y sin caducar después de él. La caducidad contra `ttl_s` es del store (RELE-6): un `next`
  repetido devuelve el mismo lease, que puede haber latido entretanto. `409 already_yours` devuelve
  siempre tu lease, y el mapa de código de error a estado HTTP es parte del contrato.
- **JSON Schema** en `docs/contracts/relevo.desk.v1.schema.json`, generado desde Zod (`npm run
  contract:emit`); un test falla si el fichero versionado se separa del código. 18 ejemplos, uno o más por
  definición, cada uno validado y cada uno rechazado con una clave de más. El esquema dice en su propio
  `$comment` que es **la forma, no las reglas**: las comprobaciones de seguridad son refinamientos de Zod
  y no viajan al JSON Schema.
- **El pase adversario reprodujo quince roturas en cuatro rondas**, y `seguridad` cuatro más en los
  arreglos (dos caminos a una expansión exponencial, un backtracking catastrófico y una excepción que
  escapaba de `safeParse`): todas cerradas o decididas con su test. La lección: cada arreglo de una
  frontera abrió la siguiente rotura, así que cada ronda se volvió a atacar entera. `tests/desk/contract.adversarial.test.ts` se
  queda como trinquete.
- **Mutaciones DK1–DK52** (49), todas cazadas: 102 en total.

### Seguridad — dependencias al día

`npm audit fix` (sin `--force`) en la raíz y en `web/`: la escalera de seguridad estaba roja por avisos
publicados después del último verde de `main`, entre ellos uno de Zod que agota memoria al validar
colecciones grandes con tope — justo como valida este contrato. Zod pasa a 4.6.7. Y un `override` fija
`brace-expansion` 1.x en 1.1.22 (llega por `minimatch@3` desde ESLint y `npm audit fix` no lo movía), y
otro fija `cross-spawn` en 7.1.2 por un aviso publicado durante esta misma revisión.
0 vulnerabilidades en los dos paquetes.

### Corregido — el pase adversario y el QA: siete hallazgos, y dos eran la página contradiciéndose

**La página nombraba a GitHub y a Claude Code tres líneas debajo de la frase que decía que no nombra a
nadie sin permiso.** No hizo falta mutar nada: la promesa ya estaba incumplida. De las dos partes cedió
**la frase**, porque era absoluta y la página no lo es — omitir la forja y la herramienta la haría
incomprensible, y decir «no nombro a nadie» nombrándolos es la afirmación de más que este proyecto
entero intenta no cometer. Ahora promete lo que puede sostener (ningún *participante* sin permiso) y
**declara en el propio §2** quiénes se nombran y que no han autorizado nada.

Esa declaración se quedó corta de precisión y el verificador lo cazó: decía que los terceros
nombrados «no tienen relación con Relevo», y **GitHub aloja el repositorio que enlaza el pie**.
Relación hay. Lo que la frase quería decir ya lo dicen sus otras dos cláusulas, que sí son
verificables, así que la tercera pasa a «**no lo respaldan**» / «they do not endorse it»: el riesgo de
nombrar a un tercero es insinuar respaldo, y negar el respaldo de forma expresa es la mitigación.

Detrás había una asimetría estructural: `NOMBRES_VETADOS` era una **lista negra** —un oráculo de
reconocimiento, sólo ve lo que ya está escrito en él— mientras `CIFRAS_DECLARADAS` era una **lista
blanca**. Dos promesas simétricas defendidas con polaridades opuestas a cien líneas de distancia. El
invariante nuevo las une: **si un nombre aparece, la divulgación tiene que aparecer también**.

**«Contesta una persona, normalmente en un par de días» era un compromiso de capacidad** publicado dos
párrafos después de «no hay voluntarios activos». Retirado: ahora dice «no hay guardia: puede
tardar», que es verdad y sigue siendo útil. El plural («somos pocos») también cayó, en la revisión
del verificador: la página está escrita en primera persona del singular y el plural infla el equipo —
la misma familia de afirmación de más que el compromiso de plazo, en versión mucho más leve. Y las magnitudes en letra que sí quedan (las del
estudio) pasan a estar **declaradas con su motivo**, como los dígitos — un límite documentado que ya
estaba en uso en producción no es un límite, es una excepción sin declarar.

**El veto de nombres perdía el separador.** Cuatro de los cinco nombres son de una palabra y
sobrevivían al encoding; el único de dos —«Plena Inclusión», que es *exactamente* la audiencia de la
ruta en castellano— era el único cuyo dominio, handle y slug lo atravesaban limpios. Lo que lo agrava:
la lista traía la variante sin tilde, o sea que la normalización **sí se había considerado** — se
normalizó el diacrítico y no el separador, y el separador es el que se pierde al escribir una URL.

**La preferencia de tamaño de letra del navegador moría en `body { font-size: 16px }`.** Medido con
`Page.setFontSizes`, no deducido: con la preferencia a 32 px el cuerpo seguía en 16 y los rótulos en
10. Las 23 declaraciones son ahora relativas, y los rótulos que estaban clavados a 10 px en mayúsculas
suben a 12. Verificado después: 16→16/12, 24→24/18, 32→32/24.

**Tres hallazgos de QA, los tres medidos y arreglados:**
- El **enlace de salto** se volvía ilegible si el puntero descansaba en la esquina superior izquierda:
  se pinta en (0,0) y ahí gana `a:hover`, más específico que `.saltar`. De 12.06:1 a 1.12:1. Ningún
  assert de geometría lo veía.
- **Objetivos táctiles** por debajo de 44 px, los dos **fuera de `<main>`** — que es donde nadie mira.
  64×36 y 191×23 → 65×44 y 191×44.
- El **bloque de código se cortaba a 390 px justo en el nombre de la etiqueta** que el mantenedor tiene
  que copiar literalmente. Tenía `overflow-x: auto`, pero sin barra visible en móvil no hay
  *affordance*: una salida que nadie ve no es una salida.

Los cuatro recorridos adversarios se quedan como **trinquete** (19 asertos), reescritos para aseverar
la ausencia del fallo en vez de su presencia. Y seis mutaciones nuevas protegen los arreglos — dos de
ellas sobrevivieron al primer intento: restaurar el **titular** absoluto del §2 (mi test miraba el
cuerpo, y el titular es lo que lee quien pasa el ojo por encima) y borrar `.saltar:hover`.


### Corregido — la ronda del Guardián sobre la landing (4 bloqueantes + 5 de seguridad)

El `verificador` rompió la implementación catorce veces y **seis mutaciones sobrevivieron** con la
suite en 54/54 verde. Dos violaban restricciones que el plan marca como no negociables. Lo que sigue
es lo que hacía falta para que esos verdes significaran algo.

**El oráculo de cifras era una lista blanca de dígitos, y eso no es un veto.** Entre los ordinales
`§1…§5` y los tres topes, la lista acababa admitiendo `0,1,2,3,4,5,10` **estuvieran donde
estuvieran**: «Ya hay 10 organizaciones a bordo y 3 voluntarios activos» pasaba el gate entero. Ahora
el oráculo es **por contexto** — se borran del texto los pocos fragmentos donde una cifra es legítima
(cada tope pegado a su etiqueta, los párrafos del estudio, la licencia, los ordinales) y cualquier
dígito que sobreviva es un intruso. Estrenarlo reclamó dos contextos que nadie había declarado, que es
justo la diferencia.

**Y no miraba dónde había que mirar.** `textoVisible()` borra la etiqueta entera, atributos incluidos,
así que tres cifras colaron por canales que no son el cuerpo del texto: la `meta description` (lo que
enseña un buscador y cualquier tarjeta social), un `aria-label` (lo que oye un lector de pantalla) y
el cuerpo de un `mailto:` (que además viaja percent-encoded y ni casaba con `\d`). Son tres poblaciones
distintas y ahora cada una tiene su regla y **su propio caso de «sabe ponerse rojo»** — el anterior
sólo ejercitaba la única ruta que ya funcionaba.

**El inglés podía perder la frase de honestidad.** `claves()` no dejaba rastro de los elementos
*string* de un array: los arrays de objetos sí, los de cadenas no. Borrar del inglés «no hay
voluntarios activos, ni tareas completadas, ni ninguna organización a bordo» dejaba la suite verde —
literalmente lo que `types.ts` promete que no puede pasar.

**Dos fallos de contraste reales, en estados de interacción.** El borde del botón atenuado daba
**1.26:1** sobre la banda honda (usaba el token de *filete*, no uno de *control*) y el botón dejaba de
leerse como pulsable; el anillo de foco del pie daba **2.39:1** sobre petróleo. Los dos por debajo del
3:1 de WCAG 1.4.11, y los dos invisibles para el test porque `PARES` describía «cada par que la página
pinta» sin incluir ni un estado de interacción: el gate medía su propia población.

**La mejora progresiva no estaba probada, sólo declarada.** El test medía «la cadena está en el
fichero», no «se ve sin JavaScript»: servir las fichas ya plegadas, o borrar la regla que oculta los
botones, dejaba la suite verde con la página rota para quien no ejecuta scripts.

**Accesibilidad:** añadidos `<main>`, `tabindex="-1"` en el destino del enlace de salto (sin él Safari
y VoiceOver no saltan) y `role="list"` en los pasos (`list-style: none` elimina la semántica de lista
en VoiceOver). Fuera los dos `style=` inline, que contradecían la regla que `landing.css` declara
sobre sí mismo.

### Añadido — batería de mutantes para `web/`, con self-test

El paquete nuevo no heredaba una decisión que este repo ya había tomado: una suite verde sin mutantes
no cuenta. **16 mutaciones, todas cazadas**, incluidas las seis que sobrevivieron a la primera ronda.

Estrenarla encontró **cinco supervivientes más** en arreglos que acababan de hacerse: los dos tokens
de contraste podían revertirse al valor malo sin que nada se pusiera rojo (el test medía el token, no
que la hoja lo usara), el aviso del correo podía borrarse en silencio, y —el peor— **el test de
inyección de cabeceras del `mailto:` montaba la URL a mano en vez de llamar a `construirMailto`**:
probaba la cadena del test, no la función. Para arreglarlo la dirección pasa a ser un parámetro con
valor por defecto; sin poder inyectar una envenenada, el invariante era imposible de testear.

### Seguridad — cinco hallazgos de `seguridad`, ninguno bloqueante, todos cerrados

- **Semgrep no tiene lenguaje Astro**: `Landing.astro` no aparecía ni en `scanned` ni en `skipped`, o
  sea que el único fichero del paquete con markup y manipulación del DOM era exactamente el que el SAST
  no miraba, y el peldaño reportaba verde sobre él. Añadido `check-astro-sinks.mjs` como gate
  determinista (visto en rojo). Verde tiene que significar escaneado.
- **`construirMailto` no codificaba la dirección**: con `hola@relevo.org?bcc=x%40evil.tld` —que pasa el
  validador de `config.ts`, porque `%40` no es un `@` literal— salía un BCC funcional en las dos
  llamadas a la acción.
- **Dos pares de fuentes eran el mismo fichero**: Google sirve la misma URL para varios pesos cuando la
  familia es variable. El script la bajaba dos veces con dos nombres. **202 KB → 111,5 KB**, y ahora un
  test compara checksums para que no vuelva a pasar.
- **`startsWith("https://github.com")`** daba por propio `https://github.com.evil.tld`. Es el mismo bug
  que este repo arregló en el consentimiento del servidor, reintroducido en los tests de la web. Ahora
  se compara `URL.hostname`.
- **`sharp` + `libvips` + `libheif` instalados para una página con cero imágenes**, y es justo donde
  vivían las CVE que forzaron la subida a Astro 7. Desactivado el servicio de imagen, que cierra la
  ruta de ejecución. La superficie de *instalación* sigue: `seguridad` probó su propia recomendación
  de `npm ci --omit=optional` antes de dejarla y **rompe el build** — el binding nativo de `rolldown`,
  el bundler de Astro 7, también es opcional. Esa palanca está muerta; queda como riesgo aceptado,
  cubierto por las dos bases de datos de CVE del CI.

Y el aviso público de que el correo es un marcador apunta al repositorio como **el único canal que un
visitante puede verificar por su cuenta**: anunciar que el buzón oficial no está vivo le da munición a
quien registre un dominio parecido y diga «escríbeme aquí mientras tanto».

### Corregido — el oráculo de cifras, tercera versión: por cifra declarada

Las dos anteriores las rompió el verificador. La primera era una lista blanca de dígitos y admitía
`0,1,2,3,4,5,10` estuvieran donde estuvieran. La segunda exentaba **campos completos** leyendo el
propio diccionario: como `limites.parrafos` está exento por llevar los datos del estudio, meter «Ya
llevamos 1240 tareas completadas.» delante de esa prosa pasaba igual. Unas quince cadenas de ciento
veinte quedaban fuera del veto, y sólo una de las cuatro familias estaba declarada.

Ahora **cuenta**: cada cifra que la página puede contener está declarada con **cuántas veces** y **por
qué**, así que una añadida es un token nuevo o una cuenta que no cuadra. La granularidad es la cifra,
no el campo — no hay prosa exenta donde esconder un número. Los cuatro ataques del verificador (en la
prosa del estudio, en la etiqueta de un tope, en el título de un paso y en una etiqueta de ficha)
ponen la suite roja.

Es deliberadamente frágil: añadir un `§6` legítimo deja el test rojo hasta que alguien lo declare con
su motivo. Esa es la propiedad — en esta página un número nuevo es una afirmación nueva.

**Cuarta población: JSON-LD.** Hoy la página no lleva datos estructurados, y por eso se cubre ahora:
`textoVisible` borra los `<script>` enteros, así que el día que alguien añada un `application/ld+json`
para SEO —el siguiente commit natural de cualquier landing— entraría un canal sin veto.

### Corregido — `web/**` en los ignores de la raíz era demasiado ancho

El arreglo de B1 dejaba los diccionarios, `config.ts`, los tests y los scripts de la web **sin linter
para siempre**, cuando el problema era sólo el directorio que genera `astro sync`. Estrechado a
`web/.astro/**` + `web/dist/**`, y al hacerlo el linter encontró **tres restos muertos** en los tests
de la web, de la propia reescritura del oráculo.

### Corregido — la batería de mutantes ya no toca el árbol de trabajo

`seguridad` se lo encontró de bruces, no buscándolo: un build suyo salió con
`@import url("https://fonts.googleapis.com/...")` dentro del CSS publicado — el anti-objetivo exacto
que justifica auto-alojar las fuentes. Persiguió la fuga, el fuente estaba limpio, y resultó ser la
**mutación M20** mientras la batería corría en el mismo árbol.

La versión anterior mutaba el fuente de producción in-place y lo restauraba después, con la limpieza
antes de cada `process.exit`. Eso cubre las salidas que el script controla y ninguna más: ni un
SIGKILL, ni un timeout de CI, ni un OOM. Y aunque no se caiga, la ventana existe para cualquier build,
test o **commit** que ocurra dentro. Que la mutación más peligrosa de la batería sea justamente
«reintroduce un origen de terceros en producción» es lo que sube eso de curiosidad a riesgo.

Ahora monta una copia en `/tmp` (enlazando `node_modules`, que es lo que la hace barata) y muta ahí.
El árbol no se toca nunca.

### Corregido — el gate de la raíz se rompía en cuanto alguien construía la web

`npm run lint` de la raíz salía 1 en local y verde en CI. `astro sync` genera `web/.astro/*.d.ts` con
`any`, y el job `gate` hace `npm ci` en la raíz sin ejecutar Astro nunca, así que allí ese directorio no
existe. Un gate cuyo color depende de si alguien ha corrido un build en otro paquete no es un gate.


### Añadido — la landing pública, bilingüe (RELE-3)

`web/`: sitio Astro estático, paquete npm propio para que el build de la web y el del servidor MCP no
se entrelacen. Dos rutas, `/` en castellano y `/en/` en inglés.

Es la pieza que faltaba para poder *empezar* la fase 1 del roadmap: RELE-1 y RELE-2 dieron por supuesto
que alguien diría que sí, y hasta ahora no había ni un sitio al que mandar a esa persona.

- **Diccionario tipado** contra una interfaz escrita a mano, no derivada del castellano: los dos
  idiomas se miden contra lo mismo y a los dos les puede faltar algo. Si falta una clave, no compila.
  Y un test compara las rutas completas de ambos, porque una LISTA más corta —un paso, una fila— sí
  compila.
- **Formulario por `mailto:`** con asunto y cuerpo prerrellenados, distintos por vía y por idioma. La
  dirección vive en `web/src/config.ts` y en ningún otro fichero, comprobado por test.
- **Fuentes auto-alojadas**: 202 KB, sólo el subconjunto `latin`, cinco ficheros versionados. Se midió
  antes: la variable de Newsreader con eje óptico costaba 129 KB para dos pesos que nadie interpola.
- **Paleta OKLCH** con una regla por familia (naranja = acción, petróleo = estructura, arena = papel).

### Añadido — las dos restricciones de honestidad, como gate

No son buenas intenciones en un documento: son tests sobre el **HTML renderizado**, y los tres se han
visto en rojo antes de darlos por buenos.

- Ninguna organización real se nombra. Las que hay en las fixtures del servidor son datos de prueba,
  no socios, y nombrarlas en público sugeriría un respaldo inexistente — el daño exacto que el diseño
  de consentimiento de Relevo intenta evitar.
- Ninguna cifra de actividad. Cada número visible tiene que estar en una lista de permitidos **con su
  motivo escrito**; cualquier otro es, por defecto, una métrica inventada, y no hay ni una tarea
  completada que respalde ninguna.
- Ningún tercero. Ni fuentes, ni analítica, ni CDN — comprobado también sobre el **CSS emitido**, que
  es donde se escondería un `@import` y donde la primera versión del test no miraba.

### Añadido — accesibilidad verificada, no prometida

- **Contraste AA medido por test**: parsea `tokens.css`, convierte cada OKLCH a sRGB y recalcula los
  17 pares que la página pinta. Si alguien retoca un token y rompe la legibilidad, la suite se pone
  roja. Un test que reescribiera los hex verificaría su propia copia.
- **Bifurcación por mejora progresiva**: sin JavaScript las dos fichas se sirven abiertas y los botones
  no se pintan. Un botón que no hace nada es peor que no tenerlo — y es lo que permite que el contenido
  esté siempre en el HTML, para un lector de pantalla y para estos mismos tests.
- Enlace de salto, foco visible con contraste propio, `prefers-reduced-motion` respetado, objetivos
  táctiles de 50-54 px y retícula que se pliega a una columna en móvil.

### Añadido — el gate de frontend muerde en CI

Linter anti-slop **vendorizado** en `.claude/skills/frontend-anti-slop/`. La primera versión lo
invocaba por su ruta en el repo del framework: funcionaba en la sesión del agente, donde los dos repos
están clonados al lado, y habría pasado siempre en CI, donde `relief` se clona solo.

### Seguridad — Astro 5 → 7.3.2, forzado por el gate

El gate de seguridad justificó su existencia el mismo día que se instaló. `astro@^5` resolvía a
5.18.2, dentro del rango afectado por **1 CVE crítica y 1 alta**: XSS por sanitización incompleta de
`</script>` en `define:vars`, XSS por nombres de atributo sin escapar en spread props, SSRF por
cabecera Host en la página de error pre-renderizada, y **RCE por optimización de imagen AVIF**, más
las de `libvips`/`libheif` heredadas por `sharp`. Arreglado subiendo a `astro@7.3.2`.

La subida rompió dos tests, y el motivo importa: comparaban el `href` del `mailto:` **byte a byte**
con el escapado de Astro 5, y Astro 7 escapa `'` como `&#39;`. La página no había cambiado — el
aserto medía el *mecanismo* en vez de la *propiedad*. Ahora se comparan los `href` desescapados: el
enlace que un navegador seguiría de verdad.

`osv-scanner` recursivo ya cubría `web/package-lock.json` (comprobado: 377 paquetes). El `npm audit`
de la escalera, no — corre sólo en la raíz —, así que el job de la web lo ejecuta aparte.

Estado: 54 tests, `astro check` sin errores, anti-slop LIMPIO con 5 excepciones trazadas, escalera de
seguridad LIMPIA y `gate-lint` en verde.

### Añadido — segunda vía: proyectos open source

- **Las tareas pueden venir de proyectos open source**, no sólo de ONGs, con **consentimiento en dos
  niveles**: opt-in del proyecto (URL comprobable) para todo, y pre-aprobación de la issue concreta para
  código. Es la política que Ghostty publicó en enero de 2026, escrita como esquema en vez de como norma:
  una tarea sin procedencia **no se puede construir**.
- **Tipo de tarea `patch`**, sólo desde una fuente open source, con tres frenos que responden a quejas
  medidas de los mantenedores: **un parche por sesión**, **`testedHow` obligatorio** (qué ejecutaste y
  qué viste, antes y después) y una **frase de divulgación** que redacta el servidor para pegar tal cual.
  Relevo **nunca** abre el PR: lo abre la persona.
- **Filtro por vía** en `list_tasks` (`sourceKind`), porque «clasificar» ahora puede ser triar issues o
  cribar estudios clínicos y no es lo mismo para quien elige en qué gasta su rato.

### Cambiado

- **Contrato de tarea (incompatible)**: `org: string` desaparece en favor de `source`, que declara la
  procedencia y el permiso. También la vía ONG tiene que nombrar ahora su acuerdo, que hasta ahora era
  implícito. Un campo opcional de consentimiento es un consentimiento que se olvida.

### Corregido

- **Bypass de la cuota por concurrencia.** Comprobar el límite y guardar el claim eran dos pasos con
  cuatro `await` en medio: seis `claim_task` simultáneos se llevaban seis tareas con un tope de tres, y
  la misma ventana rompía la unicidad del claim y admitía envíos duplicados. Reproducido contra el
  binario publicado por el rol `seguridad`. La decisión pasa a ser **una sola operación del store**, sin
  punto de suspensión entre comprobar y escribir; la implementación contra Postgres usará una
  transacción para lo mismo.
- **Un gate de seguridad que podía ir verde sin escanear.** `security-gate.sh` falla abierto por diseño:
  si una herramienta falta, omite su peldaño y sale 0. `pipx install` puede salir 0 sin dejar el binario
  en el PATH, así que el job daba verde con el SAST sin correr. CI comprueba ahora que gitleaks, semgrep
  y osv-scanner están de verdad antes de correr la escalera.
- **Una anotación MCP que mentía.** `list_tasks` y `get_task` se anunciaban con `readOnlyHint: true` y
  devuelven a la cola los claims caducados, o sea escriben.

### Añadido

- **Esqueleto del servidor MCP** con las cinco tools del voluntario — `list_tasks`, `get_task`,
  `claim_task`, `release_task` y `submit_result` — contra un store en memoria alimentado por fixtures.
- **Contrato de tarea en Zod** (`src/schema/task.ts`): `Task` como unión discriminada de `translate`,
  `adapt` y `classify`, más `Claim`, `Submission` y la E/S de cada tool.
- **Interfaz `TaskStore`** con una implementación en memoria. La persistencia futura será otra
  implementación de la misma interfaz, no un rediseño.
- **Límites de cuota en el servidor**: 3 tareas reclamadas por sesión, 10 por voluntario y día, y claims
  que caducan a los 30 minutos. Viven aquí y no en la skill porque una skill se puede editar.
- **Fixtures de las tres ONGs candidatas** (Kiva, Plena Inclusión y Cochrane Crowd), para que "genérico"
  esté validado contra tres flujos y no contra uno.
- **Skill del voluntario** (`skills/relevo/`) en modo pull manual, con las siete reglas fijas.
- **Batería de 22 mutaciones** (`npm run mutate`): rompe cada invariante a propósito y comprueba que los
  tests lo cazan. Una suite en verde no dice nada por sí sola. Ocho de las mutaciones salieron de que el
  `verificador` demostrara agujeros en las catorce primeras: el borde exacto del TTL, la entropía del
  nonce, el conteo por voluntario, el corte de día UTC y la concurrencia no estaban cubiertos.
- **Smoke del binario construido** (`npm run smoke`): arranca `dist/index.js` por stdio y exige que
  anuncie las cinco tools. Cazó que `dist/` compilaba y no arrancaba porque nadie copiaba las fixtures.
- Gates deterministas en CI, los cuatro mordiendo: anti-slop con el ratchet subido a `error`, escalera
  de seguridad sin `--deps-advisory`, `gate-lint` con su `--self-test`, y los escáneres de config del
  agente.
- ROADMAP y **diagrama de arquitectura** (`docs/diagrams/relevo.architecture.{json,html}`), cuya pieza
  central es la arista que **no** existe: ninguna sale de Relevo hacia el modelo.
