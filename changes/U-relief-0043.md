### Corregido — U-relief-0043: retirar una unidad no baja la precisión del agente

- Si una persona retira la unidad mientras el juez trabaja en un envío, ese envío acaba en `REJECTED lease_invalid`,
  pero ya no cuenta como rechazo en la precisión del agente (`GET /desk/v1/status`).
