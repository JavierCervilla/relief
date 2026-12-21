### El merge automático, por tipo de unidad (RELE-73)

- `auto_merge` en `desk.config.json` admite una política por tipo, `{ "fix": true, "feature": false }`: el desk
  solo mergea por su cuenta el `ACCEPTED` de una unidad cuyo tipo está encendido.
- `true` sigue valiendo y equivale a `fix` y `feature`; una `chore` no es una clave y el desk nunca la mergea.
- Lo decide solo la configuración del desk: ni la unidad ni el agente pueden pedir que se mergee.
- La política se vuelve a leer al mergear: un merge que quedó en cola con otra política espera a una persona si
  su tipo ya está apagado.
