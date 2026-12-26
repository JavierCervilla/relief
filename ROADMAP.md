# Roadmap — Relevo

Estado a 2026-12-05. Una casilla se marca en el **mismo PR** que trae el trabajo, así que marcado quiere
decir *probado y de camino a `main`*, nunca "lo tengo casi".

## Pivote — Relevo como desk para repos de software (épica RELE-4)

El 2026-11-27 Javier decidió llevar Relevo a un *desk* de unidades de trabajo para repos de software: un
test en rojo + una spec corta + los ficheros que se pueden tocar; un agente la coge en exclusiva y un juez
determinista decide. Diseño en el vault (`trayectorias/RELE-4/artifacts/design_desk.md`).

- [x] **RELE-5 · El contrato `relevo.desk/v1`**: tipos estrictos de la unidad, el lease y los nueve
      endpoints, JSON Schema versionado en `docs/contracts/` con test de deriva, y ejemplos verificados
- [x] **RELE-6 · Store transaccional SQLite con los invariantes del lease** (I3, I4, I5, I12, I14), cada uno
      con su mutación vista en rojo
- [x] **RELE-24 · Fix forward del store**: revivir respeta I4 e I14, `status` no corta los enfriamientos,
      y dos mutantes supervivientes cazados
- [x] **RELE-7 · Hash de aprobación y validación mecánica de propuestas** (I2, I11): `desk.config.json`,
      `POST /units` sin humano con motivo tipado, `GitPort` real sobre `git` y `publish` atado al hash
- [x] **RELE-8 · Retirar la superficie de voluntariado y migrar los invariantes probados**: fuera los
      tipos de tarea, las cinco tools, la skill del voluntario y la landing; la valla con nonce pasa a
      `src/desk/fence.ts` con sus mutaciones, y el binario MCP arranca sin tools hasta RELE-10
- [x] **RELE-25 · Fix forward de la retirada**: `required_checks` solo acepta checks que existen en
      `main`, y el smoke fija toda la superficie MCP del binario
- [x] **RELE-26 · Fix forward: parser YAML real y superficie MCP completa**: el pin de
      `required_checks` razona sobre el árbol de `ci.yml`, y el smoke ve instrucciones, páginas y métodos
      no anunciados
- [x] **RELE-9 · API HTTP del desk con tokens por scope y rate limit**: `node:http` sin dependencias
      nuevas, tokens guardados solo como hash, el handle sale del token, una petición cada 2 s por
      agente, cuerpo máximo de 64 KiB, respuestas validadas antes de salir y `JOIN.md` v1
- [x] **RELE-10 · Tools MCP del desk**: seis tools como cliente fino de la API, configuradas solo por
      entorno, sin reintentos; la valla en `GET /desk/v1/units/:id/attempts` y en la salida de las tools
- [x] **RELE-27 · Fix forward de las tools MCP**: `deps` dentro de la valla, `Retry-After` como fecha
      HTTP y la respuesta de intentos solo se enseña con la forma vallada del desk
- [x] **RELE-11 · Juez J1–J3: lease, ancestría y alcance calculado desde git**: `submit` y
      `submissions/:id`, el envío ligado al lease (tres como mucho, uno por head), `desk_submit` y J4–J6
      en `pending`
- [x] **RELE-12 · Juez J4–J5, veredicto por head SHA y FAULT**: J4 (el test rojo 3 de 3, sobre el
      informe `relevo.judge-report/v1`) y J5 (checks de aceptación, `base_red` frente a `ci_red`) en un
      sondeo con plazo de 60 min; FAULT sin coste para el agente y `needs_review` a la segunda; tercer
      `REJECTED` → `open` con enfriamiento y en `failed_attempts`; `release` I12 rechazado en juicio (H9)
- [x] **RELE-28 · Workflow `relevo-judge` en `relief`**: el job que produce el informe que lee J4 (los
      tests añadidos por el PR, 3 veces, en el artefacto `relevo-judge-report` del run del head; solo
      `pull_request`, `contents: read`, sin secretos, la salida de vitest tras `::stop-commands::`)
