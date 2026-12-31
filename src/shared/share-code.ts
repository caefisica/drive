// Eight Crockford-base32 characters name 1.1 trillion codes while staying lowercase and avoiding
// lookalike letters. These are random object references, not secrets, and the primary key decides
// the rare collision.
const CODE_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
export const SHARE_CODE_LENGTH = 8;
const SHARE_CODE = new RegExp(`^[${CODE_ALPHABET}]{${SHARE_CODE_LENGTH}}$`);

export function isShareCode(code: string): boolean {
  return SHARE_CODE.test(code);
}

// Crockford base32 is meant to be typed by people: case does not matter, and the letters that
// generation avoids decode to the digits a reader may confuse them with.
export function normalizeShareCode(code: string): string | null {
  if (code.length !== SHARE_CODE_LENGTH) return null;
  const normalized = Array.from(code.toLowerCase(), (char) => {
    if (char === "o") return "0";
    if (char === "i" || char === "l") return "1";
    return char;
  }).join("");
  return isShareCode(normalized) ? normalized : null;
}

export function randomShareCode(): string {
  // 256 is an exact multiple of 32, so every byte maps to one character without modulo bias.
  const bytes = new Uint8Array(SHARE_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join("");
}
