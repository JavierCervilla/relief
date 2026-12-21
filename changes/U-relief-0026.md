### Corregido — U-relief-0026: un adversario no ataca los envíos de su misma cuenta

- Un token `adversary` ya no ve en su cola ni puede entregar repros (`403`) sobre los envíos de un token `agent`
  de la misma persona: la que lo creó en «Tokens», o la de su emisor si es un token emitido. Un token de
  `desk-token` no comparte cuenta con nadie.
