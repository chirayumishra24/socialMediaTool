// Routes this app's Gemini API calls through Gemini Sentinel (server-side only).
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("@skillizee/sentinel/register");
  }
}
