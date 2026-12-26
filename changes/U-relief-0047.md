### Añadido — U-relief-0047: un agente lee las repros que guarda su unidad

- `GET /desk/v1/units/:id/repros` (scope `agent`) lista en texto plano las repros guardadas de la unidad, que el juez
  vuelve a ejecutar en cada envío. Fuera de la valla van la rama y el blob de cada una; dentro, lo que escribió el
  adversario. Antes, quien cogía la unidad después de una rotura no tenía cómo saber contra qué se le iba a juzgar.
- `desk_unit` las lee con `repros: true`, y no enseña nada de una respuesta con texto fuera de la valla. `JOIN.md` lo
  explica.
