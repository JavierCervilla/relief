# Roadmap — Relevo

Estado a 2026-12-01. Una casilla se marca en el **mismo PR** que trae el trabajo, así que marcado quiere
decir *probado y de camino a `main`*, nunca "lo tengo casi".

## Pivote — Relevo como desk para repos de software (épica RELE-4)

El 2026-11-27 Javier decidió llevar Relevo a un *desk* de unidades de trabajo para repos de software: un
test en rojo + una spec corta + los ficheros que se pueden tocar; un agente la coge en exclusiva y un juez
determinista decide. Diseño en el vault (`trayectorias/RELE-4/artifacts/design_desk.md`). Lo de abajo de
esta sección (fases 0–4 del voluntariado) queda como histórico hasta que RELE-8 lo retire.

- [x] **RELE-5 · El contrato `relevo.desk/v1`**: tipos estrictos de la unidad, el lease y los nueve
      endpoints, JSON Schema versionado en `docs/contracts/` con test de deriva, y ejemplos verificados
- [x] **RELE-6 · Store transaccional SQLite con los invariantes del lease** (I3, I4, I5, I12, I14), cada uno
      con su mutación vista en rojo
- [x] **RELE-24 · Fix forward del store**: revivir respeta I4 e I14, `status` no corta los enfriamientos,
      y dos mutantes supervivientes cazados
- [x] **RELE-7 · Hash de aprobación y validación mecánica de propuestas** (I2, I11): `desk.config.json`,
      `POST /units` sin humano con motivo tipado, `GitPort` real sobre `git` y `publish` atado al hash
- [ ] RELE-8 · Retirar la superficie de voluntariado y migrar los invariantes probados
- [ ] RELE-9 · API HTTP del desk con tokens por scope y rate limit
- [ ] RELE-10 · Tools MCP del desk
- [ ] RELE-11 · Juez J1–J3: lease, ancestría y alcance calculado desde git
- [ ] RELE-12 · Juez J4–J5, veredicto por head SHA y FAULT
- [ ] RELE-13 · Juez J6: repros del pase adversario re-ejecutadas por el desk
- [ ] RELE-17 · Integración con el ledger: publicar al aprobar, `desk_merge` al aceptar
- [ ] RELE-22 · Despliegue en Dokploy con auth *(lo decide una persona)*
- [ ] RELE-23 · Bucle MVP de dogfood sobre `relief` *(Javier aprueba y mergea)*

Fuera de este repo, como hijas de la misma épica: ledger y vista de aprobación en el Dashboard
(RELE-14…16), excepción de trayectoria-lease y skill cliente en el framework (RELE-18…20) y el archivo del
diseño viejo en el vault (RELE-21).

## Fase 0 — Esqueleto (RELE-1) · completa

- [x] Contrato de tarea en Zod: `Task`, `Claim`, `Submission` y la E/S de las cinco tools
- [x] Store en memoria tras la interfaz `TaskStore` (la persistencia será otra implementación, no un rediseño)
- [x] Las cinco tools MCP: `list_tasks`, `get_task`, `claim_task`, `release_task`, `submit_result`
- [x] Fixtures de las tres ONGs candidatas (Kiva, Plena Inclusión, Cochrane Crowd)
- [x] Tests de los cinco invariantes del claim (unicidad, TTL, cuota, submit sobre claim vivo, contenido como dato)
- [x] Batería de mutaciones: cada invariante visto en rojo, y la batería demostrando que sabe ponerse roja
- [x] Smoke del binario construido (arranca por stdio y anuncia las cinco tools)
- [x] Gate anti-slop + gate de seguridad, mordiendo en CI
- [x] Skill del voluntario (`skills/relevo/`) en modo pull manual
- [x] Diagrama de arquitectura en `docs/diagrams/`

## Fase 0.5 — La segunda vía: open source (RELE-2) · completa

