### Cambiado — Los tests que vigilan el README, los checks de CI y el lienzo ven más

- El README ya no puede nombrar una ruta inexistente aunque falte el `/desk/v1` o el método, ni decir en «Qué no hay
  todavía» que no existe una ruta que se sirve.
- Un check obligatorio no puede salir de un workflow con un ciclo de `needs`, con una clave de fusión de YAML (`<<`)
  o de un job que llama a otro workflow (`uses:`): GitHub nunca lo da en verde con ese nombre.
- El test del lienzo vivo también exige vigilar lo que la web importa con `?raw`, los ficheros de `web/public/` y los
  módulos que importa `.living-canvas/screens.mjs`.
