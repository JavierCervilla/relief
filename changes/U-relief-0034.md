### Corregido — U-relief-0034: revocar sesiones sobre una base que no existe falla

- `desk-token --revoke-sessions` con una ruta de base que no existe sale con error, lo dice y no crea nada. Antes
  creaba un fichero nuevo, apuntaba ahí la revocación y salía bien, y la persona conservaba su sesión.
