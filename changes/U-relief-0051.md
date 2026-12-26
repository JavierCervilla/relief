### Corregido — U-relief-0051: una propuesta que deja tocar un fichero protegido se rechaza al proponerla

- `POST /desk/v1/units` responde `invalid_unit`, con el nombre del fichero, si `allowed_paths` nombra uno protegido. Antes
  la unidad se publicaba y J3 rechazaba después a todo el que lo cambiara. Un glob como `*.md` se sigue aceptando.
