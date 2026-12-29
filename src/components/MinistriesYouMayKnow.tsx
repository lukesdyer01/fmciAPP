import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api-client/server'
import { useAuth } from '../providers/AuthProvider'
import { useUIStore } from '../store/ui'
import { typeLabel } from './OrgView'
import './MinistriesYouMayKnow.css'

interface MinistrySuggestion {
  id: string
  name: string
  type: string
  location?: string
  img?: string
  status?: string
  createdAt?: string
  members?: { userId: string }[]
}

export default function MinistriesYouMayKnow() {
  const { currentUser } = useAuth()
  const viewOrg = useUIStore(state => state.viewOrg)
  const setActiveView = useUIStore(state => state.setActiveView)
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set())
  const { data } = useQuery({
    queryKey: ['ministry-suggestions', currentUser?.id],
    queryFn: () => api<MinistrySuggestion[]>('/orgs/my'),
    enabled: Boolean(currentUser),
    staleTime: 30_000,
  })
  const ministries = (data ?? [])
    .filter(ministry => ministry.status === 'active' && !ministry.members?.some(member => member.userId === currentUser?.id))
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
    .filter(ministry => !dismissed.has(ministry.id))
    .slice(0, 8)

  if (!ministries.length) return null

  return (
    <section className="ministry-suggestions" aria-labelledby="ministry-suggestions-title">
      <header className="ministry-suggestions-header">
        <h2 id="ministry-suggestions-title">Ministries You May Know</h2>
        <button type="button" onClick={() => setActiveView('orgs')}>See all</button>
      </header>
      <ul className="ministry-suggestions-track" aria-label="Suggested ministries" tabIndex={0}>
        {ministries.map(ministry => (
          <li className="ministry-suggestion-card" key={ministry.id}>
            <div className="ministry-suggestion-image">
              <span aria-hidden="true">🏛</span>
              {ministry.img && <img src={ministry.img} alt="" loading="lazy" onError={event => { event.currentTarget.style.display = 'none' }} />}
            </div>
            <button type="button" className="ministry-suggestion-dismiss" aria-label={`Hide ${ministry.name} suggestion`}
              onClick={() => setDismissed(previous => new Set([...previous, ministry.id]))}>×</button>
            <div className="ministry-suggestion-details">
              <div className="ministry-suggestion-name" title={ministry.name}>{ministry.name}</div>
              <div className="ministry-suggestion-meta" title={[typeLabel(ministry.type), ministry.location].filter(Boolean).join(' · ')}>
                {[typeLabel(ministry.type), ministry.location].filter(Boolean).join(' · ')}
              </div>
              <button type="button" className="ministry-suggestion-view" onClick={() => viewOrg(ministry.id)}
                aria-label={`View ministry: ${ministry.name}`}>View Ministry</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