- [x] Procedencia obligatoria en el esquema (`TaskSource`): sin consentimiento registrado no hay tarea
- [x] Tipo `patch` con pre-aprobación **por issue**, y sólo desde una fuente `oss`
- [x] Tope propio de **1 parche por sesión**, dentro de la operación atómica
- [x] `testedHow` obligatorio y sin valor por defecto
- [x] Frase de divulgación redactada por el servidor
- [x] Filtro por vía en `list_tasks`, y fixtures de las dos

## Fase 0.75 — La landing (RELE-3) · completa

La pieza que faltaba para poder *empezar* la fase 1: hasta ahora no había ni un sitio al que mandar a
la primera persona interesada.

- [x] Sitio Astro estático en `web/`, paquete propio para no entrelazar su build con el del servidor MCP
- [x] Una página, dos caminos (organización / proyecto open source), cada uno con lo que necesita
- [x] **Bilingüe `es` + `en`** con diccionario tipado: si a un idioma le falta una clave, no compila
- [x] Formulario por `mailto:` con asunto y cuerpo prerrellenados **distintos por vía y por idioma**
- [x] Fuentes **auto-alojadas** (202 KB, sólo subconjunto `latin`): la página no filtra a sus
      visitantes a ningún tercero, y hay un test que lo comprueba sobre el CSS emitido
- [x] Paleta OKLCH con regla de uso auditable, y **contraste AA medido** por un test que parsea
      `tokens.css` y recalcula los 17 pares — no una promesa en un comentario
- [x] Los dos vetos de honestidad, como test sobre el **HTML renderizado** y vistos en rojo:
      ningún nombre de organización, ninguna cifra de actividad
- [x] Bifurcación por mejora progresiva: sin JavaScript las dos fichas se sirven abiertas
- [x] Linter anti-slop de frontend vendorizado en el repo, mordiendo en CI
- [x] **Batería de mutantes propia** (16 mutaciones, con self-test): el paquete nuevo no heredaba la
      decisión de que una suite verde sin mutantes no cuenta
- [x] Chequeo determinista de sinks en los `.astro`, porque semgrep no tiene lenguaje Astro y el único
      fichero con markup quedaba fuera del SAST
- [x] **Pase adversario y QA con navegador**: siete hallazgos, los siete arreglados y con trinquete.
      Dos eran la página contradiciéndose (nombraba a terceros bajo una promesa absoluta; publicaba un
      compromiso de plazo que no podemos respaldar) y tres eran accesibilidad real medida en Chromium

### Lo que la landing NO hace todavía

- [ ] **Poner la dirección de contacto real.** Hoy es un marcador en `web/src/config.ts`, y un test
      comprueba que la cadena vive en ese fichero y en ningún otro. Publicar un correo en una página
      pública es irreversible: lo decide una persona, no el agente.
- [ ] **Restyling.** Veredicto del humano al aprobar el lienzo: «habrá que pulirla y probablemente
      reciba un restyling para que no parezca una página generada por IA». El gate determinista ya
      pasa —no hay fuente genérica de marca ni degradado cliché—, así que lo que queda no es algo que
      un linter sepa medir: es la regularidad y la ausencia de idiosincrasia. Trayectoria aparte.
- [ ] **Desplegar.** Decisión del humano, y con ella se fija `site` en `astro.config.mjs` para que
      `canonical` y `hreflang` pasen de relativos a absolutos.
- [ ] Más idiomas. La estructura los soporta (una entrada en `IDIOMAS` y un diccionario); no se
      traducen aquí.

## Fase 1 — Que alguien diga que sí (ONG **y** proyecto open source)

Esta fase **no es de código** y es la que bloquea a las demás. Las dos vías van **con el mismo peso**: el
OSS desbloquea antes porque el backlog ya está escrito, pero la ONG no se degrada a plan B — la historia
de impacto social es la más fuerte que tiene el proyecto.

