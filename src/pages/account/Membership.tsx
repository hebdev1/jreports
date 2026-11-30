import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { Chip, ChipGroup, EYEBROW, Field, FormAlert, LoadError, Skeleton } from '../../components/ui';
import { submitPledge } from '../../lib/api';
import { cardsUnavailable, checkoutMessage, goTo, openBillingPortal, startCheckout } from '../../lib/checkout';
import { useConfig } from '../../lib/content';
import { dayOf, money } from '../../lib/format';
import type { MemberClient } from '../../lib/member/client';
import type { MemberUser } from '../../lib/member/session';
import { PLANS, rowState, tierOf, TIER_NAMES, type MembershipRow, type PlanKind, type RowState } from '../../lib/plans';
import type { SiteConfig } from '../../lib/siteConfig';
import { sx } from '../../lib/sx';
import { tile } from '../../lib/theme';
import { useTitle } from '../../lib/useTitle';
import type { PaymentMethod } from '../../lib/validation';
import { useMemberProfile, useMembership } from './data';
import { AccountShell, BTN_QUIET, Button, ClientUnavailable, Notice, Panel, RequireMember, useMemberClient, useNoIndex } from './ui';

export default function Membership() {
  useTitle('Membership');
  useNoIndex();
  return <RequireMember>{(user) => <MembershipBody user={user} />}</RequireMember>;
}

const STATE_TEXT: Record<RowState, string> = {
  pending: 'Awaiting your first payment',
  active: 'Active',
  renewal_due: 'Payment due',
  ending: 'Cancelled',
  ended: 'Ended',
  paid_once: 'Received',
};

