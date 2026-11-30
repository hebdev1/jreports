import { useEffect, useId, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { EYEBROW, Field, FormAlert, INPUT, LoadError, Skeleton } from '../../components/ui';
import type { MemberClient } from '../../lib/member/client';
import type { MemberUser } from '../../lib/member/session';
import { sx } from '../../lib/sx';
import { useTitle } from '../../lib/useTitle';
import { memberAuthMessage, PASSWORD_MIN, validateEmail, validatePassword } from './messages';
import { useMemberProfile, type MemberProfile } from './data';
import { AccountShell, Button, ClientUnavailable, Notice, Panel, RequireMember, useMemberClient, useNoIndex } from './ui';

export default function Profile() {
  useTitle('Profile & settings');
  useNoIndex();
  return <RequireMember>{(user) => <ProfileBody user={user} />}</RequireMember>;
}

function ProfileBody({ user }: Readonly<{ user: MemberUser }>) {
  const client = useMemberClient();
  const profile = useMemberProfile(client);
  const ready = client && client !== 'error' ? client : null;
  return (
    <AccountShell title="Profile & settings">
      <div style={sx('display:flex;flex-direction:column;gap:20px;max-width:760px')}>
        {client === 'error' && <ClientUnavailable />}
        {profile.status === 'error' && <LoadError message="We couldn’t load your profile." onRetry={profile.retry} />}
        {profile.status === 'loading' && client !== 'error' && <Skeleton count={1} css="height:180px" />}
        {ready && profile.status === 'ready' && <NamePanel client={ready} user={user} profile={profile.profile} onSaved={profile.set} />}
        {ready && profile.status === 'ready' && <CreditsPanel client={ready} user={user} profile={profile.profile} onSaved={profile.set} />}
        {ready && <EmailPanel client={ready} user={user} />}
        {ready && <PasswordPanel client={ready} />}
        {ready && <BriefingPanel client={ready} user={user} />}
        {ready && <SessionsPanel client={ready} />}
        {ready && <DeletePanel client={ready} />}
      </div>
    </AccountShell>
  );
}

function NamePanel({ client, user, profile, onSaved }: Readonly<{ client: MemberClient; user: MemberUser; profile: MemberProfile; onSaved: (p: MemberProfile) => void }>) {
  const [name, setName] = useState(profile.display_name);
  const [error, setError] = useState<string | undefined>();
  const [alert, setAlert] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const t = name.trim();
    const err = !t ? 'Enter your name.' : t.length > 120 ? 'Use at most 120 characters.' : undefined;
    setError(err);
    setSaved(false);
    if (err) return;
    setBusy(true);
    setAlert(null);
    const { error: e1 } = await client.from('member_profiles').update({ display_name: t }).eq('user_id', user.id);
    setBusy(false);
    if (e1) return setAlert('We couldn’t save your name. Please try again.');
    onSaved({ ...profile, display_name: t });
    setSaved(true);
  };

  return (
    <Panel title="Your name" id="name-title" description={`Member number ${profile.member_no}.`}>
      <form onSubmit={onSubmit} noValidate style={sx('display:flex;flex-direction:column;gap:14px')}>
        <Field label="Name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} error={error} />
        <FormAlert message={alert} />
        {saved && <Notice tone="success">Saved.</Notice>}
        <Button type="submit" busy={busy} style={{ alignSelf: 'flex-start' }}>
          Save name
        </Button>
      </form>
    </Panel>
  );
}

