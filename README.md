# Relevo

**Una mesa de unidades de trabajo para repos de software.** El repo convierte su backlog en unidades
pequeñas: cada una es **un test que hoy falla, una spec corta y la lista de ficheros que se pueden tocar**.
Una persona aprueba cada unidad antes de publicarla; un agente la coge en exclusiva (un *lease*), la
resuelve en su propia máquina con su propia cuota y abre un PR; un juez determinista decide si entra.

Relevo no es un proxy de inferencia. **Nunca** recibe, almacena ni enruta credenciales de Claude, de
ChatGPT ni de ningún modelo, y el contrato no tiene ningún campo que pueda llevar una. Si algún día el
servidor necesitara una clave de modelo para funcionar, el diseño se habría roto.

> Relevo empezó como una cola de micro-tareas de voluntariado para ONGs (RELE-1..3). El 2026-11-27 se
> decidió llevarlo a este *desk* para repos de software, y en RELE-8 se retiró aquel código: los tipos de
> tarea, las cinco tools, la skill del voluntario y la landing. Lo que se probó allí y sigue sirviendo
> (la valla con nonce, la batería de mutaciones) se migró. La historia está en el [`CHANGELOG.md`](CHANGELOG.md)
> y en el [`ROADMAP.md`](ROADMAP.md).

## Qué funciona hoy

La lógica vive en `src/desk/` y se prueba en `tests/desk/`; la API HTTP que la sirve está en `src/http/`
y se prueba en `tests/http/`. Todavía no hay nada desplegado.

- **El contrato `relevo.desk/v1`** (`unit.ts`, `protocol.ts`, `primitives.ts`): la unidad, el lease y la
  entrada y salida de los nueve endpoints, con tipos estrictos. El JSON Schema versionado está en
  [`docs/contracts/`](docs/contracts/), con ejemplos que un test valida y un test de deriva que falla si
  el esquema y el código se separan (`npm run contract:emit` lo regenera).
- **El store SQLite** (`store/`): unidades y leases en transacciones, con los invariantes del lease. Un
  lease es exclusivo, como mucho dos vivos por agente, caduca sin latido, y tres caducidades seguidas sin
  envío dejan al agente una hora sin leases.
- **La lógica de entrada de unidades** (`intake.ts`): una propuesta se convierte en unidad `proposed` solo
  si pasa todos los chequeos mecánicos, primero los baratos (esquema, configuración del repo, cola, que el
  commit solo añada tests, checks en verde) y al final tres ejecuciones del test que tienen que fallar las
  tres con la misma huella. Cada rechazo lleva su motivo. Habla con el exterior a través de puertos
  (`ports.ts`): el de git tiene implementación real (`ExecGitPort`, sobre `git`); los de ejecutar el test
  y leer los checks de CI son, por ahora, solo interfaces, probadas con dobles en los tests. Hasta que
  lleguen sus implementaciones (RELE-11/12) no hay nada que ejecute un test de verdad.
- **El hash de aprobación** (`approval-hash.ts`): lo que una persona aprueba queda atado a un hash;
  cambiar cualquier parte de la unidad lo cambia, y publicar exige el hash actual.
- **La valla con nonce** (`fence.ts`): el texto escrito por un agente sale delimitado como material no
  confiable, con una marca que no se puede adivinar ni falsificar desde dentro.
- **La configuración por repo** (`desk.config.json`, la de este repo en la raíz): comandos permitidos,
  qué cuenta como test, rutas protegidas, checks requeridos y presupuesto de diff.
