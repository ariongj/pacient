import { str, type ModuleOperation } from './modules.js';

/**
 * The password asked again (requireRecentAuth / ensureRecentAuth, middleware/recent-auth.ts),
 * described once for every operation that asks for it: the header and the answers without it,
 * with a wrong one and during the lockout. An integrator reading any one of those operations
 * learns the encoding; sending the raw password is refused with 400.
 */
export const REAUTH_PARAMS: NonNullable<ModuleOperation['params']> = [
  {
    name: 'X-Reauth-Password',
    in: 'header',
    description:
      'The password again, as `b64:` followed by the base64 of its UTF-8 bytes (a header cannot carry other characters than Latin-1, and HTTP strips spaces at either end); any other form is refused with 400 and not counted. Never stored or logged. Without it, a sign-in within the last 10 minutes (the refresh cookie) also counts.',
    schema: str({ pattern: '^b64:[A-Za-z0-9+/]+={0,2}$' }),
  },
];

export const REAUTH_RESPONSES: Record<'401' | '429', string> = {
  '401':
    'REAUTH_REQUIRED: confirm the password (header X-Reauth-Password) or sign in again; “Password is incorrect” for a wrong one',
  '429':
    'Too many wrong passwords: five lock the account for 15 minutes (sign-in too), and every attempt meanwhile is refused unchecked, the right password included',
};