- [x] Antes de que un agente pueda proponer unidades: limitar las `*` por segmento en `RepoGlobSchema`
      (los globs de `allowed_paths` ya casan con minimatch 11, que no se cuelga) *(RELE-52: 5 por
      segmento, contadas tras expandir las llaves)*
- [ ] Seguimiento de RELE-11: J3 contra la base del merge en vez de `unit_commit..head` literal (hasta
      entonces, tras un `base_red` el agente no puede mergear `main`); acotar los envíos sobre leases
      desconocidos o ajenos más allá del rate limit (L2)
- [ ] Seguimiento de RELE-12: `gate_red` (separar gates de tests en `desk.config.json`) y
      `red_not_reproducible` (con el re-base de la unidad); contar FAULT por unidad entre leases; H4:
      si `main` no termina nunca su ejecución de un check rojo en el head, el plazo convierte un rojo
      conocido en `FAULT runner_lost` (dos veces, `needs_review` sin un solo `REJECTED`); el arreglo
      probable es caer, al plazo, en la conclusión de ese check sobre el `base_sha` de la unidad (repro en
      `it.fails`)
- [ ] Arreglo hacia delante de RELE-12 (H8): un envío sobre un lease propio caducado pero aún
      revivible (nadie ha tomado la unidad) responde `410 lease_lost`, y JOIN manda abandonar ante un
      410 aunque el siguiente latido lo reviviría; `goneLease` debe distinguir lo revivible como ya hace
      `standing` (repro en `it.fails`). Decidir además si la racha I14 cuenta una caducidad aplazada
      cuando llega su veredicto aunque entretanto hubo una liberación `out_of_time`
- [ ] Arreglo hacia delante de RELE-28 (H4): en la copia limpia de cada caso, `node_modules` es un
      enlace y git lo lista como sin seguimiento, así que un test rojo sobre el estado de git del repo
      se rechazaría con el arreglo correcto (repro en `it.fails`). Además: un test que deje un
      directorio de solo lectura podría impedir borrar la copia en el runner (usuario no root) y dejar
      el juez sin informe; y con 46 casos el juez ya usa el 69 % de su plazo de 10 min, a vigilar en
      el dogfood
- [x] **RELE-13 · Juez J6: repros del pase adversario re-ejecutadas por el desk**: scope `adversary`
      (cola de envíos y entrega `relevo.desk.repros/v1`, validada contra git: solo tests añadidos sobre
      el head), J6 sobre el informe `relevo.repro-report/v1` (rotura solo con base 3/3 en verde y head
      3/3 en rojo; lo demás que reproduce, `disputed`), trinquete de la unidad fuera de
      `approved_hash`, plazos de 45 y 90 min y el primer `ACCEPTED`
- [x] **RELE-29 · Workflow `relevo-repro` en `relief`**: el job que produce el informe que lee J6 (las
      repros añadidas por `repro_commit`, 3 veces en el head y 3 en la base del merge con `main`, cada
      ejecución en su copia limpia; solo `push` a `relevo/repros/**`, `contents: read`, sin secretos).
      Visto en un push real a `relevo/repros/rele29-probe` (run 46926735157, 27 s, informe aceptado
      por `parseReproReport`)
- [ ] Seguimiento de RELE-30: las repros guardadas, visibles para el agente (REST vallado y
      `desk_unit`). Y lo visto en el pase adversario de RELE-29: un caso del trinquete que vuelve
      `skipped` en el head se lee como que aguanta (ni rotura ni FAULT); debería leerse como no leído
- [ ] Seguimiento de RELE-13: un trinquete de más de 50 repros no cabe en el esquema de la cola
      (`kept` hasta 50) ni en lo que lee el puerto de git (`MAX_BLOBS_READ`), así que la cola daría
      `500` y ninguna entrega podría llevarlo; y la misma entrega repetida después del veredicto
      responde `400` en vez de `202`
- [x] **RELE-33 · El README al día y sin mentir**: reescrito contra el código, con todas las rutas
      (y sus scopes) y todas las tools, un test de deriva que falla si faltan o sobran, y la regla en
      `CLAUDE.md`: README, CHANGELOG y ROADMAP en el mismo PR que cualquier cambio visible
