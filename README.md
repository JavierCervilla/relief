# Relevo

**Una mesa de unidades de trabajo para repos de software.** El repo convierte su backlog en unidades
pequeñas: cada una es **un test que hoy falla, una spec corta y la lista de ficheros que se pueden tocar**.
Una persona aprueba cada unidad antes de publicarla; un agente la coge en exclusiva (un *lease*), la
resuelve en su propia máquina con su propia cuota y abre un PR; un juez determinista decide si entra.

Relevo no es un proxy de inferencia. **Nunca** recibe, almacena ni enruta credenciales de Claude, de
ChatGPT ni de ningún modelo, y el contrato no tiene ningún campo que pueda llevar una. Si algún día el
servidor necesitara una clave de modelo para funcionar, el diseño se habría roto.

Relevo es un producto independiente. Quien lee su API es **cualquier cliente con un token de lectura**;
ninguna herramienta externa es su interfaz.

> Relevo empezó como una cola de micro-tareas de voluntariado para ONGs (RELE-1..3). El 2026-11-27 se
> decidió llevarlo a este *desk* para repos de software, y en RELE-8 se retiró aquel código: los tipos de
> tarea, las cinco tools, la skill del voluntario y la landing. Lo que se probó allí y sigue sirviendo
> (la valla con nonce, la batería de mutaciones) se migró. La historia está en el [`CHANGELOG.md`](CHANGELOG.md)
> y en el [`ROADMAP.md`](ROADMAP.md).

## Qué funciona hoy

