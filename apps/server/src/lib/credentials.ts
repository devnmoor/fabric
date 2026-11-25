import { randomInt } from 'node:crypto';

// No look-alike characters (0/O, 1/l/I), so passwords are easy to read out loud in class.
const PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** A random 10-character password (about 50 bits), easy to type and read aloud. */
export function generatePassword(length = 10): string {
  return Array.from({ length }, () => PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)]).join(
    '',
  );
}

/** Turns a display name into a username base: "Ada Lovelace" → "adalovelace". */
export function usernameBase(displayName: string): string {
  const base = displayName
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase()
    .slice(0, 14);
  return base.length >= 3 ? base : `student${base}`;
}
