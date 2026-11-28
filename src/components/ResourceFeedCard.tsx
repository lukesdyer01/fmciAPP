import { useUIStore } from '../store/ui'
import type { Resource } from './ResourcesView'

export type FeedResource = Pick<Resource, 'id' | 'title' | 'type' | 'category' | 'img' | 'description' | 'submittedByName' | 'createdBy'>

export default function ResourceFeedCard({ resource }: { resource: FeedResource }) {
  const viewResource = useUIStore(s => s.viewResource)

  return (
    <article className="flex min-w-0 items-start gap-4 p-4" style={{
      backgroundColor: 'var(--color-card)', borderRadius: 'var(--feed-item-radius)',
      marginBottom: 'var(--feed-item-gap)', border: 'var(--feed-item-border)',
      borderBottom: 'var(--feed-item-divider)', boxShadow: 'var(--feed-item-shadow)',
    }}>
      {resource.img && <img className="h-24 w-16 shrink-0 rounded-md object-cover" src={resource.img} alt="" loading="lazy" />}
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <p className="mb-1 text-xs font-semibold text-[var(--color-text-2)]">
          {resource.createdBy ? (resource.submittedByName ? `${resource.submittedByName} shared a resource` : 'Member shared a resource') : 'Published by FMCI'}
        </p>
        <h3 className="font-bold text-[var(--color-text-1)]">{resource.title}</h3>
        <p className="mt-1 text-xs text-[var(--color-text-2)]">{[resource.type, resource.category].filter(Boolean).join(' · ')}</p>
        {resource.description && <p className="mt-2 line-clamp-3 text-sm text-[var(--color-text-1)]">{resource.description}</p>}
        <button type="button" onClick={() => viewResource(resource.id)} className="mt-3 text-sm font-semibold text-[var(--color-navy-text)] hover:underline">
          View resource<span className="sr-only">: {resource.title}</span>
        </button>
      </div>
    </article>
  )
}
