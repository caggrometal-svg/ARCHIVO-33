export function evaluateReadiness(checks) {
  const ready = Boolean(
    checks?.securityConfigured === true &&
    checks?.publicLiveEnabled === true &&
    checks?.tiktok?.connected === true &&
    checks?.groq?.verified === true &&
    checks?.audioClientConnected === true &&
    checks?.audioBrowserTtsUnlocked === true &&
    checks?.audioStreamOutputVerified === true
  );
  return {
    httpStatus: ready ? 200 : 503,
    body: {
      status: ready ? "ready" : "not_ready",
      mode: checks?.tiktok?.connected === true
        ? "live"
        : checks?.tiktok?.status === "simulation" ? "simulation" : "unavailable",
      checks
    }
  };
}
