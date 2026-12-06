import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  PlaySquare,
  Shield,
  User,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { DEMO_IMAGES } from '../data/demoDataset';
import { firebaseProjectConfig } from '../lib/firebase';

export type AuthMode = 'login' | 'register' | 'reset';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface MappedAuthError {
  message: string;
  isProviderDisabled?: boolean;
  isUnauthorizedDomain?: boolean;
  isDuplicateEmail?: boolean;
}

export function mapFirebaseAuthError(err: unknown): MappedAuthError {
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message : String(err);

  if (
    code.includes('invalid-credential') ||
    code.includes('wrong-password') ||
    code.includes('user-not-found')
  ) {
    return {
      message: 'Invalid email or password. Please verify your credentials and try again.',
    };
  }
  if (code.includes('invalid-email') || code.includes('missing-email')) {
    return {
      message: 'Please enter a valid email address (for example, name@domain.com).',
    };
  }
  if (code.includes('weak-password')) {
    return {
      message: 'Password is too weak. Use at least 6 characters with a mix of letters and numbers.',
    };
  }
  if (code.includes('email-already-in-use')) {
    return {
      message:
        'An account with this email address already exists. Sign in with your existing password or reset it.',
      isDuplicateEmail: true,
    };
  }
  if (code.includes('account-exists-with-different-credential')) {
    return {
      message:
        'This email is already linked to another sign-in provider (such as Google). Continue with Google Sign-In instead.',
    };
  }
  if (code.includes('operation-not-allowed')) {
    return {
      message: `Email/Password sign-in is disabled in the Firebase Console for project "${firebaseProjectConfig.projectId}". Enable it in Firebase Console or use Google Sign-In below.`,
      isProviderDisabled: true,
    };
  }
  if (code.includes('unauthorized-domain')) {
    return {
      message: `This host (${window.location.hostname}) is not yet added under Firebase Console -> Authentication -> Settings -> Authorized domains.`,
      isUnauthorizedDomain: true,
    };
  }
  if (code.includes('popup-blocked')) {
    return {
      message: 'Browser blocked the Google sign-in popup. Allow popups for this site or retry.',
    };
  }
  if (code.includes('popup-closed-by-user') || code.includes('cancelled-popup-request')) {
    return {
      message: 'Google sign-in popup was closed before completing authentication.',
    };
  }
  if (code.includes('user-disabled')) {
    return {
      message: 'This user account has been disabled by a workspace administrator.',
    };
  }
  if (code.includes('network-request-failed')) {
    return {
      message: 'Network request failed. Check your internet connection and try again.',
    };
  }
  if (code.includes('too-many-requests')) {
    return {
      message: 'Too many unsuccessful attempts. Wait a moment before retrying.',
    };
  }
  return {
    message: msg || 'Authentication failed. Please try again.',
  };
}

