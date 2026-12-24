import PerformanceAdmin from './views/PerformanceAdmin'
import FrictionAdmin, {useFriction} from './views/FrictionAdmin'
import {summarize} from '../../lib/frictionReport'
import BetaFeedbackAdmin from './views/BetaFeedbackAdmin'
import { useEffect, useState } from 'react'
import { useUIStore } from '../../store/ui'
import { useAuth } from '../../providers/AuthProvider'
import EditProfileModal from '../EditProfileModal'
import Dashboard from './views/Dashboard'
import MembersAdmin from './views/MembersAdmin'
import OrgsAdmin from './views/OrgsAdmin'
import GroupsAdmin from './views/GroupsAdmin'
import ContentAdmin from './views/ContentAdmin'
import ModerationAdmin from './views/ModerationAdmin'
import EventsAdmin from './views/EventsAdmin'
import AnalyticsAdmin from './views/AnalyticsAdmin'
import ResourcesAdmin from './views/ResourcesAdmin'
import VerificationAdmin from './views/VerificationAdmin'
import SettingsAdmin from './views/SettingsAdmin'
import { useReports } from '../../api-client/moderation'

export type AdminView = 'performance' | 'friction' | 'feedback' | 'dashboard' | 'members' | 'organizations' | 'groups' | 'content' | 'moderation' | 'events' | 'resources' | 'verification' | 'analytics' | 'settings'

const NAV: { id: AdminView; icon: string; label: string }[] = [
  { id: 'dashboard',     icon: '◈',  label: 'Dashboard' },
  { id: 'friction', icon: '⚠', label: 'User Friction' },
  { id: 'performance', icon: '↗', label: 'System Performance' },
  { id: 'members',       icon: '👥', label: 'Members' },
  { id: 'organizations', icon: '🏛', label: 'Ministries' },
  { id: 'groups',        icon: '🫂', label: 'Groups' },
  { id: 'content',       icon: '🗂', label: 'Content' },
  { id: 'moderation',    icon: '🚩', label: 'Moderation' },
  { id: 'events',        icon: '📅', label: 'Events' },
  { id: 'resources',     icon: '📚', label: 'Resources' },
  { id: 'verification',  icon: '✓',  label: 'Verification' },
  { id: 'analytics',     icon: '📊', label: 'Analytics' },
  { id: 'feedback', icon: '💬', label: 'Beta feedback' },
  { id: 'settings',      icon: '⚙', label: 'Settings' },
]

