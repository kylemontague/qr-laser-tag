const PREFIX = "qrlt.encoded.";

/** SecureStore rejects URL separators used by server-scoped queue/icon keys. */
export function storageKey(key: string): string {
  if (/^[A-Za-z0-9._-]+$/.test(key) && !key.startsWith(PREFIX)) return key;
  // Encode the whole key, including the reserved prefix, to avoid collisions.
  return PREFIX + key.split("").map((c) => c.charCodeAt(0).toString(16).padStart(4, "0")).join("");
}
