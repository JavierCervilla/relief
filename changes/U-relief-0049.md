### Corregido — U-relief-0049: el desk ya no rechaza al azar una propuesta por los porcentajes de Vitest

- Vitest 5 acaba su resumen con el reparto del tiempo («import 50%, transform 39%…»), que cambia en cada ejecución. El
  desk lo incluía en `failure_hash` y podía responder `failure_unstable` a un test rojo correcto. Ahora ignora ese
  reparto, y solo ese: un porcentaje que compara el propio fallo sigue contando.
