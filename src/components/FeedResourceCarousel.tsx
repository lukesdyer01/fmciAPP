import { extractYouTubeId } from '../lib/youtube'
import { useUIStore } from '../store/ui'
import type { Resource } from './ResourcesView'

export default function FeedResourceCarousel({ type, title, resources: allResources }: { type: 'Book' | 'Video' | 'Podcast'; title: string; resources: Resource[] }) {
  const viewResource = useUIStore(s => s.viewResource)
  const resources = allResources.filter(resource => resource.type === type && resource.showInMainFeed !== false)
  if (!resources.length) return null

  return (
    <section aria-label={`${title} resources`} style={{ margin: '18px 0 24px', padding: '14px 16px', backgroundColor: 'var(--color-card)', borderRadius: 'var(--feed-item-radius)', border: 'var(--feed-item-border)', boxShadow: 'var(--feed-item-shadow)' }}>
      <h2 style={{ margin: '0 0 12px', fontSize: '16px', fontWeight: 800, color: 'var(--color-text-1)' }}>{title}</h2>
      <div style={{ display: 'flex', gap: '12px', overflowX: 'auto', paddingBottom: '3px', scrollbarWidth: 'thin' }}>
        {resources.map(resource => {
          const videoId = type === 'Video' ? extractYouTubeId(resource.url ?? '') : null
          const image = resource.img || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '')
          return (
            <button key={resource.id} type="button" onClick={() => viewResource(resource.id)} aria-label={`View ${resource.title}`} style={{ width: '172px', flex: '0 0 172px', overflow: 'hidden', textAlign: 'left', padding: 0, border: '1px solid var(--color-border)', borderRadius: '10px', backgroundColor: 'var(--color-surface)', cursor: 'pointer', fontFamily: 'var(--font-sans)' }}>
              <div style={{ position: 'relative', height: '100px', background: 'linear-gradient(135deg, var(--color-navy) 0%, var(--color-navy-mid) 100%)', display: 'grid', placeItems: 'center', color: '#fff', fontSize: '28px' }}>
                {image ? <img src={image} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : type === 'Book' ? '📖' : type === 'Podcast' ? '🎙️' : '▶'}
                {videoId && <span aria-hidden="true" style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', background: 'rgba(0,0,0,0.2)', color: '#fff', fontSize: '28px', textShadow: '0 1px 4px #000' }}>▶</span>}
              </div>
              <span style={{ padding: '9px 10px 2px', fontSize: '13px', fontWeight: 750, lineHeight: 1.35, color: 'var(--color-text-1)', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{resource.title}</span>
              <span style={{ display: 'block', padding: '3px 10px 10px', fontSize: '11px', color: 'var(--color-text-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{resource.author || resource.category}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
