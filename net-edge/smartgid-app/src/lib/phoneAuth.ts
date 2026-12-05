// smartgid-app/src/lib/phoneAuth.ts

/**
 * Strips non-digits and converts PH mobile numbers into `639XXXXXXXXX`.
 * Supports: "0917 555 0192", "9175550192", "639175550192", "+63 917 555 0192"
 */
export function normalizePhoneDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');

  if (digits.startsWith('09') && digits.length === 11) {
    return `63${digits.slice(1)}`;
  }
  if (digits.startsWith('9') && digits.length === 10) {
    return `63${digits}`;
  }
  return digits;
}

/**
 * Formats a PH mobile number into E.164 format (`+639XXXXXXXXX`) for Firestore storage.
 */
export function formatPhoneE164(raw: string): string {
  const normalized = normalizePhoneDigits(raw);
  return normalized ? `+${normalized}` : '';
}

/**
 * Validates that the input is a valid 12-digit Philippine mobile number (`639XXXXXXXXX`).
 */
export function isValidPhMobile(raw: string): boolean {
  const normalized = normalizePhoneDigits(raw);
  return /^639\d{9}$/.test(normalized);
}

/**
 * Converts a mobile number into a hidden synthetic email for free Firebase Email/Password Auth.
 * e.g. "0917 555 0192" -> "639175550192@smartgid.app"
 */
export function phoneToSyntheticEmail(raw: string): string {
  const normalized = normalizePhoneDigits(raw);
  return `${normalized}@smartgid.app`;
}

/**
 * Extracts `+639XXXXXXXXX` from a synthetic email if needed as an offline fallback.
 */
export function syntheticEmailToPhoneE164(email: string | null | undefined): string {
  if (!email) return '';
  const localPart = email.split('@')[0] ?? '';
  return isValidPhMobile(localPart) ? `+${normalizePhoneDigits(localPart)}` : '';
}

/**
 * Validates that the PIN is strictly 6 numeric digits (satisfies Firebase's 6-char minimum).
 */
export function isValidPin(pin: string): boolean {
  return /^\d{6}$/.test(pin);
}