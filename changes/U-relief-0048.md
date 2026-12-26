### Corregido — U-relief-0048: mergear `main` en la rama de un lease ya no cuenta como cambio del agente

- J3 leía todo lo que difiere de `unit_commit`, así que un agente que mergeaba la rama por defecto, como pide `JOIN.md`,
  recibía `protected_path` por los tests que `main` había cambiado. Ahora J3 cuenta lo que el agente cambia respecto a lo
  que mergeó, y sigue rechazando que deshaga algo de `main` o que toque el test rojo de su unidad.
