### Corregido — El gate de idioma y el informe del juez, sin tres falsos resultados

- El gate de idioma ya no esconde una línea en español que está entre dos flechas de navegación (`« Previous` y
  `Next »`), en Markdown ni en el texto de un PR.
- Después de un push forzado a `main`, el gate de idioma lee el último commit y avisa. Antes fallaba, porque el commit
  anterior ya no está en el clon, y dejaba `main` con un check obligatorio en rojo.
- El job `relevo-judge` monta `node_modules` como un directorio de verdad. Antes era un enlace, que git veía como un
  fichero sin seguimiento, y un test que mira el árbol de trabajo seguía en rojo con el arreglo correcto.
