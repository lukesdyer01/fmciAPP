import { useState } from 'react'
import { api } from '../api-client/server'
import { useAuth } from '../providers/AuthProvider'
import { useSupabaseRole } from '../contexts/SupabaseRoleContext'
import { useUIStore } from '../store/ui'
import type { Resource } from './ResourcesView'

export function ResourceStars({ rating }: { rating: number }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
      {[1, 2, 3, 4, 5].map(i => (
        <span key={i} style={{ color: i <= Math.round(rating) ? '#F59E0B' : '#CBD5E1', fontSize: '14px' }}>★</span>
      ))}
      <span style={{ fontSize: '13px', color: 'var(--color-text-2)', marginLeft: '5px', fontWeight: 600 }}>{rating}</span>
    </span>
  )
}

export default function ResourceReviewsSection({ resource, onChanged }: { resource: Resource; onChanged: (updated: Resource) => void }) {
  const { currentUser } = useAuth()
  const { role } = useSupabaseRole()
  const userProfile = useUIStore(s => s.userProfile)
  const myReview = resource.reviewList?.find(review => review.userId === currentUser?.id)
  const [draftRating, setDraftRating] = useState(myReview?.rating ?? 0)
  const [draftComment, setDraftComment] = useState(myReview?.comment ?? '')
  const [submitting, setSubmitting] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  async function submitReview() {
    if (!draftRating) return
    setSubmitting(true)
    try {
      const updated = await api<Resource>(`/resources/${resource.id}/reviews`, {
        method: 'POST',
        body: JSON.stringify({ rating: draftRating, comment: draftComment.trim(), reviewerName: userProfile.name }),
      })
      onChanged(updated)
    } finally {
      setSubmitting(false)
    }
  }

  async function deleteReview(reviewId: string) {
    setDeletingId(reviewId)
    try {
      const updated = await api<Resource>(`/resources/${resource.id}/reviews/${reviewId}`, { method: 'DELETE' })
      onChanged(updated)
    } finally {
      setDeletingId(null)
    }
  }

  const reviews = resource.reviewList ?? []
  return (
    <div style={{ marginTop: '14px', paddingTop: '14px', borderTop: '1px solid var(--color-border-light)' }}>
      {reviews.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '14px' }}>
          {reviews.map(review => {
            const canDelete = review.userId === currentUser?.id || role === 'admin' || role === 'superadmin'
            return (
              <div key={review.id} style={{ backgroundColor: 'var(--color-surface)', borderRadius: '8px', padding: '10px 12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '4px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--color-text-1)' }}>{review.reviewerName || 'Member'}</span>
                    <ResourceStars rating={review.rating} />
                  </div>
                  {canDelete && <button type="button" onClick={() => deleteReview(review.id)} disabled={deletingId === review.id} aria-label="Delete review" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-text-3)', fontSize: '13px' }}>🗑</button>}
                </div>
                {review.comment && <p style={{ margin: 0, fontSize: '13px', color: 'var(--color-text-2)', lineHeight: 1.5 }}>{review.comment}</p>}
              </div>
            )
          })}
        </div>
      )}
      <div>
        <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--color-text-3)', marginBottom: '6px' }}>{myReview ? 'Update your review' : 'Write a review'}</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
            {[1, 2, 3, 4, 5].map(value => <button key={value} type="button" onClick={() => setDraftRating(value)} aria-label={`Rate ${value} stars`} aria-pressed={value <= draftRating} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '2px', color: value <= draftRating ? '#F59E0B' : '#CBD5E1', fontSize: '20px', lineHeight: 1 }}>★</button>)}
          </span>
        </div>
        <textarea value={draftComment} onChange={event => setDraftComment(event.target.value)} placeholder="What did you think? (optional)" rows={2} style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px', resize: 'vertical', border: '1px solid var(--color-border)', borderRadius: '8px', fontSize: '13px', fontFamily: 'var(--font-sans)', color: 'var(--color-text-1)', backgroundColor: 'var(--color-surface)', outline: 'none' }} />
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '8px' }}>
          <button type="button" onClick={submitReview} disabled={!draftRating || submitting} style={{ padding: '7px 18px', borderRadius: '8px', border: 'none', backgroundColor: draftRating ? 'var(--color-navy)' : 'var(--color-border)', color: draftRating ? '#fff' : 'var(--color-text-3)', fontSize: '13px', fontWeight: 700, cursor: draftRating && !submitting ? 'pointer' : 'default', fontFamily: 'var(--font-sans)' }}>{submitting ? 'Saving…' : myReview ? 'Update Review' : 'Submit Review'}</button>
        </div>
      </div>
    </div>
  )
}
