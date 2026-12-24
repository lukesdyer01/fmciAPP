import {useReady} from '../lib/performance'
import { useState, useEffect } from 'react'
import { api } from '../api-client/server'
import { EventCard, type EventItem } from './EventCard'
import CreateEventModal from './CreateEventModal'
import CreateMeetingSeriesModal from './CreateMeetingSeriesModal'
import EventDetailView from './EventDetailView'
import MeetingSeriesView from './MeetingSeriesView'
import { useUIStore } from '../store/ui'
import { usePullToRefresh, RefreshIndicator } from '../hooks/usePullToRefresh'

const FILTERS = ['All', 'Conference', 'Prayer Call', 'Teaching', 'Leadership Meeting', 'Gathering', 'Book Study', 'Movement']

export default function EventsView() {
  const [filter, setFilter] = useState('All')
  const [events, setEvents] = useState<EventItem[]>([])
  const [loading, setLoading] = useState(true)
  useReady('events', !loading)
  const [showCreate, setShowCreate] = useState(false)
  const [showCreateSeries, setShowCreateSeries] = useState(false)
  const [editingEvent, setEditingEvent] = useState<EventItem | null>(null)
  const viewingEventId = useUIStore(s => s.viewingEventId)
  const closeEventView = useUIStore(s => s.closeEventView)
  const viewingSeriesId = useUIStore(s => s.viewingSeriesId)
  const viewMeetingSeries = useUIStore(s => s.viewMeetingSeries)
  const closeMeetingSeriesView = useUIStore(s => s.closeMeetingSeriesView)

  async function load() {
    try {
      const data = await api<EventItem[]>('/events')
      // Members-only ministry events only ever appear on the ministry's own
      // page, never here — same scoping rule as the main network feed.
      setEvents(data.filter(e => e.visibility !== 'private'))
    } catch {
      setEvents([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  const { refreshing, pulling, distance } = usePullToRefresh(load)

  const filtered = events.filter(e => filter === 'All' || e.type === filter)

  if (viewingSeriesId) {
    return <MeetingSeriesView seriesId={viewingSeriesId} onBack={closeMeetingSeriesView} />
  }

  if (viewingEventId) {
    return <EventDetailView eventId={viewingEventId} onBack={closeEventView} />
  }

  return (
    <div style={{ maxWidth: '960px', margin: '0 auto' }}>
      <RefreshIndicator refreshing={refreshing} pulling={pulling} distance={distance} />
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', marginBottom: '20px' }}>
        <div>
          <h1 style={{ margin: '0 0 4px', fontSize: '22px', fontWeight: 800, color: 'var(--color-navy-text)', fontFamily: 'var(--font-serif)' }}>Events</h1>
          <p style={{ margin: 0, fontSize: '14px', color: 'var(--color-text-2)' }}>Conferences, prayer calls, leadership meetings, and training sessions — including events from ministries across the network</p>
        </div>
        <div style={{ display: 'flex', gap: '10px' }}>
          <button onClick={() => setShowCreateSeries(true)} style={{
            padding: '10px 18px', borderRadius: '10px', border: '1px solid var(--color-border)',
            backgroundColor: 'var(--color-card)', color: 'var(--color-text-1)',
            fontSize: '14px', fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font-sans)',
          }}>🔁 New Recurring Meeting</button>
          <button onClick={() => setShowCreate(true)} style={{
            padding: '10px 20px', borderRadius: '10px', border: 'none',
            backgroundColor: 'var(--color-navy)', color: '#fff',
            fontSize: '14px', fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font-sans)',
          }}>+ Create Event</button>
        </div>
      </div>

      {showCreate && (
        <CreateEventModal onClose={() => setShowCreate(false)} onCreated={() => { setShowCreate(false); load() }} />
      )}
      {showCreateSeries && (
        <CreateMeetingSeriesModal onClose={() => setShowCreateSeries(false)} onCreated={id => { setShowCreateSeries(false); viewMeetingSeries(id) }} />
      )}
      {editingEvent && (
        <CreateEventModal
          event={editingEvent}
          orgId={editingEvent.orgId ?? undefined}
          orgName={editingEvent.orgName ?? undefined}
          onClose={() => setEditingEvent(null)}
          onCreated={() => { setEditingEvent(null); load() }}
        />
      )}

      <div style={{ display: 'flex', gap: '8px', marginBottom: '20px', flexWrap: 'wrap' }}>
        {FILTERS.map(f => (
          <button key={f} onClick={() => setFilter(f)} style={{
            padding: '7px 16px', borderRadius: '20px', cursor: 'pointer',
            fontFamily: 'var(--font-sans)', fontSize: '13px', fontWeight: 600,
            backgroundColor: filter === f ? 'var(--color-navy)' : 'var(--color-card)',
            color: filter === f ? '#fff' : 'var(--color-text-2)',
            border: filter === f ? 'none' : '1px solid var(--color-border)',
            transition: 'all 0.15s',
          }}>{f}</button>
        ))}
      </div>

      {loading && (
        <div style={{ padding: '48px', textAlign: 'center', color: 'var(--color-text-2)', fontSize: '14px' }}>Loading events…</div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {!loading && filtered.length === 0 && (
          <div style={{ textAlign: 'center', padding: '64px 24px', backgroundColor: 'var(--color-card)', borderRadius: '14px', border: '1px solid var(--color-border)' }}>
            <div style={{ fontSize: '40px', marginBottom: '14px' }}>📅</div>
            <div style={{ fontWeight: 700, fontSize: '16px', color: 'var(--color-text-1)', marginBottom: '8px' }}>
              {events.length === 0 ? 'No events yet' : 'No events match this filter'}
            </div>
            <div style={{ fontSize: '14px', color: 'var(--color-text-2)', lineHeight: 1.6 }}>
              {events.length === 0 ? 'Upcoming conferences, prayer calls, and leadership meetings will appear here.' : 'Try a different type filter.'}
            </div>
          </div>
        )}
        {!loading && filtered.map(event => (
          <EventCard key={event.id} event={event} onChanged={load} onEdit={setEditingEvent} />
        ))}
      </div>
    </div>
  )
}
