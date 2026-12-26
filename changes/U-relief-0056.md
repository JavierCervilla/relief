### Corregido — U-relief-0056: los envíos sobre leases ajenos o inventados tienen tope

- Un agente puede enviar como mucho 10 veces cada 24 h sobre leases que no son suyos; el siguiente es `400` y no se
  guarda. Antes solo los frenaba el límite de una petición cada 2 s, y cada uno dejaba una fila para siempre.
- Los envíos sobre un lease propio siguen igual: tres por lease.
