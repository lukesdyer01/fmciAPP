import { page, signal } from './lib/friction'
import { lazy, Suspense } from 'react'
const EditProfileModal = lazy(() => import('./components/EditProfileModal'))
import { readMessageNotificationUrl, readGroupNotificationUrl } from './lib/messageNotification'
import { useEffect, useRef, useState, Component, type ReactNode } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from './api-client/queryClient'
import { AuthProvider } from './providers/AuthProvider'
import { OrgThemeProvider } from './providers/OrgThemeProvider'
import { useUIStore } from './store/ui'
import { useSupabaseRole } from './contexts/SupabaseRoleContext'
import { useAuth } from './providers/AuthProvider'
import { api } from './api-client/server'
import { clearImpersonationSession, useImpersonationSession } from './lib/impersonation'
import { useHeartbeat } from './api-client/presence'
import { trackSessionStart, trackPageView } from './lib/analytics'
import Topbar from './components/Topbar'
import ActiveUsersBar from './components/ActiveUsersBar'
import LeftSidebar from './components/LeftSidebar'
import Feed from './components/Feed'
import RightSidebar from './components/RightSidebar'
const AdminShell = lazy(() => import('./components/admin/AdminShell'))
import ProfileView from './components/ProfileView'
import MessagesPanel from './components/MessagesPanel'
import NotificationsPanel from './components/NotificationsPanel'
import MobileNavDrawer from './components/MobileNavDrawer'
import BottomTabBar from './components/BottomTabBar'
import MobileSearchOverlay from './components/MobileSearchOverlay'
import InstallPrompt from './components/InstallPrompt'
import PushPrompt from './components/PushPrompt'
import AuthGate from './components/AuthGate'

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null }
  static getDerivedStateFromError(error: Error) { return { error } }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: '40px', fontFamily: 'monospace', backgroundColor: '#0d1117', color: '#f87171', minHeight: '100vh' }}>
          <div style={{ fontSize: '16px', fontWeight: 700, marginBottom: '12px' }}>App Error</div>
          <div style={{ fontSize: '13px', color: '#fca5a5', whiteSpace: 'pre-wrap' }}>Something went wrong. Please try again.</div>
          <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.3)', marginTop: '12px', whiteSpace: 'pre-wrap' }}></div>
          <button onClick={() => this.setState({ error: null })} style={{ marginTop: '20px', padding: '8px 16px', backgroundColor: '#1f2937', border: '1px solid rgba(255,255,255,0.1)', color: '#e6edf3', borderRadius: '6px', cursor: 'pointer' }}>Retry</button>
        </div>
      )
    }
    return this.props.children
  }
}

export type ActiveView = 'settings' | 'feedback' | 'saved' | 'feed' | 'directory' | 'groups' | 'blog' | 'prayer' | 'testimonies' | 'events' | 'resources' | 'map' | 'orgs' | 'about' | 'privacy' | 'invite' | 'safety'

