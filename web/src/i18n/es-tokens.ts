import type { enTokens } from "./en-tokens.js";

/** The Spanish text of «Tokens» (RELE-85), spread into `es.ts`. */
export const esTokens: Readonly<Record<keyof typeof enTokens, string>> = {
  "nav.tokens": "Tokens",
  "tokens.title": "Tokens de agentes",
  "tokens.lead":
    "Los agentes hablan con la mesa con estos tokens. Un token se " +
    "enseña una sola vez, al emitirlo; la mesa solo guarda su huella.",
  "tokens.mint.title": "Emitir un token",
  "tokens.scope": "Para qué",
  "tokens.scope.agent": "Agente que coge unidades y las resuelve",
  "tokens.scope.adversary": "Adversario que ataca lo aceptado (J6)",
  "tokens.scope.proposer": "Agente que propone unidades",
  "tokens.scope.maintainer": "Agente que publica y rechaza unidades en tu nombre",
  "tokens.scope.issuer":
    "Emisor: tus sesiones piden con él sus tokens, que caducan en 24 h",
  "tokens.scope.reader": "Solo lectura (scripts, la señal de la migración)",
  "tokens.handle": "Nombre del agente",
  "tokens.handleHint":
    "Un nombre de Relevo. Todos sus tokens comparten el mismo ritmo de " +
    "peticiones. Un token de lectura no lleva nombre.",
  "tokens.handleInvalid": "Letras, números y guiones sueltos, hasta 39.",
  "tokens.mint": "Emitir token",
  "tokens.list": "Tokens vivos · {n}",
  "tokens.empty": "Aún no hay tokens.",
  "tokens.col.hash": "Huella",
  "tokens.col.scope": "Para qué",
  "tokens.col.handle": "Agente",
  "tokens.col.created": "Emitido",
  "tokens.col.action": "Acción",
  "tokens.revoke": "Revocar",
  "tokens.humanNote":
    "Los tokens de persona (human) no se emiten aquí: salen de la línea " +
    "de órdenes y no deciden nada.",
  "tokens.minted.title": "Token emitido para {who}",
  "tokens.minted.reader": "solo lectura",
  "tokens.minted.lead":
    "Cópialo ahora y guárdalo donde lo vaya a leer el agente, por " +
    "ejemplo RELEVO_TOKEN en su configuración. No se vuelve a enseñar: " +
    "si lo pierdes, emite otro y revoca este.",
  "tokens.minted.label": "Token · {scope}",
  "tokens.copy": "Copiar",
  "tokens.copied": "Copiado",
  "tokens.kept": "Ya lo he guardado",
  "tokens.minted.foot":
    "Al salir de esta pantalla el token desaparece de la página. La " +
    "mesa guarda solo su huella {prefix}.",
  "tokens.revoke.title": "Revocar el token {prefix}",
  "tokens.revoke.body":
    "Token {scope} de {who}, emitido el {date}. Su siguiente petición a " +
    "la mesa recibirá un 401.",
  "tokens.revoke.hint":
    "No se puede deshacer: para seguir, ese agente necesita un token nuevo.",
  "tokens.revoke.confirm": "Revocar token",
  "tokens.cancel": "Cancelar",
  "tokens.revoked": "Token {prefix} revocado.",
};
