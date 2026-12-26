### Corregido — U-relief-0042: el `sustain` de una persona rechaza el envío aunque falte el informe

- Cuando una persona mantiene una repro en disputa, J6 rechaza el envío con `adversarial_break` también si las
  ejecuciones que vuelve a pedir se pierden, no acaban a tiempo o no dejan informe. Antes el envío acababa en `FAULT`.
