import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Button } from '@/admin/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/admin/components/ui/dialog';
import { Input } from '@/admin/components/ui/input';
import { Label } from '@/admin/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/admin/components/ui/select';
import { Textarea } from '@/admin/components/ui/textarea';
import { AdminError, must, toAdminError } from '@/admin/lib/errors';
import { sb } from '@/admin/lib/supabase';

/** Methods the team can record by hand (the site's own form also offers Apple Pay and Google Pay through the card link). */
export const MANUAL_PLEDGE_METHODS = ['Zelle', 'Cash App', 'PayPal', 'Card'] as const;

const FORM_ERRORS: Record<string, string> = {
  'invalid:email': 'Enter a valid email address.',
  'invalid:full_name': 'Enter the name (VIP memberships need one).',
  'required:full_name': 'A VIP membership needs the member’s name.',
  'invalid:amount_cents': 'Enter an amount between $1 and $100,000.',
  'invalid:already_paid': 'A payment is already recorded: the amount and frequency can’t change any more. Cancel it and record a new one instead.',
  'invalid:has_payments': 'This one has payments recorded, so it stays for the records: cancel it instead.',
  'invalid:user_id': 'That member account no longer exists.',
  stripe_managed: 'Paid by card through Stripe: change it in the Stripe dashboard.',
};

export function pledgeFormError(err: unknown): AdminError {
  const msg = (err as { message?: string } | null)?.message ?? '';
  if (FORM_ERRORS[msg]) return new AdminError('validation', FORM_ERRORS[msg]);
  return toAdminError(err);
}

