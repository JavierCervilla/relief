### Corregido — U-relief-0024: un envío sobre un lease que un latido revive lo revive

- Un envío sobre un lease caducado que un latido aún revive ya no recibe `410 lease_lost`: lo revive como lo haría el
  latido y se acepta sobre el lease vivo, así que nadie más toma la unidad mientras se juzga. Si un latido no lo
  reviviría, sigue el `410`.