function AppShell() {
  const activeView = useUIStore(s => s.activeView)
  const setActiveView = useUIStore(s => s.setActiveView)
  const adminMode = useUIStore(s => s.adminMode)
  const setAdminMode = useUIStore(s => s.setAdminMode)
  const profileId = useUIStore(s => s.profileId)
  const closeProfile = useUIStore(s => s.closeProfile)
  const editProfileOpen = useUIStore(s => s.editProfileOpen)
  const messagesOpen = useUIStore(s => s.messagesOpen)
  const notifOpen = useUIStore(s => s.notifOpen)
  const mobileNavOpen = useUIStore(s => s.mobileNavOpen)
  const searchOpen = useUIStore(s => s.searchOpen)
  const updateUserProfile = useUIStore(s => s.updateUserProfile)
  const syncFromUrl = useUIStore(s => s.syncFromUrl)
  const viewingOrgId = useUIStore(s => s.viewingOrgId)
  const viewingBlogPostId = useUIStore(s => s.viewingBlogPostId)
  const viewingEventId = useUIStore(s => s.viewingEventId)
  const viewingGroupId = useUIStore(s => s.viewingGroupId)
  const viewingResourceId = useUIStore(s => s.viewingResourceId)
  const viewingSeriesId = useUIStore(s => s.viewingSeriesId)
  const scrollPositions = useUIStore(s => s.scrollPositions)
  const { role } = useSupabaseRole()
  const { currentUser } = useAuth()
  const impersonation = useImpersonationSession()

  // Scroll preservation: opening a detail view (profile, ministry, event,
  // article, series) saves the list's position; closing it restores the
  // reader exactly where they were instead of dumping them at the top.
  const detailOpen = !!(profileId || viewingGroupId || viewingResourceId || viewingOrgId || viewingBlogPostId || viewingEventId || viewingSeriesId)
  const prevDetailOpen = useRef(detailOpen)
  useEffect(() => {
    if (prevDetailOpen.current && !detailOpen) {
      const y = scrollPositions[activeView]
      if (y) window.scrollTo({ top: y })
    }
    prevDetailOpen.current = detailOpen
  }, [detailOpen, activeView, scrollPositions])

  useEffect(() => {
    if (!currentUser) return
    const openMessageFromUrl = () => {
      const group = readGroupNotificationUrl(window.location.href, window.location.href)
      if (group) {
        useUIStore.getState().openMessagesWith(`group:${group.id}`, group.messageId)
        const url = new URL(window.location.href); url.searchParams.delete('groupConversation'); url.searchParams.delete('message'); window.history.replaceState(null, '', url.pathname + url.search + url.hash); return
      }
      const target = readMessageNotificationUrl(window.location.href, window.location.href)
      if (!target || target.userId === currentUser.id) return
      useUIStore.getState().openMessagesWith(target.userId, target.messageId)
      const url = new URL(window.location.href)
      url.searchParams.delete('messageFrom')
      url.searchParams.delete('message')
      window.history.replaceState(null, '', url.pathname + url.search + url.hash)
    }
    openMessageFromUrl()
    window.addEventListener('popstate', openMessageFromUrl)
    return () => window.removeEventListener('popstate', openMessageFromUrl)
  }, [currentUser?.id])

  useEffect(() => {
    if (!currentUser) return
    const openActivity = () => {
      const url = new URL(window.location.href)
      const notification = url.searchParams.get('notification')
      if (!notification || !/^[a-f0-9-]{36}$/i.test(notification)) return
      useUIStore.getState().setNotifOpen(true)
    }
    openActivity()
    window.addEventListener('popstate', openActivity)
    return () => window.removeEventListener('popstate', openActivity)
  }, [currentUser?.id])

  useHeartbeat()

  useEffect(() => {
    window.addEventListener('popstate', syncFromUrl)
    return () => window.removeEventListener('popstate', syncFromUrl)
  }, [])

  useEffect(() => {
    // The signed-in user's Supabase Auth record is the single source of truth for
    // profile display — there is no shared/global profile to merge in.
    if (!currentUser) return
    updateUserProfile({
      analyticsOptOut: currentUser.analyticsOptOut ?? false,
      name: currentUser.displayName ?? '',
      bio: currentUser.bio ?? '',
      avatarUrl: currentUser.avatarUrl ?? '',
      title: currentUser.title ?? '',
      church: currentUser.church ?? '',
      location: currentUser.location ?? '',
      city: currentUser.city ?? '',
      state: currentUser.state ?? '',
      country: currentUser.country ?? '',
      website: currentUser.website ?? '',
      email: currentUser.email ?? '',
      phone: currentUser.phone ?? '',
      ministryRoles: currentUser.ministryRoles ?? [],
      additionalRoles: currentUser.additionalRoles ?? [],
      communicationPrefs: currentUser.communicationPrefs ?? [],
      memberSince: currentUser.memberSince ?? '',
      primaryMinistryId: currentUser.primaryMinistryId ?? '',
    })
  }, [currentUser])

  useEffect(() => {
    // Every member is inherently part of FMCI itself — idempotent on the
    // server, so calling it once per session load is enough.
    if (!currentUser) return
    api('/orgs/fmci-bootstrap', { method: 'POST' }).catch(() => {})
  }, [currentUser?.id])

  useEffect(() => {
    if (role === 'superadmin' && ['friction','performance'].includes(new URLSearchParams(window.location.search).get('admin') ?? '')) {
      setAdminMode(true)
    }
  }, [role, setAdminMode])

  useEffect(() => {
    const feature = new URLSearchParams(window.location.search).get('feature')
    const target: Record<string, ActiveView> = {
      ministries: 'orgs', events: 'events', groups: 'groups', prayer: 'prayer',
    }
    if (feature && target[feature]) {
      try { sessionStorage.setItem('fmci-welcome-feature', JSON.stringify({feature,at:Date.now()})) } catch {}
      signal('welcome', 'featureOpen')
      setActiveView(target[feature])
      const url = new URL(window.location.href)
      url.searchParams.delete('feature')
      window.history.replaceState(window.history.state, '', url)
    }
  }, [setActiveView])

  // If adminMode was somehow activated without a qualifying role, reset it
  useEffect(() => {
    if (adminMode && role === 'member') setAdminMode(false)
  }, [adminMode, role])

  // Usage analytics — deliberately excludes admin/superadmin activity so the
  // numbers reflect real audience behavior, not admin testing.
  useEffect(() => {
    if (role === 'member') trackSessionStart()
  }, [role])

  useEffect(() => {
    if (role === 'member') { page(activeView); trackPageView(activeView) }
  }, [activeView, role])

  if (adminMode && (role === 'superadmin' || role === 'admin')) return <AdminShell />

  return (
    <div className={role === 'superadmin' ? 'has-active-users-bar' : undefined} style={{ fontFamily: 'var(--font-sans)', backgroundColor: 'var(--color-surface)', minHeight: '100vh' }}>
      {impersonation && <ImpersonationBanner />}
      <Topbar />
      {role === 'superadmin' && <ActiveUsersBar />}
      <div className="app-grid">
        <LeftSidebar activeView={activeView} setActiveView={setActiveView} />
        <main className="app-main" style={{ padding: '20px 12px', minHeight: 'calc(100vh - 64px)' }}>
          {profileId !== null
            ? <ProfileView userId={profileId} onBack={closeProfile} />
            : <Feed activeView={activeView} />}
        </main>
        <RightSidebar />
      </div>
      {messagesOpen && <MessagesPanel />}
      {notifOpen && <NotificationsPanel />}
      {mobileNavOpen && <MobileNavDrawer />}
      {searchOpen && <MobileSearchOverlay onClose={() => useUIStore.getState().setSearchOpen(false)} />}
      {editProfileOpen && <EditProfileModal />}
      <BottomTabBar />
      <InstallPrompt />
      <PushPrompt />
    </div>
  )
}

