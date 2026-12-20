### Corregido — U-relief-0017: `already_decided` nombra la última decisión aunque dos compartan milisegundo

- Rechazar o retirar una unidad nunca queda fechado antes que su decisión anterior: si las dos caen en el mismo
  milisegundo, la nueva va un milisegundo después. Así el registro las lee en el orden en que se tomaron y
  `409 already_decided` nombra la última, no una al azar.
