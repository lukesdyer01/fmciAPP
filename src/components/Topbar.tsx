import { useState, useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { prefetchNetworkFeed } from '../api-client/timeline'
import { useUIStore } from '../store/ui'
import { useOpenProfile } from './ProfileView'
import ProfileHoverCard from './ProfileHoverCard'
import { api } from '../api-client/server'
import { useConversations } from '../api-client/messages'
import { useNotifications } from '../api-client/notifications'
import { playNotificationSound } from '../lib/notificationSound'
import { useSearchResults } from '../lib/search'
import type { ActiveView } from '../App'
import fmciLogo from '../imports/fmci-copy1280x400_orig.png'
import { useColorScheme } from '../providers/ThemeProvider'

const DARK_MODE_LOGO = 'https://jbtlmdrmysrgvdpbveyu.supabase.co/storage/v1/object/public/avatars/cbd09a76-4b75-4945-b1f3-721610a22b72/org-1788280855118.png'

function SearchDropdown({ query, onNavigate, onOpenProfile, onClose }: {
  query: string
  onNavigate: (view: ActiveView) => void
  onOpenProfile: (id: string) => void
  onClose: () => void
}) {
  const results = useSearchResults(query)
  const totalMatches = results.total

  const sectionLabel: React.CSSProperties = {
    fontSize: '11px', fontWeight: 700, color: 'var(--color-text-3)', textTransform: 'uppercase',
    letterSpacing: '0.6px', padding: '10px 14px 6px',
  }
  const row: React.CSSProperties = {
    display: 'flex', alignItems: 'center', gap: '10px', width: '100%', padding: '8px 14px',
    border: 'none', background: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-sans)',
  }

  return (
    <>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 250 }} />
      <div style={{
        position: 'absolute', top: 'calc(100% + 6px)', left: 0, right: 0, zIndex: 260,
        backgroundColor: 'var(--color-card)', borderRadius: '12px', border: '1px solid var(--color-border)',
        boxShadow: '0 12px 40px rgba(0,0,0,0.2)', maxHeight: '70vh', overflowY: 'auto',
      }}>
        {!results.loading && !results.error && totalMatches === 0 && (
          <div style={{ padding: '20px 14px', textAlign: 'center', color: 'var(--color-text-3)', fontSize: '13px' }}>No results for "{query}"</div>
        )}
        {results.loading && <p role="status" style={{ padding: 16 }}>Searching…</p>}
        {results.error && <p role="alert" style={{ padding: 16 }}>Some search results could not load. <button onClick={results.retry}>Retry</button></p>}
        {results.members.length > 0 && (
          <div>
            <div style={sectionLabel}>People</div>
            {results.members.map(m => (
              <button key={m.id} onClick={() => { onOpenProfile(m.id); onClose() }} style={row}
                onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'var(--color-hover)' }}
                onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'transparent' }}
              >
                {m.avatarUrl ? <img src={m.avatarUrl} alt="" style={{ width: '28px', height: '28px', borderRadius: '7px', objectFit: 'cover', flexShrink: 0 }} /> : <div style={{ width: '28px', height: '28px', borderRadius: '7px', flexShrink: 0, backgroundColor: 'var(--color-navy)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 800, fontSize: '11px' }}>{(m.name || '?').slice(0, 2).toUpperCase()}</div>}
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--color-text-1)' }}>{m.name}</div>
                  <div style={{ fontSize: '11px', color: 'var(--color-text-3)' }}>{[m.title, m.church].filter(Boolean).join(' · ')}</div>
                </div>
              </button>
            ))}
          </div>
        )}
        {results.orgs.length > 0 && (
          <div>
            <div style={sectionLabel}>Ministries</div>
            {results.orgs.map(o => (
              <button key={o.id} onClick={() => { useUIStore.getState().viewOrg(o.id); onClose() }} style={row}
                onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'var(--color-hover)' }}
                onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'transparent' }}
              >
                {o.img ? <img src={o.img} alt="" style={{ width: '28px', height: '28px', borderRadius: '7px', objectFit: 'cover', flexShrink: 0 }} /> : <div style={{ width: '28px', height: '28px', borderRadius: '7px', flexShrink: 0, backgroundColor: 'var(--color-navy)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px' }}>🏛</div>}
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--color-text-1)' }}>{o.name}</div>
                  <div style={{ fontSize: '11px', color: 'var(--color-text-3)' }}>{[o.type, o.location].filter(Boolean).join(' · ')}</div>
                </div>
              </button>
            ))}
          </div>
        )}
        {results.groups.length > 0 && (
          <div>
            <div style={sectionLabel}>Groups</div>
            {results.groups.map(g => (
              <button key={g.id} onClick={() => { useUIStore.getState().viewGroup(g.id); onClose() }} style={row}
                onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'var(--color-hover)' }}
                onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'transparent' }}
              >
                {g.img ? <img src={g.img} alt="" style={{ width: '28px', height: '28px', borderRadius: '7px', objectFit: 'cover', flexShrink: 0 }} /> : <div style={{ width: '28px', height: '28px', borderRadius: '7px', flexShrink: 0, backgroundColor: 'var(--color-navy)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px' }}>👥</div>}
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--color-text-1)' }}>{g.name}</div>
                  <div style={{ fontSize: '11px', color: 'var(--color-text-3)' }}>{g.type}</div>
                </div>
              </button>
            ))}
          </div>
        )}
        {results.events.length > 0 && (
          <div>
            <div style={sectionLabel}>Events</div>
            {results.events.map(ev => (
              <button key={ev.id} onClick={() => { useUIStore.getState().viewEvent(ev.id); onClose() }} style={row}
                onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'var(--color-hover)' }}
                onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'transparent' }}
              >
                <div style={{ width: '28px', height: '28px', borderRadius: '7px', flexShrink: 0, backgroundColor: 'var(--color-navy)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px' }}>📅</div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--color-text-1)' }}>{ev.title}</div>
                  <div style={{ fontSize: '11px', color: 'var(--color-text-3)' }}>{[ev.startDate, ev.location].filter(Boolean).join(' · ')}</div>
                </div>
              </button>
            ))}
          </div>
        )}
        {results.resources.length > 0 && (
          <div>
            <div style={sectionLabel}>Resources</div>
            {results.resources.map(r => (
              <button key={r.id} onClick={() => { useUIStore.getState().viewResource(r.id); onClose() }} style={row}
                onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'var(--color-hover)' }}
                onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'transparent' }}
              >
                <div style={{ width: '28px', height: '28px', borderRadius: '7px', flexShrink: 0, backgroundColor: 'var(--color-navy)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px' }}>📚</div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--color-text-1)' }}>{r.title}</div>
                  <div style={{ fontSize: '11px', color: 'var(--color-text-3)' }}>{[r.type, r.author].filter(Boolean).join(' · ')}</div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  )
}