- [x] **RELE-34 · Una variable de entorno vacía es una variable sin definir**: `RELEVO_HOST`,
      `RELEVO_PORT` y `RELEVO_JOIN_PATH` en blanco toman su valor por defecto (el desk ya no escucha en
      todas las interfaces con `RELEVO_HOST=""`), y `RELEVO_DB` en blanco se rechaza también en
      `desk-token`
- [x] RELE-31 · El runner del desk: `DockerRunner`, una implementación real de `RunnerPort` que corre cada
      comando en un contenedor Docker desechable, sin red y con límites de CPU, memoria, procesos y tiempo
- [x] **RELE-52 · Proponer unidades por la API**: `POST /desk/v1/units` con un scope `proposer` propio
      (store v9), que solo llega a esa ruta y a `join`; la propuesta pasa por la entrada de unidades y
      queda `proposed` hasta que una persona la publica; `409 proposal_refused` con el motivo tipado, la
      cola (I11) por proponente, y la tool MCP `propose_unit`
- [x] Seguimiento de RELE-52: ~~`relevo-desk` no conecta todavía el runner ni los checks a la ruta~~
      (hecho en RELE-57); comprobar que cada unidad de `deps` existe (RELE-27 H4, hecho en RELE-23 U3)
- [x] **RELE-54 · Una sola cuenta de GitHub**: el handle de los tokens `agent`, `adversary` y `proposer`
      es un nombre del desk, no un login; J1 atribuye el PR por su rama `relevo/leases/<lease_id>`, no por
      su autor; adversario distinto del autor y los límites, por nombre. El adaptador real del forge
      (RELE-22) debe devolver la rama del head (`headRef`)
- [ ] RELE-55 · Forja propia sobre git (Forgejo + Forgejo Actions, adaptador de ForgePort/ChecksPort),
      épica posterior
- [x] RELE-19 · La skill `relevo-desk` y `relevo-client`: el rol que trabaja unidades y el que las propone,
      con un cliente que espera un lease según `retry_after_s` y late en segundo plano hasta un `410`
- [x] **RELE-53 · El desk ejecuta J4 y J6 con el runner**: el test rojo 3 veces en el head y cada repro 3
      veces en `repro_commit` y 3 en su base (con los ficheros de repro copiados por el `overlay` del
      runner), fuera de la pasada del sondeo y de una en una. Javier eligió (2026-12-19) que el desk lea
      solo el runner: los workflows `relevo-judge` y `relevo-repro` siguen en el repo sin que nadie los lea
- [x] **RELE-79 · El veredicto dice lo que J1–J6 no miró**: un `ACCEPTED` lleva `unreviewed` (deriva de
      plan, juicio de alcance y forma de UI), y el esquema no valida uno sin él
- [x] **RELE-82 · El carril para trabajo sin test rojo**: la unidad `chore`, sin J4 ni J6, con criterios que
      lee una persona y lo no probado declarado en `unreviewed`; cuenta aparte en la señal de la migración
- [x] **RELE-84 · El carril `chore` también en J6**: `not_applicable` rechazado en el envío de otra unidad
      por las tres vías que escriben pasos, y una `chore` nunca entra en la cola del adversario
- [ ] Seguimiento de RELE-53: borrar los workflows `relevo-judge` y `relevo-repro`, sus scripts y tests,
      y la lectura de artefactos de `GithubChecks` (`judgeReport`, `reproReport`); guardar en el store lo
      que corre el runner, para que un desk reiniciado no lo repita; un hueco para la entrada de unidades
      mientras corren J4 y J6 (hoy recibe `503`)
- [ ] Lo que quedaba del RELE-17 original (replanteado en RELE-37 como registro propio, abajo): el
      comentario del veredicto en el PR y los `accepted` en `max_in_review` (I11). El `desk_merge` sale
      del alcance: el merge lo hace una persona en GitHub
- [x] **RELE-59 · Imagen y compose para Dokploy**: `Dockerfile` con targets `desk` y `runner`, compose con
      el runner en una red interna y el socket de Docker, y un clon que se mantiene al día con `fetch`
      cada 60 s (también trae `refs/heads/relevo/repros/*`)
