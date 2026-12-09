// Brand voice block for writer prompts. The brand comes from ACCOUNTS[id].brand
// (applied server-side by /api/generate). An unconfigured field is labelled as
// such — the model is told not to fill the gap with invented brand claims.

const FIELDS = [
  ["tone", "Tone"],
  ["audience", "Audience"],
  ["values", "Values"],
  ["avoidWords", "Avoid"],
];

export function buildBrandContext(brand) {
  const set = FIELDS.filter(([key]) => brand?.[key]);
  if (set.length === 0) {
    return "\nBRAND VOICE: NOT CONFIGURED for this account. Use a neutral, professional voice and do not invent brand claims, programmes, prizes or statistics.\n";
  }
  const lines = FIELDS.map(([key, label]) => `${label}: ${brand[key] || "not configured"}`);
  return `\nBRAND VOICE:\n${lines.join("\n")}\nWhere a field says "not configured", stay neutral on it and do not invent brand claims.\n`;
}
