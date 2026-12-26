### Corregido — U-relief-0055: el pid de los avisos de Node ya no rechaza una propuesta

- Node abre sus avisos con el pid del proceso (`(node:7366) ExperimentalWarning: …`), distinto en cada ejecución. La
  entrada lo tomaba por un fallo inestable y podía rechazar con `failure_unstable` una propuesta correcta.
