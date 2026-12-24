import { authFailure } from '../lib/friction'
import { queryClient } from '../api-client/queryClient'
import MembershipAgeGate from './MembershipAgeGate'
import RecoveryPasswordView from './RecoveryPasswordView'
import { openExternal } from '../lib/openExternal'
import { useState, useEffect } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase, initialAuthRecovery } from '../lib/supabase'
import { SupabaseRoleProvider } from '../contexts/SupabaseRoleContext'
import { readInvitationLink } from '../lib/invitations'
import fmciLogo from '../imports/fmci-copy1280x400_orig.png'
import OnboardingWizard from './OnboardingWizard'
import PrivacyPolicyView from './PrivacyPolicyView'

type AuthMode = 'login' | 'signup' | 'forgot'

function AuthForm({ onSession }: { onSession: (s: Session) => void }) {
  const [invitation] = useState(() => readInvitationLink(window.location.hash))
  const [mode, setMode] = useState<AuthMode>(invitation ? 'signup' : 'login')
  const [signupStep, setSignupStep] = useState<1 | 2>(1)
  const [showPrivacy, setShowPrivacy] = useState(false)
  const [email, setEmail] = useState(invitation?.email ?? '')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [ageConfirmed, setAgeConfirmed] = useState(false)
  const [inviteCode, setInviteCode] = useState(invitation?.token ?? '')

  useEffect(() => {
    // Remove the secret from the address bar after capturing it. Leave Supabase
    // recovery/confirmation fragments alone.
    if (invitation) window.history.replaceState(null, '', window.location.pathname + window.location.search)
  }, [invitation])
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    // Read the actual fields too: some password managers autofill without firing React change events.
    const fields = new FormData(e.currentTarget)
    const submittedEmail = String(fields.get('email') ?? email).trim()
    const submittedPassword = String(fields.get('password') ?? password)
    setError('')
    setInfo('')
    if (mode === 'signup' && signupStep === 1) {
      setSignupStep(2)
      return
    }
    setLoading(true)

    try {
      if (mode === 'login') {
        const { data, error } = await supabase.auth.signInWithPassword({ email: submittedEmail, password: submittedPassword })
        if (error) throw error
        if (data.session) onSession(data.session)
      } else if (mode === 'signup') {
        if (!ageConfirmed) throw new Error('You must confirm you are at least 13 to join.')
        const { data, error } = await supabase.auth.signUp({
          email: submittedEmail, password: submittedPassword,
          // onboarding_complete: false marks this as a brand-new account so
          // AuthGate shows the OnboardingWizard once, right after signup —
          // existing accounts never have this key at all, which is what
          // keeps the wizard from ever appearing for them (see AuthGate's
          // strict === false gate below).
          options: { data: { full_name: name, onboarding_complete: false, welcomeGuideEligible: true, invitation_token: inviteCode.trim(), age13_confirmed: ageConfirmed, community_rules_version: '2026-11-27' } },
        })
        if (error) throw error
        if (data.session) {
          onSession(data.session)
        } else {
          setInfo('Check your email to confirm your account, then sign in.')
          setMode('login')
          setSignupStep(1)
          setPassword('')
        }
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(submittedEmail, {
          // A fixed, real URL rather than window.location.origin — inside a
          // Capacitor WebView, the origin is a meaningless capacitor://localhost
          // that the reset email can't link back into. Native users complete
          // the reset in their system browser and sign back into the app.
          redirectTo: 'https://fmci.network',
        })
        if (error) throw error
        setInfo('Password reset email sent. Check your inbox.')
        setMode('login')
      }
    } catch (err: any) {
      authFailure(mode)
      setError(mode === 'signup' && /database error|invitation/i.test(err.message ?? '') ? 'Unable to create your account. Check your invitation code and invited email address, or ask the person who invited you for a new invitation.' : err.message ?? 'Something went wrong.')
    } finally {
      setLoading(false)
    }
  }

  const inputStyle: React.CSSProperties = {
    width: '100%', boxSizing: 'border-box',
    padding: '12px 14px', borderRadius: '10px',
    border: '1px solid rgba(255,255,255,0.12)',
    backgroundColor: 'rgba(255,255,255,0.07)',
    color: '#fff', fontSize: '15px',
    fontFamily: 'var(--font-sans)', outline: 'none',
    transition: 'border-color 0.15s',
  }

  const titles: Record<AuthMode, string> = {
    login: 'Welcome back',
    signup: 'Join the Network',
    forgot: 'Reset Password',
  }

  const subtitles: Record<AuthMode, string> = {
    login: 'Sign in to access the FMCI Network',
    signup: signupStep === 1
      ? 'Start with your name and email address.'
      : 'Set a password and confirm your eligibility to join.',
    forgot: "We'll send a reset link to your email",
  }

  return (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'linear-gradient(160deg, #0d1a33 0%, #1a2a4a 50%, #0d1117 100%)',
      padding: '20px', fontFamily: 'var(--font-sans)',
    }}>
      {/* Background cross pattern */}
      <div style={{ position: 'fixed', inset: 0, opacity: 0.03, backgroundImage: 'repeating-linear-gradient(0deg,transparent,transparent 60px,rgba(255,255,255,1) 60px,rgba(255,255,255,1) 61px),repeating-linear-gradient(90deg,transparent,transparent 60px,rgba(255,255,255,1) 60px,rgba(255,255,255,1) 61px)', pointerEvents: 'none' }} />

      <div style={{ width: '100%', maxWidth: '420px', position: 'relative', zIndex: 1 }}>
        {/* Logo + branding */}
        <div style={{ textAlign: 'center', marginBottom: '36px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px', marginBottom: '10px' }}>
            <img src={fmciLogo} alt="FMCI" style={{ height: '48px', width: 'auto' }} />
            <div style={{ textAlign: 'left' }}>
              <div style={{ fontSize: '20px', fontWeight: 900, color: '#fff', letterSpacing: '0.5px' }}>FMCI</div>
              <div style={{ fontSize: '9px', color: 'rgba(255,255,255,0.45)', textTransform: 'uppercase', letterSpacing: '0.5px', lineHeight: 1.4 }}>
                THE FEDERATION OF<br />MINISTERS &amp; CHURCHES INTERNATIONAL
              </div>
            </div>
          </div>
          <div style={{ width: '48px', height: '2px', backgroundColor: 'var(--color-gold)', margin: '14px auto 0', borderRadius: '2px' }} />
        </div>

        {/* Card */}
        <div style={{
          backgroundColor: 'rgba(255,255,255,0.05)',
          border: '1px solid rgba(255,255,255,0.1)',
          borderRadius: '18px', padding: '36px 32px',
          backdropFilter: 'blur(20px)',
          boxShadow: '0 32px 80px rgba(0,0,0,0.5)',
        }}>
          <h1 style={{ margin: '0 0 6px', fontSize: '22px', fontWeight: 800, color: '#fff' }}>{titles[mode]}</h1>
          <p style={{ margin: '0 0 28px', fontSize: '14px', color: 'rgba(255,255,255,0.5)' }}>{subtitles[mode]}</p>

          {mode === 'signup' && <div style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: '-12px 0 20px' }}>
            {[1, 2].map(stepNumber => <div key={stepNumber} style={{ height: '4px', flex: 1, borderRadius: '2px', backgroundColor: stepNumber <= signupStep ? 'var(--color-gold)' : 'rgba(255,255,255,0.15)' }} />)}
            <span style={{ color: 'rgba(255,255,255,0.5)', fontSize: '11px', whiteSpace: 'nowrap' }}>Step {signupStep} of 2</span>
          </div>}

          <form onSubmit={handleSubmit} method="post" autoComplete="on" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {mode === 'signup' && signupStep === 1 && <>
              <div>
                <label htmlFor="auth-name" style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: 'rgba(255,255,255,0.5)', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Full Name</label>
                <input
                  id="auth-name" name="name" autoComplete="name" type="text" value={name} onChange={e => setName(e.target.value)}
                  placeholder="Your full name" required
                  style={inputStyle}
                  onFocus={e => { (e.target as HTMLInputElement).style.borderColor = 'var(--color-gold)' }}
                  onBlur={e => { (e.target as HTMLInputElement).style.borderColor = 'rgba(255,255,255,0.12)' }}
                />
              </div>
              <div>
              <label htmlFor="auth-email" style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: 'rgba(255,255,255,0.5)', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Email</label>
              <input
                id="auth-email" name="email" autoComplete="email" autoCapitalize="none" spellCheck={false} type="email" value={email} onChange={e => setEmail(e.target.value)}
                readOnly={!!invitation?.email}
                placeholder="you@yourchurch.org" required
                style={inputStyle}
                onFocus={e => { (e.target as HTMLInputElement).style.borderColor = 'var(--color-gold)' }}
                onBlur={e => { (e.target as HTMLInputElement).style.borderColor = 'rgba(255,255,255,0.12)' }}
              />
              </div>
            </>}

            {mode !== 'signup' && <div>
              <label htmlFor="auth-email" style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: 'rgba(255,255,255,0.5)', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Email</label>
              <input
                id="auth-email" name="email" autoComplete={mode === 'login' ? 'username' : 'email'} autoCapitalize="none" spellCheck={false} type="email" value={email} onChange={e => setEmail(e.target.value)}
                placeholder="you@yourchurch.org" required
                style={inputStyle}
                onFocus={e => { (e.target as HTMLInputElement).style.borderColor = 'var(--color-gold)' }}
                onBlur={e => { (e.target as HTMLInputElement).style.borderColor = 'rgba(255,255,255,0.12)' }}
              />
            </div>}

            {((mode === 'login') || (mode === 'signup' && signupStep === 2)) && (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <label htmlFor="auth-password" style={{ fontSize: '12px', fontWeight: 700, color: 'rgba(255,255,255,0.5)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Password</label>
                  {mode === 'login' && (
                    <button type="button" onClick={() => { setMode('forgot'); setError('') }}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '12px', color: 'var(--color-gold)', fontFamily: 'var(--font-sans)', fontWeight: 600 }}>
                      Forgot password?
                    </button>
                  )}
                </div>
                <input
                  id="auth-password" name="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} type="password" value={password} onChange={e => setPassword(e.target.value)}
                  placeholder="••••••••" required minLength={8}
                  style={inputStyle}
                  onFocus={e => { (e.target as HTMLInputElement).style.borderColor = 'var(--color-gold)' }}
                  onBlur={e => { (e.target as HTMLInputElement).style.borderColor = 'rgba(255,255,255,0.12)' }}
                />
              </div>
            )}

            {mode === 'signup' && signupStep === 2 && <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(255,255,255,0.05)', color: 'rgba(255,255,255,0.65)', fontSize: '13px' }}>
              Account email: <strong style={{ color: '#fff' }}>{email}</strong>
            </div>}

            {mode === 'signup' && signupStep === 2 && !invitation?.email && <div><label htmlFor="invitation-code" style={{ display: 'block', color: '#fff', marginBottom: '6px', fontSize: '12px' }}>Invitation code</label><input id="invitation-code" value={inviteCode} onChange={e => setInviteCode(e.target.value)} required autoComplete="off" placeholder="Enter your invitation code" style={inputStyle} /></div>}
            {mode === 'signup' && signupStep === 2 && <div style={{ color: '#e6edf3', fontSize: '13px', lineHeight: 1.6 }}>
              <label style={{ display: 'flex', alignItems: 'start', gap: '10px' }}><input type="checkbox" required checked={ageConfirmed} onChange={e => setAgeConfirmed(e.target.checked)} style={{ marginTop: '5px', width: '18px', height: '18px', flexShrink: 0 }} />I confirm I am at least 13 and will follow the community rules.</label>
              <button type="button" onClick={() => openExternal('https://fmci.network/terms/')} style={{ color: 'var(--color-gold)', background: 'none', border: 0, padding: '8px 0', cursor: 'pointer' }}>Read community rules</button>
            </div>}
            {error && (
              <div style={{ padding: '10px 14px', borderRadius: '8px', backgroundColor: 'rgba(239,68,68,0.15)', border: '1px solid rgba(239,68,68,0.3)', fontSize: '13px', color: '#fca5a5' }}>
                {error}
              </div>
            )}

            {info && (
              <div style={{ padding: '10px 14px', borderRadius: '8px', backgroundColor: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.25)', fontSize: '13px', color: '#86efac' }}>
                {info}
              </div>
            )}

            {mode === 'signup' && signupStep === 2 && <button type="button" onClick={() => { setSignupStep(1); setError('') }} style={{
              width: '100%', padding: '10px', borderRadius: '10px', border: '1px solid rgba(255,255,255,0.15)',
              background: 'transparent', color: 'rgba(255,255,255,0.7)', fontSize: '14px', fontWeight: 700, cursor: 'pointer',
              fontFamily: 'var(--font-sans)',
            }}>← Back to name and email</button>}

            <button type="submit" disabled={loading} style={{
              width: '100%', padding: '13px', borderRadius: '10px', border: 'none',
              background: loading ? 'rgba(200,155,60,0.5)' : 'linear-gradient(135deg, var(--color-gold) 0%, var(--color-gold-light) 100%)',
              color: '#fff', fontSize: '15px', fontWeight: 800,
              cursor: loading ? 'default' : 'pointer', fontFamily: 'var(--font-sans)',
              marginTop: '4px', transition: 'opacity 0.15s',
              boxShadow: '0 4px 16px rgba(200,155,60,0.3)',
            }}>
              {loading ? 'Please wait…' : mode === 'login' ? 'Sign In' : mode === 'signup' ? signupStep === 1 ? 'Continue' : 'Create Account' : 'Send Reset Link'}
            </button>
          </form>

          {/* Toggle mode */}
          <div style={{ marginTop: '24px', textAlign: 'center', fontSize: '14px', color: 'rgba(255,255,255,0.4)' }}>
            {mode === 'login' ? (
              <>Have an invitation?{' '}
                <button onClick={() => { setMode('signup'); setSignupStep(1); setError(''); setInfo('') }}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-gold)', fontWeight: 700, fontSize: '14px', fontFamily: 'var(--font-sans)' }}>
                  Accept invitation
                </button>
              </>
            ) : (
              <>Already have an account?{' '}
                <button onClick={() => { setMode('login'); setSignupStep(1); setError(''); setInfo('') }}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-gold)', fontWeight: 700, fontSize: '14px', fontFamily: 'var(--font-sans)' }}>
                  Sign in
                </button>
              </>
            )}
          </div>
        </div>

        <p style={{ textAlign: 'center', marginTop: '24px', fontSize: '12px', color: 'rgba(255,255,255,0.2)', lineHeight: 1.6 }}>
          © 2026 Federation of Ministers &amp; Churches International
          {' · '}
          <a href="mailto:luke@dyerplex.com" style={{ color: 'inherit' }}>Support</a>
          {' · '}
          <button onClick={() => setShowPrivacy(true)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'rgba(255,255,255,0.35)', fontSize: '12px', textDecoration: 'underline', fontFamily: 'var(--font-sans)', padding: 0 }}>
            Privacy Policy
          </button>
        </p>
      </div>

      {showPrivacy && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 500, backgroundColor: 'var(--color-surface)', overflowY: 'auto', padding: 'calc(32px + var(--safe-top)) 20px calc(60px + var(--safe-bottom))' }}>
          <div style={{ maxWidth: '720px', margin: '0 auto 20px' }}>
            <button onClick={() => setShowPrivacy(false)} style={{
              display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'none', border: 'none', cursor: 'pointer',
              fontSize: '14px', fontWeight: 600, color: 'var(--color-text-2)', fontFamily: 'var(--font-sans)', padding: 0,
            }}>← Back to sign in</button>
          </div>
          <PrivacyPolicyView />
        </div>
      )}
    </div>
  )
}

