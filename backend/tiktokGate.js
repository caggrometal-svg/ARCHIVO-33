export function getTikTokLiveConfig(env = process.env) {
  const enabled = String(env.ENABLE_TIKTOK_LIVE || "").trim().toLowerCase() === "true";
  const username = String(env.TIKTOK_USERNAME || "").replace(/^@/, "").trim();
  return { enabled, username, shouldConnect: enabled && Boolean(username) };
}