const dollarsToCents = (v: string): number | null => {
  const n = Number(v.replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
};

function Row({ id, label, hint, children }: Readonly<{ id: string; label: string; hint?: string; children: React.ReactNode }>) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-[12px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * Records a membership or donation that arrived outside the site's forms
 * (an offline payment, a cheque, a gift at an event). Opens from Memberships
 * or Donations, or from a member's page with the account already linked.
 */
export function NewPledgeDialog({ type, open, onOpenChange, userId }: Readonly<{ type: 'membership' | 'donation'; open: boolean; onOpenChange: (o: boolean) => void; userId?: string | null }>) {
  const navigate = useNavigate();
  const [plan, setPlan] = useState<'vip' | 'supporter'>('vip');
  const [amount, setAmount] = useState('');
  const [frequency, setFrequency] = useState<'once' | 'monthly'>('once');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [method, setMethod] = useState<string>('Zelle');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  // From a member's page: fill in their name and email, and link the account.
  const member = useQuery({
    queryKey: ['member', userId],
    enabled: open && Boolean(userId),
    queryFn: async () => must(await sb.rpc('admin_member_detail', { p_user: userId })) as { display_name: string; email: string } | null,
  });
  useEffect(() => {
    if (!open) return;
    if (member.data) {
      setName((n) => n || member.data!.display_name || '');
      setEmail((e) => e || member.data!.email || '');
    }
  }, [open, member.data]);

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    const cents = type === 'donation' ? dollarsToCents(amount) : null;
    if (type === 'donation' && cents === null) return toast.error('Enter the amount in dollars, e.g. 25 or 25.50.');
    setBusy(true);
    try {
      const res = must(
        await sb.rpc('admin_create_pledge', {
          p: {
            kind: type === 'donation' ? 'donation' : plan,
            frequency: type === 'donation' ? frequency : 'monthly',
            amount_cents: cents,
            full_name: name.trim(),
            email: email.trim(),
            method,
            notes: notes.trim(),
            user_id: userId ?? null,
          },
        }),
      ) as { id: string; reference: string };
      toast.success(`${res.reference} created. Record the payment once the money has arrived.`);
      onOpenChange(false);
      navigate(`${type === 'donation' ? '/admin/donations' : '/admin/memberships'}/${res.id}`);
    } catch (err) {
      toast.error(pledgeFormError(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{type === 'donation' ? 'Record a donation' : 'Record a membership'}</DialogTitle>
          <DialogDescription>
            For someone who paid outside the site’s forms. This creates the {type === 'donation' ? 'pledge' : 'membership'}; record the payment on its page once the money has arrived.
            {userId && member.data ? ' It is linked to this member’s account.' : ''}
          </DialogDescription>
        </DialogHeader>
        <form id="new-pledge" onSubmit={(ev) => void submit(ev)} className="grid gap-4">
          {type === 'membership' ? (
            <Row id="np-plan" label="Plan">
              <Select value={plan} onValueChange={(v) => setPlan(v as 'vip' | 'supporter')}>
                <SelectTrigger id="np-plan">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="vip">VIP Club · $45.99 a month</SelectItem>
                  <SelectItem value="supporter">Supporter · $5 a month</SelectItem>
                </SelectContent>
              </Select>
            </Row>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <Row id="np-amount" label="Amount ($)">
                <Input id="np-amount" inputMode="decimal" required value={amount} placeholder="25" onChange={(e) => setAmount(e.target.value)} />
              </Row>
              <Row id="np-frequency" label="How often">
                <Select value={frequency} onValueChange={(v) => setFrequency(v as 'once' | 'monthly')}>
                  <SelectTrigger id="np-frequency">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="once">One time</SelectItem>
                    <SelectItem value="monthly">Every month</SelectItem>
                  </SelectContent>
                </Select>
              </Row>
            </div>
          )}
          <Row id="np-name" label="Name" hint={type === 'membership' && plan === 'vip' ? 'Required for VIP.' : undefined}>
            <Input id="np-name" value={name} maxLength={120} required={type === 'membership' && plan === 'vip'} onChange={(e) => setName(e.target.value)} />
          </Row>
          <Row id="np-email" label="Email" hint="Their member account is linked when they sign in with this confirmed email.">
            <Input id="np-email" type="email" required value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} />
          </Row>
          <Row id="np-method" label="Paid with">
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger id="np-method">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MANUAL_PLEDGE_METHODS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m === 'Card' ? 'Card (payment link)' : m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          <Row id="np-notes" label="Team notes">
            <Textarea id="np-notes" rows={2} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Where the payment came from, anything the team should know." />
          </Row>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="new-pledge" disabled={busy}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />} Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface EditablePledge {
  id: string;
  kind: 'supporter' | 'vip' | 'donation';
  full_name: string;
  email: string;
  method: string;
  amount_cents: number;
  frequency: 'monthly' | 'once';
  updated_at: string | null;
}

/** Fixes a typo in the name or email, or the payment method; an unpaid donation's amount and frequency too. */
export function EditPledgeDialog({ pledge, hasPayments, open, onOpenChange, onSaved }: Readonly<{ pledge: EditablePledge; hasPayments: boolean; open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => Promise<unknown> }>) {
  const [name, setName] = useState(pledge.full_name);
  const [email, setEmail] = useState(pledge.email);
  const [method, setMethod] = useState(pledge.method);
  const [amount, setAmount] = useState(String(pledge.amount_cents / 100));
  const [frequency, setFrequency] = useState(pledge.frequency);
  const [busy, setBusy] = useState(false);
  const amountEditable = pledge.kind === 'donation' && !hasPayments;

  useEffect(() => {
    if (!open) return;
    setName(pledge.full_name);
    setEmail(pledge.email);
    setMethod(pledge.method);
    setAmount(String(pledge.amount_cents / 100));
    setFrequency(pledge.frequency);
  }, [open, pledge]);

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    const changes: Record<string, unknown> = { full_name: name.trim(), email: email.trim(), method };
    if (amountEditable) {
      const cents = dollarsToCents(amount);
      if (cents === null) return toast.error('Enter the amount in dollars, e.g. 25 or 25.50.');
      if (cents !== pledge.amount_cents) changes.amount_cents = cents;
      if (frequency !== pledge.frequency) changes.frequency = frequency;
    }
    setBusy(true);
    try {
      must(await sb.rpc('admin_update_pledge', { p_pledge: pledge.id, p_expected_updated_at: pledge.updated_at, p: changes }));
      await onSaved();
      toast.success('Details saved.');
      onOpenChange(false);
    } catch (err) {
      const e = pledgeFormError(err);
      toast.error(e.kind === 'conflict' ? 'Someone else updated this pledge. Close and try again on the latest version.' : e.message);
    } finally {
      setBusy(false);
    }
  };

  const methods = MANUAL_PLEDGE_METHODS.includes(pledge.method as (typeof MANUAL_PLEDGE_METHODS)[number]) ? MANUAL_PLEDGE_METHODS : [...MANUAL_PLEDGE_METHODS, pledge.method];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit details</DialogTitle>
          <DialogDescription>
            Correct a typo or the payment method. {pledge.kind === 'donation' ? (amountEditable ? 'The amount can change until a payment is recorded.' : 'A payment is recorded, so the amount stays as it is.') : 'The plan’s price is fixed.'}
          </DialogDescription>
        </DialogHeader>
        <form id="edit-pledge" onSubmit={(ev) => void submit(ev)} className="grid gap-4">
          <Row id="ep-name" label="Name">
            <Input id="ep-name" value={name} maxLength={120} required={pledge.kind === 'vip'} onChange={(e) => setName(e.target.value)} />
          </Row>
          <Row id="ep-email" label="Email" hint="Changing it re-links the pledge the next time that member signs in with a confirmed email.">
            <Input id="ep-email" type="email" required value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} />
          </Row>
          <Row id="ep-method" label="Paid with">
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger id="ep-method">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {methods.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          {amountEditable && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Row id="ep-amount" label="Amount ($)">
                <Input id="ep-amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />
              </Row>
              <Row id="ep-frequency" label="How often">
                <Select value={frequency} onValueChange={(v) => setFrequency(v as 'once' | 'monthly')}>
                  <SelectTrigger id="ep-frequency">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="once">One time</SelectItem>
                    <SelectItem value="monthly">Every month</SelectItem>
                  </SelectContent>
                </Select>
              </Row>
            </div>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="edit-pledge" disabled={busy}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