- [ ] RELE-22 · Despliegue en Dokploy con auth *(lo decide una persona)*. Hecho en código: los adaptadores
      de GitHub del forge y de los checks (tiempo límite por llamada que cancela la petición, 404 que solo
      es `null` si el repo responde, lectura de los artefactos `relevo-judge-report` y
      `relevo-repro-report` con tope), `RELEVO_GITHUB_TOKEN` validado, `headRepo` en J1 y el plazo de 25 s
      de la entrada de propuestas; `relevo-desk` construye el juez y la entrada (RELE-57). Falta: desplegarlo
      (la imagen y el compose están en RELE-59); y el token
      `adversary` de nuestro `qa-adversario` se acuña en el despliegue; los informes `relevo-judge` y
      `relevo-repro` se aceptan solo de la app y del workflow esperados (hoy el desk lee cualquier run
      con ese nombre)
- [x] **RELE-56 · Adaptadores de GitHub endurecidos antes de conectar el juez**: informe atado al último
      intento del run, redirección del artefacto solo a los hosts de almacenamiento de GitHub, tope propio
      de 32 MiB por página de check runs, un plazo para todo el listado, 10 páginas llenas caben, lectura
      entre páginas comprobada, y el reintento reutiliza el `npm ci` en curso
- [x] **RELE-57 · El runner en su propio servicio, y el desk construye el juez y la entrada**:
      `relevo-runner` (el único con Docker, `POST /run` con secreto compartido en tiempo constante, una
      ejecución a la vez, cuerpos con tope y validados, cancelación al cortar la conexión), `HttpRunner` en
      el desk (cualquier fallo es una ejecución perdida, nunca un veredicto) y `relevo-desk` que construye
      el juez y la entrada con `RELEVO_GITHUB_TOKEN` y `RELEVO_RUNNER_URL`
- [x] **RELE-58 · El juez endurecido antes de conectarlo**: tope propio de 32 MiB por página de runs de
      workflow (RELE-56 H8), el run elegido se vuelve a leer antes de dar su informe (H9), un reintento
      con el runner ocupado espera en vez de rechazarse y el respaldo de `HttpRunner` es de 290 s reales
      (RELE-57 A4/A11), plantillas rellenadas en una pasada (A2) y `_` en un nombre de una sola etiqueta
      (A6)
- [ ] Seguimiento de RELE-57: topes de `DockerRunner` configurables en `relevo-runner` (los clones del desk y del
      runner ya los mantiene al día el entrypoint de RELE-59)
- [x] RELE-23 · Bucle MVP de dogfood sobre `relief`: el desk desplegado juzgó tres unidades reales de este repo y
      se vieron `ACCEPTED`, `scope_violation`, `adversarial_break` y un `FAULT` real; Javier mergeó las tres aceptadas
- [x] **RELE-61 · Que un flake no decida el veredicto**: tres tests sensibles a la carga arreglados (dos
      timeouts y el ratio de A6), la prueba de RH80 que sobrevivía por azar, la batería con una sola pasada
      sin mutar por PR y un único check obligatorio, y J5 que repite una vez los jobs fallidos antes de cobrar
- [x] **RELE-65 · Fix forward de #45**: la batería vuelve a medir (A12 fuera de las ejecuciones con mutante), se
      restaura sola al interrumpirla, y J5 no cobra un rojo que la repetición ya ha arreglado
- [x] RELE-62 · Una batería de mutaciones barata: solo los tests relacionados con cada mutante, 15 repartos en vez
      de 60, en cada PR solo lo que toca su diff (leído por los dos lados) y la batería entera cada noche con
      bisección del culpable; en el desk, J5 compara con la rama por defecto del repo (sin `staging` ni override,
      decisión del 2026-12-16)
- [x] RELE-64 · El lienzo vivo solo vigila lo que pinta pantallas: el juez, el adaptador de GitHub, la entrada y el
      runner fuera del gate «Living canvas», para que una unidad del desk no deje `main` en rojo
