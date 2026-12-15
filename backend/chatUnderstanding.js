const TOKEN_ALIASES = new Map([
  ["q", "que"], ["qe", "que"], ["k", "que"], ["ke", "que"],
  ["xq", "por que"], ["dnd", "donde"], ["qndo", "cuando"],
  ["kien", "quien"], ["kienes", "quienes"], ["cmo", "como"], ["cm", "como"],
  ["bn", "bien"], ["xfa", "por favor"], ["xfa!", "por favor"],
  ["tmb", "tambien"], ["tb", "tambien"], ["pa", "para"], ["toy", "estoy"],
  ["tas", "estas"], ["ta", "esta"], ["stoi", "estoy"], ["aver", "a ver"],
  ["ola", "hola"], ["holaa", "hola"]
]);

const SPELLING_FIXES = new Map([
  ["prueva", "prueba"], ["pruevas", "pruebas"], ["pruevaa", "prueba"],
  ["berdad", "verdad"], ["berdadero", "verdadero"], ["grasias", "gracias"],
  ["aser", "hacer"], ["aserlo", "hacerlo"], ["aserme", "hacerme"],
  ["ablar", "hablar"], ["ablando", "hablando"], ["imformacion", "informacion"],
  ["inbestigar", "investigar"], ["inbestigacion", "investigacion"],
  ["bisto", "visto"], ["bideos", "videos"], ["dijistes", "dijiste"],
  ["esactamente", "exactamente"], ["nesesito", "necesito"], ["nesesario", "necesario"],
  ["conbersacion", "conversacion"], ["conbersar", "conversar"], ["esplikar", "explicar"],
  ["esplicame", "explicame"], ["ocurrioo", "ocurrio"]
]);

const PHONETIC_FIXES = [
  [/\bke\s+onda\b/giu, "que onda"],
  [/\bpor\s+qe\b/giu, "por que"],
  [/\bporqe\b/giu, "porque"],
  [/\bporq\b/giu, "porque"],
  [/\bno\s+cacho\b/giu, "no entiendo"],
  [/\bmas\s+omenos\b/giu, "mas o menos"],
  [/\baveses\b/giu, "a veces"],
  [/\bhabeses\b/giu, "a veces"]
];

/**
 * Conservative normalization for informal Spanish chat.
 * Keeps the original message available so the language model can resolve
 * context-dependent spelling without silently changing names or meaning.
 */
export function understandChatMessage(input = "") {
  const original = String(input).normalize("NFKC").replace(/[\u0000-\u001F\u007F-\u009F]/g, " ").trim().slice(0, 1200);
  let normalized = original
    .replace(/([\p{L}])\1{2,}/giu, "$1$1")
    .replace(/\s+/gu, " ")
    .trim();

  normalized = normalized.replace(/(^|[\s¿¡])([^\s¿?¡!,.;:]+)([¿?¡!,.;:]*)/gu, (whole, lead, token, punctuation) => {
    const key = token.toLocaleLowerCase("es");
    return lead + (TOKEN_ALIASES.get(key) || SPELLING_FIXES.get(key) || token) + punctuation;
  });
  for (const [pattern, replacement] of PHONETIC_FIXES) {
    normalized = normalized.replace(pattern, replacement);
  }
  normalized = normalized.replace(/\s+/gu, " ").trim();
  return { original, normalized, changed: original !== normalized };
}
