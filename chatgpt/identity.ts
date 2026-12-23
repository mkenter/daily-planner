// Adapted from Take-Up; see modules/daily-planner-chatgpt/LICENSE.
import { ChatGPTError, IdentityValidationError } from './oauth';

const invalidIdentity = new Set([
  'token_invalid',
  'algorithm_invalid',
  'signature_invalid',
  'required_claim_missing',
  'issuer_mismatch',
  'audience_mismatch',
  'expired',
  'not_yet_valid',
  'nonce_mismatch',
  'subject_mismatch',
  'subject_invalid',
  'authorized_party_mismatch',
  'session_invalid',
  'claims_invalid',
]);
const unavailable = new Set([
  'keys_invalid',
  'signing_key_unavailable',
  'verifier_unavailable',
]);
/** Never forward native exception messages: they may include credentials or claims. */
export function identityFailure(error: unknown): ChatGPTError {
  const message = error instanceof Error ? error.message : '';
  const candidate = message.match(
    /ChatGPT identity verification: ([a-z_]+)(?:\b|$)/,
  )?.[1];
  const reason =
    candidate &&
    (invalidIdentity.has(candidate) ||
      unavailable.has(candidate) ||
      candidate === 'issued_in_future')
      ? candidate
      : 'verifier_unavailable';
  // Accept only bounded numeric fields in our exact native format, never arbitrary details.
  const clock = message.match(
    /; iat=(\d{1,16}); now=(\d{1,16}); ahead_seconds=(-?\d{1,16}); tolerance_seconds=(\d{1,3})(?=$|[\s\n])/,
  );
  const values = clock?.slice(1).map(Number);
  const validClock =
    reason === 'issued_in_future' &&
    values !== undefined &&
    values.every(Number.isSafeInteger) &&
    values[0] - values[1] === values[2] &&
    values[3] === 60 &&
    values[2] > values[3];
  const timing = validClock
    ? `; iat=${values[0]}; now=${values[1]}; ahead_seconds=${values[2]}; tolerance_seconds=${values[3]}`
    : '';
  const diagnostic = `[stage=oauth_verification; reason=${reason}${timing}]`;
  if (reason === 'issued_in_future') {
    return new ChatGPTError(
      `ChatGPT identity timestamp is ahead of this device${validClock ? ` by ${values[2]} seconds (allowed: ${values[3]})` : ''} ${diagnostic}. Device and issuer clocks disagree, or the verifier has a timestamp error. Check automatic date and time; if the clock is synchronized, report this diagnostic as a verification problem. Credentials are retained; reconnecting alone will not correct a clock difference.`,
    );
  }
  if (invalidIdentity.has(reason)) {
    return new IdentityValidationError(
      `ChatGPT identity validation failed ${diagnostic}. ${reason === 'expired' || reason === 'not_yet_valid' ? 'Check the device date and time. ' : ''}Reconnect your account.`,
    );
  }
  return new ChatGPTError(
    `ChatGPT identity verification is unavailable ${diagnostic}. Credentials are retained; retry when connected. A development build update may be needed if the native verifier is outdated.`,
  );
}
