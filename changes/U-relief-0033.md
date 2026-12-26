### Corregido — U-relief-0033: una segunda revocación de sesiones no levanta la primera

- Si `desk-token --revoke-sessions` se repite con el reloj del servidor atrasado, vale la revocación más reciente de
  las dos. Antes contaba la última ejecutada, y un token de acceso ya rechazado volvía a abrir sesión.