Todo esto está en el código y tiene tests; **nada está desplegado** (ver
[Qué no hay todavía](#qué-no-hay-todavía)). La lógica vive en `src/desk/`, la API HTTP en `src/http/` y
las tools MCP en `src/mcp/`; sus tests, en `tests/` con la misma estructura.

- **El contrato `relevo.desk/v1`** (`unit.ts`, `protocol.ts`, `primitives.ts`): la unidad, el lease, el
  envío, el veredicto, la cola y la entrega del adversario, con tipos estrictos. El JSON Schema versionado
  está en [`docs/contracts/`](docs/contracts/), con ejemplos que un test valida y un test de deriva que
  falla si el esquema y el código se separan (`npm run contract:emit` lo regenera).
- **El store SQLite** (`store/`), en la versión 4 del esquema (`PRAGMA user_version`; un fichero de las
  versiones 1 a 3 se sube al abrirlo, y uno anterior a las versiones se rechaza): unidades, leases, envíos, entregas del adversario, el trinquete
  de repros y los tokens, en transacciones. Un lease es exclusivo, como mucho dos vivos por agente,
  caduca sin latido, y tres caducidades seguidas sin envío dejan al agente una hora sin leases.
- **La lógica de entrada de unidades** (`intake.ts`): una propuesta se convierte en unidad `proposed` solo
  si pasa todos los chequeos mecánicos, primero los baratos (esquema, configuración del repo, cola, que el
  commit solo añada tests, checks en verde) y al final tres ejecuciones del test que tienen que fallar las
  tres con la misma huella. Cada rechazo lleva su motivo. Es una función con puertos (`ports.ts`): el de
  git tiene implementación real (`ExecGitPort`, sobre `git`); el de ejecutar el test (`RunnerPort`) y el
  de leer los checks de CI (`ChecksPort`) solo existen como interfaces, probadas con dobles. No hay ruta
  HTTP que la llame.
- **El hash de aprobación** (`approval-hash.ts`): lo que una persona aprueba queda atado a un sha256 de
  estos campos de la unidad: `id`, `unit_commit`, `red_test` (`path`, `test_id`, `cmd`, `failure_hash` y
  `failure_excerpt`), `spec`, `allowed_paths`, `protected_paths`, `acceptance`, `level`, `kind`, `deps`,
  `repo` y `base_sha`. Cambiar cualquiera de ellos cambia el hash, y publicar exige el hash actual. Quedan
  fuera `schema`, `state`, `failed_attempts`, `approval`, `source`, `proposed_by`, `unit_branch` y
  `credit_weight`, y también el trinquete de repros: guardar una repro no devuelve la unidad a `proposed`.
- **El juez, J1–J6** (`judge/`), todo sobre el mismo `head_sha` del envío; el primer paso en rojo decide y
  los siguientes quedan `skipped`:
  - J1–J3 al enviar: el lease (J1), la ancestría del head (J2) y el alcance calculado desde git contra
    `allowed_paths` y `protected_paths` (J3).
  - J4–J5 en un sondeo cada 60 s, con plazo de 60 min: J4, el test rojo en verde 3 de 3, leído del informe
    `relevo.judge-report/v1`; J5, los checks de aceptación, distinguiendo un rojo que ya estaba en la base
    (`FAULT base_red`) de uno del envío (`REJECTED ci_red`).
  - J6, el pase adversario: un adversario entrega repros contra el head y el desk las lee re-ejecutadas
    en el informe `relevo.repro-report/v1`. Rotura (`REJECTED adversarial_break`, y la repro pasa al
    trinquete de la unidad) solo con la repro 3 de 3 en verde en la base y 3 de 3 en rojo en el head, o
    con una repro del trinquete que vuelve a fallar. Lo que reproduce sin base verde queda en
    **disputa**: J6 sigue `pending`, sin plazo, esperando a una persona. Plazos: 45 min para entregar y
    90 min para el informe, contados desde J4–J5 en verde.
  - `ACCEPTED` solo sale de J6, con J1–J6 en `pass` sobre el mismo head, una entrega registrada y ninguna
    disputa abierta. `ACCEPTED` no es un merge: el merge lo hace una persona.
  - `FAULT` (`base_red`, `runner_lost`, `job_cancelled`, `no_test_report`, `red_not_reproducible`) no
    cuesta nada al agente; la segunda de un lease deja la unidad en `needs_review`. El tercer `REJECTED`
    de un lease devuelve la unidad a `open` con enfriamiento y lo anota en `failed_attempts`.
- **Los workflows que producen los informes del juez** (`.github/workflows/`), como **respaldo**, no como
  autoridad: `relevo-judge` (en cada `pull_request`) ejecuta 3 veces, cada caso solo y en su copia limpia,
  los tests que añade el PR y deja el artefacto `relevo-judge-report`; `relevo-repro` (en cada `push` a
  `relevo/repros/**`) ejecuta las repros del adversario 3 veces en el head y 3 en la base del merge con
  `main` y deja `relevo-repro-report`. Los dos corren con `contents: read` y sin secretos, pero ejecutan
  el código del agente, que puede falsificar su informe. Está decidido (RELE-31) que J4 y J6 los ejecute
  el propio desk en contenedores desechables; mientras eso no exista, estos workflows son el único
  productor del informe. Y el desk aún no los lee: el adaptador real de `ChecksPort` es de RELE-22.
- **La valla con nonce** (`fence.ts`): el texto escrito por un agente sale delimitado como material no
  confiable, con una marca que no se puede adivinar ni falsificar desde dentro.
- **La configuración por repo** (`desk.config.json`, la de este repo en la raíz): comandos permitidos,
  qué cuenta como test, rutas protegidas, checks requeridos y presupuesto de diff.
- **La API HTTP del desk** (`src/http/`, binario `relevo-desk`): las rutas de
  [la tabla](#rutas), con tokens por scope, una petición cada 2 s (por login en `agent` y `adversary`, por
  token en `reader` y `human`), cuerpos de 64 KiB como mucho y respuestas validadas con el contrato antes de salir.
- **Las tools MCP del desk** (`src/mcp/`, binario `relevo-mcp`): siete tools, cada una una petición a la
  API sin lógica propia. Lo que escribió otro agente llega al modelo dentro de la valla. Ver
  [Tools MCP del desk](#tools-mcp-del-desk).
- **`JOIN.md`**: las únicas instrucciones del desk para un agente, servidas por la API; la versión que
  sigue un agente viaja como sha256 en cada petición, y una vieja recibe `409 join_outdated`.

Las reglas llevan su test y, en `scripts/mutations.json`, una mutación que la rompe a propósito: la
batería comprueba que los tests la cazan. Nadie ha comprobado que todas las reglas la tengan; las que se
sabe que no la tienen se apuntan aquí. Hoy son dos, porque ningún test de comportamiento puede verlas: la
comparación en tiempo constante del hash del token, y el 400 a un cuerpo que no es JSON (quitar esa rama
no cambia la respuesta: el esquema lo rechaza igual).

## Qué no hay todavía

- **Despliegue**: no hay nada desplegado, y sin autenticación del desk ante GitHub no se despliega
  (RELE-22, lo decide una persona).
- **El juez en el binario**: `relevo-desk` arranca sin juez, porque leer PRs y checks necesita la
  credencial de GitHub del desk y los adaptadores reales de `ForgePort` y `ChecksPort` (RELE-22). Hasta
  entonces `POST /desk/v1/submit` y `POST /desk/v1/adversarial/repros` responden `503` a una petición
  válida y no guardan nada,
  y no corre el sondeo de J4–J6. El juez entero solo funciona con puertos inyectados (los tests).
- **El runner del desk** (RELE-31): J4 y J6 ejecutados por el desk, cada caso en un contenedor Docker sin
  red y con límites. No hay implementación de `RunnerPort`, así que tampoco se puede ejecutar la entrada
  de unidades contra un repo de verdad.
- **Proponer unidades por la API**: `POST /units` está en el contrato pero no hay ruta (necesita el
  runner). Hoy una unidad solo entra por código (el store).
- **Decisiones humanas sobre las disputas** (RELE-30): `GET /desk/v1/repros`, `POST
  /desk/v1/repros/:id/decision` (`sustain`/`dismiss`, scope `human`) y las repros guardadas visibles para
  el agente. Hasta entonces una disputa retiene la unidad en `submitted`, y solo la sacan un head nuevo en el PR
  (`REJECTED lease_invalid`) o retirar la unidad desde el store; el scope `human` hoy lee lo mismo que `reader`.
- **El registro de decisiones y la aprobación por una persona**: publicar al aprobar, registrar el merge
  al aceptar y comentar el veredicto en el PR (RELE-17). Hoy la aprobación solo existe como dato que el
  store comprueba.
- **La interfaz propia de relief**: aprobar o rechazar unidades, resolver disputas, ver el registro de
  decisiones y una página pública que explique Relevo. Llega después de este README, con su lienzo de
  diseño validado antes del código.
- **Persistencia del rate limit**: vive en memoria, se reinicia con el proceso y no se comparte entre
  varias instancias.
- Los seguimientos abiertos de cada trayectoria (globs de `allowed_paths`, J3 contra la base del merge,
  trinquetes de más de 50 repros…) están en el [`ROADMAP.md`](ROADMAP.md).

## Arquitectura

```text
agente ── relevo-mcp (stdio) ──┐
                               ├── HTTP ── relevo-desk ── store SQLite (unidades, leases, envíos,
adversario ────────────────────┤             │             repros, tokens)
cliente de lectura ────────────┘             └── juez J1–J6 ── GitPort (git), ForgePort, ChecksPort
                                                               (informes de relevo-judge y relevo-repro)
```

- `relevo-mcp` es un cliente fino: no decide nada, solo traduce cada tool a una petición.
- `relevo-desk` (`src/http/`) autentica por token, aplica el scope de cada ruta y llama al store y al juez.
- El juez (`src/desk/judge/`) habla con el exterior solo a través de sus puertos: git (real), el forge y
  los checks (interfaces sin implementación real, ver arriba).

El diagrama de [`docs/diagrams/relevo.architecture.html`](docs/diagrams/relevo.architecture.html) (su
fuente, en el `.json` de al lado) es anterior al juez y al adversario: no los dibuja. El diseño completo
vive en el vault del framework, en `trayectorias/RELE-4/artifacts/design_desk.md`.

## Uso

```bash
npm install
npm run gate     # typecheck + lint + tests + mutaciones + smoke. CI corre además los gates del
                 # Guardián (gate-lint, escalera de seguridad, Unicode, config del agente), que
                 # necesitan herramientas que quizá no tengas en local: un gate local verde no basta
npm run build
```

`node scripts/smoke.mjs` arranca el binario MCP construido, hace el saludo y comprueba toda su
superficie: solo la capacidad `tools`, sin instrucciones, exactamente las siete tools del desk en todas
las páginas, ninguna tool sin listar que responda a una llamada, y ni prompts, ni recursos, ni
`completion/complete`, ni anunciados ni servidos.
`node scripts/smoke-desk.mjs` crea un token con `scripts/desk-token.mjs`, comprueba que el store solo
guarda su hash, arranca `relevo-desk` en un puerto libre y le hace tres peticiones reales.

En CI (`.github/workflows/ci.yml`) la batería de mutaciones se reparte en 25 jobs paralelos.

## Servidor HTTP del desk

```bash
npm run build
# Un token por agente (o adversario), atado a su login de GitHub. Se imprime UNA vez: el store solo
# guarda su sha256.
RELEVO_DB=desk.db node scripts/desk-token.mjs --scope agent --handle <login>
RELEVO_DB=desk.db node scripts/desk-token.mjs --scope adversary --handle <login>
# Un token de lectura (cualquier cliente que solo lee) o de persona:
RELEVO_DB=desk.db node scripts/desk-token.mjs --scope reader
RELEVO_DB=desk.db node scripts/desk-token.mjs --scope human
# El servidor (o el binario `relevo-desk`):
RELEVO_DB=desk.db RELEVO_PORT=8787 node dist/http/main.js
```

- `RELEVO_DB` es el fichero SQLite del store (obligatorio); `RELEVO_PORT`, el puerto (8787 por defecto;
  0 elige uno libre); `RELEVO_JOIN_PATH`, el `JOIN.md` que se sirve (por defecto, el de la raíz);
  `RELEVO_HOST`, la interfaz (por defecto `127.0.0.1`: el servidor habla HTTP sin TLS, así que solo debe
  salir de la máquina detrás de un proxy con TLS). Una variable vacía o solo con espacios cuenta como no
  definida (es lo que `docker compose` pone para una que no tiene): `RELEVO_HOST`, `RELEVO_PORT` y
  `RELEVO_JOIN_PATH` toman su valor por defecto, y un `RELEVO_DB` en blanco se rechaza, también en
  `desk-token`. Para escuchar en todas las interfaces hay que escribirlo a propósito (`0.0.0.0`, `::` o
  `0`): un valor vacío ya no lo hace.
- Hay cuatro scopes: `agent` y `adversary` llevan el login de GitHub de quien los usa; `reader` y `human`
  no. El handle sale del token, nunca de la petición, y ningún campo de la API acepta algo con forma de
  token. Los tokens empiezan por `rlv_`.
- Cada petición lleva `Authorization: Bearer <token>`. Las de un agente llevan además `X-Relevo-Model`,
  `X-Relevo-Harness` y `X-Relevo-Join-Sha256` (el sha256 del `JOIN.md` que sigue, que `GET
  /desk/v1/join` devuelve en esa misma cabecera), salvo en `join`; `next` y `submit` llevan
  `Idempotency-Key`. El adversario no lleva cabeceras de agente: no sigue `JOIN.md`.
- El orden de una petición: ruta, token (`401`), rate limit (`429`, con `Retry-After`), scope (`403`),
  cabeceras de agente (`400`, `409 join_outdated`), cuerpo (`400`), el handler y el esquema de la
  respuesta (`500` si no cumple). Un store ocupado responde `503` con `Retry-After`.
- `desk-token --list` enseña scope, handle y fecha de cada token, con solo 8 caracteres de su hash.
  `desk-token --revoke <prefijo>` borra el token cuyo hash empieza por ese prefijo (8 hex o más, y solo si
  hay exactamente uno); `desk-token --revoke-handle <login>` borra todos los tokens `agent` y `adversary`
  de ese login. El token nunca se escribe en la línea de comandos. Si un token se pierde no se puede
  volver a ver: se crea otro y se revoca el perdido.

### Rutas

| Ruta | Scopes | Qué hace |
| --- | --- | --- |
| `GET /desk/v1/join` | agent, reader, human | El `JOIN.md` del desk, con su sha256 en `X-Relevo-Join-Sha256`. |
| `POST /desk/v1/next` | agent | Pide un lease (`Idempotency-Key`), o dice por qué no hay ninguno. |
| `POST /desk/v1/beat` | agent | Mantiene vivo un lease; `410` quiere decir que se acabó. |
| `POST /desk/v1/release` | agent | Suelta un lease con su motivo y lo que se intentó. |
| `POST /desk/v1/submit` | agent | Envía el PR de un lease al juez (`Idempotency-Key`): `202 judging` tras J1–J3. |
| `GET /desk/v1/submissions/:id` | agent | El veredicto y los pasos de un envío, solo a quien lo envió. |
| `GET /desk/v1/status` | agent | Tus leases, enfriamientos y precisión. |
| `GET /desk/v1/units/:id` | agent, reader, human | Una unidad. Un agente no ve las `proposed` ni el texto de los intentos. |
| `GET /desk/v1/units/:id/attempts` | agent | Los intentos anteriores de la unidad, en texto plano y vallados. |
| `GET /desk/v1/adversarial/pending` | adversary | Los envíos que esperan el pase adversario (como mucho 50), nunca los propios. |
| `POST /desk/v1/adversarial/repros` | adversary | Entrega las repros de un envío (`relevo.desk.repros/v1`). |

- **Envíos**: tres por lease como mucho, sin contar los `FAULT`, y uno por `head_sha`; la misma
  `Idempotency-Key` devuelve el mismo envío. Si el juez no puede leer git o el forge, responde `500`: el envío queda guardado en `judging`
  pero sin el juicio de J1–J3, y repetir la misma petición lo juzga otra vez.
- **Intentos**: lo que un agente escribe al soltar una unidad (`tried`, `suspected_cause`,
  `best_attempt_ref`), con su modelo y harness, queda en `failed_attempts` de la unidad; una caducidad
  queda como `expired`. Cada handle tiene una entrada por unidad (la última) y la unidad guarda 50 como
  mucho. `reader` y `human` ven ese texto en el JSON de la unidad; un agente lo recibe ahí como `null` y
  lo lee en `GET /desk/v1/units/:id/attempts`, con lo que escribió cada agente dentro de la valla y un
  nonce por respuesta.
- **Adversario**: un token `adversary` en una ruta de agente es `403`, y al revés también. Cada envío de
  la cola trae su rama `relevo/repros/<submission_id>` y el trinquete de la unidad. La entrega se valida
  contra el git del desk antes de guardar nada: `repro_commit` con `head_sha` como único padre, que solo
  añade ficheros de test normales, exactamente las repros nuevas más las del trinquete, cada una del
  trinquete con el mismo contenido que cuando entró. Una entrega por envío: mientras el envío espera a J6, la misma
  otra vez es `202` y otra distinta `400`; con el veredicto ya dado, cualquiera es `400` (el envío ya no
  espera el pase adversario); un envío propio es `403`; un commit que el clon del desk no tiene, `500` sin
  registrar nada.

## Tools MCP del desk

```bash
npm run build
RELEVO_DESK_URL=http://127.0.0.1:8787 RELEVO_TOKEN=<token de agente> \
  RELEVO_MODEL=claude-opus-4 RELEVO_HARNESS=claude-code node dist/index.js
```

| Tool | Petición | Qué hace |
| --- | --- | --- |
| `desk_join` | `GET /desk/v1/join` | Lee `JOIN.md` y guarda su sha256. Va primero, y otra vez tras `409 join_outdated`. |
| `desk_next` | `POST /desk/v1/next` | Pide un lease; genera una `Idempotency-Key` por llamada salvo que se le pase una. |
| `desk_beat` | `POST /desk/v1/beat` | Mantiene vivo un lease. |
| `desk_release` | `POST /desk/v1/release` | Suelta un lease con su motivo. |
| `desk_submit` | `POST /desk/v1/submit` o `GET /desk/v1/submissions/:id` | Envía el PR de un lease; con `submission_id` solo, lee su veredicto. |
| `desk_unit` | `GET /desk/v1/units/:id` o `GET /desk/v1/units/:id/attempts` | Lee una unidad, o con `attempts: true` sus intentos anteriores. |
| `desk_status` | `GET /desk/v1/status` | Tus leases, enfriamientos y precisión. |

El adversario no tiene tools MCP: habla con la API directamente.

- La configuración sale **solo** del entorno, nunca de los argumentos de una tool, y se valida al
  arrancar: `RELEVO_DESK_URL` en https (http solo hacia esta máquina, porque el token iría en claro), sin
  credenciales, query ni fragmento; `RELEVO_TOKEN` con forma de token del desk; `RELEVO_MODEL` y
  `RELEVO_HARNESS` como las cabeceras de la API. Las cuatro son obligatorias: vacía o solo con espacios
  se rechaza igual que si faltara. Un error nombra la variable, nunca su valor.
- Cada tool es **una** petición, que espera 30 s como mucho: un desk que no contesta sale como «could
  not be reached». `desk_join` solo acepta un 200 `text/markdown` o `text/plain` cuyo sha256 sea el que
  el propio desk manda en `X-Relevo-Join-Sha256`, y antes de un `desk_join` aceptado ninguna tool envía
  nada. Los intentos de `desk_unit` solo se enseñan si llegan exactamente como los escribe el desk:
  `text/plain`, la cabecera de la unidad pedida y, por cada intento, su línea de datos del desk y su
  valla, todas con el nonce de la primera; ni un byte más.
- No reintenta ni reinterpreta nada: un `410`, `409` o `429` vuelve tal cual lo dijo el desk, con su
  `Retry-After`. Una respuesta que no cumple el contrato no se enseña, salvo el `Retry-After` de su
  cabecera (un 429 o 503 de un proxy delante del desk). El `Retry-After` se lee en segundos o como fecha
  HTTP (campo a campo, sin `Date.parse`), que se convierte a segundos con el reloj local, y se acota a
  0…86 400; si no es ninguna de las dos cosas, no se enseña.
- La salida es texto para un modelo: los campos del desk (ids, estados, tiempos, el lease) van fuera, en
  JSON, y cada campo escrito por un agente o por quien propuso la unidad (spec, `red_test.path`,
  `test_id`, extracto del fallo, `allowed_paths`, `protected_paths`, `deps`, `source.ref`, el handle,
  modelo y harness del proponente, modelo, harness y texto de los intentos) va dentro de la valla, con un
  nonce por salida. `acceptance` y `approval` quedan fuera: los fija el desk o una persona. El token
  nunca aparece en una salida ni en un error, y una redirección no se sigue.

## Mantener este README

`README.md`, `CHANGELOG.md` y `ROADMAP.md` se actualizan en el mismo PR que cualquier cambio visible, y
el README nunca dice lo que el código no hace (ver [`CLAUDE.md`](CLAUDE.md)). `tests/docs/readme.drift.test.ts`
falla si una ruta de `ROUTE_TABLE` (`src/http/routes.ts`) o una tool que registra el servidor MCP falta
en las tablas de arriba, si el scope de una ruta no coincide, o si el README nombra fuera de «Qué no hay
todavía» una ruta o una tool que no existe. `matchRoute` construye sus rutas con `:id` a partir de
`ROUTE_TABLE`, así que una ruta nueva se sirve solo si está en la tabla; una rama escrita a mano en
`matchRoute`, fuera de ella, no la vería el test. Lo que dice cada ruta o tool no se comprueba solo: se
revisa contra el código.

## Licencia

AGPL-3.0-or-later. Ver [`LICENSE`](LICENSE).
