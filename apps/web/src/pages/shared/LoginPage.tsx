import { t } from '../../i18n';
import { LanguageSwitcher } from '../../i18n/LanguageSwitcher';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import type { Profile } from '../../api/types';
import {
  HOME_BY_ROLE,
  isChallenge,
  MFA_SETUP_PATH,
  needsMfaEnrollment,
  useAuth,
} from '../../auth/AuthContext';
import { Icon, type IconName } from '../../components/icons';
import { Button, ErrorAlert, Loading, PasswordField, TextField } from '../../components/ui';
import {
  completeMfaWithPasskey,
  isPasskeyCancel,
  passkeyAutofillSupported,
  passkeyMfaOptions,
  passkeysSupported,
  signInWithPasskey,
} from '../../api/security';
import { ContactOperator } from '../../components/ContactOperator';
import { IdleSignOutNotice } from '../../components/AdminIdleSignOut';
import { PlatformNotice } from '../../components/PlatformNotice';
import { ServiceUnavailable } from '../../components/ServiceUnavailable';
import { usePlatformInfo } from '../../api/platform';
import { isSignInUnavailable, isUnreachable } from '../../api/notices';

const DEMO = import.meta.env.DEV
  ? [
      ['Ministry', 'minister@pacient.local'],
      ['Director', 'director@pacient.local'],
      ['Doctor', 'doctor@pacient.local'],
      ['Nurse', 'nurse@pacient.local'],
      ['Pharmacist', 'pharmacist@pacient.local'],
      ['Reception', 'reception@pacient.local'],
      ['Patient', 'patient@pacient.local'],
    ]
  : [];

/**
 * The frame of the sign-in and public pages: the brand, the language and the operator's notices
 * (an incident or planned maintenance concerns those not signed in too). The sign-in page leaves
 * the notices out (`notices={false}`) while the service cannot be reached: those on screen were
 * fetched before and may have ended or been withdrawn since.
 */
export function AuthCard({
  children,
  notices = true,
  intro = false,
}: {
  children: React.ReactNode;
  notices?: boolean;
  /** What Pacient is, next to the form: the pages people see before they are signed in. */
  intro?: boolean;
}) {
  return (
    <div className={`auth-page ${intro ? 'auth-split' : ''}`}>
      {intro && <AuthIntro />}
      <main className="auth-card" id="main">
        <div className="brand brand-lg">
          <span className="brand-mark" aria-hidden="true">
            +
          </span>
          <strong>Pacient</strong>
          <span style={{ marginLeft: 'auto' }}>
            <LanguageSwitcher />
          </span>
        </div>
        {notices && <PlatformNotice />}
        {children}
      </main>
    </div>
  );
}

