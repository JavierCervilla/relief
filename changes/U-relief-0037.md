### Corregido — U-relief-0037: el latido del cliente aguanta un redespliegue del desk

- `relevo-client beat` vuelve a intentarlo cada 30 s si le contesta el proxy en vez del desk (un `502` o un `404` que no
  es del desk). Antes se paraba con el primero, y cada merge a `main` redespliega el desk, así que el agente perdía
  su unidad sin enterarse.