function MembershipBody({ user }: Readonly<{ user: MemberUser }>) {
  const client = useMemberClient();
  const data = useMembership(client);
  const profile = useMemberProfile(client);
  const { cfg } = useConfig();
  const [params] = useSearchParams();
  const ready = client && client !== 'error' ? client : null;

  const rows = data.status === 'ready' ? data.rows : [];
  const tier = tierOf(rows);
  const plans = rows.filter((r) => r.kind !== 'donation' && rowState(r) !== 'ended');
  const gifts = rows.filter((r) => r.kind === 'donation');
  const open = (k: PlanKind) => rows.some((r) => r.kind === k && (r.status === 'pending_payment' || r.status === 'paid'));
  const joinable = (['supporter', 'vip'] as const).filter((k) => !open(k) && !(k === 'supporter' && tier === 2));
  const backFromStripe = params.get('checkout') === 'success';

  // Stripe confirms the payment to the site a few seconds after the visitor returns.
  useEffect(() => {
    if (!backFromStripe) return;
    const timers = [4000, 10_000, 20_000].map((ms) => setTimeout(data.reload, ms));
    return () => timers.forEach(clearTimeout);
  }, [backFromStripe, data.reload]);

  return (
    <AccountShell title="Membership" intro={`Your plan: ${TIER_NAMES[tier]}.`}>
      <div style={sx('display:flex;flex-direction:column;gap:20px;max-width:860px')}>
        {backFromStripe && <Notice tone="success">Thank you! Your payment is being confirmed. Your plan appears here within a minute.</Notice>}
        {client === 'error' && <ClientUnavailable />}
        {data.status === 'error' && <LoadError message="We couldn’t load your membership." onRetry={data.reload} />}
        {data.status === 'loading' && client !== 'error' && <Skeleton count={2} css="height:140px" />}

        {ready && data.status === 'ready' && (
          <>
            {/* Only someone without a plan hears about plans: a member who already has one sees it below. */}
            {plans.length === 0 && tier === 0 && <Notice>You have a free account. {cfg.membership.enabled ? 'Choose a plan below to support the reporting and unlock more.' : 'Paid plans open soon.'}</Notice>}
            {plans.map((r) => (
              <PlanCard key={r.id} row={r} client={ready} payments={cfg.payments} email={user.email} onChange={data.reload} />
            ))}

            {cfg.membership.enabled &&
              joinable.length > 0 && (
                <section aria-labelledby="join-title" style={sx('display:flex;flex-direction:column;gap:14px')}>
                  <h2 id="join-title" style={sx("margin:8px 0 0;font-family:'Playfair Display',serif;font-size:26px;font-weight:700;color:#0B1F5C")}>
                    {tier === 1 ? 'Upgrade to VIP' : 'Choose a plan'}
                  </h2>
                  <div style={sx('display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:16px;align-items:start')}>
                    {joinable.map((k) => (
                      <JoinCard key={k} kind={k} preselected={params.get('plan') === k} defaultName={profile.status === 'ready' ? profile.profile.display_name : user.displayName} email={user.email} upgrade={tier === 1 && k === 'vip'} onJoined={data.reload} />
                    ))}
                  </div>
                </section>
              )}

            {gifts.length > 0 && (
              <Panel title="Your gifts" id="gifts-title" description="Donations sent with this email address.">
                <ul style={sx('list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px')}>
                  {gifts.map((g) => (
                    <GiftRow key={g.id} row={g} client={ready} onChange={data.reload} />
                  ))}
                </ul>
              </Panel>
            )}

            <Panel title="Payment history" id="history-title" description="Payments the team has recorded for you.">
              {data.payments.length === 0 ? (
                <p style={sx('margin:0;font-size:14px;color:#4A5578')}>No payments yet.</p>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={sx('width:100%;border-collapse:collapse;font-size:14px;color:#0B1F5C;min-width:460px')}>
                    <thead>
                      <tr>
                        {['Date', 'For', 'Amount', 'Covers'].map((h) => (
                          <th key={h} scope="col" style={sx(EYEBROW + ';color:#6B6B6B;text-align:left;padding:8px 12px 8px 0;border-bottom:1px solid #E4E8F2')}>
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.payments.map((p, i) => (
                        <tr key={`${p.pledge_id}-${i}`}>
                          <td style={sx('padding:10px 12px 10px 0;border-bottom:1px solid #EEF1F8;white-space:nowrap')}>{dayOf(p.paid_on)}</td>
                          <td style={sx('padding:10px 12px 10px 0;border-bottom:1px solid #EEF1F8')}>
                            {p.kind === 'donation' ? 'Gift' : PLANS[p.kind].name} <span style={{ color: '#6B6B6B' }}>{p.reference}</span>
                          </td>
                          <td style={sx('padding:10px 12px 10px 0;border-bottom:1px solid #EEF1F8;font-variant-numeric:tabular-nums')}>{money(p.amount_cents)}</td>
                          <td style={sx('padding:10px 0;border-bottom:1px solid #EEF1F8;color:#4A5578')}>{p.period_end !== p.period_start ? `${dayOf(p.period_start)} – ${dayOf(p.period_end)}` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          </>
        )}
      </div>
    </AccountShell>
  );
}

/** How to pay a manual pledge, from Site → Members & payments in the admin. */
export function PaymentInstructions({ row, payments, email }: Readonly<{ row: Pick<MembershipRow, 'method' | 'total_cents' | 'reference'>; payments: SiteConfig['payments']; email: string }>) {
  const amount = money(row.total_cents);
  const ref = <b style={{ color: '#0B1F5C' }}>{row.reference}</b>;
  let how: React.ReactNode;
  if (row.method === 'Cash App' && payments.cashapp) {
    how = (
      <>
        Send <b>{amount}</b> to <b>{payments.cashapp}</b> on Cash App, with {ref} in the note.
      </>
    );
  } else if (row.method === 'Zelle' && payments.zelle) {
    how = (
      <>
        Send <b>{amount}</b> with Zelle to <b>{payments.zelle}</b>, with {ref} in the memo.
      </>
    );
  } else if (row.method === 'PayPal' && payments.paypal) {
    how = (
      <>
        Pay <b>{amount}</b> at{' '}
        <a href={payments.paypal} target="_blank" rel="noopener noreferrer" style={sx('color:#0B1F5C;font-weight:600;text-decoration:underline')}>
          {payments.paypal.replace(/^https:\/\//, '')}
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
        , with {ref} in the note.
      </>
    );
  } else {
    how = (
      <>
        James’s team will email you at <b>{email}</b> how to pay <b>{amount}</b> by {row.method}. Your reference is {ref}.
      </>
    );
  }
  return (
    <div style={sx('background:#F7F8FC;border:1px solid #E4E8F2;border-radius:8px;padding:14px 16px;font-size:14px;line-height:1.6;color:#4A5578;display:flex;flex-direction:column;gap:6px')}>
      <span>{how}</span>
      {payments.note && <span>{payments.note}</span>}
    </div>
  );
}

function CancelButton({ label, confirmText, onConfirm }: Readonly<{ label: string; confirmText: string; onConfirm: () => Promise<boolean> }>) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} style={sx(BTN_QUIET + ';align-self:flex-start;color:#8A0B24')}>
        {label}
      </button>
    );
  }
  return (
    <div role="group" aria-label={label} style={sx('display:flex;flex-direction:column;gap:10px;border-top:1px solid #E4E8F2;padding-top:14px')}>
      <span style={sx('font-size:14px;color:#0B1F5C')}>{confirmText}</span>
      <div style={sx('display:flex;gap:10px;flex-wrap:wrap')}>
        <Button
          type="button"
          variant="danger"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            const ok = await onConfirm();
            setBusy(false);
            if (ok) setAsking(false);
          }}
        >
          Yes, cancel
        </Button>
        <Button type="button" variant="secondary" onClick={() => setAsking(false)}>
          Keep it
        </Button>
      </div>
    </div>
  );
}

function PlanCard({ row, client, payments, email, onChange }: Readonly<{ row: MembershipRow; client: MemberClient; payments: SiteConfig['payments']; email: string; onChange: () => void }>) {
  const plan = PLANS[row.kind as PlanKind];
  const st = rowState(row);
  const [error, setError] = useState<string | null>(null);
  const cancel = async () => {
    setError(null);
    const { error: e } = await client.rpc('member_request_cancel', { p_pledge: row.id });
    if (e) {
      setError('We couldn’t cancel it. Please try again, or contact the team.');
      return false;
    }
    onChange();
    return true;
  };
  const until = row.paid_through ? dayOf(row.paid_through) : null;
  return (
    <section
      aria-labelledby={`plan-${row.id}`}
      className="card-pad"
      style={{ ...sx('background:#FFFFFF;border-radius:16px;box-shadow:0 2px 12px rgba(0,0,0,0.07);padding:28px;display:flex;flex-direction:column;gap:14px'), borderTop: `4px solid ${row.kind === 'vip' ? '#D21034' : '#00209F'}` }}
    >
      <div style={sx('display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:baseline')}>
        <h2 id={`plan-${row.id}`} style={sx("margin:0;font-family:'Playfair Display',serif;font-size:26px;font-weight:700;color:#0B1F5C")}>
          {plan.name} <span style={sx("font-family:'Oswald',sans-serif;font-size:18px;color:#D21034")}>{plan.price}</span>
        </h2>
        <span style={sx(EYEBROW + ';color:' + (st === 'active' ? '#0E4D2C' : st === 'ending' ? '#4A5578' : '#8A5A00'))}>{STATE_TEXT[st]}</span>
      </div>
      <p style={sx('margin:0;font-size:15px;line-height:1.6;color:#4A5578')}>
        {st === 'pending' && <>Your plan starts as soon as the team confirms your first payment. Reference {row.reference}.</>}
        {st === 'active' && (
          <>
            Paid through <b style={{ color: '#0B1F5C' }}>{until}</b>.{' '}
            {row.source === 'manual' ? <>Send the next {money(row.total_cents)} before then to keep your plan.</> : 'It renews automatically.'}
          </>
        )}
        {st === 'renewal_due' && (
          <>
            Your paid time ended on <b style={{ color: '#0B1F5C' }}>{until}</b>. Send the next payment to keep your plan.
          </>
        )}
        {st === 'ending' && (
          <>
            You cancelled this plan. You keep its benefits until <b style={{ color: '#0B1F5C' }}>{until}</b>.
          </>
        )}
      </p>
      {row.source === 'manual' && (st === 'pending' || st === 'active' || st === 'renewal_due') && <PaymentInstructions row={row} payments={payments} email={email} />}
      {row.source === 'stripe' && row.cancel_at_period_end && st === 'active' && <p style={sx('margin:0;font-size:14px;color:#4A5578')}>It won’t renew: it ends on {until}.</p>}
      {row.source === 'stripe' && <ManageBilling />}
      <FormAlert message={error} />
      {row.source === 'manual' && st !== 'ending' && (
        <CancelButton
          label={st === 'pending' ? 'Cancel this request' : 'Cancel my plan'}
          confirmText={st === 'active' ? `Cancel your ${plan.name} plan? You keep its benefits until ${until}, and no more payments are expected.` : `Cancel your ${plan.name} plan?`}
          onConfirm={cancel}
        />
      )}
    </section>
  );
}

/** Card plans and gifts are managed on Stripe's page: cancel, change the card, invoices. */
function ManageBilling() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div style={sx('display:flex;flex-direction:column;gap:8px;align-items:flex-start')}>
      <Button
        type="button"
        variant="secondary"
        busy={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          const r = await openBillingPortal();
          setBusy(false);
          if (r.url) goTo.assign(r.url);
          else setError('The billing page couldn’t open. Please try again.');
        }}
      >
        Manage billing
      </Button>
      <span style={sx('font-size:13px;color:#6B6B6B')}>Cancel, change your card or download receipts on Stripe’s secure page.</span>
      <FormAlert message={error} />
    </div>
  );
}

function GiftRow({ row, client, onChange }: Readonly<{ row: MembershipRow; client: MemberClient; onChange: () => void }>) {
  const st = rowState(row);
  const [error, setError] = useState<string | null>(null);
  const label = st === 'pending' ? 'Awaiting payment' : st === 'paid_once' ? 'Received' : st === 'active' ? 'Monthly, active' : st === 'renewal_due' ? 'Monthly, payment due' : 'Stopped';
  return (
    <li style={sx('display:flex;flex-direction:column;gap:8px;border:1px solid #E4E8F2;border-radius:10px;padding:14px 16px')}>
      <div style={sx('display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:15px;color:#0B1F5C')}>
        <span>
          <b>{money(row.total_cents)}</b>
          {row.frequency === 'monthly' ? ' a month' : ''} <span style={{ color: '#6B6B6B' }}>· {row.reference} · {dayOf(row.created_at)}</span>
        </span>
        <span style={sx('font-size:13px;color:#4A5578')}>{label}</span>
      </div>
      <FormAlert message={error} />
      {row.source === 'stripe' && row.frequency === 'monthly' && st !== 'ended' && <ManageBilling />}
      {row.source === 'manual' && ((row.frequency === 'monthly' && (st === 'active' || st === 'renewal_due')) || st === 'pending') && (
        <CancelButton
          label={row.frequency === 'monthly' ? 'Stop this monthly gift' : 'Cancel this pledge'}
          confirmText={row.frequency === 'monthly' ? 'Stop this monthly gift? No more payments are expected.' : 'Cancel this pledge?'}
          onConfirm={async () => {
            const { error: e } = await client.rpc('member_request_cancel', { p_pledge: row.id });
            if (e) {
              setError('We couldn’t cancel it. Please try again, or contact the team.');
              return false;
            }
            onChange();
            return true;
          }}
        />
      )}
    </li>
  );
}

const JOIN_METHODS: PaymentMethod[] = ['Card', 'PayPal', 'Cash App', 'Zelle'];

function JoinCard({ kind, preselected, defaultName, email, upgrade, onJoined }: Readonly<{ kind: PlanKind; preselected: boolean; defaultName: string; email: string; upgrade: boolean; onJoined: () => void }>) {
  const plan = PLANS[kind];
  const [open, setOpen] = useState(preselected);
  const [name, setName] = useState(defaultName);
  const [method, setMethod] = useState<PaymentMethod>('Zelle');
  const [agreed, setAgreed] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; agreed?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!name && defaultName) setName(defaultName);
  }, [defaultName, name]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const errs = { name: kind === 'vip' && !name.trim() ? 'Enter your full name.' : undefined, agreed: agreed ? undefined : 'Agree to the monthly payment to continue.' };
    setErrors(errs);
    if (errs.name || errs.agreed) return;
    setBusy(true);
    setError(null);
    try {
      // Card: Stripe Checkout (or an upgrade on the same card subscription). Until
      // card payments are connected, it falls back to the team's emailed card link.
      if (method === 'Card') {
        const r = await startCheckout({ purpose: kind });
        if (r.url) return goTo.assign(r.url);
        if (r.upgraded) {
          onJoined();
          return;
        }
        if (!cardsUnavailable(r)) {
          setError(checkoutMessage(r.error));
          return;
        }
      }
      // The database links the plan to the account and uses its confirmed email.
      await submitPledge({ kind, frequency: 'monthly', amountCents: plan.cents, coverFees: false, method, tier: null, fullName: name.trim(), email, agreed, website: '' });
      onJoined();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card-pad" style={sx('background:#FFFFFF;border-radius:16px;box-shadow:0 2px 12px rgba(0,0,0,0.07);padding:26px;display:flex;flex-direction:column;gap:14px')}>
      <div style={sx('display:flex;justify-content:space-between;gap:10px;align-items:baseline')}>
        <h3 style={sx("margin:0;font-family:'Playfair Display',serif;font-size:24px;font-weight:700;color:#0B1F5C")}>{plan.name}</h3>
        <span style={sx("font-family:'Oswald',sans-serif;font-size:20px;font-weight:700;color:#D21034")}>{plan.price}</span>
      </div>
      <p style={sx('margin:0;font-size:14px;line-height:1.55;color:#4A5578')}>{plan.summary}</p>
      <ul style={sx('margin:0;padding-left:18px;font-size:14px;line-height:1.7;color:#0B1F5C')}>
        {plan.perks.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      {!open ? (
        <Button type="button" variant={kind === 'vip' ? 'primary' : 'secondary'} onClick={() => setOpen(true)} style={{ alignSelf: 'flex-start' }}>
          {upgrade ? 'Upgrade to VIP' : `Choose ${plan.name}`}
        </Button>
      ) : (
        <form onSubmit={onSubmit} noValidate aria-label={`Join ${plan.name}`} style={sx('display:flex;flex-direction:column;gap:14px;border-top:1px solid #E4E8F2;padding-top:14px')}>
          {kind === 'vip' && <Field label="Full name (for your member card)" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} error={errors.name} />}
          <ChipGroup label="Pay with" labelCss={EYEBROW + ';color:#6B6B6B'} rowCss="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px">
            {JOIN_METHODS.map((m) => (
              <Chip key={m} on={method === m} onClick={() => setMethod(m)} css="padding:12px 6px;border-radius:8px;font-size:14px;font-weight:600" look={tile}>
                {m}
              </Chip>
            ))}
          </ChipGroup>
          <p style={sx('margin:0;font-size:13px;line-height:1.5;color:#4A5578')}>
            {method === 'Card'
              ? upgrade
                ? 'If you pay for Supporter by card, you’re charged the difference now and your card plan becomes VIP.'
                : 'You pay on Stripe’s secure page; your plan starts as soon as the payment goes through.'
              : `After you join, this page shows how to send ${plan.price.replace('/mo', '')} by ${method}. Your plan starts once the team confirms the payment.`}
          </p>
          <label style={sx('display:flex;gap:10px;align-items:flex-start;font-size:14px;line-height:1.5;color:#4A5578;cursor:pointer')}>
            <input type="checkbox" checked={agreed} onChange={() => setAgreed(!agreed)} aria-invalid={errors.agreed ? true : undefined} style={sx('accent-color:#D21034;width:18px;height:18px;margin-top:1px;flex-shrink:0')} />
            I’ll pay {plan.price.replace('/mo', '')} each month until I cancel. I can cancel here anytime.
          </label>
          {errors.agreed && <span style={{ fontSize: 13, color: '#B00D2B' }}>{errors.agreed}</span>}
          {upgrade && method !== 'Card' && <Notice>Your Supporter plan keeps running until you cancel it above.</Notice>}
          <FormAlert message={error} />
          <Button type="submit" busy={busy} style={{ alignSelf: 'flex-start' }}>
            Join {plan.name}
          </Button>
        </form>
      )}
    </div>
  );
}
