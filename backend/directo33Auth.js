import { timingSafeEqual } from "node:crypto";

export function validateDirecto33ApiKey(suppliedValue, configuredValue) {
  const configured = String(configuredValue || "");
  if (configured.length < 32) return "unconfigured";
  const supplied = String(suppliedValue || "");
  const expected = Buffer.from(configured, "utf8");
  const actual = Buffer.from(supplied, "utf8");
  return actual.length === expected.length && timingSafeEqual(actual, expected) ? "valid" : "invalid";
}