- [x] RELE-68 · El test del lienzo vivo fija el handler exacto de cada ruta de la web, sus sub-rutas con plantilla
      y todo lo que importa la web
- [x] RELE-63 · Merge automático al aceptar un envío: `auto_merge` por repo (apagado por defecto), squash merge del
      commit juzgado, y un merge que no sale deja el PR para una persona con su motivo
- [x] RELE-69 · El merge automático del desk, endurecido: comparación desde la rama por defecto, merges hacia
      otra rama, límites secundarios y un token que deja de ver el repo
- [x] RELE-67 · La batería de un PR sigue lo que un test lee por ruta (datos fuera de `tests/`, carpetas, helpers),
      sin seguir código ni docs; y los menores de CodeRabbit en #48 (push de varios commits, rutas no ASCII, bisección).
- [x] RELE-66 · El agente sabe cuánto tiempo le queda: `next` y `beat` devuelven `now` y `remaining_s`, y `JOIN.md`
      le dice que planifique con eso y no con su reloj
- [x] **RELE-71 · Peticiones de funcionalidad**: un agente con token (`agent`, `adversary` o `proposer`) pide por el
      MCP (`request_feature`) lo que le falta; la petición queda en el desk y una persona la lee y la marca
      «aceptada» o «descartada» con un motivo en «Peticiones», que el agente ve por la API
- [x] Fix-forward de RELE-71: una marca entre las dos lecturas de «Peticiones» ya no duplica ni esconde la petición, y
      la web lee todas las abiertas, también por encima de 200
- [x] Fix-forward de RELE-71: enlace directo a una petición (`/requests/FR-…`)
- [ ] Fix-forward de RELE-71: `nextId` con `MAX` en vez de leer todos los ids
- [x] RELE-78 · El juez pide los gates del framework: el English gate, el lienzo vivo y el config scanner entran en
      `required_checks` (etapa 2a de la migración, épica RELE-51)
- [ ] *Idea (Javier, 2026-12-19)*: un chat en la web donde un agente habla con la persona, definen juntos la
      petición y el agente la planifica. Fuera por ahora: añade riesgo de seguridad y coste de API

Relevo es independiente del framework (decisión del 2026-12-03): el registro de decisiones y la vista de
aprobación (RELE-14…16) se replantean como interfaz propia de relief, con lienzo de diseño antes del
código. La skill cliente vive en este repo desde RELE-19 (vía B de la migración, épica RELE-51). Fuera de él
quedan la entrega J6 desde el framework (RELE-20), que habla con relief como un cliente más, el lease en lugar de
la sentinela del framework (RELE-77, que sustituye a RELE-18) y el archivo del diseño viejo en el vault
(RELE-21).

- [x] **RELE-85 · Tokens del desk desde la web**: una persona con sesión crea, ve una vez y revoca tokens
      `agent`, `adversary`, `proposer` y `reader` en la pantalla «Tokens», sin entrar en el servidor
- [x] **RELE-86 · La lista de «Tokens» sigue al desk**: tras un revoke o una creación que fallan vuelve a leer la
      lista, y revocar un token que ya no existe quita su fila sin error
- [x] **RELE-87 · La lista de «Tokens» acaba siempre como la tiene el desk**: crear o revocar vuelve a leer siempre, un
      token recién creado sale una sola vez y una lista sin leer no se enseña a medias
- [x] **RELE-90 · Un token nuevo no se pierde si la sesión termina**: sigue en pantalla hasta que la persona dice que
      lo guardó, y un límite de peticiones agotado no se enseña como error de un cambio que sí funcionó
- [x] **RELE-93 · Claves y texto invisible en el CI**: la escalera de seguridad lee todo el historial de git con
      gitleaks 8.30.0, el check de Unicode mira todos los ficheros, y las actions van fijadas por commit
- [x] **RELE-95 · La relectura de «Tokens» no se cuela**: con el límite de peticiones agotado, espera un segundo más y
      deja la primera petición que vuelve para el siguiente cambio de la persona
- [x] **RELE-76 · Contador de la señal de migración** (vía B, M1): `scripts/migration-signal.mjs` da la racha de
      cada función del framework (`seguimiento`, `guardian`, `merge`, `hooks`) en unidades mergeadas desde su último
      `Framework-Fallback:`; una función se retira en `relief` a las 10
