import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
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
import { firebaseProjectConfig } from '../lib/firebase';
import { FIREBASE_AUTH_ENABLED } from '../lib/apiClient';
import { TRANSITION_PRESETS } from '../tokens/motionTokens';
import { GlassCard } from '../components/scenes';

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
  const prefersReducedMotion = useReducedMotion();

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
  const [tilt, setTilt] = useState({ x: 0, y: 0 });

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

  const handleIllustrationPointer = (e: React.MouseEvent<HTMLDivElement>) => {
    if (prefersReducedMotion) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / Math.max(1, rect.width) - 0.5;
    const ny = (e.clientY - rect.top) / Math.max(1, rect.height) - 0.5;
    setTilt({ x: nx * 16, y: ny * 16 });
  };

  return (
    <div className="min-h-screen bg-[#F1E9DC] text-[#263B52] grid grid-cols-1 lg:grid-cols-12">
      {/* Left: Warm Cream Authentication Form Column */}
      <div className="lg:col-span-6 flex flex-col justify-between p-6 sm:p-10 lg:p-14 bg-[#F1E9DC]">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="flex items-center gap-2.5 text-left group cursor-pointer rounded-full pr-2"
          >
            <span className="w-9 h-9 rounded-full bg-[#263B52] flex items-center justify-center shadow-xs">
              <Shield className="w-4 h-4 text-[#E8B978]" aria-hidden="true" />
            </span>
            <span className="leading-tight">
              <span className="block font-semibold tracking-tight text-sm text-[#263B52]">
                ROADSHOW
              </span>
              <span className="block text-[10px] uppercase tracking-[0.12em] text-[#648EBA]">
                Road Intelligence
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/')}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#FFFFFF] border border-[#D6CBB8] text-xs font-medium text-[#263B52] hover:bg-[#E5D4B9]/60 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-[#648EBA]" />
            <span>Back to home</span>
          </button>
        </div>

        <motion.div
          key={mode}
          initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={TRANSITION_PRESETS.page}
          className="w-full max-w-md mx-auto my-8 bg-[#FFFFFF] border border-[#D6CBB8] rounded-[22px] p-6 sm:p-8 shadow-[0_14px_34px_-14px_rgba(38,59,82,0.14)] space-y-5"
        >
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#648EBA]">
              {accountScope === 'local' ? 'Local-First Workspace Access' : 'Cloud Connected Workspace'}
            </p>
            <h1 className="text-2xl sm:text-[28px] font-medium tracking-tight text-[#263B52] mt-1">
              {mode === 'login'
                ? 'Sign in to ROADSHOW'
                : mode === 'register'
                  ? 'Create analyst account'
                  : 'Reset password'}
            </h1>
            <p className="text-sm text-[#43586D] mt-1.5 leading-relaxed">
              {mode === 'login'
                ? 'Access your traffic intelligence workspace via Local SQLite, Google Sign-In, or Demo Mode.'
                : mode === 'register'
                  ? 'Create a local offline-ready workspace account or register via Firebase Auth.'
                  : 'Enter your Firebase email address to receive reset instructions.'}
            </p>
          </div>

          {mode !== 'reset' && FIREBASE_AUTH_ENABLED && (
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-full bg-[#E5D4B9]/55 border border-[#D6CBB8] text-xs font-medium">
              <button
                type="button"
                onClick={() => {
                  setAccountScope('local');
                  setError(null);
                }}
                data-testid="auth-scope-local"
                className={`py-2 px-3 rounded-full transition-colors cursor-pointer ${
                  accountScope === 'local'
                    ? 'bg-[#FFFFFF] text-[#344B45] shadow-xs font-semibold'
                    : 'text-[#52645C] hover:text-[#344B45]'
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
                className={`py-2 px-3 rounded-full transition-colors cursor-pointer ${
                  accountScope === 'firebase'
                    ? 'bg-[#FFFFFF] text-[#344B45] shadow-xs font-semibold'
                    : 'text-[#52645C] hover:text-[#344B45]'
                }`}
              >
                Firebase Cloud Auth
              </button>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="p-3.5 rounded-[18px] bg-[#FDF0F0] border border-[#F3C4C4] space-y-2 text-xs text-[#202822]"
            >
              <div className="flex items-start gap-2.5 text-sm">
                <AlertCircle className="w-4 h-4 text-[#D64545] mt-0.5 shrink-0" />
                <span className="leading-relaxed text-[#A82727]">{error.message}</span>
              </div>

              {error.isProviderDisabled && (
                <div className="ml-6 p-3 rounded-[14px] bg-[#FFFFFF] border border-[#DCE5D9] space-y-1 text-[11px] text-[#727D73]">
                  <p className="font-medium text-[#202822]">
                    Firebase Console Steps (Project: {firebaseProjectConfig.projectId}):
                  </p>
                  <p>1. Open Firebase Console &rarr; Authentication &rarr; Sign-in method.</p>
                  <p>2. Click &ldquo;Email/Password&rdquo; under Sign-in providers.</p>
                  <p>3. Toggle Enable ON and click Save.</p>
                  <p>4. Return here and retry Sign Up or Sign In.</p>
                </div>
              )}

              {error.isUnauthorizedDomain && (
                <div className="ml-6 p-3 rounded-[14px] bg-[#FFFFFF] border border-[#DCE5D9] space-y-1 text-[11px] text-[#727D73]">
                  <p className="font-medium text-[#202822]">
                    Authorize This Host in Firebase Console:
                  </p>
                  <p>1. Open Firebase Console &rarr; Authentication &rarr; Settings &rarr; Authorized domains.</p>
                  <p>
                    2. Add <span className="font-mono text-[#202822]">{window.location.hostname}</span> and retry Google Sign-In.
                  </p>
                </div>
              )}

              {error.isDuplicateEmail && (
                <div className="ml-6 flex items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="text-xs font-medium text-[#0F3D2E] hover:underline"
                  >
                    Switch to Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('reset')}
                    className="text-xs font-medium text-[#527B61] hover:underline"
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
              className="p-3.5 rounded-[18px] bg-[#E4ECE0] border border-[#C6D6C0] text-sm text-[#0F3D2E]"
            >
              {infoMsg}
            </div>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={handleGoogle}
            data-testid="google-signin-btn"
            className="w-full h-11 flex items-center justify-center gap-2.5 px-5 bg-[#E8B978] hover:bg-[#D99A55] disabled:opacity-60 text-[#263B52] text-sm font-semibold rounded-full border border-[#C88943] shadow-xs transition-all duration-[200ms] cursor-pointer active:scale-[0.99]"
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

          <div className="relative flex items-center py-0.5">
            <div className="flex-grow border-t border-[#DCE5D9]" />
            <span className="px-3 text-xs text-[#727D73]">or with email credentials</span>
            <div className="flex-grow border-t border-[#DCE5D9]" />
          </div>

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            {mode === 'register' && (
              <div>
                <label htmlFor="auth-name" className="block text-xs font-medium text-[#727D73] mb-1.5">
                  Full Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#527B61] absolute left-4 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-name"
                    type="text"
                    autoComplete="name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Dr. Aarav Mehta"
                    className="w-full h-11 bg-[#F4F7F1] border border-[#DCE5D9] rounded-full pl-11 pr-4 text-sm text-[#202822] placeholder:text-[#727D73]/75 focus:outline-none focus:bg-[#FFFFFF] focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#0F3D2E]/15 transition-colors"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-[#727D73] mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#527B61] absolute left-4 top-1/2 -translate-y-1/2" />
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="analyst@municipality.gov.in"
                  className="w-full h-11 bg-[#F4F7F1] border border-[#DCE5D9] rounded-full pl-11 pr-4 text-sm text-[#202822] placeholder:text-[#727D73]/75 focus:outline-none focus:bg-[#FFFFFF] focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#0F3D2E]/15 transition-colors"
                />
              </div>
            </div>

            {mode !== 'reset' && (
              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium text-[#727D73] mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#527B61] absolute left-4 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={accountScope === 'local' && mode === 'register' ? 'Minimum 8 characters' : 'Minimum 6 characters'}
                    className="w-full h-11 bg-[#F4F7F1] border border-[#DCE5D9] rounded-full pl-11 pr-11 text-sm text-[#202822] placeholder:text-[#727D73]/75 focus:outline-none focus:bg-[#FFFFFF] focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#0F3D2E]/15 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-[#727D73] hover:text-[#202822] rounded-full"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {mode === 'register' && (
              <div>
                <label htmlFor="auth-confirm-password" className="block text-xs font-medium text-[#727D73] mb-1.5">
                  Confirm Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#527B61] absolute left-4 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full h-11 bg-[#F4F7F1] border border-[#DCE5D9] rounded-full pl-11 pr-11 text-sm text-[#202822] placeholder:text-[#727D73]/75 focus:outline-none focus:bg-[#FFFFFF] focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#0F3D2E]/15 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-[#727D73] hover:text-[#202822] rounded-full"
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
              className="w-full h-11 flex items-center justify-center gap-2 px-5 bg-[#398B78] hover:bg-[#2F7565] disabled:opacity-60 text-white text-sm font-medium rounded-full transition-all cursor-pointer active:scale-[0.99]"
            >
              {busyAction === 'email' && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {busyAction === 'email'
                  ? mode === 'login'
                    ? 'Signing in...'
                    : mode === 'register'
                      ? 'Creating account...'
                      : 'Sending reset link...'
                  : mode === 'login'
                    ? 'Sign In with Email'
                    : mode === 'register'
                      ? 'Register Account'
                      : 'Send Password Reset Email'}
              </span>
            </button>
          </form>

          <div className="flex items-center justify-between text-xs text-[#727D73]">
            {mode !== 'login' ? (
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="text-[#0F3D2E] font-medium hover:underline cursor-pointer"
              >
                Back to Sign In
              </button>
            ) : (
              <button
                type="button"
                onClick={() => switchMode('register')}
                className="text-[#0F3D2E] font-medium hover:underline cursor-pointer"
              >
                Create an account
              </button>
            )}

            {mode !== 'reset' && (
              <button
                type="button"
                onClick={() => switchMode('reset')}
                className="hover:text-[#202822] hover:underline cursor-pointer"
              >
                Forgot password?
              </button>
            )}
          </div>

          <div className="pt-4 border-t border-[#D6CBB8]">
            <div className="p-4 rounded-[20px] bg-[#9DBDDD]/25 border border-[#9DBDDD]/60 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-medium text-[#263B52]">
                <PlaySquare className="w-4 h-4 text-[#648EBA]" />
                <span>Evaluate with Demonstration Dataset</span>
              </div>
              <p className="text-xs text-[#43586D] leading-relaxed">
                Explore the Anand Road Safety Pilot dataset before uploading private corridor footage.
              </p>
              <button
                type="button"
                onClick={() => enterDemoMode('ADMINISTRATOR')}
                className="w-full h-9 inline-flex items-center justify-center gap-2 px-4 bg-[#FFFFFF] hover:bg-[#F1E9DC] text-[#263B52] border border-[#D6CBB8] text-xs font-medium rounded-full transition-colors cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Launch Demonstration Mode</span>
              </button>
            </div>
          </div>
        </motion.div>

        <p className="text-center text-[11px] text-[#43586D]">
          TEAM ADIT · IIT Bombay I-Hack · Local SQLite WAL &amp; Firebase Hybrid Workspace
        </p>
      </div>

      {/* Right: Illustrated Sky-to-Sage Scenic Corridor Backdrop */}
      <div className="relative overflow-hidden bg-gradient-to-b from-[#9DBDDD] via-[#E5D4B9] to-[#789B83] lg:col-span-6 border-t lg:border-t-0 lg:border-l border-[#D6CBB8] min-h-[420px] lg:min-h-screen flex flex-col justify-between">
        <svg
          viewBox="0 0 800 900"
          preserveAspectRatio="xMidYMid slice"
          className="absolute inset-0 w-full h-full pointer-events-none opacity-80"
          aria-hidden="true"
        >
          <circle cx="610" cy="210" r="82" fill="#E8B978" opacity="0.85" />
          <path d="M0 540 L180 410 L390 495 L610 385 L800 470 L800 900 L0 900 Z" fill="#648EBA" opacity="0.45" />
          <path d="M0 640 Q260 570 540 640 T800 610 L800 900 L0 900 Z" fill="#789B83" />
          <path d="M360 900 C395 790, 480 735, 535 645" fill="none" stroke="#263B52" strokeWidth="68" strokeLinecap="round" />
          <path d="M360 900 C395 790, 480 735, 535 645" fill="none" stroke="#E8B978" strokeWidth="3" className="rs-svg-flow" />
        </svg>
        <div
          onMouseMove={handleIllustrationPointer}
          onMouseLeave={() => setTilt({ x: 0, y: 0 })}
          className="relative z-10 h-full flex flex-col justify-between p-8 sm:p-12 lg:p-14"
        >
          <GlassCard tone="glass" padding="lg" className="max-w-lg space-y-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#648EBA]">
              Predictive Road Safety · Calm Precision
            </p>
            <h2 className="text-3xl sm:text-4xl font-medium tracking-tight text-[#263B52] leading-[1.12]">
              Every vehicle path, conflict vector, and risk corridor mapped cleanly.
            </h2>
            <p className="text-sm text-[#43586D] leading-relaxed">
              Built for transport engineers: calibrated ground-plane TTC/PET analysis, ByteTrack ID persistence, and verified local SQLite archives.
            </p>
          </GlassCard>

          <div
            className="my-8 hidden sm:flex justify-start transition-transform duration-300 ease-out"
            style={{
              transform: prefersReducedMotion
                ? undefined
                : `translate3d(${-tilt.x * 0.45}px, ${tilt.y * 0.45}px, 0)`,
            }}
          >
            <GlassCard tone="elevated" padding="sm" className="inline-flex items-center gap-3">
              <span className="w-2.5 h-2.5 rounded-full bg-[#789B83]" aria-hidden="true" />
              <div className="text-xs">
                <p className="font-medium text-[#263B52]">Local-First &amp; Offline Capable</p>
                <p className="text-[#43586D]">Zero mandatory cloud storage fees</p>
              </div>
            </GlassCard>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-4">
            <GlassCard tone="elevated" padding="sm">
              <p className="font-medium text-[#263B52]">YOLOv8 + ByteTrack</p>
              <p className="text-[#43586D] mt-0.5">6 traffic classes tracked locally</p>
            </GlassCard>
            <GlassCard tone="elevated" padding="sm">
              <p className="font-medium text-[#263B52]">TTC &amp; PET Physics</p>
              <p className="text-[#43586D] mt-0.5">4-point homography validated</p>
            </GlassCard>
            <GlassCard tone="elevated" padding="sm">
              <p className="font-medium text-[#263B52]">SQLite WAL + Backups</p>
              <p className="text-[#43586D] mt-0.5">SHA-256 verified integrity</p>
            </GlassCard>
          </div>
        </div>
      </div>
    </div>
  );
}
