### Corregido — U-relief-0022: un envío sobre un lease que un latido revive no se da por perdido

- Un envío sobre un lease caducado que un latido aún revive ya no recibe `410 lease_lost`: el desk lo acepta,
  deja la unidad como estaba para que el latido la reviva, y J1 pide que el lease vuelva a estar vivo. Si un latido
  no lo reviviría, sigue el `410`.
