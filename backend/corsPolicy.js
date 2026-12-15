export function isAllowedOrigin(origin, allowedOrigins = []) {
  if (!origin) return true;
  return Array.isArray(allowedOrigins) && allowedOrigins.includes(origin);
}
