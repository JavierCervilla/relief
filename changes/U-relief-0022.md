### Corregido — U-relief-0022: un envío sobre un lease que un latido revive no se da por perdido

- Un envío sobre un lease caducado que un latido aún revive ya no recibe `410 lease_lost`: el desk lo acepta y, si
  J1 pasa, revive el lease como lo haría el latido. Si un latido no lo reviviría, sigue el `410`.