function ImpersonationBanner() {
  const impersonation = useImpersonationSession()
  const setAdminMode = useUIStore(s => s.setAdminMode)
  const [ending, setEnding] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!impersonation) return
    const remaining = Date.parse(impersonation.expiresAt) - Date.now()
    const timer = window.setTimeout(() => {
      queryClient.clear()
      clearImpersonationSession()
      setAdminMode(true)
    }, Math.max(0, remaining))
    return () => window.clearTimeout(timer)
  }, [impersonation, setAdminMode])
  if (!impersonation) return null

  async function endSession() {
    setEnding(true)
    setError('')
    try {
      await api('/admin/impersonation/end', { method: 'POST' })
      queryClient.clear()
      clearImpersonationSession()
      setAdminMode(true)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to end impersonation.')
    } finally {
      setEnding(false)
    }
  }

  const targetName = impersonation.targetUser.user_metadata?.full_name ?? impersonation.targetUser.user_metadata?.name ?? impersonation.targetUser.email ?? 'ministry admin'
  return (
    <div role="status" style={{ position: 'relative', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: '8px 14px', padding: '9px 16px', background: '#7f1d1d', color: '#fff', fontSize: '12px', fontWeight: 650 }}>
      <span>Acting as {targetName} · {impersonation.organizationName} ({impersonation.organizationRole})</span>
      <button type="button" onClick={endSession} disabled={ending} style={{ border: '1px solid rgba(255,255,255,.65)', borderRadius: '7px', padding: '5px 10px', color: '#fff', background: 'rgba(0,0,0,.12)', font: 'inherit', cursor: ending ? 'default' : 'pointer' }}>{ending ? 'Ending…' : 'Stop impersonating'}</button>
      {error && <span role="alert">{error}</span>}
    </div>
  )
}

export default function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AuthGate>
          <AuthProvider>
            <OrgThemeProvider orgId="org_fmci">
              <ErrorBoundary>
                <Suspense fallback={<div role="status">Loading…</div>}><AppShell /></Suspense>
              </ErrorBoundary>
            </OrgThemeProvider>
          </AuthProvider>
        </AuthGate>
      </QueryClientProvider>
    </ErrorBoundary>
  )
}
