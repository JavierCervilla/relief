### Corregido — U-relief-0046: un trinquete de más de 50 repros no deja sin cola al adversario

- `GET /desk/v1/adversarial/pending` deja fuera el envío cuya unidad guarda más de 50 repros, que no caben en la
  respuesta, y sigue sirviendo los demás. Antes un solo envío así hacía que la cola entera respondiera `500`.
