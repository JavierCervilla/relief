### Corregido — U-relief-0023: la nota de una decisión cabe en 2 KiB de UTF-8

- La nota de una decisión (publicar, rechazar, retirar o decidir una disputa) tiene como mucho 2 KiB en UTF-8, como
  dice el README, sea cual sea su alfabeto. Por HTTP, una nota más larga es `400 bad_request` y no escribe nada.
