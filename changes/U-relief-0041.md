### Corregido — U-relief-0041: una contraseña de URL partida por el corte no se conserva

- Si el corte de 1.000 caracteres del texto de fallo de una repro cae dentro de una URL, el desk quita la URL desde su
  `://`. Antes conservaba y enseñaba el principio de una contraseña con signos de puntuación.
