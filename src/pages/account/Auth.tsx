import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { Field, FormAlert, Skeleton } from '../../components/ui';
import { useConfig } from '../../lib/content';
import { linkError, waitSeconds } from '../../lib/authLinks';
import { Captcha, CAPTCHA_SITE_KEY, type CaptchaHandle } from '../../lib/captcha';
import { safeNext, useMember } from '../../lib/member/session';
import { sx } from '../../lib/sx';
import { useTitle } from '../../lib/useTitle';
import { memberAuthMessage, PASSWORD_MIN, validateEmail, validatePassword } from './messages';
import { AuthCard, BTN_QUIET, Button, ClientUnavailable, Notice, TextLink, useMemberClient, useNoIndex } from './ui';

const RESEND_SECONDS = 60;

function useCooldown(): [number, (s: number) => void] {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return [left, setLeft];
}

/** Captcha token state + reset after each attempt. */
function useCaptcha() {
  const [token, setToken] = useState<string | null>(null);
  const ref = useRef<CaptchaHandle>(null);
  return {
    token,
    missing: Boolean(CAPTCHA_SITE_KEY) && !token,
    options: token ? { captchaToken: token } : {},
    reset: () => ref.current?.reset(),
    widget: <Captcha ref={ref} onToken={setToken} />,
  };
}

// ------------------------------------------------------------------ sign in

export function SignIn() {
  useTitle('Sign in');
  useNoIndex();
  const { cfg } = useConfig();
  const member = useMember();
  const client = useMemberClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const location = useLocation();
  const next = safeNext(params.get('next'));
  const captcha = useCaptcha();
  const [email, setEmail] = useState((location.state as { email?: string } | null)?.email ?? '');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState(false);

  if (member.status === 'signed_in') return <Navigate to={next} replace />;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const errs = { email: validateEmail(email), password: password ? undefined : 'Enter your password.' };
    setErrors(errs);
    if (errs.email || errs.password || !client || client === 'error') return;
    if (captcha.missing) return setError('Complete the security check first.');
    setBusy(true);
    setError(null);
    setUnconfirmed(false);
    const { error: err } = await client.auth.signInWithPassword({ email: email.trim(), password, options: captcha.options });
    setBusy(false);
    captcha.reset();
    if (err) {
      setError(memberAuthMessage(err));
      setUnconfirmed(err.code === 'email_not_confirmed' || /email not confirmed/i.test(err.message));
      return;
    }
    navigate(next, { replace: true });
  };

  const resend = async () => {
    if (!client || client === 'error') return;
    const { error: err } = await client.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: `${window.location.origin}/account?welcome=1`, ...captcha.options } });
    captcha.reset();
    if (err) return setError(memberAuthMessage(err));
    setResent(true);
  };

  return (
    <AuthCard
      title="Sign in"
      intro="Your James Reports account: your plan, live sessions and settings."
      footer={
        cfg.membership.enabled ? (
          <>
            New here?{' '}
            <TextLink to={`/account/sign-up${next !== '/account' ? `?next=${encodeURIComponent(next)}` : ''}`}>Create a free account</TextLink>
          </>
        ) : undefined
      }
    >
      {client === 'error' && <ClientUnavailable />}
      {(location.state as { deleted?: boolean } | null)?.deleted && <Notice tone="success">Your account was deleted.</Notice>}
      <form onSubmit={onSubmit} noValidate style={sx('display:flex;flex-direction:column;gap:16px')}>
        <Field label="Email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
        <Field label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} />
        {captcha.widget}
        <FormAlert message={error} />
        {unconfirmed && (resent ? <Notice tone="success">We sent a new confirmation link to {email.trim()}.</Notice> : (
          <button type="button" onClick={() => void resend()} style={sx(BTN_QUIET + ';align-self:flex-start')}>
            Send the confirmation email again
          </button>
        ))}
        <Button type="submit" busy={busy || client === null}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
        <Link to="/account/forgot-password" state={{ email: email.trim() }} style={sx('align-self:center;font-size:14px;color:#4A5578;text-decoration:underline;text-underline-offset:3px')}>
          Forgot your password?
        </Link>
      </form>
    </AuthCard>
  );
}

// ------------------------------------------------------------------ sign up

