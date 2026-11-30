// Helpers shared by the admin's and the member area's sign-in pages.

/** "…you can only request this after 42 seconds." → 42 (Supabase's per-address cooldown). */
export function waitSeconds(err: { message?: string } | null): number | null {
  const m = /after (\d+) seconds?/i.exec(err?.message ?? '');
  return m ? Number(m[1]) : null;
}

/**
 * An emailed link that failed comes back with the reason in the URL
 * (`#error_code=otp_expired…`, or `?error=…` for code links).
 */
export function linkError(loc: { hash: string; search: string }): string | null {
  const hash = new URLSearchParams(loc.hash.replace(/^#/, ''));
  const query = new URLSearchParams(loc.search);
  const get = (k: string) => hash.get(k) ?? query.get(k);
  if (!get('error') && !get('error_code') && !get('error_description')) return null;
  if (get('error_code') === 'otp_expired' || /expired/i.test(get('error_description') ?? '')) {
    return 'This link has expired or was already used. Links work once and expire after one hour.';
  }
  return 'This link isn’t valid.';
}