/** VIP members choose whether, and how, they are thanked on episode pages. */
function CreditsPanel({ client, user, profile, onSaved }: Readonly<{ client: MemberClient; user: MemberUser; profile: MemberProfile; onSaved: (p: MemberProfile) => void }>) {
  const [show, setShow] = useState(profile.show_in_credits);
  const [name, setName] = useState(profile.credit_name);
  const [alert, setAlert] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const t = name.trim();
    if (t.length > 80) return setAlert('Use at most 80 characters.');
    setBusy(true);
    setAlert(null);
    setSaved(false);
    const { error } = await client.from('member_profiles').update({ show_in_credits: show, credit_name: t }).eq('user_id', user.id);
    setBusy(false);
    if (error) return setAlert('We couldn’t save this. Please try again.');
    onSaved({ ...profile, show_in_credits: show, credit_name: t });
    setSaved(true);
  };

  return (
    <Panel title="Your name in the credits" id="credits-title" description="A VIP Club benefit: while your VIP membership is active, episode pages thank you by name. Nothing is shown unless you turn it on.">
      <form onSubmit={onSubmit} noValidate style={sx('display:flex;flex-direction:column;gap:14px')}>
        <label style={sx('display:flex;gap:10px;align-items:center;font-size:15px;font-weight:600;color:#0B1F5C;cursor:pointer')}>
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} style={sx('accent-color:#D21034;width:18px;height:18px')} />
          Thank me by name in the credits
        </label>
        {show && <Field label="Name to show" hint={`Leave empty to use “${profile.display_name || 'your name'}”.`} value={name} onChange={(e) => setName(e.target.value)} wrapCss="display:flex;flex-direction:column;gap:6px;max-width:360px" />}
        <FormAlert message={alert} />
        {saved && <Notice tone="success">Saved.</Notice>}
        <Button type="submit" variant="secondary" busy={busy} style={{ alignSelf: 'flex-start' }}>
          Save
        </Button>
      </form>
    </Panel>
  );
}

function EmailPanel({ client, user }: Readonly<{ client: MemberClient; user: MemberUser }>) {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [alert, setAlert] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const t = email.trim();
    const err = validateEmail(t) ?? (t.toLowerCase() === user.email.toLowerCase() ? 'This is already your email.' : undefined);
    setError(err);
    if (err) return;
    setBusy(true);
    setAlert(null);
    const { error: e1 } = await client.auth.updateUser({ email: t }, { emailRedirectTo: `${window.location.origin}/account/profile?email=changed` });
    setBusy(false);
    if (e1) return setAlert(memberAuthMessage(e1));
    setSentTo(t);
    setEmail('');
  };

  return (
    <Panel title="Email" id="email-title" description={<>Currently <b>{user.email}</b>.</>}>
      {sentTo ? (
        <Notice tone="success">
          To finish, open the confirmation links we sent to <b>{user.email}</b> and <b>{sentTo}</b>. Your email changes once both are confirmed.
        </Notice>
      ) : (
        <form onSubmit={onSubmit} noValidate style={sx('display:flex;flex-direction:column;gap:14px')}>
          <Field label="New email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} error={error} />
          <FormAlert message={alert} />
          <Button type="submit" variant="secondary" busy={busy} style={{ alignSelf: 'flex-start' }}>
            Change email
          </Button>
        </form>
      )}
    </Panel>
  );
}

function PasswordPanel({ client }: Readonly<{ client: MemberClient }>) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const pwErr = validatePassword(password);
    const errs = { password: pwErr, confirm: !pwErr && password !== confirm ? 'The passwords don’t match.' : undefined };
    setErrors(errs);
    setSaved(false);
    if (errs.password || errs.confirm) return;
    setBusy(true);
    setAlert(null);
    const { error: e1 } = await client.auth.updateUser({ password });
    if (e1) {
      setBusy(false);
      return setAlert(memberAuthMessage(e1));
    }
    await client.auth.signOut({ scope: 'others' });
    setBusy(false);
    setPassword('');
    setConfirm('');
    setSaved(true);
  };

  return (
    <Panel title="Password" id="password-title" description="Saving a new password signs out your other devices.">
      <form onSubmit={onSubmit} noValidate style={sx('display:flex;flex-direction:column;gap:14px')}>
        <div style={sx('display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:14px')}>
          <Field label="New password" type="password" autoComplete="new-password" hint={`At least ${PASSWORD_MIN} characters.`} value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} />
          <Field label="Repeat the password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} error={errors.confirm} />
        </div>
        <FormAlert message={alert} />
        {saved && <Notice tone="success">Your new password is saved. Any other devices were signed out.</Notice>}
        <Button type="submit" variant="secondary" busy={busy} style={{ alignSelf: 'flex-start' }}>
          Save password
        </Button>
      </form>
    </Panel>
  );
}

