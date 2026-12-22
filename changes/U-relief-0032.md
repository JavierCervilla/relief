### Añadido — U-relief-0032: cada merge del desk dice por qué se hizo

- La tabla `merges` guarda el tipo de la unidad (`kind`) y el sha256 de la política `auto_merge` con la que el
  desk intentó el merge (`policy_sha`, JSON canónico con las claves ordenadas): el historial dice qué tipo se
  mergeó solo y con qué política.
- El store pasa a la versión 14; los merges de un fichero anterior se conservan, sin traza.
