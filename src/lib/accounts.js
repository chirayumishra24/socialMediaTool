/**
 * SkilizeeAI — Multi-Account Registry (Built-in + Dynamic Firestore Accounts)
 *
 * Central source of truth for all managed accounts.
 * Built-in accounts (`skillizee`, `ccis`) are always present; dynamic accounts
 * saved in Firestore (`meta_accounts`) are registered via `registerDynamicAccounts()`.
 *
 * NOTE ON TAILWIND CLASSES:
 * Tailwind v4 scans source files statically — interpolated class names like
 * `bg-${accentColor}-50` are never generated. Every preset below uses
 * fully-written literal class strings so they survive the build.
 */

export const ACCOUNT_COLOR_PRESETS = {
  indigo: {
    gradientFrom: "from-indigo-600",
    gradientVia: "via-purple-600",
    gradientTo: "to-pink-500",
    ui: {
      brandSuffix: "text-indigo-600 dark:text-indigo-400",
      logoGlow: "shadow-indigo-500/15",
      switcher:
        "bg-indigo-50/80 dark:bg-indigo-950/30 border-indigo-200/50 dark:border-indigo-800/50 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/50",
      switcherItemActive:
        "bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300",
      switcherCheck: "text-indigo-500",
      collapsedButton:
        "bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 text-indigo-600 dark:text-indigo-400",
    },
  },
  emerald: {
    gradientFrom: "from-emerald-600",
    gradientVia: "via-teal-600",
    gradientTo: "to-cyan-500",
    ui: {
      brandSuffix: "text-emerald-600 dark:text-emerald-400",
      logoGlow: "shadow-emerald-500/15",
      switcher:
        "bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200/50 dark:border-emerald-800/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/50",
      switcherItemActive:
        "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300",
      switcherCheck: "text-emerald-500",
      collapsedButton:
        "bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 text-emerald-600 dark:text-emerald-400",
    },
  },
  purple: {
    gradientFrom: "from-purple-600",
    gradientVia: "via-fuchsia-600",
    gradientTo: "to-pink-500",
    ui: {
      brandSuffix: "text-purple-600 dark:text-purple-400",
      logoGlow: "shadow-purple-500/15",
      switcher:
        "bg-purple-50/80 dark:bg-purple-950/30 border-purple-200/50 dark:border-purple-800/50 text-purple-700 dark:text-purple-300 hover:bg-purple-100 dark:hover:bg-purple-950/50",
      switcherItemActive:
        "bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300",
      switcherCheck: "text-purple-500",
      collapsedButton:
        "bg-purple-50 dark:bg-purple-950/40 hover:bg-purple-100 text-purple-600 dark:text-purple-400",
    },
  },
  rose: {
    gradientFrom: "from-rose-600",
    gradientVia: "via-pink-600",
    gradientTo: "to-orange-500",
    ui: {
      brandSuffix: "text-rose-600 dark:text-rose-400",
      logoGlow: "shadow-rose-500/15",
      switcher:
        "bg-rose-50/80 dark:bg-rose-950/30 border-rose-200/50 dark:border-rose-800/50 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/50",
      switcherItemActive:
        "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300",
      switcherCheck: "text-rose-500",
      collapsedButton:
        "bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 text-rose-600 dark:text-rose-400",
    },
  },
  amber: {
    gradientFrom: "from-amber-600",
    gradientVia: "via-orange-600",
    gradientTo: "to-yellow-500",
    ui: {
      brandSuffix: "text-amber-600 dark:text-amber-400",
      logoGlow: "shadow-amber-500/15",
      switcher:
        "bg-amber-50/80 dark:bg-amber-950/30 border-amber-200/50 dark:border-amber-800/50 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/50",
      switcherItemActive:
        "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300",
      switcherCheck: "text-amber-500",
      collapsedButton:
        "bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 text-amber-600 dark:text-amber-400",
    },
  },
  sky: {
    gradientFrom: "from-sky-600",
    gradientVia: "via-blue-600",
    gradientTo: "to-indigo-500",
    ui: {
      brandSuffix: "text-sky-600 dark:text-sky-400",
      logoGlow: "shadow-sky-500/15",
      switcher:
        "bg-sky-50/80 dark:bg-sky-950/30 border-sky-200/50 dark:border-sky-800/50 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-950/50",
      switcherItemActive:
        "bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300",
      switcherCheck: "text-sky-500",
      collapsedButton:
        "bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 text-sky-600 dark:text-sky-400",
    },
  },
};

export const BUILTIN_ACCOUNTS = {
  skillizee: {
    id: "skillizee",
    name: "Skilizee.io",
    shortName: "Skilizee",
    subtitle: "Social Suite",
    logo: "S",
    ...ACCOUNT_COLOR_PRESETS.indigo,
    accentColor: "indigo",
    defaultUsername: "skillizee.io",
    youtubeChannel: "@skillizee-upskillingyoungminds",
    storagePrefix: "skilizee",
    brand: {
      audience: "High school students (14–18) interested in entrepreneurship, internships and gamified courses; their parents and educators",
      values: "Real workplace exposure, student testimonials, practical skill building",
      tone: null,
      avoidWords: null,
    },
    metaEnvPrefix: "META",
    builtin: true,
  },
  ccis: {
    id: "ccis",
    name: "CCIS",
    shortName: "CCIS",
    subtitle: "Social Suite",
    logo: "C",
    ...ACCOUNT_COLOR_PRESETS.emerald,
    accentColor: "emerald",
    defaultUsername: "ccisjaipur.official",
    youtubeChannel: "",
    storagePrefix: "ccis",
    brand: { audience: null, values: null, tone: null, avoidWords: null },
    metaEnvPrefix: "CCIS_META",
    builtin: true,
  },
};