- [ ] **Los arreglos pendientes, como unidades del desk**: los 44 casos `it.fails` abiertos salen de `main` (el
      desk solo acepta tests rojos en ficheros nuevos y todo test está protegido) y cada uno vuelve como unidad con su
      test rojo; está hecho cuando no queda ninguno sin proponer. Cerrados por el desk: U-relief-0033 a 0036 y
      0038 a 0043. Los que el desk no admite van en PR directos: los 4 de la web, y en otros dos PR los 14 de los tests y
      gates protegidos. Quedan 5 raros o documentados, sin proponer
- [x] **El lienzo vivo vigila solo la web y lo que ella importa**: deja de vigilar el store, los handlers y el
      servidor del desk, para que un arreglo del desk quepa en su unidad sin regenerar el lienzo (decisión de Javier,
      2026-12-20, que retira esa parte de RELE-64)
- [x] **El lienzo vivo no vigila lo que la web solo importa como tipo**: `src/desk/config.ts` y
      `src/desk/vitest-report.ts` salen del gate, porque un `import type` no llega al bundle (decisión de Javier,
      2026-12-21, para que la unidad de la política de merge por tipo quepa en su unidad)
- [x] **Un agente decide unidades en nombre de una persona**: el token `maintainer`, que solo se crea en «Tokens»
      con sesión, publica, rechaza y retira unidades, y cada decisión queda firmada con su nombre y con la persona
      que lo creó (decisión de Javier, 2026-12-20)
- [x] **El desk emite los tokens de cada sesión de agente**: una persona crea un token `issuer` en «Tokens» y cada
      sesión pide con él su token de 24 horas, con un nombre generado; revocar el `issuer` revoca todo lo que emitió
      (decisión de Javier, 2026-12-20)
- [x] **Las unidades en paralelo no chocan en el changelog**: cada una escribe su entrada en
      `changes/<id de la unidad>.md` y un workflow la pasa al `CHANGELOG.md` después del merge (decisión de Javier,
      2026-12-20)

## Personas en el desk (épica RELE-36)

Las personas entran con su cuenta OAuth (WorkOS AuthKit, decisión de RELE-37); los agentes siguen con sus
tokens de `desk-token`.

- [x] **RELE-38 · Login de personas y sesiones del desk**: `POST`, `GET` y `DELETE /desk/v1/session`,
      token de acceso RS256 verificado con `node:crypto` contra el JWKS del emisor, lista de personas en
      `RELEVO_PEOPLE`, cookie `__Host-relevo_session` que autentica como `human` con su handle, CSRF por
      `Origin` + `X-Relevo-Intent`, ráfaga de 30 por sesión y store v5 con la tabla `sessions`
- [ ] Seguimiento de RELE-38: la lista de personas pasa de variable de entorno a tabla con su CLI cuando
      una mesa tenga más de unas pocas personas (atajo con fecha, 2027-03-01)
- [x] **RELE-17 · Registro de decisiones propio**: tabla `decisions` que solo admite añadir (store v6,
      triggers que rechazan `UPDATE`, `DELETE` y un `INSERT` con un id que ya existe), contrato `relevo.desk.decision/v1` con los cinco tipos,
      `store.publish` escribe su decisión `publish` y la aprobación en la misma transacción (fuera la
      `decision_ref` externa y `approval_reused`), y `GET /desk/v1/decisions` para `reader` y `human`
- [x] **RELE-39 · Lecturas para personas**: store v7 con `proposed_at` y `state_since` en cada unidad,
      `GET /desk/v1/units` (50 por página, cursor `(state_since, id)`), `GET /desk/v1/inbox` (las cuatro
      colas), `GET /desk/v1/units/:id/submissions` y `approval_hash` en `GET /desk/v1/units/:id`, para
      `reader` y `human`
