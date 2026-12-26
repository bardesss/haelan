import { apiSend, ApiError } from '../api/client.js'

export type SignInResult =
  | { ok: true }
  | { ok: false, messageKey: 'signIn.failed' | 'signIn.unreachable' | 'signIn.broken' }

export async function submitSignIn(input: { username: string, password: string }): Promise<SignInResult> {
  try {
    await apiSend('POST', '/api/auth/login', input)
    return { ok: true }
  } catch (error) {
    return { ok: false, messageKey: messageFor(error instanceof ApiError ? error.status : null) }
  }
}

function messageFor(status: number | null): 'signIn.failed' | 'signIn.unreachable' | 'signIn.broken' {
  // The two refusals, said the same way whichever half was wrong: naming the half tells an attacker
  // which usernames exist. 423 is a locked account, and it shares this line deliberately. **Do not
  // give it one of its own.** A distinct "this account is locked" message would confirm that the
  // username exists, which is exactly what a rejected login must not do.
  if (status === 401 || status === 423) return 'signIn.failed'
  // No answer at all, or a proxy saying that haelan behind it gave none: everything above 500 (502
  // to 504, Cloudflare's own 52x), and 404, since haelan always has this route.
  if (status === null || status === 404 || status > 500) return 'signIn.unreachable'
  // What is left has not looked at the password: haelan's own 500, or a proxy's 403 or 429.
  return 'signIn.broken'
}