// The privacy policy has to be readable without an account: App Store Connect
// requires a public URL for it and a reviewer opens that URL signed out. The
// signed-in case is handled by the normal 'privacy' view with its usual chrome,
// so this bare version is only ever shown to visitors who have no session.
function PublicPrivacyPolicy() {
  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--color-surface)', overflowY: 'auto', padding: 'calc(32px + var(--safe-top)) 20px calc(60px + var(--safe-bottom))' }}>
      <div style={{ maxWidth: '720px', margin: '0 auto 20px' }}>
        <a href="/" style={{
          display: 'inline-flex', alignItems: 'center', gap: '6px', textDecoration: 'none',
          fontSize: '14px', fontWeight: 600, color: 'var(--color-text-2)', fontFamily: 'var(--font-sans)',
        }}>← Back to sign in</a>
      </div>
      <PrivacyPolicyView />
    </div>
  )
}

interface AuthGateProps {
  children: React.ReactNode
}

export default function AuthGate({ children }: AuthGateProps) {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [recovery, setRecovery] = useState(() => initialAuthRecovery || sessionStorage.getItem('fmci-password-recovery') === 'true')
  // Read once at mount rather than on every render: in-app navigation pushes
  // new paths, so a live read would yank a signed-in member out of the app
  // shell the moment they opened the policy from the nav.
  const [initialPath] = useState(() => (typeof window === 'undefined' ? '' : window.location.pathname))

  useEffect(() => {
    let previousUserId: string | undefined
    // onAuthStateChange fires INITIAL_SESSION immediately, which replaces the need for getSession()
    // Using only one path avoids a race where getSession() resolves after onSession() and clears the session
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const nextUserId = session?.user.id
      if (event === 'SIGNED_OUT' || (nextUserId && previousUserId && nextUserId !== previousUserId)) { void queryClient.cancelQueries(); queryClient.clear() }
      if (nextUserId || event === 'SIGNED_OUT') previousUserId = nextUserId
      if (event === 'PASSWORD_RECOVERY') { sessionStorage.setItem('fmci-password-recovery', 'true'); setRecovery(true) }
      setSession(prev => {
        // Only clear a valid session on an explicit SIGNED_OUT — never on a spurious null
        if (prev && !session && event !== 'SIGNED_OUT') {
          return prev
        }
        return session
      })
    })
    return () => subscription.unsubscribe()
  }, [])

  // Ahead of the loading branch — a public policy page shouldn't wait on an
  // auth round-trip that cannot change what it renders. Must stay below the
  // hooks above so none of them are skipped on this path.
  if (initialPath === '/privacy' && !session) return <PublicPrivacyPolicy />

  // Still loading
  if (session === undefined) {
    return (
      <div style={{
        minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'linear-gradient(160deg, #0d1a33 0%, #1a2a4a 50%, #0d1117 100%)',
      }}>
        <div style={{ width: '36px', height: '36px', borderRadius: '50%', border: '3px solid rgba(200,155,60,0.3)', borderTopColor: 'var(--color-gold)', animation: 'spin 0.8s linear infinite' }} />
        <style>{`@keyframes spin { to { transform: rotate(360deg) } }`}</style>
      </div>
    )
  }

  if (recovery) return <RecoveryPasswordView ready={!!session} onDone={() => {
    supabase.auth.signOut({ scope: 'local' }).finally(() => {
      window.history.replaceState(null, '', '/')
      sessionStorage.removeItem('fmci-password-recovery')
      setRecovery(false); setSession(null)
    })
  }} />

  if (!session) {
    return <AuthForm onSession={setSession} />
  }

  // Strict === false, not just falsy — existing accounts never have this key
  // at all (undefined), so they never see this, only brand-new signups.
  if (session.user.user_metadata?.age13_confirmed !== true && session.user.user_metadata?.age18_confirmed !== true) return <MembershipAgeGate />

  if (session.user.user_metadata?.onboarding_complete === false) {
    return <OnboardingWizard session={session} />
  }

  return (
    <SupabaseRoleProvider initialSession={session}>
      {children}
    </SupabaseRoleProvider>
  )
}
