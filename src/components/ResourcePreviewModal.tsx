import { useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api-client/server'
import { openExternal } from '../lib/openExternal'
import SaveItemButton from './SaveItemButton'
import ResourceReviewsSection from './ResourceReviewsSection'
import type { Resource } from './ResourcesView'

export default function ResourcePreviewModal({ resourceId, onClose }: { resourceId: string; onClose: () => void }) {
  const closeButton = useRef<HTMLButtonElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const queryClient = useQueryClient()
  const queryKey = ['resource-preview', resourceId]
  const resourceQuery = useQuery({
    queryKey,
    queryFn: async () => {
      const resources = await api<Resource[]>('/resources')
      const resource = resources.find(item => item.id === resourceId)
      if (!resource) throw new Error('This resource is no longer available.')
      return resource
    },
    staleTime: 30_000,
  })

  useEffect(() => {
    closeButton.current?.focus()
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  const resource = resourceQuery.data
  return (
    <div className="sheet-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose() }} style={{ position: 'fixed', inset: 0, zIndex: 700, backgroundColor: 'rgba(8, 15, 28, 0.66)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', backdropFilter: 'blur(5px)' }}>
      <section role="dialog" aria-modal="true" aria-labelledby="resource-preview-title" className="sheet-card" style={{ backgroundColor: 'var(--color-card)', borderRadius: '16px', border: '1px solid var(--color-border)', width: '100%', maxWidth: '640px', maxHeight: 'min(90dvh, 900px)', overflowY: 'auto', boxShadow: '0 24px 64px rgba(0,0,0,0.3)' }}>
        <div style={{ position: 'sticky', top: 0, zIndex: 1, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', padding: '14px 18px', backgroundColor: 'var(--color-card)', borderBottom: '1px solid var(--color-border)' }}>
          <span style={{ color: 'var(--color-text-2)', fontSize: '13px', fontWeight: 700 }}>Resource details</span>
          <button ref={closeButton} type="button" onClick={onClose} aria-label="Close resource details" style={{ width: '36px', height: '36px', borderRadius: '9px', border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text-1)', fontSize: '19px', cursor: 'pointer' }}>×</button>
        </div>

        {resourceQuery.isPending && <p role="status" style={{ padding: '36px 20px', color: 'var(--color-text-2)', textAlign: 'center' }}>Loading resource details…</p>}
        {resourceQuery.isError && <div role="alert" style={{ padding: '24px', color: 'var(--color-red-text)' }}>{resourceQuery.error.message}</div>}
        {resource && (
          <div style={{ padding: '20px' }}>
            {resource.img && <img src={resource.img} alt={`${resource.title} cover`} style={{ display: 'block', width: '100%', maxHeight: '280px', objectFit: 'contain', borderRadius: '10px', background: 'var(--color-surface)', marginBottom: '18px' }} />}
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
              {[resource.type, resource.category].filter(Boolean).map((label, index) => <span key={`${label}-${index}`} style={{ padding: '4px 10px', borderRadius: '999px', background: 'var(--color-surface)', color: 'var(--color-text-2)', fontSize: '12px', fontWeight: 700 }}>{label}</span>)}
            </div>
            <h2 id="resource-preview-title" style={{ margin: '0 0 4px', color: 'var(--color-text-1)', fontSize: '22px', lineHeight: 1.3 }}>{resource.title}</h2>
            {resource.author && <p style={{ margin: '0 0 10px', color: 'var(--color-text-2)', fontSize: '14px' }}>by {resource.author}</p>}
            <p style={{ margin: '0 0 10px', color: 'var(--color-text-3)', fontSize: '12px' }}>{resource.createdBy ? (resource.submittedByName ? `Shared by ${resource.submittedByName}` : 'Shared by an FMCI member') : 'Published by FMCI'}</p>
            {resource.reviews > 0 && <p aria-label={`Rating ${resource.rating} out of 5 from ${resource.reviews} reviews`} style={{ margin: '0 0 12px', color: '#d99821', fontSize: '15px' }}>{'★'.repeat(Math.max(0, Math.min(5, Math.round(resource.rating))))}<span style={{ marginLeft: '7px', color: 'var(--color-text-2)', fontSize: '12px' }}>{resource.rating} · {resource.reviews} {resource.reviews === 1 ? 'review' : 'reviews'}</span></p>}
            {resource.description && <p style={{ margin: '12px 0 16px', color: 'var(--color-text-1)', fontSize: '14px', lineHeight: 1.7, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{resource.description}</p>}
            {!!resource.tags?.length && <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '16px' }}>{resource.tags.map((tag, index) => <span key={`${tag}-${index}`} style={{ padding: '4px 9px', border: '1px solid var(--color-border)', borderRadius: '999px', color: 'var(--color-text-2)', fontSize: '12px' }}>{tag}</span>)}</div>}
            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px', paddingBottom: '16px', borderBottom: '1px solid var(--color-border)' }}>
              {resource.url && <button type="button" onClick={() => openExternal(resource.url!)} style={{ padding: '10px 15px', border: 0, borderRadius: '9px', background: 'var(--color-navy)', color: '#fff', fontSize: '13px', fontWeight: 750, cursor: 'pointer' }}>Open external link ↗</button>}
              <SaveItemButton kind="resource" id={resource.id} />
            </div>
            <ResourceReviewsSection resource={resource} onChanged={updated => queryClient.setQueryData(queryKey, updated)} />
          </div>
        )}
      </section>
    </div>
  )
}