export function SignUp() {
  useTitle('Create your account');
  useNoIndex();
  const { cfg, status } = useConfig();
  const member = useMember();
  const [params] = useSearchParams();
  // Someone already signed in goes where they were heading, as before.
  if (member.status === 'signed_in') return <Navigate to={safeNext(params.get('next'))} replace />;
  if (status === 'loading') {
    return (
      <AuthCard title="Create your account">
        <Skeleton count={3} css="height:48px" />
      </AuthCard>
    );
  }
  if (!cfg.membership.enabled) {
    return (
      <AuthCard title="Accounts open soon" footer={<TextLink to="/account/sign-in">Already have an account? Sign in</TextLink>}>
        <Notice>Free James Reports accounts aren’t open yet. Please check back soon.</Notice>
      </AuthCard>
    );
  }
  return <SignUpForm />;
}

function SignUpForm() {
  const member = useMember();
  const client = useMemberClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const captcha = useCaptcha();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ name?: string; email?: string; password?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  if (member.status === 'signed_in' && !sentTo) return <Navigate to={next} replace />;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const errs = {
      name: !name.trim() ? 'Enter your name.' : name.trim().length > 120 ? 'Use at most 120 characters.' : undefined,
      email: validateEmail(email),
      password: validatePassword(password),
    };
    setErrors(errs);
    if (errs.name || errs.email || errs.password || !client || client === 'error') return;
    if (captcha.missing) return setError('Complete the security check first.');
    setBusy(true);
    setError(null);
    const { data, error: err } = await client.auth.signUp({
      email: email.trim(),
      password,
      // The confirmation link lands on /account (one address to allow in Supabase), which then forwards to `next`.
      options: { data: { display_name: name.trim() }, emailRedirectTo: `${window.location.origin}/account?welcome=1${next !== '/account' ? `&next=${encodeURIComponent(next)}` : ''}`, ...captcha.options },
    });
    setBusy(false);
    captcha.reset();
    if (err) return setError(memberAuthMessage(err));
    if (data.session) return navigate(next, { replace: true });
    setSentTo(email.trim());
  };

  if (sentTo) {
    return (
      <AuthCard title="Check your email" footer={<TextLink to="/account/sign-in">Back to sign in</TextLink>}>
        <Notice tone="success">
          We sent a confirmation link to <b>{sentTo}</b>. Open it to activate your account. It expires after one hour; check your spam folder if it doesn’t arrive.
        </Notice>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Create your account"
      intro="Free to join. Manage your briefing, and upgrade to Supporter or VIP whenever you like."
      footer={
        <>
          Already have an account? <TextLink to={`/account/sign-in${next !== '/account' ? `?next=${encodeURIComponent(next)}` : ''}`}>Sign in</TextLink>
        </>
      }
    >
      {client === 'error' && <ClientUnavailable />}
      <form onSubmit={onSubmit} noValidate style={sx('display:flex;flex-direction:column;gap:16px')}>
        <Field label="Your name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} error={errors.name} />
        <Field label="Email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
        <Field label="Password" type="password" autoComplete="new-password" hint={`At least ${PASSWORD_MIN} characters.`} value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} />
        {captcha.widget}
        <FormAlert message={error} />
        <Button type="submit" busy={busy || client === null}>
          {busy ? 'Creating your account…' : 'Create my free account'}
        </Button>
      </form>
    </AuthCard>
  );
}

// ---------------------------------------------------------- forgot password

