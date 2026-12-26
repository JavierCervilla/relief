import type { MessageKey } from "./en.js";
import { esInbox } from "./es-inbox.js";
import { esRequests } from "./es-requests.js";
import { esTokens } from "./es-tokens.js";

/** The Spanish catalog: the same keys as the English one, all of them. */
export const es: Readonly<Record<MessageKey, string>> = {
  ...esInbox,
  ...esRequests,
  ...esTokens,
  "nav.label": "Secciones",
  "nav.inbox": "Bandeja",
  "nav.review": "A revisar",
  "nav.disputes": "Disputas",
  "nav.ledger": "Registro",
  "nav.track": "Seguimiento",
  "nav.account": "Cuenta",
  "nav.group.decide": "Decidir",
  "nav.group.desk": "Mesa",
  "track.lead": "Lo que ya ha salido de tu bandeja.",
  "list.where": "{n} de {total}",
  "list.keys": "Muévete con J y K, o con las flechas.",
  "theme.label": "Apariencia",
  "theme.dark": "Oscura",
  "theme.light": "Clara",
  "theme.system": "Sistema",
  "lang.label": "Idioma",
  "signin.title": "Entrar",
  "signin.lead":
    "La página de acceso te manda un enlace por correo. Sin contraseña.",
  "signin.continue": "Seguir con el correo",
  "signin.note": "Lo aloja el proveedor de acceso.",
  "signin.checkTitle": "Mira tu correo",
  "signin.checkLead":
    "Abre el enlace que te mandó la página de acceso, en este navegador.",
  "signin.restart": "Usar otro correo",
  "signin.notOnDeskTitle": "No estás en esta mesa",
  "signin.notOnDeskLead":
    "Has entrado, pero solo aprueban las personas que la mesa tiene en " +
    "su lista. Pide a quien la lleva que añada este id:",
  "signin.again": "Entrar con otra cuenta",
  "signin.expired":
    "Tu sesión caducó. Entra y volverás a {path}.",
  "signin.failed": "El acceso no terminó. Vuelve a intentarlo.",
  "signin.busy": "Entrando…",
  "signin.unavailable":
    "Esta mesa todavía no deja entrar a personas desde la web.",
  "session.signOut": "Salir",
  "session.signOutFailed": "No se pudo cerrar la sesión. Inténtalo de nuevo.",
  "signin.retry": "Reintentar",
  "session.as": "Has entrado como {handle}",
  "conn.online": "Conectado con la mesa",
  "conn.retrying": "Reconectando con la mesa",
  "conn.offline": "Sin conexión con la mesa",
  "palette.label": "Menú de órdenes",
  "palette.open": "Buscar o ir a",
  "palette.placeholder": "Escribe una orden",
  "palette.input": "Orden",
  "palette.empty": "Nada coincide.",
  "palette.go": "Ir a {name}",
  "palette.lang": "Cambiar a inglés",
  "palette.hint": "Órdenes",
  "queue.waiting": "{count} esperando.",
  "queue.none": "Nada esperando.",
  "queue.later": "La lista llega en una versión posterior.",
};
