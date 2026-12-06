import { Link } from 'react-router';
import { useConfig, useTeasers, useTopicColor } from '../lib/content';
import { dayOf } from '../lib/format';
import { useMember } from '../lib/member/session';
import { sx } from '../lib/sx';
import type { Access, Teaser } from '../lib/types';
import { useTitle } from '../lib/useTitle';
import { EYEBROW } from './ui';

/** "VIP" / "Supporters" / "VIP early access" label for gated items. */
export function accessLabel(access: Access | undefined, publicAt: string | null | undefined, now = Date.now()): string | null {
  if (access === 'vip') return 'VIP members';
  if (access === 'supporter') return 'Supporters & VIP';
  if (publicAt && new Date(publicAt).getTime() > now) return 'VIP early access';
  return null;
}

/** Small red badge on gated items (also shown to the members who can open them). */
export function AccessBadge({ access, publicAt, dark }: Readonly<{ access?: Access; publicAt?: string | null; dark?: boolean }>) {
  const label = accessLabel(access, publicAt);
  if (!label) return null;
  return (
    <span style={{ ...sx("display:inline-flex;align-items:center;gap:6px;font-family:'Oswald',sans-serif;font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;border-radius:4px;padding:3px 8px"), background: dark ? '#D21034' : '#FDECEF', color: dark ? '#FFFFFF' : '#B00D2B' }}>
      <LockIcon /> {label}
    </span>
  );
}

function LockIcon() {
  return (
    <svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

/** "For members" cards listing what the visitor can't open yet, for the Episodes and Reports pages. */
export function MembersOnlyStrip({ entity }: Readonly<{ entity: Teaser['entity'] }>) {
  const teasers = useTeasers();
  const items = teasers.status === 'ready' ? teasers.data.filter((t) => t.entity === entity) : [];
  if (items.length === 0) return null;
  return (
    <section aria-labelledby={`members-${entity}`} style={sx('margin-top:56px;padding-top:28px;border-top:1px solid #E4E8F2')}>
      <div style={sx(EYEBROW + ';color:#D21034;margin-bottom:8px')}>Members</div>
      <h2 id={`members-${entity}`} style={sx("margin:0 0 20px;font-family:'Playfair Display',serif;font-size:28px;font-weight:700;color:#0B1F5C")}>
        {entity === 'episodes' ? 'Episodes for members' : 'Reports for members'}
      </h2>
      <ul style={sx('list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:16px')}>
        {items.map((t) => (
          <li key={t.id}>
            <Link to={`/${entity}/${encodeURIComponent(t.id)}`} className="h-lift" style={sx('display:flex;flex-direction:column;gap:10px;height:100%;background:#FFFFFF;border:1px solid #E4E8F2;border-radius:12px;padding:20px;color:#0B1F5C')}>
              <AccessBadge access={t.access} publicAt={t.publicAt} />
              <span style={sx("font-family:'Playfair Display',serif;font-size:20px;font-weight:700;line-height:1.25")}>
                {t.number ? `EP ${t.number}: ` : ''}
                {t.title}
              </span>
              <span style={sx('font-size:14px;line-height:1.5;color:#4A5578')}>{t.access === 'public' && t.publicAt ? `Open to everyone on ${dayOf(t.publicAt)}.` : t.summary}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * What a visitor sees instead of an episode or report their plan doesn't
 * open: the title and picture (from content_teasers(), never the content),
 * who it's for, and the way in.
 */
export function MembersDoor({ teaser }: Readonly<{ teaser: Teaser }>) {
  const member = useMember();
  const { cfg } = useConfig();
  const topicColor = useTopicColor();
  const what = teaser.entity === 'episodes' ? 'episode' : 'report';
  useTitle(teaser.entity === 'episodes' && teaser.number ? `EP ${teaser.number}: ${teaser.title}` : teaser.title);
  const early = teaser.access === 'public' && teaser.publicAt;
  const plan = teaser.access === 'supporter' ? 'supporter' : 'vip';
  const here = teaser.entity === 'episodes' ? `/episodes/${teaser.id}` : `/reports/${teaser.id}`;
  const join = member.status === 'signed_in' ? `/account/membership?plan=${plan}` : cfg.membership.enabled ? `/account/sign-up?next=${encodeURIComponent(`/account/membership?plan=${plan}`)}` : '/vip';

  return (
    <section aria-labelledby="door-title" className="on-dark" style={sx('background:#081230;color:#F7F8FC')}>
      <div className="wrap" style={sx('max-width:1100px;margin:0 auto;padding:48px 32px 80px;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:40px;align-items:center')}>
        <div style={{ ...sx('position:relative;aspect-ratio:16/9;border-radius:20px;overflow:hidden'), background: topicColor(teaser.topic) }}>
          {teaser.image && <img src={teaser.image.url} alt="" style={sx('width:100%;height:100%;object-fit:cover;opacity:0.45;filter:blur(2px)')} />}
          <span aria-hidden="true" style={sx('position:absolute;inset:0;display:grid;place-items:center')}>
            <span style={sx('width:76px;height:76px;border-radius:999px;background:rgba(8,18,48,0.8);display:grid;place-items:center')}>
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="4" y="11" width="16" height="10" rx="2" />
                <path d="M8 11V7a4 4 0 0 1 8 0v4" />
              </svg>
            </span>
          </span>
        </div>
        <div style={sx('display:flex;flex-direction:column;gap:18px')}>
          <AccessBadge access={teaser.access} publicAt={teaser.publicAt} dark />
          <h1 id="door-title" style={sx("margin:0;font-family:'Playfair Display',serif;font-size:clamp(30px,3.6vw,46px);font-weight:700;line-height:1.08")}>
            {teaser.entity === 'episodes' && teaser.number ? <span style={sx("display:block;font-family:'Oswald',sans-serif;font-size:16px;letter-spacing:0.12em;color:#FF8A9B;margin-bottom:8px")}>EP {teaser.number}</span> : null}
            {teaser.title}
          </h1>
          {teaser.summary && <p style={sx("margin:0;font-family:'Lora',serif;font-size:18px;line-height:1.55;color:#C3CCE6")}>{teaser.summary}</p>}
          <p style={sx('margin:0;font-size:16px;line-height:1.6;color:#EEF1F8')}>
            {early
              ? `This ${what} is open to VIP members now, and to everyone on ${dayOf(teaser.publicAt!)}.`
              : teaser.access === 'supporter'
                ? `This ${what} is for Supporters and VIP members.`
                : `This ${what} is for VIP members.`}
          </p>
          <div style={sx('display:flex;gap:12px;flex-wrap:wrap;align-items:center')}>
            <Link to={join} className="press h-red" style={sx('background:#D21034;color:#FFFFFF;border-radius:999px;padding:15px 24px;font-size:15px;font-weight:600')}>
              {member.status === 'signed_in' ? (plan === 'vip' ? 'Join the VIP Club' : 'Become a Supporter') : 'See the plans'}
            </Link>
            {member.status !== 'signed_in' && cfg.membership.enabled && (
              <Link to={`/account/sign-in?next=${encodeURIComponent(here)}`} className="h-white-text" style={sx('font-size:15px;font-weight:600;color:#FFFFFF;text-decoration:underline;text-underline-offset:3px')}>
                I’m a member: sign in
              </Link>
            )}
          </div>
          <span style={sx(EYEBROW + ';color:#8E9AC0')}>{teaser.topic}</span>
        </div>
      </div>
    </section>
  );
}