const LANGUAGES = ['English', 'Français', 'Kreyòl', 'Español'] as const;

interface Briefing {
  subscribed: boolean;
  language: (typeof LANGUAGES)[number];
  alert_premiere: boolean;
  alert_briefing: boolean;
  alert_breaking: boolean;
}

const ALERTS: Array<[keyof Pick<Briefing, 'alert_premiere' | 'alert_briefing' | 'alert_breaking'>, string, string]> = [
  ['alert_briefing', 'Weekly briefing', 'New episodes, TPS and immigration updates, and news from Haiti.'],
  ['alert_premiere', 'Premiere alerts', 'A reminder before each Thursday premiere.'],
  ['alert_breaking', 'Breaking news', 'Only when something big happens.'],
];

function BriefingPanel({ client, user }: Readonly<{ client: MemberClient; user: MemberUser }>) {
  const langId = useId();
  const [state, setState] = useState<{ status: 'loading' } | { status: 'unconfirmed' } | { status: 'error' } | { status: 'ready'; value: Briefing }>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [alert, setAlert] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void client.rpc('member_newsletter_get').then(({ data, error }) => {
      if (!alive) return;
      if (error) return setState(/forbidden/.test(error.message) ? { status: 'unconfirmed' } : { status: 'error' });
      const d = (data ?? {}) as Partial<Briefing>;
      setState({
        status: 'ready',
        value: d.subscribed
          ? { subscribed: true, language: d.language ?? 'English', alert_premiere: Boolean(d.alert_premiere), alert_briefing: Boolean(d.alert_briefing), alert_breaking: Boolean(d.alert_breaking) }
          : { subscribed: false, language: 'English', alert_premiere: true, alert_briefing: true, alert_breaking: false },
      });
    });
    return () => {
      alive = false;
    };
  }, [client, attempt]);

  const update = (patch: Partial<Briefing>) => {
    setSaved(false);
    setState((s) => (s.status === 'ready' ? { status: 'ready', value: { ...s.value, ...patch } } : s));
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (state.status !== 'ready') return;
    const v = state.value;
    if (v.subscribed && !v.alert_premiere && !v.alert_briefing && !v.alert_breaking) return setAlert('Choose at least one email, or turn the briefing off.');
    setBusy(true);
    setAlert(null);
    const { error } = await client.rpc('member_newsletter_set', { payload: v.subscribed ? v : { subscribed: false } });
    setBusy(false);
    if (error) return setAlert('We couldn’t save your preferences. Please try again.');
    setSaved(true);
  };

  return (
    <Panel title="The James Reports briefing" id="briefing" description={`Emails go to ${user.email}.`}>
      {state.status === 'loading' && <Skeleton count={1} css="height:120px" />}
      {state.status === 'error' && <LoadError message="We couldn’t load your briefing preferences." onRetry={() => setAttempt((n) => n + 1)} />}
      {state.status === 'unconfirmed' && <Notice tone="warning">Confirm your email address to manage the briefing.</Notice>}
      {state.status === 'ready' && (
        <form onSubmit={onSubmit} noValidate style={sx('display:flex;flex-direction:column;gap:16px')}>
          <label style={sx('display:flex;gap:10px;align-items:center;font-size:15px;font-weight:600;color:#0B1F5C;cursor:pointer')}>
            <input type="checkbox" checked={state.value.subscribed} onChange={(e) => update({ subscribed: e.target.checked })} style={sx('accent-color:#D21034;width:18px;height:18px')} />
            Send me the briefing
          </label>
          {state.value.subscribed && (
            <>
              <div style={sx('display:flex;flex-direction:column;gap:6px;max-width:280px')}>
                <label htmlFor={langId} style={sx('font-size:13px;font-weight:600;color:#4A5578')}>
                  Language
                </label>
                <select id={langId} className="field" value={state.value.language} onChange={(e) => update({ language: e.target.value as Briefing['language'] })} style={sx(INPUT)}>
                  {LANGUAGES.map((l) => (
                    <option key={l}>{l}</option>
                  ))}
                </select>
              </div>
              <fieldset style={sx('border:0;margin:0;padding:0;display:flex;flex-direction:column;gap:12px')}>
                <legend style={sx(EYEBROW + ';color:#6B6B6B;margin-bottom:10px')}>Emails</legend>
                {ALERTS.map(([key, label, desc]) => (
                  <label key={key} style={sx('display:flex;gap:10px;align-items:flex-start;cursor:pointer')}>
                    <input type="checkbox" checked={state.value[key]} onChange={(e) => update({ [key]: e.target.checked })} style={sx('accent-color:#D21034;width:18px;height:18px;margin-top:2px;flex-shrink:0')} />
                    <span style={sx('display:flex;flex-direction:column;gap:2px')}>
                      <span style={sx('font-size:15px;font-weight:600;color:#0B1F5C')}>{label}</span>
                      <span style={sx('font-size:13px;color:#4A5578')}>{desc}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            </>
          )}
          <FormAlert message={alert} />
          {saved && <Notice tone="success">{state.value.subscribed ? 'Your briefing preferences are saved.' : 'You won’t receive the briefing anymore.'}</Notice>}
          <Button type="submit" variant="secondary" busy={busy} style={{ alignSelf: 'flex-start' }}>
            Save preferences
          </Button>
        </form>
      )}
    </Panel>
  );
}

function SessionsPanel({ client }: Readonly<{ client: MemberClient }>) {
  const [busy, setBusy] = useState<'local' | 'global' | null>(null);
  const signOut = async (scope: 'local' | 'global') => {
    setBusy(scope);
    await client.auth.signOut({ scope });
    setBusy(null);
  };
  return (
    <Panel title="Sign out" id="sessions-title" description="Lost a phone or used a shared computer? Sign out everywhere.">
      <div style={sx('display:flex;gap:12px;flex-wrap:wrap')}>
        <Button type="button" variant="secondary" busy={busy === 'local'} onClick={() => void signOut('local')}>
          Sign out
        </Button>
        <Button type="button" variant="secondary" busy={busy === 'global'} onClick={() => void signOut('global')}>
          Sign out of all devices
        </Button>
      </div>
    </Panel>
  );
}

function DeletePanel({ client }: Readonly<{ client: MemberClient }>) {
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState('');
  const [alert, setAlert] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (confirm.trim().toUpperCase() !== 'DELETE') return setAlert('Type DELETE to confirm.');
    setBusy(true);
    setAlert(null);
    const { data, error } = await client.functions.invoke<{ ok?: boolean; error?: string }>('member-delete-account', { method: 'POST' });
    if (error || !data?.ok) {
      setBusy(false);
      const code = data?.error ?? (await readFunctionError(error));
      return setAlert(DELETE_ERRORS[code ?? ''] ?? 'We couldn’t delete your account. Please try again, or contact the team.');
    }
    await client.auth.signOut({ scope: 'local' });
    navigate('/account/sign-in', { replace: true, state: { deleted: true } });
  };

  return (
    <Panel title="Delete your account" id="delete-title" description="This removes your account and profile for good. The team keeps its records of past payments and pledges, no longer linked to an account. Your briefing subscription isn’t affected: turn it off above first if you want.">
      <form onSubmit={onSubmit} noValidate style={sx('display:flex;flex-direction:column;gap:14px')}>
        <Field label="Type DELETE to confirm" autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} wrapCss="display:flex;flex-direction:column;gap:6px;max-width:280px" />
        <FormAlert message={alert} />
        <Button type="submit" variant="danger" busy={busy} style={{ alignSelf: 'flex-start' }}>
          Delete my account
        </Button>
      </form>
    </Panel>
  );
}

const DELETE_ERRORS: Record<string, string> = {
  team_member: 'This account is on the James Reports team. An owner removes team members in the admin first.',
  active_membership: 'You have an active paid plan. Cancel it first, then delete your account once it ends.',
  unauthorized: 'Your session ended. Sign in again, then try once more.',
};

async function readFunctionError(error: unknown): Promise<string | undefined> {
  const ctx = (error as { context?: Response } | null)?.context;
  if (!ctx || typeof ctx.json !== 'function') return undefined;
  try {
    const body = (await ctx.json()) as { error?: string };
    return body.error;
  } catch {
    return undefined;
  }
}
