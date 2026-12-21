### Corregido — U-relief-0027: una unidad aceptada pasa a `merged` cuando se mergea su PR

- El juez mira en cada pasada las unidades `accepted` y las pasa a `merged` cuando el PR de su envío
  `ACCEPTED` está mergeado en la rama por defecto en el commit juzgado, lo haya mergeado el desk o una
  persona. Hasta ahora ninguna llegaba a `merged` sin el merge automático, así que sus dependientes no se
  abrían y la señal de migración contaba 0 en todas las funciones.
