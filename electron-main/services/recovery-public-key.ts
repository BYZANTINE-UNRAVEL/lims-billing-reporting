/**
 * Public half of the vendor's data recovery key (X25519). Each recovery file saved with a backup holds the lab's data
 * key locked with it, so only the vendor's recovery tool (with the password-protected private half) can open it.
 * Empty = vendor recovery is not set up in this build; the lab's own recovery code still works.
 * Paste the text printed by the vendor tool's generate-recovery-key.js here, then rebuild.
 */
export const RECOVERY_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VuAyEA7K1X4OjPxVNR7qUI11heJV7Or8xpd7XP4Pjk43ouDGI=
-----END PUBLIC KEY-----`;
