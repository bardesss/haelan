import type { RefusalCode } from '@haelan/core/errors'
import { ApiError } from './api/apiError.js'
import type { Translate } from './format.js'
import { useTranslation } from './i18n/index.js'

/** What this app says itself, in the reader's language. Any other refusal is shown in the
 *  server's own words. The second list has the codes that are not a RefusalCode. */
export const OWN_WORDS: Record<RefusalCode, string> & Record<string, string> = {
  username_required: 'refusal.usernameRequired',
  username_taken: 'refusal.usernameTaken',
  password_too_short: 'refusal.passwordTooShort',
  name_required: 'refusal.nameRequired',
  unknown_timezone: 'refusal.unknownTimezone',
  birthday_in_future: 'refusal.birthdayInFuture',
  source_name_taken: 'refusal.sourceNameTaken',
  token_label_required: 'refusal.tokenLabelRequired',
  source_name_invalid: 'refusal.sourceNameInvalid',
  backups_to_keep: 'refusal.backupsToKeep',
  backup_interval: 'refusal.backupInterval',
  address_unusable: 'refusal.addressUnusable',
  address_scheme: 'refusal.addressScheme',
  address_has_login: 'refusal.addressHasLogin',
  address_is_ip: 'refusal.addressIsIp',
  address_needs_https: 'refusal.addressNeedsHttps',
  address_not_public: 'refusal.addressNotPublic',
  not_a_client_id: 'refusal.notAClientId',
  google_wrong_key: 'refusal.googleWrongKey',
  google_unknown_redirect: 'refusal.googleUnknownRedirect',
  google_api_off: 'refusal.googleApiOff',
  google_permission_missing: 'refusal.googlePermissionMissing',
  google_no_refresh_token: 'refusal.googleNoRefreshToken',
  google_code_expired: 'setup.callback.badState',
  google_unreachable: 'refusal.googleUnreachable',

  no_session: 'shell.sessionExpired',
  bad_origin: 'refusal.badOrigin',
  account_exists: 'refusal.setupMoved',
  wrong_step: 'refusal.setupMoved',
  setup_complete: 'refusal.setupDone',
  has_account: 'refusal.hasAccount',
  invite_redeemed: 'refusal.hasAccount',
  invite_live: 'refusal.inviteLive',
  person_has_data: 'refusal.personHasData',
  database_busy: 'refusal.busy',
  internal_error: 'signIn.broken',
}

export function ownWords(code: string | null | undefined, t: Translate): string | null {
  return typeof code === 'string' && Object.hasOwn(OWN_WORDS, code) ? t(OWN_WORDS[code]!) : null
}

/**
 * What to say about a write that failed. `around` is the sentence of the place itself, with a
 * `{{reason}}` in it, for the server's own words: those are half a sentence, and these are whole ones.
 */
export function useRefusal(): (error: unknown, around?: string) => string | undefined {
  const { t } = useTranslation()
  return (error, around) => {
    if (error === null || error === undefined) return undefined
    if (error instanceof ApiError) {
      const own = ownWords(error.code, t)
      if (own !== null) return own
      // No answer, or a proxy saying that haelan behind it gave none.
      if (error.status === null || error.status > 500) return t('signIn.unreachable')
    }
    const reason = error instanceof Error ? error.message : String(error)
    return around === undefined ? reason : t(around, { reason })
  }
}
