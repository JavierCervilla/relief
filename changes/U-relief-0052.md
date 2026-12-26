### Añadido — U-relief-0052: un desk que se reinicia no repite lo que ya corrió el juez

- El informe de cada ejecución de J4 y J6 se guarda en el store (tabla nueva `judge_runs`, versión 15, las últimas 256).
  Cada merge vuelve a desplegar el desk, y hasta ahora los envíos en el juez corrían de nuevo su test rojo y sus repros.
- Se vuelve a lanzar lo que no había acabado, lo que perdió el runner y lo que ahora correría otro comando.
