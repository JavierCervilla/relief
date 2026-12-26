### Corregido — U-relief-0044: una repro del trinquete omitida no cuenta como que aguanta

- Si una repro guardada de la unidad vuelve `skipped` en alguna ejecución del head, J6 acaba en `FAULT no_test_report`
  en vez de aceptar el envío: una repro que no se ejecutó no demuestra nada. No cuenta contra el agente.