export default function Topbar() {
  const queryClient = useQueryClient()
  const { colorScheme } = useColorScheme()
  const mobileNavOpen = useUIStore(s => s.mobileNavOpen)
  const setMobileNavOpen = useUIStore(s => s.setMobileNavOpen)
  const setActiveView = useUIStore(s => s.setActiveView)
  const openProfile = useOpenProfile()
  const setSearchOpen = useUIStore(s => s.setSearchOpen)
  const {data: notifications}=useNotifications()
  const unreadActivity=(notifications??[]).filter(item=>!item.readAt).length
  const messagesOpen = useUIStore(s => s.messagesOpen)
  const setMessagesOpen = useUIStore(s => s.setMessagesOpen)
  const notifOpen = useUIStore(s => s.notifOpen)
  const setNotifOpen = useUIStore(s => s.setNotifOpen)
  const { data: conversations } = useConversations()
  const unreadTotal = (conversations ?? []).reduce((sum, c) => sum + c.unreadCount, 0)
  const unreadNotifications = unreadActivity + unreadTotal
  const audibleUnreadTotal = (conversations ?? []).filter(c => !c.muted).reduce((sum,c) => sum + c.unreadCount, 0)
  const prevUnreadTotal = useRef<number | null>(null)
  useEffect(() => {
    // Skip the first observation (page load) — only chime when unread count
    // actually rises from a known baseline, i.e. a genuinely new message.
    if (prevUnreadTotal.current !== null && audibleUnreadTotal > prevUnreadTotal.current) {
      playNotificationSound()
    }
    prevUnreadTotal.current = audibleUnreadTotal
  }, [audibleUnreadTotal])
  const [search, setSearch] = useState('')

  function navigateTo(view: ActiveView) {
    setActiveView(view)
  }
  function goToProfile(id: string) {
    openProfile(id)
  }

  return (
    <header className="app-topbar" style={{
      position: 'fixed', top: 0, left: 0, right: 0, zIndex: 200,
      // Grows into the status-bar area rather than hiding under it.
      height: 'calc(56px + var(--safe-top))',
      backgroundColor: 'var(--color-card)',
      display: 'flex', alignItems: 'center',
      padding: '0 16px', gap: '12px',
      // Must follow the `padding` shorthand — a later key wins in a style
      // object, so declaring this above it would be silently overridden.
      paddingTop: 'var(--safe-top)',
      boxShadow: '0 1px 6px rgba(0,0,0,0.16)',
    }}>
      {/* Brand */}
      <div className="topbar-brand" onClick={() => setActiveView('feed')} onPointerEnter={() => prefetchNetworkFeed(queryClient)} onPointerDown={() => prefetchNetworkFeed(queryClient)} style={{ cursor: 'pointer' }}>
        <span className="topbar-brand-mark" aria-hidden="true"><img src={colorScheme === 'dark' ? DARK_MODE_LOGO : fmciLogo} alt="" /></span>
        <div className="topbar-brand-title" style={{ fontWeight: 800, color: 'var(--color-text-1)', letterSpacing: '0.5px' }}>FMCI NETWORK</div>
      </div>

      <button className="mobile-search-toggle" onClick={() => setSearchOpen(true)} title="Search" aria-label="Search" style={{
        position: 'relative', width: '44px', height: '44px', borderRadius: '50%', border: 'none', cursor: 'pointer',
        backgroundColor: 'var(--color-surface)', color: 'var(--color-text-2)',
        alignItems: 'center', justifyContent: 'center', transition: 'background 0.15s', flexShrink: 0,
      }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="11" cy="11" r="8" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
      </button>

      {/* Right side — mobile menu and notifications, plus desktop search and profile controls. */}
      <div className="topbar-actions" style={{ display: 'flex', alignItems: 'center', gap: '12px', marginLeft: 'auto' }}>
        <button
          type="button"
          className="mobile-nav-toggle"
          aria-label="Open menu"
          aria-expanded={mobileNavOpen}
          aria-controls="mobile-navigation"
          onClick={() => setMobileNavOpen(true)}
          style={{
            width: '44px', height: '44px', flexShrink: 0, padding: 0,
            alignItems: 'center', justifyContent: 'center',
            border: 'none', borderRadius: '50%', background: mobileNavOpen ? '#0866ff' : 'var(--color-surface)',
            color: mobileNavOpen ? '#fff' : 'var(--color-text-1)', cursor: 'pointer',
          }}
        >
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
            {Array.from({ length: 9 }, (_, i) => <rect key={i} x={3 + (i % 3) * 7} y={3 + Math.floor(i / 3) * 7} width="5" height="5" rx="1" />)}
          </svg>
        </button>

        <button
          type="button"
          className="mobile-notifications-toggle"
          onClick={() => setNotifOpen(!notifOpen)}
          aria-label={unreadNotifications ? `Open notifications, ${unreadNotifications} unread` : "Open notifications"}
          aria-expanded={notifOpen}
          aria-controls="notifications-dropdown"
          style={{
            position: 'relative', width: '44px', height: '44px', borderRadius: '50%', border: 'none', cursor: 'pointer',
            backgroundColor: 'var(--color-surface)', color: 'var(--color-text-1)',
            alignItems: 'center', justifyContent: 'center', flexShrink: 0,
          }}
        >
          {unreadNotifications>0&&<span className="notification-count">{unreadNotifications>99?"99+":unreadNotifications}</span>}
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
            <path d="M10 21h4" />
          </svg>
        </button>

        <div className="topbar-search" style={{ position: 'relative', flex: '0 1 420px', minWidth: 0 }}>
          <span style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', fontSize: '14px', color: 'var(--color-text-3)' }}>🔍</span>
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search for people, ministries, groups and #hashtags"
            style={{
              width: '100%', padding: '9px 14px 9px 36px',
              background: 'var(--color-surface)',
              border: '1px solid var(--color-border)',
              borderRadius: '20px', fontSize: '13px',
              fontFamily: 'var(--font-sans)', color: 'var(--color-text-1)', outline: 'none',
              boxSizing: 'border-box',
            }}
            onFocus={e => { (e.target as HTMLInputElement).style.background = 'var(--color-hover)' }}
            onBlur={e => { (e.target as HTMLInputElement).style.background = 'var(--color-surface)' }}
          />
          {search.trim() !== '' && (
            <SearchDropdown
              query={search}
              onNavigate={navigateTo}
              onOpenProfile={goToProfile}
              onClose={() => setSearch('')}
            />
          )}
        </div>

        <button
          type="button"
          className="topbar-messages-toggle"
          aria-label={unreadTotal ? `Open messages, ${unreadTotal} unread` : 'Open messages'}
          aria-expanded={messagesOpen}
          title="Messages"
          onClick={() => { setNotifOpen(false); setMessagesOpen(!messagesOpen) }}
          style={{ position: 'relative', width: 44, height: 44, borderRadius: '50%', border: 'none', cursor: 'pointer', backgroundColor: 'var(--color-surface)', color: 'var(--color-text-1)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
        >
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill={messagesOpen ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          {unreadTotal > 0 && <span className="notification-count">{unreadTotal > 99 ? '99+' : unreadTotal}</span>}
        </button>

        {/* Avatar — hover to see profile preview, Edit Profile, Admin Panel, Sign Out. */}
        <div className="topbar-avatar"><ProfileHoverCard /></div>
      </div>
    </header>
  )
}
