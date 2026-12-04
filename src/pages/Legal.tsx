import { RichText } from '../components/RichText';
import { Skeleton } from '../components/ui';
import { useConfig } from '../lib/content';
import { longDate } from '../lib/format';
import { hasText } from '../lib/richtext';
import type { LegalKey } from '../lib/siteConfig';
import { sx } from '../lib/sx';
import { useTitle } from '../lib/useTitle';

/** /terms, /privacy and /refunds: written in the admin (Site → Legal pages). */
function LegalPage({ which }: Readonly<{ which: LegalKey }>) {
  const { cfg, status } = useConfig();
  const page = cfg.legal[which];
  useTitle(page.title);
  const ready = status !== 'loading';
  const [y, m, d] = page.updatedOn ? page.updatedOn.split('-').map(Number) : [];
  return (
    <article className="wrap" style={sx('max-width:760px;margin:0 auto;padding:56px 32px 96px')}>
      <h1 style={sx("margin:0 0 10px;font-family:'Playfair Display',serif;font-size:clamp(34px,4.5vw,48px);font-weight:700;letter-spacing:-0.02em;line-height:1.08;color:#0B1F5C")}>{page.title}</h1>
      {page.updatedOn && <p style={sx('margin:0 0 32px;font-size:14px;color:#4A5578')}>Last updated {longDate(new Date(y, m - 1, d))}</p>}
      {!ready ? (
        <Skeleton count={6} css="height:22px" />
      ) : hasText(page.body) && page.body ? (
        <RichText doc={page.body} />
      ) : (
        <p style={sx('margin:24px 0 0;font-size:16px;line-height:1.6;color:#4A5578')}>
          This page is being written.{cfg.contact.bookingEmail ? (
            <>
              {' '}Questions in the meantime: <a href={`mailto:${cfg.contact.bookingEmail}`} style={sx('color:#00209F;text-decoration:underline')}>{cfg.contact.bookingEmail}</a>.
            </>
          ) : null}
        </p>
      )}
    </article>
  );
}

export const Terms = () => <LegalPage which="terms" />;
export const Privacy = () => <LegalPage which="privacy" />;
export const Refunds = () => <LegalPage which="refunds" />;
