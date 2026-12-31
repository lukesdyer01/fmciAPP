import { signal } from '../lib/friction'
import { formatPhoneNumber } from '../lib/phone'
import MemberLocationFields from './MemberLocationFields'
import { readMemberLocation, formatMemberLocation } from '../lib/memberLocation'
import AccountExitActions from './AccountExitActions'
import { MINISTRY_ROLES, ADDITIONAL_ROLES } from '../core/types/ministryRoles'
import { useState, useRef, useEffect } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import fmciLogo from '../imports/fmci-copy1280x400_orig.png'

// Same stored values EditProfileModal.tsx uses for this field — the labels
// below are just phrased to match how the user described this step.
const COMMUNICATION_PREFS = [
  { value: 'Email', label: 'Email' },
  { value: 'Text Message', label: 'Text Message (SMS)' },
  { value: 'Phone Call', label: 'Phone Call' },
]
const CURRENT_YEAR = new Date().getFullYear()
const MEMBER_SINCE_YEARS = Array.from({ length: CURRENT_YEAR - 1950 + 1 }, (_, i) => String(CURRENT_YEAR - i))
const TOTAL_STEPS = 5

export default function OnboardingWizard({ session }: { session: Session }) {
  const [step, setStep] = useState(1)
  const started=useRef(Date.now())
  const entered = useRef(Date.now())
  useEffect(() => {
    entered.current = Date.now()
    signal('onboarding', 'step' + step, 'entered')
  }, [step])
  function recordStep() {
    signal('onboarding', 'step' + step, 'ok', Date.now() - entered.current)
  }
  const [avatarUrl, setAvatarUrl] = useState(session.user.user_metadata?.avatar_url ?? '')
  const [title, setTitle] = useState('')
  const [church, setChurch] = useState('')
  const [memberLocation, setMemberLocation] = useState(() => readMemberLocation(session.user.user_metadata))
  const [phone, setPhone] = useState('')
  const [communicationPrefs, setCommunicationPrefs] = useState<string[]>([])
  const [ministryRoles, setMinistryRoles] = useState<string[]>([])
  const [additionalRoles, setAdditionalRoles] = useState<string[]>([])
  const [memberSince, setMemberSince] = useState('')
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  function toggleIn(list: string[], setList: (v: string[]) => void, value: string) {
    setList(list.includes(value) ? list.filter(v => v !== value) : [...list, value])
  }

  async function handleImageFile(file: File) {
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) { setError('Choose a JPG, PNG, WebP, or GIF profile photo.'); return }
    if (file.size > 5 * 1024 * 1024) { setError('Choose a profile photo smaller than 5 MB.'); return }
    setUploading(true); setError('')
    try {
      const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg'
      const path = `${session.user.id}/avatar-${Date.now()}.${ext}`
      const { error: uploadErr } = await supabase.storage.from('avatars').upload(path, file, {
        upsert: true, contentType: file.type || 'image/jpeg',
      })
      if (uploadErr) throw uploadErr
      const { data } = supabase.storage.from('avatars').getPublicUrl(path)
      const { error: saveError } = await supabase.auth.updateUser({ data: { avatar_url: data.publicUrl } })
      if (saveError) throw saveError
      setAvatarUrl(data.publicUrl)
      signal('onboarding','upload')
    } catch (e: any) {
      signal('onboarding','upload','failed')
      setError(e.message ?? 'Failed to upload image.')
    } finally {
      setUploading(false)
    }
  }

  async function save(action='finish') {
    if (uploading) return
    setSaving(true); setError('')
    try {
      // Spread the existing metadata first — full_name (set at signup) and
      // anything else already there must survive this write regardless of
      // whether updateUser merges or replaces user_metadata.
      const { error } = await supabase.auth.updateUser({
        data: {
          ...session.user.user_metadata,
          avatar_url: avatarUrl || session.user.user_metadata?.avatar_url,
          title, church, location: formatMemberLocation(memberLocation), ...memberLocation, phone: formatPhoneNumber(phone), communicationPrefs,
          requestedMinistryRoles: ministryRoles, additionalRoles, memberSince,
          onboarding_complete: true,
        },
      })
      if (error) throw error
      recordStep()
      signal('onboarding',action,'ok',Date.now()-started.current)
      // AuthGate's onAuthStateChange listener picks up the refreshed session
      // (a USER_UPDATED event) and stops rendering this wizard on its own —
      // no manual dismissal needed here.
    } catch (e: any) {
      signal('onboarding',action,'failed')
      setError(e.message ?? 'Something went wrong.')
      setSaving(false)
    }
  }

  function next() {
    setError('')
    if (step < TOTAL_STEPS) { recordStep(); setStep(s => s + 1) }
    else save()
  }

  const inputStyle: React.CSSProperties = {
    width: '100%', boxSizing: 'border-box',
    padding: '12px 14px', borderRadius: '10px',
    border: '1px solid rgba(255,255,255,0.12)',
    backgroundColor: 'rgba(255,255,255,0.07)',
    color: '#fff', fontSize: '15px',
    fontFamily: 'var(--font-sans)', outline: 'none',
  }
  const labelStyle: React.CSSProperties = {
    display: 'block', fontSize: '12px', fontWeight: 700, color: 'rgba(255,255,255,0.5)',
    marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.5px',
  }
  const pillStyle = (active: boolean): React.CSSProperties => ({
    padding: '8px 16px', borderRadius: '20px', cursor: 'pointer', fontFamily: 'var(--font-sans)',
    fontSize: '13px', fontWeight: 700,
    border: `1.5px solid ${active ? 'var(--color-gold)' : 'rgba(255,255,255,0.15)'}`,
    backgroundColor: active ? 'var(--color-gold)' : 'rgba(255,255,255,0.06)',
    color: active ? '#fff' : 'rgba(255,255,255,0.6)',
    transition: 'all 0.15s',
  })

  return (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'linear-gradient(160deg, #0d1a33 0%, #1a2a4a 50%, #0d1117 100%)',
      padding: '20px', fontFamily: 'var(--font-sans)',
    }}>
      <div style={{ position: 'fixed', inset: 0, opacity: 0.03, backgroundImage: 'repeating-linear-gradient(0deg,transparent,transparent 60px,rgba(255,255,255,1) 60px,rgba(255,255,255,1) 61px),repeating-linear-gradient(90deg,transparent,transparent 60px,rgba(255,255,255,1) 60px,rgba(255,255,255,1) 61px)', pointerEvents: 'none' }} />

      <div style={{ width: '100%', maxWidth: '460px', position: 'relative', zIndex: 1 }}>
        <div style={{ textAlign: 'center', marginBottom: '28px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px', marginBottom: '10px' }}>
            <img src={fmciLogo} alt="FMCI" style={{ height: '40px', width: 'auto' }} />
            <div style={{ fontSize: '18px', fontWeight: 900, color: '#fff', letterSpacing: '0.5px', textAlign: 'left' }}>Welcome to FMCI</div>
          </div>
          <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.4)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.6px' }}>
            Step {step} of {TOTAL_STEPS}
          </div>
          <div style={{ display: 'flex', gap: '6px', justifyContent: 'center', marginTop: '10px' }}>
            {Array.from({ length: TOTAL_STEPS }, (_, i) => (
              <div key={i} style={{ width: '32px', height: '4px', borderRadius: '2px', backgroundColor: i < step ? 'var(--color-gold)' : 'rgba(255,255,255,0.15)' }} />
            ))}
          </div>
        </div>

        <div style={{
          backgroundColor: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)',
          borderRadius: '18px', padding: '32px', backdropFilter: 'blur(20px)',
          boxShadow: '0 32px 80px rgba(0,0,0,0.5)',
        }}>
          {step === 1 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#fff' }}>Set up your profile</h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                <button type="button" aria-label="Upload profile photo" disabled={uploading} onClick={() => fileRef.current?.click()} style={{ border: 0, padding: 0,
                  width: '64px', height: '64px', borderRadius: '14px', flexShrink: 0, cursor: 'pointer',
                  overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.08)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '22px',
                }}>
                  {avatarUrl ? <img src={avatarUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : '📷'}
                </button>
                <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" style={{ display: 'none' }}
                  onChange={e => { const f = e.target.files?.[0]; if (f) handleImageFile(f) }} />
                <div style={{ fontSize: '13px', color: 'rgba(255,255,255,0.5)' }}>
                  {uploading ? 'Uploading…' : <><strong>Profile photo <span style={{ fontWeight: 400 }}>(optional)</span></strong><br /><button type="button" disabled={uploading} onClick={() => fileRef.current?.click()} style={{ padding: 0, background: 'none', border: 0, color: 'var(--color-gold)', cursor: 'pointer', marginTop: '4px' }}>{avatarUrl ? 'Change photo' : 'Choose photo'}</button><br /><span style={{ fontSize: '11px' }}>JPG, PNG, WebP, or GIF · Up to 5 MB</span></>}
                </div>
              </div>
              <div>
                <label style={labelStyle}>Title / Role</label>
                <input value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Senior Pastor" style={inputStyle} />
              </div>
            </div>
          )}

          {step === 2 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#fff' }}>Your ministry details</h2>
              <div>
                <label style={labelStyle}>Church / Organization</label>
                <input value={church} onChange={e => setChurch(e.target.value)} style={inputStyle} />
              </div>
              <MemberLocationFields value={memberLocation} onChange={setMemberLocation} dark />
              <div>
                <label style={labelStyle}>FMCI MEMBER SINCE</label>
                <select value={memberSince} onChange={e => setMemberSince(e.target.value)} style={{ ...inputStyle, cursor: 'pointer' }}>
                  <option value="">Not a member</option>
                  {MEMBER_SINCE_YEARS.map(y => <option key={y} value={y}>{y}</option>)}
                </select>
              </div>
            </div>
          )}

          {step === 3 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#fff' }}>Contact preferences</h2>
              <div>
                <label style={labelStyle}>Phone Number <span style={{ fontWeight: 400, textTransform: 'none' }}>(optional)</span></label>
                <input value={formatPhoneNumber(phone)} onChange={e => setPhone(e.target.value)} placeholder="555-555-5555" style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Preferred Contact Method <span style={{ fontWeight: 400, textTransform: 'none' }}>(select all that apply)</span></label>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {COMMUNICATION_PREFS.map(pref => (
                    <label key={pref.value} style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', fontSize: '14px', color: 'rgba(255,255,255,0.8)' }}>
                      <input
                        type="checkbox"
                        checked={communicationPrefs.includes(pref.value)}
                        onChange={() => toggleIn(communicationPrefs, setCommunicationPrefs, pref.value)}
                        style={{ width: '16px', height: '16px', accentColor: 'var(--color-gold)', cursor: 'pointer' }}
                      />
                      {pref.label}
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}

          {step === 4 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#fff' }}>What's your five-fold role?</h2>
              <p style={{ margin: 0, color: 'rgba(255,255,255,0.65)', fontSize: '13px', lineHeight: 1.5 }}>Select any that fit. An admin will review these roles before they appear on your profile.</p>
              <div>
                <label style={labelStyle}>5-fold Role <span style={{ fontWeight: 400, textTransform: 'none' }}>(select all that apply)</span></label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {MINISTRY_ROLES.map(role => (
                    <button key={role} type="button" onClick={() => toggleIn(ministryRoles, setMinistryRoles, role)} style={pillStyle(ministryRoles.includes(role))}>
                      {ministryRoles.includes(role) ? '✓ ' : ''}{role}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {step === 5 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#fff' }}>What are your gifts?</h2>
              <p style={{ margin: 0, color: 'rgba(255,255,255,0.65)', fontSize: '13px', lineHeight: 1.5 }}>Choose any additional roles that describe how you serve.</p>
              <div>
                <label style={labelStyle}>Additional Role <span style={{ fontWeight: 400, textTransform: 'none' }}>(select all that apply)</span></label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {ADDITIONAL_ROLES.map(role => (
                    <button key={role} type="button" onClick={() => toggleIn(additionalRoles, setAdditionalRoles, role)} style={pillStyle(additionalRoles.includes(role))}>
                      {additionalRoles.includes(role) ? '✓ ' : ''}{role}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {error && (
            <div style={{ marginTop: '16px', padding: '10px 14px', borderRadius: '8px', backgroundColor: 'rgba(239,68,68,0.15)', border: '1px solid rgba(239,68,68,0.3)', fontSize: '13px', color: '#fca5a5' }}>
              {error}
            </div>
          )}

          <div style={{ display: 'flex', gap: '10px', marginTop: '24px' }}>
            {step > 1 && <button
              onClick={() => setStep(s => s - 1)}
              disabled={saving}
              style={{
                flex: 1, padding: '12px', borderRadius: '10px', cursor: saving ? 'default' : 'pointer',
                border: '1px solid rgba(255,255,255,0.15)', backgroundColor: 'transparent',
                color: 'rgba(255,255,255,0.6)', fontSize: '14px', fontWeight: 700, fontFamily: 'var(--font-sans)',
              }}
            >← Back</button>}
            <button
              onClick={next}
              disabled={saving || uploading}
              style={{
                flex: 2, padding: '12px', borderRadius: '10px', border: 'none', cursor: saving ? 'default' : 'pointer',
                background: 'linear-gradient(135deg, var(--color-gold) 0%, var(--color-gold-light) 100%)',
                color: '#fff', fontSize: '14px', fontWeight: 800, fontFamily: 'var(--font-sans)',
                boxShadow: '0 4px 16px rgba(200,155,60,0.3)',
              }}
            >{saving ? 'Saving…' : step < TOTAL_STEPS ? 'Next →' : 'Finish'}</button>
          </div>
          {step > 1 && (
            <button
              onClick={()=>save('skip')}
              disabled={saving}
              style={{
                width: '100%', marginTop: '10px', padding: '8px', background: 'none', border: 'none',
                cursor: saving ? 'default' : 'pointer', color: 'rgba(255,255,255,0.4)', fontSize: '12px',
                fontFamily: 'var(--font-sans)', fontWeight: 600,
              }}
            >Skip remaining steps</button>
          )}
        </div>
        <AccountExitActions />
      </div>
    </div>
  )
}
