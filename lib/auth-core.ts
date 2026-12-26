export type AuthVerificationResult =
  | { ok: true }
  | { ok: false; reason: "missing_config" | "missing_header" | "invalid_credentials" };

function constantTimeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);

  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;

  for (let i = 0; i < maxLen; i++) {
    const aByte = i < aBytes.length ? aBytes[i] : 0;
    const bByte = i < bBytes.length ? bBytes[i] : 0;
    diff |= aByte ^ bByte;
  }

  return diff === 0;
}

function decodeBase64Utf8(encoded: string): string | null {
  try {
    if (typeof Buffer !== "undefined") {
      return Buffer.from(encoded, "base64").toString("utf8");
    }
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function verifyBasicAuthHeader(
  authorizationHeader: string | null | undefined
): AuthVerificationResult {
  const expectedPassword = process.env.DASHBOARD_PASSWORD;
  if (!expectedPassword || expectedPassword.length === 0) {
    return { ok: false, reason: "missing_config" };
  }

  if (!authorizationHeader) {
    return { ok: false, reason: "missing_header" };
  }

  const trimmed = authorizationHeader.trim();
  if (!trimmed.toLowerCase().startsWith("basic ")) {
    return { ok: false, reason: "invalid_credentials" };
  }

  const base64Part = trimmed.slice(6).trim();
  if (!base64Part) {
    return { ok: false, reason: "invalid_credentials" };
  }

  const decoded = decodeBase64Utf8(base64Part);
  if (decoded === null) {
    return { ok: false, reason: "invalid_credentials" };
  }

  const colonIndex = decoded.indexOf(":");
  if (colonIndex === -1) {
    return { ok: false, reason: "invalid_credentials" };
  }

  const suppliedPassword = decoded.slice(colonIndex + 1);
  if (!constantTimeEqual(suppliedPassword, expectedPassword)) {
    return { ok: false, reason: "invalid_credentials" };
  }

  return { ok: true };
}
