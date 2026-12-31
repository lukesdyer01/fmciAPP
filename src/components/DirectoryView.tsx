import {useReady} from '../lib/performance'
import { signal } from '../lib/friction'
import { useQuery } from '@tanstack/react-query'
import ActiveMembersCarousel from './ActiveMembersCarousel'
import { MINISTRY_ROLES as FIVE_FOLD_ROLES, ADDITIONAL_ROLES } from '../core/types/ministryRoles'
import { useState, useEffect } from 'react'
import Badge, { type BadgeVariant } from './Badge'
import VerifiedBadge from './VerifiedBadge'
import { api } from '../api-client/server'
import { useActiveMembers } from '../api-client/presence'
import { useAuth } from '../providers/AuthProvider'
import { useOpenProfile } from './ProfileView'
import { usePullToRefresh, RefreshIndicator } from '../hooks/usePullToRefresh'

interface Member {
  id: string
  name: string
  title: string
  church: string
  location: string
  avatarUrl: string
  badges: BadgeVariant[]
  callings: string[]
  ministryRoles: string[]
  additionalRoles: string[]
  fmciLeadershipRole: string
}

const FMCI_LEADERSHIP_ROLES = ['Apostolic Leadership Team', 'Apostolic Council', 'Apostolic Team Leader']
const REGIONS = ['All Regions', 'North America', 'West Africa', 'East Africa', 'Europe', 'Asia', 'Latin America', 'Caribbean']

