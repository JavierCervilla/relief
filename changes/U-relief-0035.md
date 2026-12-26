### Corregido — U-relief-0035: una clave que el emisor retira deja de abrir sesiones

- Las claves de firma del emisor se vuelven a leer cuando hace más de una hora de la última lectura. Antes solo se
  leían ante una clave desconocida, y una clave retirada valía hasta reiniciar el servidor. Si el emisor no
  responde, siguen valiendo las que había.