- [x] **RELE-40 · Publicar, rechazar y retirar desde la API**: `POST /desk/v1/units/:id/publish`,
      `/reject` y `/withdraw` para una sesión de persona, cada una con su decisión en la misma
      transacción, motivos cerrados de rechazo y de retirada, y `409 stale_hash`, `already_decided` y
      `wrong_state` sin escribir nada
- [ ] Seguimiento de RELE-40: un token `human` de `desk-token` no puede decidir porque no nombra a nadie;
      si hiciera falta (scripts del operador), que el token lleve su persona
- [x] **RELE-30 · Disputas: listar y decidir**: J6 guarda las ejecuciones de cada repro en disputa
      (store v8: resultado, duración y principio del fallo), `GET /desk/v1/repros?status=disputed` para
      `reader` y `human` (50 por página, cursor `(disputed_at, id)`), `POST /desk/v1/repros/:id/decision`
      (`sustain`/`dismiss`) para una sesión de persona, con su decisión en la misma transacción, y la
      siguiente pasada de J6 emite el veredicto; el `claim` del adversario en la bandeja
- [ ] RELE-46 · La pantalla del registro de decisiones, con lienzo antes del código
- [x] **RELE-41 · Esqueleto de `web/` y armazón**: Vite + Preact + TypeScript con tokens y fuentes
      autoalojadas, «Sign in» con PKCE S256 contra el emisor y sus cuatro estados, armazón (secciones con
      contadores, sesión, conexión, menú ⌘K), EN/ES, cliente con los esquemas del desk,
      `GET /desk/v1/login`, el desk sirve la web con CSP estricta, `scripts/demo-desk.mjs` y el diagrama
      de arquitectura al día
- [x] **RELE-42 · Lienzo vivo de la web**: todas las pantallas de «Sign in» y del armazón en un lienzo de
      Design generado con la mesa de ejemplo (EN/ES, 1440 y 390), con el gate «Living canvas» en CI; y la
      batería de mutaciones pasa de 50 a 60 repartos en CI (tope de checks obligatorios a 80)
- [x] **RELE-43 · Página pública**: `/` (inglés) y `/es` (español), HTML estático sin scripts que explica
      Relevo y repite «Qué no hay todavía» del README, atada a él por un test de deriva
- [x] **RELE-44 · Inbox**: la cola de unidades `proposed`, la revisión con la huella, «Hold to approve» y
      «Slide to approve», rechazar con motivo obligatorio y el conflicto `stale_hash` con los campos cambiados
- [ ] *Aparcadas (Javier, 2026-12-10: el camino crítico va antes)*: RELE-45 Disputes, RELE-46 Ledger y
      RELE-47 la ficha de unidad y «Needs review» en la web
- [x] **La web, rehecha para el móvil y el escritorio**: oscura por defecto con selector de
      apariencia, barra de pestañas y pantallas que entran y se arrastran en el móvil, y menú, lista y unidad a la vez
      en el escritorio
- [ ] **Camino crítico (Javier, 2026-12-10)**, en este orden: RELE-31 el runner (arriba), RELE-52 proponer
      unidades por la API, y RELE-22 desplegar con el juez conectado (absorbe RELE-48, desplegar la web; el
      merge espera el OK de Javier)
- [x] RELE-48 · Crear la aplicación en WorkOS antes del despliegue *(lo hizo Javier, 2026-12-09)*

## Histórico (voluntariado, RELE-1..3)

Antes del pivote, Relevo era una cola de micro-tareas de ONGs y de proyectos open source que un voluntario
hacía desde su propia sesión de Claude Code. Se completaron tres fases: el esqueleto con las cinco tools
y sus invariantes (RELE-1), la vía open source con consentimiento por esquema (RELE-2) y la landing
bilingüe (RELE-3). Las fases 1 a 4 (acuerdos con ONGs y proyectos, persistencia y auth, piloto y pedir la
vía oficial a los labs) no llegaron a empezar. RELE-8 retiró ese código; lo que sigue sirviendo se migró
al desk. El detalle, con sus diseños y verificaciones, está en el vault: `trayectorias/RELE-1/`,
`trayectorias/RELE-2/` y `trayectorias/RELE-3/`, y lo que se entregó, en el [`CHANGELOG.md`](CHANGELOG.md).