export default function DirectoryView() {
  const openProfile = useOpenProfile()
  const { currentUser } = useAuth()
  const { data: activeMembers, isError: presenceError, refetch: refreshActiveMembers } = useActiveMembers()
  const onlineIds = new Set(presenceError ? [] : (activeMembers ?? []).filter(member => Date.parse(member.lastActiveAt) > Date.now() - 5 * 60_000).map(member => member.id))
  if (currentUser) onlineIds.add(currentUser.id)
  const [leadershipFilter, setLeadershipFilter] = useState('All FMCI Leadership Roles')
  const [fiveFoldFilter, setFiveFoldFilter] = useState('All 5-Fold Roles')
  const [additionalFilter, setAdditionalFilter] = useState('All Additional Roles')
  const [region, setRegion] = useState('All Regions')
  const [search, setSearch] = useState('')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [view, setView] = useState<'grid' | 'list'>('list')
  const [isMobile, setIsMobile] = useState(() => window.matchMedia('(max-width: 768px)').matches)
  const effectiveView = isMobile ? 'list' : view

  useEffect(() => {
    const media = window.matchMedia('(max-width: 768px)')
    const update = () => setIsMobile(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  const directory = useQuery({
    queryKey: ['directory', currentUser?.id, 'withTotal'],
    queryFn: ({ signal }) => api<{ members: Member[]; activeTotal?: number } | Member[]>('/members?includeTotal=1', { signal }),
    enabled: !!currentUser,
    staleTime: 120_000,
  })
  const members: Member[] = Array.isArray(directory.data)
    ? directory.data as Member[]
    : directory.data?.members ?? []
  const activeTotal = !Array.isArray(directory.data) && typeof directory.data?.activeTotal === 'number'
    ? directory.data.activeTotal
    : members.length
  const loading = directory.isPending
  useReady('directory', directory.isSuccess)
  const loadMembers = () => directory.refetch()

  const { refreshing, pulling, distance } = usePullToRefresh(async () => { await Promise.all([loadMembers(), refreshActiveMembers()]) })

  const filtered = members.filter(m =>
    (search === '' ||
      m.name.toLowerCase().includes(search.toLowerCase()) ||
      m.church.toLowerCase().includes(search.toLowerCase()) ||
      m.callings.some(c => c.toLowerCase().includes(search.toLowerCase()))) &&
    (leadershipFilter === 'All FMCI Leadership Roles' || m.fmciLeadershipRole === leadershipFilter) &&
    (fiveFoldFilter === 'All 5-Fold Roles' || m.ministryRoles.includes(fiveFoldFilter)) &&
    (additionalFilter === 'All Additional Roles' || m.additionalRoles.includes(additionalFilter))
  )

  const activeFilterCount = [
    search !== '',
    region !== 'All Regions',
    leadershipFilter !== 'All FMCI Leadership Roles',
    fiveFoldFilter !== 'All 5-Fold Roles',
    additionalFilter !== 'All Additional Roles',
  ].filter(Boolean).length

  useEffect(()=>{
    if(!search.trim() || loading || directory.isError)return
    const timer=setTimeout(()=>signal('directory','search',filtered.length?'ok':'empty'),600)
    return ()=>clearTimeout(timer)
  },[search,filtered.length,loading,directory.isError])

  function clearFilters() {
    setSearch('')
    setRegion('All Regions')
    setLeadershipFilter('All FMCI Leadership Roles')
    setFiveFoldFilter('All 5-Fold Roles')
    setAdditionalFilter('All Additional Roles')
  }

  return (
    <div style={{ maxWidth: '960px', margin: '0 auto' }}>
      <>{directory.isError && <p role="alert">Unable to refresh members. <button onClick={() => directory.refetch()}>Retry</button></p>}</><RefreshIndicator refreshing={refreshing} pulling={pulling} distance={distance} />
      {/* Header */}
      <div style={{
        backgroundColor: 'var(--color-card)', borderRadius: '12px',
        border: '1px solid var(--color-border)', padding: '16px 18px', marginBottom: '12px',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '10px' }}>
          <div>
            <h1 style={{ margin: '0 0 2px', fontSize: '20px', fontWeight: 800, color: 'var(--color-navy-text)', fontFamily: 'var(--font-serif)' }}>Member Directory{directory.data && <span style={{ marginLeft: '8px', fontSize: '16px', fontWeight: 600, color: 'var(--color-text-2)' }}>({activeTotal.toLocaleString()} active)</span>}</h1>
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--color-text-2)' }}>Verified FMCI members, leaders, and ministry partners worldwide</p>
          </div>
          {!isMobile && <div style={{ display: 'flex', gap: '6px' }}>
            {(['grid', 'list'] as const).map(v => (
              <button key={v} onClick={() => setView(v)} style={{
                padding: '6px 12px', borderRadius: '8px', border: '1px solid var(--color-border)',
                cursor: 'pointer', fontFamily: 'var(--font-sans)', fontSize: '12px', fontWeight: 600,
                backgroundColor: view === v ? 'var(--color-navy)' : 'transparent',
                color: view === v ? '#fff' : 'var(--color-text-2)',
                transition: 'all 0.15s',
              }}>{v === 'grid' ? '⊞ Grid' : '≡ List'}</button>
            ))}
          </div>}
        </div>

        {/* Search & Filters toggle (collapsed by default) */}
        <button onClick={() => setFiltersOpen(o => !o)} style={{
          width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '9px 14px', borderRadius: '10px', border: '1.5px solid var(--color-border)',
          backgroundColor: 'var(--color-surface)', cursor: 'pointer', fontFamily: 'var(--font-sans)',
          fontSize: '13px', fontWeight: 600, color: 'var(--color-text-1)',
        }}>
          <span>🔍 Search &amp; Filters{filtersOpen ? ' ▴' : ' ▾'}</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {activeFilterCount > 0 && (
              <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '10px', backgroundColor: 'var(--color-gold-bg)', color: 'var(--color-gold)' }}>
                {activeFilterCount} active
              </span>
            )}
            {activeFilterCount > 0 && (
              <span onClick={e => { e.stopPropagation(); clearFilters() }} style={{ fontSize: '12px', color: 'var(--color-text-2)', textDecoration: 'underline', cursor: 'pointer' }}>Clear</span>
            )}
          </span>
        </button>

        {filtersOpen && (
          <>
            {/* Search */}
            <div style={{ position: 'relative', marginTop: '10px' }}>
              <span style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', fontSize: '15px', color: 'var(--color-text-3)' }}>🔍</span>
              <input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search by name, church, calling, or location…"
                style={{
                  width: '100%', padding: '11px 16px 11px 42px', borderRadius: '10px',
                  border: '1.5px solid var(--color-border)', fontSize: '14px',
                  fontFamily: 'var(--font-sans)', outline: 'none', boxSizing: 'border-box',
                  color: 'var(--color-text-1)', backgroundColor: 'var(--color-surface)',
                }}
                onFocus={e => { (e.target as HTMLInputElement).style.borderColor = 'var(--color-gold)' }}
                onBlur={e => { (e.target as HTMLInputElement).style.borderColor = 'var(--color-border)' }}
              />
            </div>

            {/* Filters */}
            <div className="directory-filters" style={{ marginTop: '8px' }}>
              <select className="directory-select" value={region} onChange={e => setRegion(e.target.value)}>
                {REGIONS.map(r => <option key={r}>{r}</option>)}
              </select>
              <select className="directory-select" value={leadershipFilter} onChange={e => setLeadershipFilter(e.target.value)}>
                <option>All FMCI Leadership Roles</option>
                {FMCI_LEADERSHIP_ROLES.map(r => <option key={r}>{r}</option>)}
              </select>
              <select className="directory-select" value={fiveFoldFilter} onChange={e => setFiveFoldFilter(e.target.value)}>
                <option>All 5-Fold Roles</option>
                {FIVE_FOLD_ROLES.map(r => <option key={r}>{r}</option>)}
              </select>
              <select className="directory-select" value={additionalFilter} onChange={e => setAdditionalFilter(e.target.value)}>
                <option>All Additional Roles</option>
                {ADDITIONAL_ROLES.map(r => <option key={r}>{r}</option>)}
              </select>
            </div>
          </>
        )}
      </div>

      <ActiveMembersCarousel />

      {/* Results count */}
      <div style={{ fontSize: '13px', color: 'var(--color-text-2)', marginBottom: '12px', paddingLeft: '4px' }}>
        {directory.isError ? 'Could not refresh the directory.' : !loading && (
          <>Showing <strong>{filtered.length}</strong> {filtered.length === 1 ? 'profile' : 'profiles'} · Excludes your own profile and unfinished signups</>
        )}
      </div>

      {loading && (
        <div style={{ padding: '60px 24px', textAlign: 'center', color: 'var(--color-text-2)', fontSize: '14px' }}>
          Loading members…
        </div>
      )}
      {!loading && filtered.length === 0 && (
        <div style={{
          backgroundColor: 'var(--color-card)', borderRadius: '12px',
          border: '1px solid var(--color-border)', padding: '60px 24px', textAlign: 'center',
        }}>
          <div style={{ fontSize: '36px', marginBottom: '14px' }}>👤</div>
          <div style={{ fontWeight: 700, fontSize: '16px', color: 'var(--color-text-1)', marginBottom: '6px' }}>
            {search ? 'No members match your search' : 'No members yet'}
          </div>
          <div style={{ fontSize: '14px', color: 'var(--color-text-2)', lineHeight: 1.6 }}>
            {search ? 'Try a different name, church, or calling.' : 'Verified members will appear here once they join the network.'}
          </div>
        </div>
      )}

      {/* Grid */}
      {filtered.length > 0 && (
        <div style={{
          display: 'grid',
          gridTemplateColumns: effectiveView === 'grid' ? 'repeat(auto-fill, minmax(240px, 1fr))' : '1fr',
          gap: '12px',
        }}>
          {filtered.map(member => (
            effectiveView === 'grid'
              ? <MemberCard key={member.id} member={member} online={onlineIds.has(member.id)} onOpen={openProfile} />
              : <MemberRow key={member.id} member={member} online={onlineIds.has(member.id)} onOpen={openProfile} />
          ))}
        </div>
      )}
    </div>
  )
}

