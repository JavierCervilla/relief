### Corregido — U-relief-0040: no se admite una unidad que depende de otra ya retirada

- Una propuesta con una unidad retirada en `deps` se rechaza con `invalid_unit` y dice cuál es. Antes se admitía y,
  una vez publicada, se quedaba en `approved` para siempre, porque la retirada nunca se mergea.