/** Only what every installation does; no figures and no names of facilities. */
function AuthIntro() {
  const points: { icon: IconName; title: string; text: string }[] = [
    {
      icon: 'user',
      title: t('Patients'),
      text: t('Your visits, results, medicines and appointments, on your phone or computer.'),
    },
    {
      icon: 'activity',
      title: t('Health staff'),
      text: t('The patients in your care and the day’s work in one place.'),
    },
    {
      icon: 'eye',
      title: t('Your privacy'),
      text: t('Every access to a health record is logged, and patients can see who opened theirs.'),
    },
  ];
  return (
    <aside className="auth-intro" aria-label={t('About Pacient')}>
      <div className="brand brand-lg">
        <span className="brand-mark" aria-hidden="true">
          +
        </span>
        <strong>Pacient</strong>
      </div>
      <div>
        <p className="auth-headline">
          {t('Your health record from every facility, in one place.')}
        </p>
        <ul>
          {points.map((p) => (
            <li key={p.title}>
              <span className="auth-point-icon">
                <Icon name={p.icon} size={20} />
              </span>
              <span>
                <strong>{p.title}</strong>
                <span>{p.text}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <p className="auth-emergency">
        <Icon name="alert" size={18} /> {t('In an emergency call 112')}
      </p>
    </aside>
  );
}

export function LoginPage() {
  const { status, user, login, verifyMfa, reloadProfile } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [useRecovery, setUseRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  /** Passkey options for the second step, when the account has a passkey. */
  const [mfaPasskey, setMfaPasskey] = useState<Awaited<ReturnType<typeof passkeyMfaOptions>>>(null);
  const autofillStarted = useRef(false);
  // The operator details and notices: when even they cannot be fetched, the API is down.
  const info = usePlatformInfo();
  /**
   * A sign-in request found the service unavailable. Kept until "Try again" finds the API
   * answering, or a later attempt fails for a reason of its own; never stored in `error`, so the
   * form says it once, above, with the operator's status.
   */
  const [down, setDown] = useState(false);
  const unavailable = isSignInUnavailable(info.error) || down;

  // Conditional UI: the browser offers saved passkeys in the email field's autofill.
  useEffect(() => {
    if (status !== 'anonymous' || autofillStarted.current) return;
    autofillStarted.current = true;
    let active = true;
    void (async () => {
      if (!(await passkeyAutofillSupported())) return;
      try {
        await signInWithPasskey({ autofill: true });
        if (active) goHome(await reloadProfile());
      } catch {
        /* cancelled, superseded by the button, or not available */
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  // When a password sign-in needs a second step, offer the passkey if the account has one.
  useEffect(() => {
    setMfaPasskey(null);
    if (!challenge || !passkeysSupported()) return;
    let active = true;
    void passkeyMfaOptions(challenge).then((o) => {
      if (active) setMfaPasskey(o);
    });
    return () => {
      active = false;
    };
  }, [challenge]);

  /**
   * A sign-in step failed: either the service is unavailable (said above the form) or the step has
   * an error of its own (said in the form). `unavailableIf` decides which: for a passkey, only
   * when the API gave no answer – a passkey the browser or the server refused is the passkey's
   * own error, never a reason to send clinicians to their downtime procedures.
   */
  function failed(err: unknown, unavailableIf: (e: unknown) => boolean) {
    const isDown = unavailableIf(err);
    setDown(isDown);
    setError(isDown ? null : err);
  }

  /** "Try again": asks the API again; the message goes once it answers. */
  function onRetry() {
    setError(null);
    void info.refetch().then((r) => {
      if (!isSignInUnavailable(r.error)) setDown(false);
    });
  }

  async function onPasskey() {
    setPasskeyBusy(true);
    setError(null);
    try {
      await signInWithPasskey();
      goHome(await reloadProfile());
    } catch (err) {
      if (!isPasskeyCancel(err)) failed(err, isUnreachable);
    } finally {
      setPasskeyBusy(false);
    }
  }

  async function onMfaPasskey() {
    if (!challenge || !mfaPasskey) return;
    setPasskeyBusy(true);
    setError(null);
    try {
      await completeMfaWithPasskey(challenge, mfaPasskey);
      goHome(await reloadProfile());
    } catch (err) {
      if (!isPasskeyCancel(err)) failed(err, isUnreachable);
      // Challenges are single-use: fetch a fresh one for the next attempt.
      setMfaPasskey(await passkeyMfaOptions(challenge));
    } finally {
      setPasskeyBusy(false);
    }
  }

  const unavailableAlert = unavailable && (
    <ServiceUnavailable retrying={info.isFetching} onRetry={onRetry} />
  );

  if (status === 'loading') {
    // Restoring a session waits for the refresh (up to 20 s): when the API is already known not
    // to answer, that is said meanwhile.
    return unavailable ? (
      <AuthCard notices={false} intro>
        <Loading label={t('Restoring your session…')} />
        {unavailableAlert}
      </AuthCard>
    ) : (
      <Loading label={t('Restoring your session…')} />
    );
  }
  if (user) {
    return (
      <Navigate to={needsMfaEnrollment(user) ? MFA_SETUP_PATH : HOME_BY_ROLE[user.role]} replace />
    );
  }

  function goHome(me: Profile) {
    if (needsMfaEnrollment(me)) {
      navigate(MFA_SETUP_PATH, { replace: true });
      return;
    }
    const from = (location.state as { from?: string } | null)?.from;
    navigate(from && from.startsWith(HOME_BY_ROLE[me.role]) ? from : HOME_BY_ROLE[me.role], {
      replace: true,
    });
  }

  async function onPassword(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await login(email, password);
      if (isChallenge(result)) setChallenge(result.mfaToken);
      else goHome(result);
    } catch (err) {
      failed(err, isSignInUnavailable);
      setPassword('');
    } finally {
      setBusy(false);
    }
  }

  async function onCode(e: FormEvent) {
    e.preventDefault();
    if (!challenge) return;
    setBusy(true);
    setError(null);
    try {
      goHome(await verifyMfa(challenge, useRecovery ? { recoveryCode: code } : { code }));
    } catch (err) {
      failed(err, isSignInUnavailable);
      setCode('');
      if (
        (err as { status?: number }).status === 401 &&
        /expired/i.test(String((err as Error).message))
      ) {
        setChallenge(null);
      }
    } finally {
      setBusy(false);
    }
  }

  if (challenge) {
    return (
      <AuthCard notices={!unavailable} intro>
        <h1>{t('Two-step sign-in')}</h1>
        {unavailableAlert}
        {mfaPasskey && (
          <div className="stack" style={{ marginBottom: '1rem' }}>
            <Button onClick={onMfaPasskey} loading={passkeyBusy} className="btn-block">
              {t('Use a passkey')}
            </Button>
            <p className="muted" style={{ margin: 0, textAlign: 'center' }}>
              {t('or enter a code')}
            </p>
          </div>
        )}
        <p className="muted">
          {useRecovery
            ? t(
                'Enter one of the recovery codes you saved when you set up two-step sign-in. Each code works once.',
              )
            : t('Enter the 6-digit code from your authenticator app.')}
        </p>
        <form onSubmit={onCode}>
          <TextField
            label={useRecovery ? t('Recovery code') : t('Authentication code')}
            name="code"
            autoComplete="one-time-code"
            inputMode={useRecovery ? 'text' : 'numeric'}
            pattern={useRecovery ? undefined : '[0-9]{6}'}
            maxLength={useRecovery ? 20 : 6}
            required
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value.trim())}
          />
          <ErrorAlert error={error} />
          <Button type="submit" loading={busy} className="btn-block">
            {t('Verify')}
          </Button>
        </form>
        <div className="row-between" style={{ marginTop: '1rem' }}>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setUseRecovery((v) => !v);
              setCode('');
              setError(null);
            }}
          >
            {useRecovery ? t('Use authenticator code') : t('Use a recovery code')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setChallenge(null);
              setPassword('');
              setCode('');
            }}
          >
            {t('Start over')}
          </Button>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard notices={!unavailable} intro>
      <h1>{t('Sign in')}</h1>
      <p className="muted">
        {t(
          'Patients, clinicians, pharmacy and front-desk teams, facility directors and the Ministry.',
        )}
      </p>
      <IdleSignOutNotice />
      {unavailableAlert}
      <form onSubmit={onPassword}>
        <TextField
          label={t('Email')}
          type="email"
          name="email"
          autoComplete="username webauthn"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <PasswordField
          label={t('Password')}
          name="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {/* A service that is unavailable is explained above, with the operator's status. */}
        <ErrorAlert error={error} />
        <Button type="submit" loading={busy} className="btn-block">
          {t('Sign in')}
        </Button>
      </form>
      {passkeysSupported() && (
        <Button
          variant="secondary"
          className="btn-block"
          loading={passkeyBusy}
          onClick={onPasskey}
          style={{ marginTop: '0.75rem' }}
        >
          {t('Sign in with a passkey')}
        </Button>
      )}
      <p className="row-between" style={{ marginTop: '1rem' }}>
        <Link to="/forgot-password">{t('Forgot your password?')}</Link>
        <Link to="/open-data">{t('Open health data')}</Link>
      </p>
      <ContactOperator variant="login" />
      {DEMO.length > 0 && (
        <div className="demo-accounts">
          <p className="muted">
            {t('Demo accounts (development only) — password')} <code>Pacient-Demo-2026</code>
          </p>
          <div className="demo-buttons">
            {DEMO.map(([role, addr]) => (
              <Button
                key={addr}
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEmail(addr!);
                  setPassword('Pacient-Demo-2026');
                }}
              >
                {t(role!)}
              </Button>
            ))}
          </div>
        </div>
      )}
    </AuthCard>
  );
}
