### Añadido — U-relief-0031: `relevo-client submit` sobrevive al 500 del desk

- `relevo-client submit` espera 60 s tras el push y repite un `500` con la misma `Idempotency-Key`: antes,
  enviar justo después de un push daba `500` y, sin la clave, el envío quedaba sin juzgar.
