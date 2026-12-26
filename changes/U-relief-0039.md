### Corregido — U-relief-0039: la lista de unidades rechaza un cursor que el desk no dio

- `GET /desk/v1/units` responde `400` a un cursor bien formado que nombra una unidad inexistente. Antes devolvía una
  página desde donde apuntara. Un cursor de una unidad que cambió de estado entre dos páginas sigue valiendo.
