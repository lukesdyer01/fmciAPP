import type { Resource } from './ResourcesView'
import { extractYouTubeId } from '../lib/youtube'

export type FeedResource = Pick<Resource, 'id' | 'title' | 'type' | 'category' | 'img' | 'url' | 'description' | 'submittedByName' | 'createdBy'>

export default function ResourceFeedCard({ resource, onSelect }: { resource: FeedResource; onSelect: (resourceId: string) => void }) {
  const videoId = resource.type === 'Video' ? extractYouTubeId(resource.url ?? '') : null
  const thumbnail = resource.img || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '')

  return (
    <article className="flex min-w-0 items-start gap-4 p-4" style={{
      backgroundColor: 'var(--color-card)', borderRadius: 'var(--feed-item-radius)',
      marginBottom: 'var(--feed-item-gap)', border: 'var(--feed-item-border)',
      borderBottom: 'var(--feed-item-divider)', boxShadow: 'var(--feed-item-shadow)',
    }}>
      {thumbnail && (
        <div className={`relative shrink-0 overflow-hidden rounded-md ${resource.type === 'Video' ? 'aspect-video w-32' : 'h-24 w-16'}`}>
          <img className="h-full w-full object-cover" src={thumbnail} alt="" loading="lazy" />
          {videoId && <span aria-hidden="true" className="absolute inset-0 grid place-items-center bg-black/20 text-2xl text-white drop-shadow">▶</span>}
        </div>
      )}
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <p className="mb-1 text-xs font-semibold text-[var(--color-text-2)]">
          {resource.createdBy ? (resource.submittedByName ? `${resource.submittedByName} shared a resource` : 'Member shared a resource') : 'Published by FMCI'}
        </p>
        <h3 className="font-bold text-[var(--color-text-1)]">{resource.title}</h3>
        <p className="mt-1 text-xs text-[var(--color-text-2)]">{[resource.type, resource.category].filter(Boolean).join(' · ')}</p>
        {resource.description && <p className="mt-2 text-sm text-[var(--color-text-1)]">{resourceExcerpt(resource.description)}</p>}
        <button type="button" onClick={() => onSelect(resource.id)} className="mt-3 text-sm font-semibold text-[var(--color-navy-text)] hover:underline">
          View full details<span className="sr-only">: {resource.title}</span>
        </button>
      </div>
    </article>
  )
}

function resourceExcerpt(description: string) {
  const text = description.trim()
  let sentenceCount = 0
  for (let index = 0; index < text.length; index++) {
    if ('.!?'.includes(text[index]) && (index === text.length - 1 || /\s/.test(text[index + 1]))) {
      sentenceCount++
      if (sentenceCount === 3) return index < text.length - 1 ? `${text.slice(0, index + 1)}…` : text
    }
  }
  if (text.length > 420) return `${text.slice(0, 417).replace(/\s+\S*$/, '')}…`
  return text
}
