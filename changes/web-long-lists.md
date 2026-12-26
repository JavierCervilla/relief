### Corregido — La bandeja y «Peticiones» ya no pierden lo más antiguo cuando hay mucho

- La bandeja lee todas las páginas de propuestas. Antes paraba en la cuarta, y con más de 200 propuestas faltaba justo
  la que llevaba más tiempo esperando.
- «Peticiones» y su contador leen todas las peticiones abiertas, también por encima de 200.
- Una petición que otra persona marca mientras la página carga sale una sola vez, con su marca. Antes podía salir dos
  veces o en ninguna lista.
- `GET /desk/v1/feature-requests` acepta `?before=<id>`, que devuelve las peticiones anteriores a esa.
