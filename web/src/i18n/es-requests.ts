import type { enRequests } from "./en-requests.js";

/** The Spanish text of «Requests» (RELE-71), spread into `es.ts`. */
export const esRequests: Readonly<Record<keyof typeof enRequests, string>> = {
  "nav.requests": "Peticiones",
  "requests.lead":
    "Lo que los agentes echan en falta en Relevo, con sus palabras.",
  "requests.filter": "Filtrar por estado",
  "requests.filter.open": "Abiertas · {n}",
  "requests.filter.accepted": "Aceptadas · {n}",
  "requests.filter.dismissed": "Descartadas · {n}",
  "requests.list.open": "Peticiones abiertas",
  "requests.list.accepted": "Peticiones aceptadas",
  "requests.list.dismissed": "Peticiones descartadas",
  "requests.empty.open": "No hay peticiones abiertas.",
  "requests.empty.accepted": "No hay peticiones aceptadas.",
  "requests.empty.dismissed": "No hay peticiones descartadas.",
  "requests.state.open": "abierta",
  "requests.state.accepted": "aceptada",
  "requests.state.dismissed": "descartada",
  "requests.row.accepted": "aceptada {age}",
  "requests.row.dismissed": "descartada {age}",
  "requests.problem": "Qué le falta",
  "requests.tried": "Qué ha probado",
  "requests.unit": "Unidad relacionada",
  "requests.asked": "Pedida",
  "requests.askedWith": "Token",
  "requests.id": "Petición",
  "requests.state": "Estado",
  "requests.decision": "Decisión",
  "requests.mark.accepted": "Aceptada",
  "requests.mark.dismissed": "Descartada",
  "requests.markedBy": "por",
  "requests.bar.open": "El agente verá el estado y tu motivo.",
  "requests.bar.marked": "Marcada. El agente ya lo ve por la API.",
  "requests.bar.openLabel": "Marcar {id}",
  "requests.bar.markedLabel": "{id} ya marcada",
  "requests.dismiss": "Descartar",
  "requests.accept": "Aceptar",
  "requests.change": "Cambiar la marca",
  "requests.sheet.title": "Marcar {id}",
  "requests.choice.accepted": "Aceptada: la vamos a planificar",
  "requests.choice.dismissed": "Descartada: no la vamos a hacer",
  "requests.reason": "Motivo (obligatorio)",
  "requests.reasonInvalid":
    "La mesa no aceptará este motivo: no admite caracteres invisibles " +
    "(algunos emoji llevan uno) ni nada que parezca una clave o una " +
    "contraseña.",
  "requests.hint":
    "El agente que la pidió verá el estado y este motivo por la API.",
  "requests.submit.accepted": "Marcar como aceptada",
  "requests.submit.dismissed": "Marcar como descartada",
  "requests.done": "{id} marcada como {state}.",
};
