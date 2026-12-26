### Retirado — Los workflows `relevo-judge` y `relevo-repro`

- GitHub ya no ejecuta en cada PR los dos workflows que preparaban los informes del juez: desde RELE-53 el desk ejecuta
  esos tests con su propio runner y nadie leía el resultado. Se van con sus scripts, sus tests y sus mutantes.
- El desk ya no sabe descargar artefactos de GitHub: su cliente solo habla con la API y no sigue ninguna redirección.
- `JOIN.md` dice quién ejecuta el test rojo y las repros: el runner del desk, no el CI.