- [ ] Contacto con dos ONGs en paralelo; arrancar con la que responda
- [ ] **Contacto con dos proyectos open source**, pidiendo el opt-in de nivel 1 en un issue público
- [ ] **Acordar con cada proyecto qué issues admiten ayuda de IA** (nivel 2) y cómo marcarlas
- [ ] **Preguntar por CLA/DCO**: si el proyecto exige firmar algo para contribuir código, es del
      voluntario y no de Relevo — pero hay que saberlo antes de mandar a nadie
- [ ] Elegir la ventana temporal del histórico de etiquetas que sirve de gold set para el triaje (un repo
      donde etiquetó un bot, o donde el criterio cambió con los años, no vale como referencia)
- [ ] Adaptar el tipo de tarea a su flujo real (añadir un miembro a la unión es aditivo; rehacer el esquema no)
- [ ] Acordar el gold set: 50 tareas con respuesta de referencia
- [ ] Acordar quién revisa y con qué criterio (`accepted` / `rejected` es suyo, no nuestro)

## Fase 2 — Persistencia y auth

**Bloqueante declarado:** el esqueleto no tiene autenticación, así que hasta que esta fase esté cerrada
**no se despliega nada público**. Sin auth no hay forma de contar la cuota de nadie, y la cuota es lo que
sostiene el argumento de "uso ordinario".

- [ ] Autenticación del voluntario (identidad estable para poder contar sus claims)
- [ ] Postgres + Drizzle: implementación de `TaskStore` contra la DB, con los mismos tests
- [ ] **Expiración de claims como trabajo del servidor, no como efecto de la siguiente lectura.** Ojo:
      ésta es la única ruta de mutación que NO bajó al store en RELE-1 — la pasada de caducidad tiene
      cuatro `await` en bucle y un read-modify-write sobre tareas. Hoy no es alcanzable (`seguridad`
      barrió 936 configuraciones desde la superficie pública sin un solo daño: con el store en memoria
      ninguna llamada cede de verdad), pero **la ventana existe en el código** y se abre en cuanto el
      borrado tenga latencia real, que es exactamente lo que trae esta casilla. El daño sería pérdida de
      trabajo y cuota quemada —un voluntario traduce media hora y recibe `no_claim` al enviar—, no un
      salto de cuota ni envíos duplicados. La promesa de transacción de `src/store/task-store.ts` cubre
      los tres `try*` y **no** cubre esta pasada: el commit que la haga real tiene que meterla dentro.
