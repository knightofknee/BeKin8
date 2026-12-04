// functions/src/clientIp.ts
// The caller's network address, for per-network limits and invite matching.
//
// X-Forwarded-For arrives as "<whatever the caller sent>, <the address Google saw>": anything a
// caller puts in that header themselves stays at the FRONT, and Google's front end appends the
// real one at the END. Reading the first entry (as this code used to) let anyone pick their own
// "address" per request and walk straight past a per-network limit. The LAST entry is the one
// the caller cannot write.
export function clientIp(headers: Record<string, unknown>, fallback?: string): string {
  const raw = headers['x-forwarded-for'];
  const list = String(Array.isArray(raw) ? raw.join(',') : raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list[list.length - 1] || fallback || '';
}
