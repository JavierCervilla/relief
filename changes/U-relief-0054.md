### Añadido — U-relief-0054: los topes del runner se cambian por variable de entorno

- `relevo-runner` acepta doce variables `RELEVO_RUNNER_*` para sus topes: plazos, memoria, CPU, procesos, discos
  temporales, caché, checkout y salida. Sin ellas, todo sigue con los valores por defecto.
- Un valor que el runner no acepta no arranca, con el nombre de la variable en el error.
