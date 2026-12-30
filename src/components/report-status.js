// How a result against its target looks, shared by the target tables and the podcasts.
// Green, amber and red are kept for results; nothing else in the tables uses them.
export const STATUS_CELL = {
  achieved: "bg-emerald-100 text-emerald-900",
  "on-track": "bg-amber-100 text-amber-900",
  behind: "bg-rose-100 text-rose-900",
};
export const STATUS_WORD = { achieved: "Met", "on-track": "Close", behind: "Below" };

export const show = (v) => (typeof v === "number" ? v.toLocaleString("en-IN") : v);
export const signed = (n) => (n > 0 ? `+${show(n)}` : n < 0 ? `−${show(-n)}` : "0");
