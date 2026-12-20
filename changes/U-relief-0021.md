### Corregido — U-relief-0021
- Un envío sobre un lease caducado que un latido aún revive ya no recibe `410 lease_lost`: el desk lo
  acepta, y J1 pide que el lease vuelva a estar vivo. Si un latido no lo reviviría, sigue el `410`.
