import { useNetworkSettings } from '../api-client/features'
// Mobile menu panel with destination links and account actions.

import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { prefetchNetworkFeed } from '../api-client/timeline'
import { NAV } from './LeftSidebar'
import { useUIStore } from '../store/ui'

const DESCRIPTIONS: Record<string, string> = {
  feed: 'See updates from people and ministries in your network.',
  directory: 'Find and connect with members of FMCI.',
  orgs: 'Explore churches, ministries, and organizations.',
  groups: 'Connect with people around shared interests.',
  blog: 'Read articles and ministry updates.',
  prayer: 'Share prayer needs and support one another.',
  testimonies: 'Read and share stories of faith.',
  events: 'Discover upcoming gatherings and ministry events.',
  resources: 'Browse ministry resources and learning materials.',
  invite: 'Invite someone to join the network.',
  feedback: 'Report a problem or suggest an improvement.',
  saved: 'Return to your saved posts and resources.',
  safety: 'Send beta feedback, set notification preferences, or get help.',
  map: 'Explore ministries and members around the world.',
  about: 'Learn about FMCI Network.',
  privacy: 'Review how your information is handled.',
}

export default function MobileNavDrawer() {
  const queryClient = useQueryClient()
  const { data: settings } = useNetworkSettings()
  const activeView = useUIStore(s => s.activeView)
  const setActiveView = useUIStore(s => s.setActiveView)
  const setMobileNavOpen = useUIStore(s => s.setMobileNavOpen)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    requestAnimationFrame(() => setVisible(true))
  }, [])

  function close() {
    setVisible(false)
    setTimeout(() => setMobileNavOpen(false), 180)
  }

  function selectView(id: typeof activeView) {
    setVisible(false)
    setTimeout(() => setActiveView(id), 180)
  }

  const destinations = useMemo(() => [
    ...NAV.filter(item => item.id !== 'saved' || settings?.savedPostsEnabled === 1).map(item => ({ ...item, description: DESCRIPTIONS[item.id] ?? '' })),
    { id: 'map' as const, icon: '🗺', label: 'Global Map', description: DESCRIPTIONS.map },
    { id: 'about' as const, icon: 'ℹ️', label: 'About FMCI', description: DESCRIPTIONS.about },
    { id: 'privacy' as const, icon: '🔒', label: 'Privacy Policy', description: DESCRIPTIONS.privacy },
  ], [settings?.savedPostsEnabled])

  return (
    <div
      onClick={e => { if (e.target === e.currentTarget) close() }}
      style={{
        position: 'fixed', inset: 'calc(56px + var(--safe-top) + var(--active-users-bar-height, 0px)) 0 0', zIndex: 300,
        backgroundColor: 'rgba(0,0,0,0.28)',
        opacity: visible ? 1 : 0, transition: 'opacity 0.18s',
      }}
    >
      <section id="mobile-navigation" aria-label="Main menu" style={{
        position: 'absolute', top: '4px', left: '4px', right: '4px', bottom: '4px',
        maxWidth: '980px', margin: '0 auto',
        backgroundColor: 'var(--color-card)', border: '1px solid var(--color-border)',
        borderRadius: '20px', boxShadow: '0 12px 38px rgba(0,0,0,0.35)',
        display: 'flex', flexDirection: 'column', overflow: 'hidden',
        transform: visible ? 'translateY(0)' : 'translateY(-8px)',
        transition: 'transform 0.18s ease, opacity 0.18s ease',
      }}>
        <div style={{ padding: '16px 18px 12px', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: '14px' }}>
            <h2 style={{ margin: 0, flex: 1, color: 'var(--color-text-1)', fontSize: '26px', lineHeight: 1.2, fontWeight: 800 }}>Menu</h2>
            <button aria-label="Close menu" onClick={close} style={{
              width: '38px', height: '38px', border: 0, borderRadius: '50%',
              backgroundColor: 'var(--color-surface)', color: 'var(--color-text-2)',
              fontSize: '21px', lineHeight: 1, cursor: 'pointer',
            }}>✕</button>
          </div>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '4px 18px 18px' }}>
          <h3 style={{ margin: '8px 0 10px', color: 'var(--color-text-1)', fontSize: '18px', fontWeight: 800 }}>Social</h3>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '4px' }}>
            {destinations.map(item => {
              const active = activeView === item.id
              return (
                <button key={item.id} onClick={() => selectView(item.id)} onPointerEnter={() => { if (item.id === 'feed') prefetchNetworkFeed(queryClient) }} onPointerDown={() => { if (item.id === 'feed') prefetchNetworkFeed(queryClient) }} onFocus={() => { if (item.id === 'feed') prefetchNetworkFeed(queryClient) }} style={{
                  display: 'flex', alignItems: 'center', gap: '14px', width: '100%',
                  padding: '10px 8px', border: 0, borderRadius: '12px', cursor: 'pointer',
                  textAlign: 'left', fontFamily: 'var(--font-sans)',
                  backgroundColor: active ? 'var(--color-hover)' : 'transparent',
                  color: 'var(--color-text-1)',
                }}>
                  <span style={{
                    width: '46px', height: '46px', flex: '0 0 46px', borderRadius: '12px',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    backgroundColor: 'var(--color-surface)', fontSize: '23px',
                  }}>{item.icon}</span>
                  <span style={{ minWidth: 0, display: 'block' }}>
                    <span style={{ display: 'block', fontSize: '16px', lineHeight: 1.3, fontWeight: 750 }}>{item.label}</span>
                    <span style={{ display: 'block', marginTop: '2px', color: 'var(--color-text-2)', fontSize: '13px', lineHeight: 1.35 }}>{item.description}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      </section>
    </div>
  )
}