export default function AdminShell() {

  const setAdminMode = useUIStore(s => s.setAdminMode)
  const setEditProfileOpen = useUIStore(s => s.setEditProfileOpen)
  const editProfileOpen = useUIStore(s => s.editProfileOpen)
  const { currentUser } = useAuth()
  const isSuperAdmin = currentUser?.platformRole === 'superadmin'
  const [activeView, setActiveView] = useState<AdminView>(() =>
    isSuperAdmin && new URLSearchParams(window.location.search).get('admin') === 'performance' ? 'performance' :
    isSuperAdmin && new URLSearchParams(window.location.search).get('admin') === 'friction'
      ? 'friction' : 'dashboard'
  )
  useEffect(() => {
    const url = new URL(window.location.href)
    if (['friction','performance'].includes(url.searchParams.get('admin') ?? '')) {
      url.searchParams.delete('admin')
      window.history.replaceState(window.history.state, '', url)
    }
  }, [])
  const [profile,setProfile]=useState('')
  const restricted=['performance','content','analytics','friction']
  const visibleNav=isSuperAdmin?NAV:NAV.filter(item=>!restricted.includes(item.id))
  const selectedView=restricted.includes(activeView)&&!isSuperAdmin?'dashboard':activeView
  const {data:report}=useFriction(7,isSuperAdmin)
  const alerts=report?summarize(report,Date.now()-7*86400000,Date.now()).alerts.length:0
  // Reports are the one queue that goes stale badly, so the count rides in the
  // nav rather than waiting to be found.
  const { data: reports } = useReports()
  const openReports = reports?.filter(r => r.status === 'open').length ?? 0

  const view = (() => {
    switch (selectedView) {
      case 'dashboard':     return <Dashboard />
      case 'performance': return <PerformanceAdmin />
      case 'friction': return <FrictionAdmin open={id=>{setProfile(id);setActiveView('members')}}/>
      case 'members': return <MembersAdmin focusId={profile} clearFocus={()=>setProfile('')} />
      case 'organizations': return <OrgsAdmin />
      case 'groups':        return <GroupsAdmin />
      case 'content':       return <ContentAdmin />
      case 'moderation':    return <ModerationAdmin />
      case 'events':        return <EventsAdmin />
      case 'resources':     return <ResourcesAdmin />
      case 'verification':  return <VerificationAdmin />
      case 'analytics':     return <AnalyticsAdmin />
      case 'feedback': return <BetaFeedbackAdmin />
      case 'settings':      return <SettingsAdmin />
    }
  })()

  return (
    <div style={{
      display: 'flex', minHeight: '100vh',
      fontFamily: 'var(--font-sans)', backgroundColor: '#0a0e1a',
    }}>
      {/* Sidebar — hidden below 768px in favor of .admin-mobile-nav */}
      <aside className="admin-sidebar" style={{
        width: '240px', flexShrink: 0,
        backgroundColor: 'var(--color-navy-dark)',
        flexDirection: 'column',
        borderRight: '1px solid rgba(255,255,255,0.06)',
        position: 'fixed', top: 0, left: 0, bottom: 0, zIndex: 100,
      }}>
        {/* Logo */}
        <div style={{
          padding: '20px 20px 16px',
          borderBottom: '1px solid rgba(255,255,255,0.06)',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px' }}>
            <div style={{
              width: '28px', height: '28px', borderRadius: '6px', flexShrink: 0,
              background: 'linear-gradient(135deg, var(--color-gold) 0%, var(--color-gold-light) 100%)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: '13px', fontWeight: 900, color: '#fff',
            }}>F</div>
            <div>
              <div style={{ fontSize: '13px', fontWeight: 800, color: '#fff', letterSpacing: '0.3px' }}>FMCI Network</div>
              <div style={{ fontSize: '9px', color: 'var(--color-gold)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '1px' }}>Super Admin</div>
            </div>
          </div>
        </div>

        {/* Nav */}
        <nav style={{ flex: 1, padding: '12px 10px', overflowY: 'auto' }}>
          <div style={{ fontSize: '9px', fontWeight: 700, color: 'rgba(255,255,255,0.25)', textTransform: 'uppercase', letterSpacing: '1.2px', padding: '8px 10px 4px' }}>Management</div>
          {visibleNav.map(item => {
            const active = selectedView === item.id
            return (
              <button key={item.id} onClick={() => setActiveView(item.id)} style={{
                display: 'flex', alignItems: 'center', gap: '10px',
                width: '100%', padding: '9px 10px', borderRadius: '8px', border: 'none',
                cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-sans)',
                backgroundColor: active ? 'rgba(200,155,60,0.14)' : 'transparent',
                color: active ? 'var(--color-gold)' : 'rgba(255,255,255,0.6)',
                fontSize: '13px', fontWeight: active ? 700 : 500,
                transition: 'all 0.12s', marginBottom: '2px',
              }}
                onMouseEnter={e => { if (!active) (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'rgba(255,255,255,0.06)' }}
                onMouseLeave={e => { if (!active) (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'transparent' }}
              >
                <span style={{ fontSize: '15px', width: '20px', textAlign: 'center', flexShrink: 0 }}>{item.icon}</span>
                <span style={{ flex: 1 }}>{item.label}</span>
                {item.id === 'friction' && alerts>0 && <CountPill count={alerts}/>}
                {item.id === 'moderation' && openReports > 0 && <CountPill count={openReports} />}
              </button>
            )
          })}
        </nav>

        {/* User + exit */}
        <div style={{ padding: '12px 10px', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
          <button
            onClick={() => setEditProfileOpen(true)}
            style={{
              display: 'flex', alignItems: 'center', gap: '10px',
              width: '100%', padding: '8px 10px', marginBottom: '6px',
              background: 'none', border: 'none', cursor: 'pointer',
              borderRadius: '8px', textAlign: 'left', transition: 'background 0.12s',
            }}
            onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'rgba(255,255,255,0.06)' }}
            onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'transparent' }}
            title="Edit your profile"
          >
            <div style={{ position: 'relative', flexShrink: 0 }}>
              {currentUser?.avatarUrl
                ? <img src={currentUser.avatarUrl} alt="" style={{ width: '32px', height: '32px', borderRadius: '8px', objectFit: 'cover', display: 'block' }} />
                : <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: 'var(--color-navy-mid)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 800, fontSize: '12px' }}>{(currentUser?.displayName || '?').slice(0, 2).toUpperCase()}</div>
              }
              <div style={{
                position: 'absolute', bottom: '-2px', right: '-2px',
                width: '12px', height: '12px', borderRadius: '4px',
                backgroundColor: 'var(--color-gold)', border: '2px solid var(--color-navy-dark)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: '7px', lineHeight: 1,
              }}>✎</div>
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: '12px', fontWeight: 700, color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{currentUser?.displayName ?? ''}</div>
              <div style={{ fontSize: '10px', color: 'var(--color-gold)', fontWeight: 600 }}>Super Admin · Edit Profile</div>
            </div>
          </button>
          <button onClick={() => setAdminMode(false)} style={{
            display: 'flex', alignItems: 'center', gap: '8px',
            width: '100%', padding: '9px 10px', borderRadius: '8px', border: 'none',
            cursor: 'pointer', fontFamily: 'var(--font-sans)',
            backgroundColor: 'rgba(255,255,255,0.06)', color: 'rgba(255,255,255,0.5)',
            fontSize: '12px', fontWeight: 600, transition: 'all 0.12s',
          }}
            onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'rgba(255,255,255,0.1)'; (e.currentTarget as HTMLButtonElement).style.color = '#fff' }}
            onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'rgba(255,255,255,0.06)'; (e.currentTarget as HTMLButtonElement).style.color = 'rgba(255,255,255,0.5)' }}
          >
            <span>←</span> Back to Network
          </button>
        </div>
      </aside>

      {/* Main content */}
      <div className="admin-main" style={{ flex: 1, minHeight: '100vh', backgroundColor: '#0d1117' }}>
        {/* Top bar */}
        <div className="admin-topbar" style={{
          position: 'sticky', top: 0, zIndex: 50,
          backgroundColor: '#0d1117', borderBottom: '1px solid rgba(255,255,255,0.06)',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            {/* Desktop has "← Back to Network" in the sidebar (hidden below
                768px) — this is the mobile-only equivalent, since the mobile
                nav strip below only lists admin sections, not a way out. */}
            <button className="admin-back-mobile" onClick={() => setAdminMode(false)} title="Back to Network" style={{
              width: '32px', height: '32px', borderRadius: '50%', border: 'none', cursor: 'pointer',
              backgroundColor: 'rgba(255,255,255,0.06)', color: 'rgba(255,255,255,0.6)',
              alignItems: 'center', justifyContent: 'center', flexShrink: 0,
            }}>←</button>
            <div>
              <div style={{ fontSize: '18px', fontWeight: 800, color: '#e6edf3' }}>
                {NAV.find(n => n.id === selectedView)?.label}
              </div>
              <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.35)', marginTop: '1px' }}>
                FMCI Network Platform Administration
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{
              fontSize: '11px', fontWeight: 700, padding: '4px 12px',
              borderRadius: '20px', backgroundColor: 'rgba(200,155,60,0.15)',
              border: '1px solid rgba(200,155,60,0.3)', color: 'var(--color-gold)',
            }}>⚡ Live</span>
            <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.3)' }}>
              {new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
            </div>
          </div>
        </div>

        {/* Mobile nav — horizontal scroll strip replacing the fixed sidebar below 768px */}
        <nav className="admin-mobile-nav" style={{
          overflowX: 'auto', scrollbarWidth: 'none', gap: '6px',
          padding: '10px 12px', backgroundColor: '#0d1117', borderBottom: '1px solid rgba(255,255,255,0.06)',
        }}>
          {visibleNav.map(item => {
            const active = selectedView === item.id
            return (
              <button key={item.id} onClick={() => setActiveView(item.id)} style={{
                display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0,
                padding: '7px 14px', borderRadius: '20px', border: 'none', cursor: 'pointer',
                fontFamily: 'var(--font-sans)', fontSize: '12px', fontWeight: active ? 700 : 500,
                backgroundColor: active ? 'rgba(200,155,60,0.16)' : 'rgba(255,255,255,0.06)',
                color: active ? 'var(--color-gold)' : 'rgba(255,255,255,0.6)',
              }}>
                <span>{item.icon}</span> {item.label}
                {item.id === 'friction' && alerts>0 && <CountPill count={alerts}/>}
                {item.id === 'moderation' && openReports > 0 && <CountPill count={openReports} />}
              </button>
            )
          })}
        </nav>

        {/* View content */}
        <div className="admin-content">
          {isSuperAdmin && selectedView === 'dashboard' && (
            <button onClick={() => setActiveView('friction')}
              className="mb-5 flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/25 bg-amber-300/5 p-4 text-left text-white hover:bg-amber-300/10">
              <span>
                <strong className="block text-base">User Friction</strong>
                <span className="text-sm text-slate-300">Review failed actions and onboarding progress</span>
              </span>
              <span className="text-sm font-semibold text-amber-300">{alerts > 0 ? alerts + ' alerts · ' : ''}Open report →</span>
            </button>
          )}
          {view}
        </div>
      </div>

      {editProfileOpen && <EditProfileModal />}
    </div>
  )
}

function CountPill({ count }: { count: number }) {
  return (
    <span style={{
      minWidth: '18px', padding: '1px 6px', borderRadius: '9px', flexShrink: 0,
      backgroundColor: 'rgba(248,113,113,0.16)', color: '#f87171',
      fontSize: '10px', fontWeight: 800, textAlign: 'center', lineHeight: '16px',
    }}>{count}</span>
  )
}