function MemberCard({ member, online, onOpen }: { member: Member; online: boolean; onOpen: (id: string) => void }) {
  return (
    <div onClick={() => onOpen(member.id)} style={{
      backgroundColor: 'var(--color-card)', borderRadius: '12px',
      border: '1px solid var(--color-border)', overflow: 'hidden',
      cursor: 'pointer', transition: 'transform 0.15s, box-shadow 0.15s',
    }}
      onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.transform = 'translateY(-2px)'; (e.currentTarget as HTMLDivElement).style.boxShadow = '0 8px 24px rgba(0,0,0,0.1)' }}
      onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.transform = 'translateY(0)'; (e.currentTarget as HTMLDivElement).style.boxShadow = 'none' }}
    >
      <div style={{ height: '48px', background: 'linear-gradient(135deg, var(--color-navy) 0%, var(--color-navy-light) 100%)' }} />
      <div style={{ padding: '0 16px 16px', marginTop: '-24px' }}>
        {member.avatarUrl
          ? <img src={member.avatarUrl} alt={member.name} style={{ width: '48px', height: '48px', borderRadius: '12px', objectFit: 'cover', border: '3px solid #fff', display: 'block', marginBottom: '10px', boxShadow: '0 2px 8px rgba(0,0,0,0.15)' }} />
          : <div style={{ width: '48px', height: '48px', borderRadius: '12px', border: '3px solid #fff', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '10px', backgroundColor: 'var(--color-navy)', color: '#fff', fontWeight: 800, fontSize: '16px', boxShadow: '0 2px 8px rgba(0,0,0,0.15)' }}>{(member.name || '?').slice(0, 2).toUpperCase()}</div>
        }
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 800, fontSize: '14px', color: 'var(--color-text-1)', marginBottom: '2px' }}>
          {member.name}
          {member.badges.includes('verified') && <VerifiedBadge size={13} />}
        </div>
        {online && <OnlineBadge />}
        <div style={{ fontSize: '12px', color: 'var(--color-text-2)', marginBottom: '2px' }}>{member.title}</div>
        <div style={{ fontSize: '11px', color: 'var(--color-text-3)', marginBottom: '8px' }}>{member.church} · {member.location}</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '3px', marginBottom: '10px' }}>
          {member.badges.filter(b => b !== 'verified').map((b, j) => <Badge key={j} variant={b} size="sm" />)}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: '12px' }}>
          {member.fmciLeadershipRole && (
            <span style={{ fontSize: '11px', padding: '2px 8px', borderRadius: '10px', backgroundColor: 'var(--color-navy)', color: '#fff', fontWeight: 700 }}>👑 {member.fmciLeadershipRole}</span>
          )}
          {member.ministryRoles.map(r => (
            <span key={r} style={{ fontSize: '11px', padding: '2px 8px', borderRadius: '10px', backgroundColor: 'var(--color-gold-bg)', color: 'var(--color-gold)', fontWeight: 700 }}>{r}</span>
          ))}
          {member.additionalRoles.map(r => (
            <span key={r} style={{ fontSize: '11px', padding: '2px 8px', borderRadius: '10px', backgroundColor: 'var(--color-blue-bg)', color: 'var(--color-blue-text)', fontWeight: 700 }}>{r}</span>
          ))}
          {member.callings.map((c, j) => (
            <span key={j} style={{ fontSize: '11px', padding: '2px 8px', borderRadius: '10px', backgroundColor: 'var(--color-surface)', color: 'var(--color-text-2)', fontWeight: 500 }}>{c}</span>
          ))}
        </div>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button onClick={e => { e.stopPropagation(); onOpen(member.id) }} style={{
            width: '100%', padding: '7px', borderRadius: '8px', border: 'none',
            backgroundColor: 'var(--color-navy)', color: '#fff',
            fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font-sans)',
          }}>View</button>
        </div>
      </div>
    </div>
  )
}