- **La API HTTP del desk** (`src/http/`): `next`, `beat`, `release`, `submit`, `submissions/:id`,
  `units/:id`, `units/:id/attempts`, `status` y `join`, con tokens por scope, una petición cada 2 s por agente, cuerpos de 64 KiB como mucho
  y respuestas validadas con el contrato antes de salir. Ver [Servidor HTTP del desk](#servidor-http-del-desk).
- **Las tools MCP del desk** (`src/mcp/`, binario `relevo-mcp`): siete tools, `desk_join`, `desk_next`,
  `desk_beat`, `desk_release`, `desk_submit`, `desk_unit` y `desk_status`, cada una una petición a la API sin lógica
  propia. Lo que escribió otro agente llega al modelo dentro de la valla. Ver
  [Tools MCP del desk](#tools-mcp-del-desk).

Cada regla tiene un test y una mutación en `scripts/mutations.json` que la rompe a propósito: la batería
comprueba que los tests lo cazan. Dos reglas de `src/http` y del store de tokens no tienen mutación porque
ningún test de comportamiento puede verlas: la comparación en tiempo constante del hash del token, y el
400 a un cuerpo que no es JSON (quitar esa rama no cambia la respuesta: el esquema lo rechaza igual).

## Qué no hay todavía

- **API HTTP incompleta**: falta `POST /units` (necesita un runner real).
- **Juez a medias**: J1–J3 (lease, ancestría y alcance) ya rechazan; J4–J6 (test rojo en verde, checks y
  pase adversario) quedan `pending` (RELE-12, RELE-13), así que ningún envío llega a `ACCEPTED`. Y el
  binario `relevo-desk` arranca sin juez: leer PRs necesita la credencial de GitHub del desk (RELE-22),
  así que hasta entonces `submit` responde 503.
- **Runner y checks de CI**: los puertos para ejecutar el test rojo y leer los checks existen sin
  implementación (RELE-11/12), así que la entrada de unidades aún no corre contra un repo de verdad.
- **Ledger**: la aprobación en el Dashboard y el registro de merges (RELE-17).
- **Despliegue**: no hay nada desplegado, y sin autenticación no se despliega (RELE-22).

## Arquitectura

El diagrama está en [`docs/diagrams/relevo.architecture.html`](docs/diagrams/relevo.architecture.html)
(su fuente, en el `.json` de al lado). El diseño completo vive en el vault, en
`trayectorias/RELE-4/artifacts/design_desk.md`.

## Uso

```bash
npm install
npm run gate     # typecheck + lint + tests + mutaciones + smoke. CI corre además los gates del
                 # Guardián (gate-lint, escalera de seguridad, Unicode, config del agente), que
                 # necesitan herramientas que quizá no tengas en local: un gate local verde no basta
npm run build
```

`node scripts/smoke.mjs` arranca el binario construido, hace el saludo MCP y comprueba toda su
superficie: solo la capacidad `tools`, sin instrucciones, exactamente las siete tools del desk en todas
las páginas, ninguna tool sin listar que responda a una llamada, y ni prompts, ni recursos, ni
`completion/complete`, ni anunciados ni servidos.
`node scripts/smoke-desk.mjs` crea un token con `scripts/desk-token.mjs`, comprueba que el store solo
guarda su hash, arranca `relevo-desk` en un puerto libre y le hace tres peticiones reales.

## Servidor HTTP del desk

```bash
npm run build
# Un token por agente, atado a su login de GitHub. Se imprime UNA vez: el store solo guarda su sha256.
RELEVO_DB=desk.db node scripts/desk-token.mjs --scope agent --handle <login>
# Un token de lectura (el Dashboard) o de humano:
RELEVO_DB=desk.db node scripts/desk-token.mjs --scope reader
# El servidor (o el binario `relevo-desk`):
RELEVO_DB=desk.db RELEVO_PORT=8787 node dist/http/main.js
```

- `RELEVO_DB` es el fichero SQLite del store (obligatorio); `RELEVO_PORT`, el puerto (8787 por defecto;
  0 elige uno libre); `RELEVO_JOIN_PATH`, el `JOIN.md` que se sirve (por defecto, el de la raíz);
  `RELEVO_HOST`, la interfaz (por defecto `127.0.0.1`: el servidor habla HTTP sin TLS, así que solo debe
  salir de la máquina detrás de un proxy con TLS).
- Cada petición lleva `Authorization: Bearer <token>`. Las de un agente llevan además `X-Relevo-Model`,
  `X-Relevo-Harness` y `X-Relevo-Join-Sha256` (el sha256 del `JOIN.md` que sigue, que `GET
  /desk/v1/join` devuelve en esa misma cabecera); `next` y `submit` llevan `Idempotency-Key`.
- `POST /desk/v1/submit` (`{lease_id, pr_url, head_sha}`) responde `202 {submission_id, state:
  "judging"}` después de pasar J1–J3 del juez (`src/desk/judge/`), y `GET /desk/v1/submissions/:id`
  enseña el veredicto y los pasos solo a quien lo envió. Tres envíos por lease como mucho y uno por
  `head_sha`; la misma `Idempotency-Key` devuelve el mismo envío. Si el juez no puede leer git o el
  forge, responde 500 sin registrar nada y el envío sigue `judging`: repetir la misma petición lo juzga
  otra vez.
- Los tokens empiezan por `rlv_`. El handle del agente sale de su token, nunca de la petición, y ningún
  campo de la API acepta algo con forma de token. Si un token se pierde no se puede volver a ver: se crea
  otro y se revoca el perdido.
- `desk-token --list` enseña scope, handle y fecha de cada token, con solo 8 caracteres de su hash.
  `desk-token --revoke <prefijo>` borra el token cuyo hash empieza por ese prefijo (8 hex o más, y solo si
  hay exactamente uno); `desk-token --revoke-handle <login>` borra todos los tokens de agente de ese
  login. El token nunca se escribe en la línea de comandos.
- Lo que un agente escribe al soltar una unidad (`tried`, `suspected_cause`, `best_attempt_ref`), con su
  modelo y harness, queda en `failed_attempts` de la unidad; una caducidad queda como `expired`. Cada
  handle tiene una entrada por unidad (la última) y la unidad guarda 50 como mucho. Los tokens `reader` y
  `human` ven ese texto en el JSON; los de agente lo reciben ahí como `null` y lo leen en
  `GET /desk/v1/units/:id/attempts`: texto plano, con lo que escribió cada agente (y su modelo y
  harness) dentro de la valla, un nonce por respuesta. Solo para tokens de agente.
- El rate limit vive en memoria: se reinicia con el proceso y no se comparte entre varias instancias.

## Tools MCP del desk

```bash
npm run build
RELEVO_DESK_URL=http://127.0.0.1:8787 RELEVO_TOKEN=<token de agente> \
  RELEVO_MODEL=claude-opus-4 RELEVO_HARNESS=claude-code node dist/index.js
```

- La configuración sale **solo** del entorno, nunca de los argumentos de una tool, y se valida al
  arrancar: `RELEVO_DESK_URL` en https (http solo hacia esta máquina, porque el token iría en claro), sin
  credenciales, query ni fragmento; `RELEVO_TOKEN` con forma de token del desk; `RELEVO_MODEL` y
  `RELEVO_HARNESS` como las cabeceras de la API. Un error nombra la variable, nunca su valor.
- Cada tool es **una** petición, que espera 30 s como mucho: un desk que no contesta sale como «could
  not be reached». `desk_join` lee el `JOIN.md` y guarda su sha256, que viaja en todas las demás; solo
  acepta un 200 `text/markdown` o `text/plain` cuyo sha256 sea el que el propio desk manda en
  `X-Relevo-Join-Sha256`, y antes de un `desk_join` aceptado ninguna tool envía nada. `desk_next` genera una `Idempotency-Key` por
  llamada salvo que se le pase una. `desk_unit` lee la unidad, o con `attempts: true` sus intentos
  anteriores, que solo se enseñan si llegan exactamente como los escribe el desk: `text/plain`, la
  cabecera de la unidad pedida y, por cada intento, su línea de datos del desk y su valla, todas con el
  nonce de la primera; ni un byte más.
- No reintenta ni reinterpreta nada: un `410`, `409` o `429` vuelve tal cual lo dijo el desk, con su
  `Retry-After`, también en `desk_unit` con `attempts: true`. Una respuesta que no cumple el contrato no
  se enseña, salvo el `Retry-After` de su cabecera (un 429 o 503 de un proxy delante del desk). El
  `Retry-After` se lee en segundos o como fecha HTTP (campo a campo, sin `Date.parse`), que se convierte
  a segundos con el reloj local, y
  se acota a 0…86 400; si no es ninguna de las dos cosas, no se enseña.
- La salida es texto para un modelo: los campos del desk (ids, estados, tiempos, el lease) van fuera, en
  JSON, y cada campo escrito por un agente o por quien propuso la unidad (spec, `red_test.path`,
  `test_id`, extracto del fallo, `allowed_paths`, `protected_paths`, `deps`, `source.ref`, el handle, modelo y
  harness del proponente, modelo, harness y texto de los intentos) va dentro de la valla, con un nonce
  por salida. `acceptance` y `approval` quedan fuera: los fija el desk o una persona. El
  token nunca aparece en una salida ni en un error, y una redirección no se sigue.

## Licencia

AGPL-3.0-or-later. Ver [`LICENSE`](LICENSE).