export function AuthScreen({ initialMode = 'login' }: { initialMode?: AuthMode }) {
  const {
    loginWithGoogle,
    loginWithEmail,
    registerWithEmail,
    loginWithLocalEmail,
    registerWithLocalEmail,
    requestPasswordReset,
    enterDemoMode,
  } = useRoadshadow();
  const navigate = useNavigate();

  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [accountScope, setAccountScope] = useState<'local' | 'firebase'>('local');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [busyAction, setBusyAction] = useState<'google' | 'email' | null>(null);
  const [error, setError] = useState<MappedAuthError | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    setMode(initialMode);
    setError(null);
    setInfoMsg(null);
  }, [initialMode]);

  const busy = busyAction !== null;

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
    setInfoMsg(null);
    setShowPassword(false);
    setShowConfirmPassword(false);
    if (nextMode === 'login') navigate('/login');
    else if (nextMode === 'register') navigate('/register');
    else navigate('/forgot-password');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setInfoMsg(null);

    const normalizedEmail = email.trim();
    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      setError({ message: 'Please enter a valid email address.' });
      return;
    }

    if (mode === 'register') {
      if (displayName.trim().length < 2) {
        setError({ message: 'Please enter your full name (minimum 2 characters).' });
        return;
      }
      if (password.length < 8 && accountScope === 'local') {
        setError({ message: 'Local account password must be at least 8 characters.' });
        return;
      }
      if (password.length < 6) {
        setError({ message: 'Password must be at least 6 characters.' });
        return;
      }
      if (password !== confirmPassword) {
        setError({ message: 'Passwords do not match. Re-enter the same password.' });
        return;
      }
    } else if (mode === 'login' && password.length < 6) {
      setError({ message: 'Password must be at least 6 characters.' });
      return;
    }

    setBusyAction('email');
    try {
      if (mode === 'login') {
        if (accountScope === 'local') {
          await loginWithLocalEmail(normalizedEmail, password);
        } else {
          await loginWithEmail(normalizedEmail, password);
        }
      } else if (mode === 'register') {
        if (accountScope === 'local') {
          await registerWithLocalEmail(displayName.trim(), normalizedEmail, password);
        } else {
          await registerWithEmail(displayName.trim(), normalizedEmail, password);
          setInfoMsg(
            `Account created for ${normalizedEmail}. Check your inbox to verify your email.`
          );
        }
      } else {
        await requestPasswordReset(normalizedEmail);
        setInfoMsg(
          `If a Firebase account exists for ${normalizedEmail}, password reset instructions have been emailed.`
        );
      }
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleGoogle = async () => {
    if (busy) return;
    setError(null);
    setInfoMsg(null);
    setBusyAction('google');
    try {
      await loginWithGoogle();
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F7FA] text-[#25364A] grid grid-cols-1 lg:grid-cols-12">
      {/* Left Institutional Intelligence Column */}
      <div className="lg:col-span-7 relative flex flex-col justify-between p-8 lg:p-14 border-b lg:border-b-0 lg:border-r border-[#D5DEE7] bg-[#FFFFFF]">
        <div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <span className="w-10 h-10 rounded-lg bg-[#F28C38] flex items-center justify-center shadow-xs">
                <Shield className="w-5 h-5 text-white" aria-hidden="true" />
              </span>
              <div>
                <span className="text-xl font-bold tracking-tight text-[#25364A]">ROADSHADOW 2.0</span>
                <p className="text-xs text-[#5E7185]">
                  Predictive Road Safety &amp; Decision Intelligence Platform
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="text-xs font-semibold text-[#16A6B6] hover:underline shrink-0"
            >
              &larr; Home
            </button>
          </div>

          <div className="mt-10 max-w-xl">
            <h1 className="text-3xl sm:text-4xl font-bold text-[#25364A] leading-tight text-balance">
              See the Risk Before the Accident.
            </h1>
            <p className="mt-4 text-base text-[#5E7185] leading-relaxed">
              Turning ordinary road CCTV footage into explainable near-miss intelligence, spatial conflict heatmaps, and junction engineering decisions.
            </p>
          </div>

          <div className="mt-8 rounded-xl overflow-hidden border border-[#D5DEE7] bg-[#E9EEF3] shadow-sm">
            <div className="relative aspect-[16/9]">
              <img
                src={DEMO_IMAGES.intersection}
                alt="Elevated urban traffic monitoring camera view of an Indian intersection"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-900/90 via-slate-900/60 to-transparent p-4">
                <p className="text-xs text-white font-medium">
                  YOLOv8 + ByteTrack · Conflict Fingerprints · Digital Twin &amp; What-If Simulator
                </p>
                <p className="text-[11px] text-slate-200 mt-0.5">
                  TEAM ADIT — IIT Bombay I-Hack Ideathon
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-8 pt-6 border-t border-[#D5DEE7] grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs text-[#5E7185]">
          <div>
            <p className="text-[#25364A] font-semibold">Explainable Risk Intelligence</p>
            <p className="mt-1 leading-relaxed">
              Provisional 0–100 conflict-risk indicators with TTC, PET, and calibration units kept separate from accident probability claims.
            </p>
          </div>
          <div>
            <p className="text-[#25364A] font-semibold">Road Digital Twin</p>
            <p className="mt-1 leading-relaxed">
              Scenario-based engineering interventions evaluated side-by-side against baseline trajectories and conflict hotspots.
            </p>
          </div>
          <div>
            <p className="text-[#25364A] font-semibold">Governance &amp; Security</p>
            <p className="mt-1 leading-relaxed">
              Cloud Firestore security rules isolate PII and enforce Administrator, Analyst, and Viewer access boundaries.
            </p>
          </div>
        </div>
      </div>

      {/* Right Authentication & Demonstration Entry Column */}
      <div className="lg:col-span-5 flex items-center justify-center p-6 sm:p-10 lg:p-14 bg-[#F4F7FA]">
        <div className="w-full max-w-md space-y-5 bg-[#FFFFFF] border border-[#D5DEE7] rounded-xl p-6 sm:p-8 shadow-sm">
          <div>
            <h2 className="text-2xl font-bold text-[#25364A]">
              {mode === 'login'
                ? 'Sign in to ROADSHADOW'
                : mode === 'register'
                  ? 'Create Analyst Account'
                  : 'Reset Account Password'}
            </h2>
            <p className="text-sm text-[#5E7185] mt-1">
              {mode === 'login'
                ? 'Sign in with your offline-ready Local SQLite Account, Google Sign-In, or explore Demo Mode.'
                : mode === 'register'
                  ? 'Register a Local SQLite Account (offline-ready) or Firebase email account.'
                  : 'Enter your registered Firebase email to receive password reset instructions.'}
            </p>
          </div>

          {mode !== 'reset' && (
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#E9EEF3] border border-[#D5DEE7] text-xs font-medium">
              <button
                type="button"
                onClick={() => {
                  setAccountScope('local');
                  setError(null);
                }}
                data-testid="auth-scope-local"
                className={`py-1.5 px-2.5 rounded-md transition-colors ${
                  accountScope === 'local'
                    ? 'bg-[#FFFFFF] text-[#25364A] shadow-xs font-semibold'
                    : 'text-[#5E7185] hover:text-[#25364A]'
                }`}
              >
                Local Account (Offline)
              </button>
              <button
                type="button"
                onClick={() => {
                  setAccountScope('firebase');
                  setError(null);
                }}
                data-testid="auth-scope-firebase"
                className={`py-1.5 px-2.5 rounded-md transition-colors ${
                  accountScope === 'firebase'
                    ? 'bg-[#FFFFFF] text-[#25364A] shadow-xs font-semibold'
                    : 'text-[#5E7185] hover:text-[#25364A]'
                }`}
              >
                Firebase Cloud Auth
              </button>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="p-3.5 rounded-lg bg-[#DC5555]/10 border border-[#DC5555]/35 space-y-2 text-xs text-[#25364A]"
            >
              <div className="flex items-start gap-2.5 text-sm">
                <AlertCircle className="w-4 h-4 text-[#DC5555] mt-0.5 shrink-0" />
                <span className="leading-relaxed">{error.message}</span>
              </div>

              {error.isProviderDisabled && (
                <div className="ml-6 p-2.5 rounded bg-[#FFFFFF] border border-[#D5DEE7] space-y-1 text-[11px] text-[#5E7185]">
                  <p className="font-semibold text-[#25364A]">
                    Firebase Console Steps (Project: {firebaseProjectConfig.projectId}):
                  </p>
                  <p>1. Open Firebase Console &rarr; Authentication &rarr; Sign-in method.</p>
                  <p>2. Click &ldquo;Email/Password&rdquo; under Sign-in providers.</p>
                  <p>3. Toggle Enable ON and click Save.</p>
                  <p>4. Return here and retry Sign Up or Sign In.</p>
                </div>
              )}

              {error.isUnauthorizedDomain && (
                <div className="ml-6 p-2.5 rounded bg-[#FFFFFF] border border-[#D5DEE7] space-y-1 text-[11px] text-[#5E7185]">
                  <p className="font-semibold text-[#25364A]">
                    Authorize This Host in Firebase Console:
                  </p>
                  <p>1. Open Firebase Console &rarr; Authentication &rarr; Settings &rarr; Authorized domains.</p>
                  <p>
                    2. Click Add domain and enter <span className="font-mono text-[#25364A]">{window.location.hostname}</span>.
                  </p>
                  <p>3. Save and click &ldquo;Continue with Google Sign-In&rdquo; again.</p>
                </div>
              )}

              {error.isDuplicateEmail && (
                <div className="ml-6 flex items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="text-xs font-semibold text-[#16A6B6] hover:underline"
                  >
                    Switch to Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('reset')}
                    className="text-xs font-semibold text-[#F28C38] hover:underline"
                  >
                    Reset Password
                  </button>
                </div>
              )}
            </div>
          )}

          {infoMsg && (
            <div
              role="status"
              className="p-3.5 rounded-lg bg-[#16A6B6]/10 border border-[#16A6B6]/35 text-sm text-[#25364A]"
            >
              {infoMsg}
            </div>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={handleGoogle}
            data-testid="google-signin-btn"
            className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 bg-[#F28C38] hover:bg-[#D97322] disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors shadow-xs"
          >
            {busyAction === 'google' ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Connecting to Google...</span>
              </>
            ) : (
              <>
                <span>Continue with Google Sign-In</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-[#D5DEE7]" />
            <span className="px-3 text-xs text-[#5E7185]">or with email credentials</span>
            <div className="flex-grow border-t border-[#D5DEE7]" />
          </div>

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            {mode === 'register' && (
              <div>
                <label htmlFor="auth-name" className="block text-xs font-medium text-[#5E7185] mb-1.5">
                  Full Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#5E7185] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-name"
                    type="text"
                    autoComplete="name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Dr. Aarav Mehta"
                    className="w-full bg-[#F4F7FA] border border-[#D5DEE7] rounded-lg pl-9 pr-3 py-2 text-sm text-[#25364A] placeholder:text-[#5E7185]/70 focus:outline-none focus:ring-2 focus:ring-[#F28C38]"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-[#5E7185] mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#5E7185] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="analyst@municipality.gov.in"
                  className="w-full bg-[#F4F7FA] border border-[#D5DEE7] rounded-lg pl-9 pr-3 py-2 text-sm text-[#25364A] placeholder:text-[#5E7185]/70 focus:outline-none focus:ring-2 focus:ring-[#F28C38]"
                />
              </div>
            </div>

            {mode !== 'reset' && (
              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium text-[#5E7185] mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#5E7185] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full bg-[#F4F7FA] border border-[#D5DEE7] rounded-lg pl-9 pr-10 py-2 text-sm text-[#25364A] placeholder:text-[#5E7185]/70 focus:outline-none focus:ring-2 focus:ring-[#F28C38]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#5E7185] hover:text-[#25364A] rounded"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {mode === 'register' && (
              <div>
                <label htmlFor="auth-confirm-password" className="block text-xs font-medium text-[#5E7185] mb-1.5">
                  Confirm Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#5E7185] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full bg-[#F4F7FA] border border-[#D5DEE7] rounded-lg pl-9 pr-10 py-2 text-sm text-[#25364A] placeholder:text-[#5E7185]/70 focus:outline-none focus:ring-2 focus:ring-[#F28C38]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#5E7185] hover:text-[#25364A] rounded"
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              data-testid="auth-submit-btn"
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-[#E9EEF3] hover:bg-[#DCE4EC] border border-[#D5DEE7] disabled:opacity-60 text-[#25364A] text-sm font-semibold rounded-lg transition-colors"
            >
              {busyAction === 'email' && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {busyAction === 'email'
                  ? mode === 'login'
                    ? 'Signing in...'
                    : mode === 'register'
                      ? 'Creating Account...'
                      : 'Sending Reset Link...'
                  : mode === 'login'
                    ? 'Sign In with Email'
                    : mode === 'register'
                      ? 'Register Account'
                      : 'Send Password Reset Email'}
              </span>
            </button>
          </form>

          <div className="flex items-center justify-between text-xs text-[#5E7185]">
            {mode !== 'login' ? (
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="text-[#16A6B6] font-medium hover:underline"
              >
                Back to Sign In
              </button>
            ) : (
              <button
                type="button"
                onClick={() => switchMode('register')}
                className="text-[#16A6B6] font-medium hover:underline"
              >
                Create an account
              </button>
            )}

            {mode !== 'reset' && (
              <button
                type="button"
                onClick={() => switchMode('reset')}
                className="hover:text-[#25364A] hover:underline"
              >
                Forgot password?
              </button>
            )}
          </div>

          <div className="pt-5 border-t border-[#D5DEE7]">
            <div className="p-4 rounded-xl bg-[#F4F7FA] border border-[#D5DEE7] space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#25364A]">
                <PlaySquare className="w-4 h-4 text-[#16A6B6]" />
                <span>Evaluate with Demonstration Mode</span>
              </div>
              <p className="text-xs text-[#5E7185] leading-relaxed">
                Explore the complete ROADSHADOW 2.0 platform using the clearly labelled Anand Road Safety Pilot sample dataset without connecting a private account first.
              </p>
              <button
                type="button"
                onClick={() => enterDemoMode('ADMINISTRATOR')}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 bg-[#16A6B6] hover:bg-[#128C9A] text-white text-sm font-semibold rounded-lg transition-colors"
              >
                <Eye className="w-4 h-4" />
                <span>Launch Demonstration Mode</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