function MemberRow({ member, online, onOpen }: { member: Member; online: boolean; onOpen: (id: string) => void }) {
  return (
    <div onClick={() => onOpen(member.id)} style={{
      backgroundColor: 'var(--color-card)', borderRadius: '10px',
      border: '1px solid var(--color-border)', padding: '10px 12px',
      display: 'flex', alignItems: 'center', gap: '10px', width: '100%', maxWidth: '100%', minWidth: 0,
      cursor: 'pointer', transition: 'background 0.15s',
    }}
      onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'var(--color-hover)' }}
      onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'var(--color-card)' }}
    >
      {member.avatarUrl
        ? <img src={member.avatarUrl} alt={member.name} style={{ width: '44px', height: '44px', borderRadius: '10px', objectFit: 'cover', flexShrink: 0 }} />
        : <div style={{ width: '44px', height: '44px', borderRadius: '10px', flexShrink: 0, backgroundColor: 'var(--color-navy)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 800, fontSize: '15px' }}>{(member.name || '?').slice(0, 2).toUpperCase()}</div>
      }
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 800, fontSize: '14px', color: 'var(--color-text-1)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {member.name}
          {member.badges.includes('verified') && <VerifiedBadge size={12} />}
        </div>
        {online && <OnlineBadge />}
        {member.title && (
          <div style={{ fontSize: '12px', color: 'var(--color-text-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{member.title}</div>
        )}
        {member.church && (
          <div style={{ fontSize: '11px', color: 'var(--color-text-3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{member.church}{member.location ? ` · ${member.location}` : ''}</div>
        )}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flexShrink: 0, minWidth: 0, maxWidth: '100%' }}>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button onClick={e => { e.stopPropagation(); onOpen(member.id) }} title="View User" style={{
          minHeight: '40px', padding: '0 clamp(6px, 2vw, 12px)', borderRadius: '8px', border: 'none',
          backgroundColor: 'var(--color-navy)', color: '#fff', fontSize: 'clamp(10px, 3vw, 12px)', fontWeight: 700,
          maxWidth: '100%',
          whiteSpace: 'nowrap', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontFamily: 'var(--font-sans)',
          }}>View User</button>
        </div>
      </div>
    </div>
  )
}

function OnlineBadge() {
  return (
    <span title="Active within the last 5 minutes. Updates every 30 seconds." style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '11px', fontWeight: 600, color: 'var(--color-text-2)', margin: '2px 0' }}>
      <span aria-hidden="true" style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#22c55e', flexShrink: 0 }} />
      Online
    </span>
  )
}
