import { waitSeconds } from '../../lib/authLinks';

/** Readable text for Supabase Auth errors on the member pages. */
export function memberAuthMessage(err: { message?: string; status?: number; code?: string } | null): string {
  const m = err?.message ?? '';
  const code = err?.code ?? '';
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(m)) return 'The email or password is incorrect.';
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(m)) return 'Confirm your email first: open the link we sent you. You can send it again below.';
  if (code === 'signup_disabled' || /signups not allowed/i.test(m)) return 'New accounts aren’t open yet. Please check back soon.';
  if (code === 'user_already_exists' || /already registered/i.test(m)) return 'An account already uses this email. Sign in instead, or reset your password.';
  if (code === 'captcha_failed' || /captcha/i.test(m)) return 'The security check didn’t pass. Complete it again and retry.';
  const wait = waitSeconds(err);
  if (wait) return `For security, wait ${wait} seconds before trying again.`;
  if (code === 'over_email_send_rate_limit' || /email rate limit/i.test(m)) return 'Too many emails were sent in a short time. Wait a few minutes and try again.';
  if (/rate limit|too many/i.test(m) || err?.status === 429) return 'Too many attempts. Wait a minute and try again.';
  if (/failed to fetch|network/i.test(m)) return 'We couldn’t reach the server. Check your connection and try again.';
  if (code === 'same_password' || /same password|different from the old/i.test(m)) return 'Choose a password different from your current one.';
  if (code === 'weak_password' || /weak|password should/i.test(m)) return 'Choose a stronger password (at least 10 characters, mixing letters and numbers).';
  if (code === 'email_address_invalid' || /email address .* invalid/i.test(m)) return 'Check the email address.';
  if (code === 'reauthentication_needed') return 'For security, sign out and sign in again before changing your password.';
  return 'Something went wrong. Please try again.';
}

export const PASSWORD_MIN = 10;

export function validatePassword(pw: string, confirm?: string): string | undefined {
  if (pw.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (pw.length > 72) return 'Use at most 72 characters.';
  if (confirm !== undefined && pw !== confirm) return 'The passwords don’t match.';
  return undefined;
}

export function validateEmail(email: string): string | undefined {
  const t = email.trim();
  if (!t) return 'Enter your email address.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t)) return 'Enter a valid email address.';
  return undefined;
}