export function ForgotPassword() {
  useTitle('Reset your password');
  useNoIndex();
  const client = useMemberClient();
  const location = useLocation();
  const captcha = useCaptcha();
  const [email, setEmail] = useState((location.state as { email?: string } | null)?.email ?? '');
  const [emailError, setEmailError] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useCooldown();

  const send = async (to: string) => {
    if (!client || client === 'error') return;
    if (captcha.missing) return setError('Complete the security check first.');
    setBusy(true);
    setError(null);
    const { error: err } = await client.auth.resetPasswordForEmail(to, { redirectTo: `${window.location.origin}/account/reset-password`, ...captcha.options });
    setBusy(false);
    captcha.reset();
    if (err) {
      // Never say whether an account exists: only typos, limits and connection problems are reported.
      const wait = waitSeconds(err);
      if (err.code === 'email_address_invalid') return setEmailError('Check the email address.');
      if (wait || err.status === 429 || /rate|fetch|network|captcha/i.test(err.message)) {
        setError(memberAuthMessage(err));
        if (wait) setCooldown(wait);
        return;
      }
    }
    setSentTo(to);
    setCooldown(RESEND_SECONDS);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const err = validateEmail(email);
    setEmailError(err);
    if (!err) void send(email.trim());
  };

  return (
    <AuthCard title="Reset your password" intro="We’ll email you a link to choose a new password." footer={<TextLink to="/account/sign-in">Back to sign in</TextLink>}>
      {client === 'error' && <ClientUnavailable />}
      {sentTo ? (
        <div style={sx('display:flex;flex-direction:column;gap:14px')}>
          <Notice tone="success">
            If <b>{sentTo}</b> has an account, a reset link is on its way. It works once and expires after one hour. Check your spam folder if it doesn’t arrive.
          </Notice>
          {captcha.widget}
          <FormAlert message={error} />
          <div style={sx('display:flex;gap:10px;flex-wrap:wrap')}>
            <Button type="button" variant="secondary" disabled={cooldown > 0} busy={busy} onClick={() => void send(sentTo)}>
              {cooldown > 0 ? `Send again in ${cooldown} s` : 'Send again'}
            </Button>
            <button
              type="button"
              style={sx(BTN_QUIET)}
              onClick={() => {
                setSentTo(null);
                setError(null);
                setCooldown(0);
              }}
            >
              Use a different email
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={onSubmit} noValidate style={sx('display:flex;flex-direction:column;gap:16px')}>
          <Field label="Email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} error={emailError} />
          {captcha.widget}
          <FormAlert message={error} />
          <Button type="submit" busy={busy || client === null} disabled={cooldown > 0}>
            {cooldown > 0 ? `Send reset link (${cooldown} s)` : 'Send reset link'}
          </Button>
        </form>
      )}
    </AuthCard>
  );
}

// ----------------------------------------------------------- reset password

export function ResetPassword() {
  useTitle('Choose a new password');
  useNoIndex();
  const member = useMember();
  const client = useMemberClient();
  const navigate = useNavigate();
  // Read the link's own error before the auth client rewrites the address bar.
  const [badLink] = useState(() => linkError(window.location));
  const [waited, setWaited] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setWaited(true), 4000);
    return () => clearTimeout(t);
  }, []);

  if (badLink || member.status !== 'signed_in') {
    return (
      <AuthCard title="Choose a new password">
        {badLink || waited ? (
          <div role="alert" style={sx('display:flex;flex-direction:column;gap:14px;font-size:15px;color:#4A5578')}>
            <p style={{ margin: 0 }}>{badLink ?? 'This link is invalid or has expired.'}</p>
            <Link to="/account/forgot-password" className="press h-red" style={sx('align-self:flex-start;background:#D21034;color:#FFFFFF;border-radius:999px;padding:13px 22px;font-size:15px;font-weight:600')}>
              Request a new link
            </Link>
          </div>
        ) : (
          <p role="status" style={sx('margin:0;font-size:15px;color:#4A5578')}>
            Checking your link…
          </p>
        )}
      </AuthCard>
    );
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const pwErr = validatePassword(password);
    const errs = { password: pwErr, confirm: !pwErr && password !== confirm ? 'The passwords don’t match.' : undefined };
    setErrors(errs);
    if (errs.password || errs.confirm || !client || client === 'error') return;
    setBusy(true);
    setError(null);
    const { error: err } = await client.auth.updateUser({ password });
    if (err) {
      setBusy(false);
      return setError(memberAuthMessage(err));
    }
    // A reset may follow a lost or shared device: end every other session.
    await client.auth.signOut({ scope: 'others' });
    setBusy(false);
    navigate('/account?password=changed', { replace: true });
  };

  return (
    <AuthCard title="Choose a new password" intro={`For ${member.user.email}. Saving it signs out your other devices.`}>
      <form onSubmit={onSubmit} noValidate style={sx('display:flex;flex-direction:column;gap:16px')}>
        <Field label="New password" type="password" autoComplete="new-password" hint={`At least ${PASSWORD_MIN} characters.`} value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} />
        <Field label="Repeat the password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} error={errors.confirm} />
        <FormAlert message={error} />
        <Button type="submit" busy={busy}>
          Save password
        </Button>
      </form>
    </AuthCard>
  );
}