// Shared across route chunks in the same process.
const dynamicStore =
  globalThis.__skzDynamicAccounts || (globalThis.__skzDynamicAccounts = new Map());

/** Normalize a raw dynamic account record into the full ACCOUNTS entry shape. */
export function normalizeAccountEntry(raw) {
  if (!raw || typeof raw.id !== "string") return null;
  const id = raw.id.toLowerCase().trim().replace(/[^a-z0-9_-]/g, "");
  if (!id || id === "__proto__" || id === "constructor" || id === "prototype" || id === "tostring" || id === "valueof") return null;

  const builtin = Object.hasOwn(BUILTIN_ACCOUNTS, id) ? BUILTIN_ACCOUNTS[id] : null;
  const color = Object.hasOwn(ACCOUNT_COLOR_PRESETS, raw.accentColor)
    ? raw.accentColor
    : builtin?.accentColor || "purple";
  const preset = ACCOUNT_COLOR_PRESETS[color];
  const name = String(raw.name || builtin?.name || id).trim();

  return {
    ...(builtin || {}),
    id,
    name,
    shortName: String(raw.shortName || builtin?.shortName || name.slice(0, 14)).trim(),
    subtitle: String(raw.subtitle || builtin?.subtitle || "Social Suite"),
    logo: String(raw.logo || builtin?.logo || name.slice(0, 1).toUpperCase() || "A"),
    gradientFrom: preset.gradientFrom,
    gradientVia: preset.gradientVia,
    gradientTo: preset.gradientTo,
    ui: preset.ui,
    accentColor: color,
    defaultUsername: String(raw.defaultUsername || builtin?.defaultUsername || "").replace(/^@/, "").trim().toLowerCase(),
    youtubeChannel: String(raw.youtubeChannel ?? builtin?.youtubeChannel ?? "").trim(),
    storagePrefix: String(raw.storagePrefix || builtin?.storagePrefix || id),
    brand: raw.brand || builtin?.brand || { audience: null, values: null, tone: null, avoidWords: null },
    metaEnvPrefix: raw.metaEnvPrefix || builtin?.metaEnvPrefix || null,
    ccisInstagramTargets: Boolean(raw.ccisInstagramTargets),
    metaAppId: raw.metaAppId || "",
    hasMetaAppSecret: Boolean(raw.hasMetaAppSecret || raw.metaAppSecret),
    builtin: Boolean(builtin),
    dynamic: true,
  };
}

/** Register dynamic accounts loaded from Firestore / `/api/accounts`. */
export function registerDynamicAccounts(list = [], { replace = false } = {}) {
  if (replace) dynamicStore.clear();
  for (const raw of Array.isArray(list) ? list : []) {
    const normalized = normalizeAccountEntry(raw);
    if (normalized) dynamicStore.set(normalized.id, normalized);
  }
  return getAllAccounts();
}

/** Combined map of built-in + currently registered dynamic accounts. */
export function getAllAccounts() {
  const merged = { ...BUILTIN_ACCOUNTS };
  for (const [id, entry] of dynamicStore.entries()) {
    merged[id] = entry;
  }
  return merged;
}

// Legacy static export kept for compatibility with existing imports.
export const ACCOUNTS = BUILTIN_ACCOUNTS;
export const ACCOUNT_IDS = Object.keys(BUILTIN_ACCOUNTS);
export const DEFAULT_ACCOUNT_ID = "skillizee";

/** Get account config by ID. Falls back to skillizee if not found. */
export function getAccountById(accountId) {
  const validId = parseAccountId(accountId) || DEFAULT_ACCOUNT_ID;
  return dynamicStore.get(validId) || BUILTIN_ACCOUNTS[validId];
}

/**
 * Normalize an untrusted account id (query param, OAuth state, request body)
 * to a known account. Unknown values fall back to the default account.
 */
export function resolveAccountId(accountId) {
  return parseAccountId(accountId) || DEFAULT_ACCOUNT_ID;
}

/**
 * Strict form for API routes: the account id, or null when missing/unknown.
 */
export function parseAccountId(accountId) {
  if (typeof accountId !== "string" || !accountId) return null;
  if (dynamicStore.has(accountId)) return accountId;
  return Object.hasOwn(BUILTIN_ACCOUNTS, accountId) ? accountId : null;
}

/**
 * Server-side guard for the layers that pick credentials or storage keys.
 */
export function assertAccountId(accountId, where = "") {
  if (!parseAccountId(accountId)) {
    throw new Error(`${where ? `${where}: ` : ""}accountId is required (got ${JSON.stringify(accountId)})`);
  }
  return accountId;
}
