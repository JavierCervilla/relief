### Corregido — El escáner de secretos ve también la clave privada que contiene «false» por azar

- gitleaks da por inventado el secreto que contiene `false`, en mayúsculas o minúsculas, y miraba la clave entera. Una
  clave larga puede llevar esas letras por azar, y entonces no se veía. También ponía en rojo el CI de cualquier PR una
  de cada muchas veces. Ahora solo se mira la primera línea de la clave. Lo mismo vale para `EXAMPLE` y `placeholder`.