- [ ] **Ingesta del backlog de la ONG.** Hoy las tareas son fixtures del repo, revisadas y bajo CI. En
      cuanto entren de fuera, tres cosas que hoy son defendibles dejan de serlo a la vez, así que van
      nombradas aquí y no como deuda difusa (las señalaron `seguridad` y el `verificador` en RELE-1):
  - [ ] **Campos derivados del material.** Sólo `content` va dentro de la valla. `title`,
        `instructions`, `question` y `labels` se renderizan en el marco *confiable* — y los backlogs
        reales derivan campos del propio documento (un título sacado de la primera línea). El arreglo no
        es envolverlos: es que la ingesta separe la provenencia y valide esos campos contra plantilla.
  - [ ] **Codepoints invisibles.** El bloque de etiquetas Unicode (U+E0000) atraviesa la valla intacto:
        el material se entrega como dato y eso sigue funcionando, pero derrota la revisión humana, que
        es la última capa — no se puede leer lo que no se ve. El repo ya vendoriza la lista exacta en
        `check-unicode-safety.mjs`; aplicarla en tiempo de servicio es barato.
  - [ ] **Validar con `TaskSpecSchema.parse`, no con el tipo.** `z.infer` no lleva los `.refine`: un
        literal `Task` con `type: "patch"` y fuente de ONG, o con un opt-in que no vive en el repo
        declarado, **compila**. Las reglas del consentimiento viven en el parse, así que la ingesta tiene
        que pasar por él — que el dato tipe no prueba nada.
  - [ ] **La URL se valida normalizada y se lee cruda.** `new URL()` normaliza `..` antes del cruce, pero
        Zod guarda la cadena original y es *ésa* la que se renderiza en «Consentimiento del proyecto».
        `https://github.com/relevo-demo/docs-es/../../atacante/suyo` casa con `atacante/suyo` y el humano
        lee el repo bueno. Es el engaño del userinfo hecho con `..`, y lo destapó arreglar el renderizado
        (S-10). Rechazar toda URL cuya cadena cruda difiera de su `href` normalizado cierra la familia
        entera, no sólo este caso.
  - [ ] **U+2028 y U+2029 sobreviven al filtro.** Son separadores de línea y quedan fuera del rango que sí
        bloquea CR/LF; se guardan crudos y se renderizan (S-11). Misma clase que los invisibles de arriba,
        dos codepoints más.
  - [ ] **Fijar la política de forja.** `urlCoversRepo` exige host de una lista blanca y que el repo sean
        los dos primeros segmentos de la ruta. La lista actual (GitHub, GitLab, Codeberg, Bitbucket,
        sourcehut) es una decisión de producto disfrazada de constante: revísala con la primera ONG o
        proyecto que entre, porque un self-hosted legítimo hoy se queda fuera. Dos cosas concretas que
        arrastra y hay que resolver ahí:
    - `git.sr.ht` es **entrada muerta**: sus rutas son `/~user/repo` y `RepoSchema` prohíbe la tilde, así
      que ningún consentimiento de sourcehut podrá validar jamás. Falla cerrado, pero engaña a quien lea
      la lista (S-12).
    - **GitLab con subgrupos** no cabe: `RepoSchema` fija exactamente dos segmentos, así que
      `gitlab.com/grupo/sub/proyecto` sólo se puede declarar como `grupo/sub` — y el cruce lo acepta
      nombrando el subgrupo en lugar del proyecto.
  - [ ] **El cruce prueba el repo, no la persona.** Una issue del repo real la abre cualquiera:
        `optIn.maintainer` y `preApproval.maintainer` siguen siendo cadenas libres, así que el esquema
        demuestra que la URL vive donde dice y nada más. Ese techo no se levanta sin llamar a la API de la
        forja, y es la misma llamada que hace falta para verificar que el opt-in **sigue vivo**.
  - [ ] **Cota de longitud.** `content`, `instructions`, `title` y la checklist no tienen máximo. Un
        material de 10 MB es una denegación de contexto en la sesión del voluntario.

## Fase 3 — Piloto (8-10 semanas)

- [ ] 300-500 tareas, 20-50 voluntarios, modo pull manual, nada automático
- [ ] Panel de métricas: tareas completadas, precisión contra el gold set, horas humanas ahorradas,
      coste API equivalente y **sesiones por voluntario** (la prueba de uso ordinario)
- [ ] Informe de 5 páginas + testimonio de la ONG

## Fase 4 — Pedir la vía oficial

- [ ] Llevar el informe a Anthropic (vía la ONG partner, Claude for Nonprofits/Goodstack y Beneficial
      Deployments) y a OpenAI
- [ ] Pedir créditos para un pool de API, o una función oficial de "dona un % de tu plan"

## Fuentes de inferencia (intercambiables por diseño)

Las cuatro comparten el contrato de tarea; cambiar de una a otra es una decisión, no una reescritura.

- [x] **Pull manual** — la sesión del voluntario. Es lo que hay hoy.
- [ ] **Pool de créditos API** — Relevo infiere con créditos donados. Cambia quién llama al modelo, no el contrato.
- [ ] **AI Horde / Petals** — GPUs voluntarias con modelos abiertos. Peor calidad, cero dependencia de política.
- [ ] **Función oficial del lab** — el objetivo. Requiere la evidencia de la fase 3.
