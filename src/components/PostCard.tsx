import SaveItemButton from './SaveItemButton'
import YouTubePreview from './YouTubePreview'
import { useState, useEffect } from 'react'
import Badge, { type BadgeVariant } from './Badge'
import VerifiedBadge from './VerifiedBadge'
import { useOpenProfile } from './ProfileView'
import { useReactToComment, useReactToPost, useEditPost, useDeletePost, useSetPrayerStatus, useAddComment, useDeleteComment, type FeedComment } from '../api-client/posts'
import CommentThread from './CommentThread'
import PostCommentsPanel from './PostCommentsPanel'
import ReactionPicker from './ReactionPicker'
import { useAuth } from '../providers/AuthProvider'
import { useSupabaseRole } from '../contexts/SupabaseRoleContext'
import { useUIStore } from '../store/ui'
import ReportModal from './ReportModal'
import { hapticImpact } from '../lib/haptics'
import { findYouTubeLink } from '../lib/youtube'
import { segmentLine } from '../lib/mentions'
import { useBlockMember } from '../api-client/moderation'

export interface Post {
  id: string
  authorId?: string
  author: string
  title: string
  church: string
  location: string
  avatar: string
  badges: BadgeVariant[]
  time: string
  type: 'post' | 'testimony' | 'prayer' | 'announcement' | 'resource'
  content: string
  image: string | null
  imageAlt: string | null
  videoId?: string
  myReaction?: 'amen' | 'pray' | 'heart' | null
  reactions: { amen: number; pray: number; heart: number }
  comments: number
  commentsList?: FeedComment[]
  shares: number
  scripture?: string
  pinned?: boolean
  orgId?: string
  orgName?: string
  orgImg?: string
  postedOnOrgName?: string
  wallUserId?: string
  wallUserName?: string
  editedAt?: string
  prayerStatus?: 'unanswered' | 'answered'
  isAnonymous?: boolean
  testimonyCategory?: 'healing' | 'provision' | 'salvation' | 'deliverance' | 'other'
  taggedUsers?: { id: string; name: string }[]
  visibility?: 'public' | 'private'
}


const TYPE_STYLE: Record<Post['type'], { label: string; color: string; bg: string }> = {
  post:         { label: 'Post',         color: 'var(--color-text-2)', bg: 'var(--color-surface)' },
  testimony:    { label: 'Testimony',    color: '#047857',             bg: '#ECFDF5' },
  prayer:       { label: 'Prayer',       color: 'var(--color-purple)', bg: 'var(--color-purple-bg)' },
  announcement: { label: 'Announcement', color: '#92700A',             bg: '#FBF5E6' },
  resource:     { label: 'Resource',     color: '#1D4ED8',             bg: '#EFF6FF' },
}

export const TESTIMONY_CATEGORY_STYLE: Record<string, { label: string; icon: string; color: string; bg: string }> = {
  healing:     { label: 'Healing',     icon: '🩹', color: '#B91C1C', bg: '#FEF2F2' },
  provision:   { label: 'Provision',   icon: '🍞', color: '#92700A', bg: '#FBF5E6' },
  salvation:   { label: 'Salvation',   icon: '✝️', color: '#047857', bg: '#ECFDF5' },
  deliverance: { label: 'Deliverance', icon: '🕊️', color: 'var(--color-purple)', bg: 'var(--color-purple-bg)' },
  other:       { label: 'Other',       icon: '✨', color: '#1D4ED8', bg: '#EFF6FF' },
}

export default function PostCard({ post, initialCommentId, imagePriority = false }: { post: Post; initialCommentId?: string | null; imagePriority?: boolean }) {
  const [reactions, setReactions] = useState(post.reactions ?? { amen: 0, pray: 0, heart: 0 })
  const [active, setActive] = useState<'amen' | 'pray' | 'heart' | null>(post.myReaction ?? null)
  const [showComments, setShowComments] = useState(!!initialCommentId)
  const [focusComment, setFocusComment] = useState(false)
  const commentReaction = useReactToComment()
  const [menuOpen, setMenuOpen] = useState(false)
  // Holds what is being reported (the post itself, or one of its comments) —
  // both open the same modal.
  const [reporting, setReporting] = useState<{ type: 'post' | 'comment'; id: string; authorId?: string; label: string } | null>(null)
  const [editing, setEditing] = useState(false)
  const [editText, setEditText] = useState(post.content ?? '')
  const openProfile = useOpenProfile()
  const viewHashtag = useUIStore(s => s.viewHashtag)
  const viewOrg = useUIStore(s => s.viewOrg)
  const { currentUser } = useAuth()
  const { role } = useSupabaseRole()
  const editPost = useEditPost()
  const deletePost = useDeletePost()
  const setPrayerStatus = useSetPrayerStatus()
  const reactionMutation = useReactToPost()
  useEffect(() => { if (!reactionMutation.isPending) { setReactions(post.reactions); setActive(post.myReaction ?? null) } }, [post.reactions, post.myReaction])
  const addComment = useAddComment()
  const deleteComment = useDeleteComment()

  const isOwner = !!currentUser && (
    post.authorId ? post.authorId === currentUser.id : post.author === currentUser.displayName
  )
  const isAdmin = role === 'admin' || role === 'superadmin'
  const isWallOwner = !!currentUser && post.wallUserId === currentUser.id
  const canEdit = isOwner || isAdmin
  const canDelete = isOwner || isAdmin || isWallOwner
  const canModify = canEdit
  // Reporting and blocking only make sense against someone else's content, and
  // an anonymous prayer request has no author to act on.
  const canReport = !!currentUser && !isOwner && !post.isAnonymous
  const canBlock = canReport && !!post.authorId
  const blockMember = useBlockMember()

  // Posts carry videoId when the composer spotted a link as they were written.
  // Falling back to the text covers everything that didn't come that way —
  // posts made before this existed, and any later edit that adds a link.
  const detectedVideo = post.videoId ? null : findYouTubeLink(post.content ?? '')
  const videoId = post.videoId ?? detectedVideo?.id
  // When the link was the entire message the player says everything the URL
  // did, so the raw text underneath is just noise. Anything written around the
  // link is left exactly as typed.
  const bodyText = detectedVideo && (post.content ?? '').trim() === detectedVideo.url ? '' : (post.content ?? '')
  // Anyone mentioned inline is already named in the post, so the "with …" line
  // only carries the rest — which in practice means posts tagged through the
  // old picker, before mentions were written into the text.
  const untaggedInText = (post.taggedUsers ?? []).filter(t => !bodyText.includes(`@${t.name}`))

  async function handleBlock() {
    if (!post.authorId) return
    if (!window.confirm(`Block ${post.author}? You will no longer see their posts, comments, or messages.`)) return
    setMenuOpen(false)
    await blockMember.mutateAsync(post.authorId)
  }

  const handleReaction = (type: 'amen' | 'pray' | 'heart') => {
    if (reactionMutation.isPending) return
    hapticImpact()
    const previous = reactions, previousActive = active
    const next = active === type ? null : type
    setReactions({ ...reactions, ...(active ? { [active]: Math.max(0,reactions[active]-1) } : {}), ...(next ? { [next]: reactions[next]+1 } : {}) })
    setActive(next)
    reactionMutation.mutate({postId:post.id,reaction:next},{onSuccess:data=>{setReactions(data.reactions);setActive(data.myReaction??null)},onError:()=>{setReactions(previous);setActive(previousActive)}})
  }

  function startEdit() {
    setEditText(post.content ?? '')
    setEditing(true)
    setMenuOpen(false)
  }

  function saveEdit() {
    if (!editText.trim()) return
    editPost.mutate({ postId: post.id, content: editText.trim() }, {
      onSuccess: () => setEditing(false),
    })
  }

  function removeComment(commentId: string) {
    if (!window.confirm('Delete this comment and its replies?')) return
    return deleteComment.mutateAsync({ postId: post.id, commentId })
  }

  function handleDelete() {
    setMenuOpen(false)
    if (!window.confirm('Delete this post? This cannot be undone.')) return
    deletePost.mutate(post.id)
  }

  function togglePrayerStatus() {
    const next = post.prayerStatus === 'answered' ? 'unanswered' : 'answered'
    setPrayerStatus.mutate({ postId: post.id, status: next })
  }

  const ts = TYPE_STYLE[post.type] ?? TYPE_STYLE['post']
  const total = (reactions?.amen ?? 0) + (reactions?.pray ?? 0) + (reactions?.heart ?? 0)

  return (
    <div style={{
      backgroundColor: 'var(--color-card)',
      borderRadius: 'var(--feed-item-radius)', marginBottom: 'var(--feed-item-gap)',
      border: post.pinned ? 'var(--feed-item-pinned-border)' : 'var(--feed-item-border)',
      boxShadow: post.pinned ? 'var(--feed-item-pinned-shadow)' : 'var(--feed-item-shadow)',
      borderBottom: 'var(--feed-item-divider)',
      overflow: 'hidden',
    }}>
      {/* Pinned banner */}
      {post.pinned && (
        <div style={{
          padding: '6px 16px', fontSize: '12px', fontWeight: 700,
          backgroundColor: 'var(--color-gold-bg)', color: 'var(--color-gold)',
          borderBottom: '1px solid var(--color-gold-border)',
          display: 'flex', alignItems: 'center', gap: '6px',
        }}>
          ★ FMCI Official Announcement
        </div>
      )}

      {/* Header */}
      <div style={{ padding: '16px 16px 0', display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
        {post.isAnonymous
          ? <div style={{ width: '48px', height: '48px', borderRadius: '12px', flexShrink: 0, backgroundColor: 'var(--color-text-3)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px' }}>🙏</div>
          : post.orgName
          ? (post.orgImg
              ? <img src={post.orgImg} alt={post.orgName} onClick={() => post.orgId && viewOrg(post.orgId)} style={{ width: '48px', height: '48px', borderRadius: '12px', objectFit: 'cover', display: 'block', flexShrink: 0, cursor: post.orgId ? 'pointer' : 'default' }} />
              : <div onClick={() => post.orgId && viewOrg(post.orgId)} style={{ width: '48px', height: '48px', borderRadius: '12px', flexShrink: 0, backgroundColor: 'var(--color-navy)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px', cursor: post.orgId ? 'pointer' : 'default' }}>🏛</div>)
          : post.avatar
          ? <img src={post.avatar} alt={post.author} onClick={() => post.authorId && openProfile(post.authorId)} style={{ width: '48px', height: '48px', borderRadius: '12px', objectFit: 'cover', display: 'block', flexShrink: 0, cursor: post.authorId ? 'pointer' : 'default' }} />
          : <div onClick={() => post.authorId && openProfile(post.authorId)} style={{ width: '48px', height: '48px', borderRadius: '12px', flexShrink: 0, cursor: post.authorId ? 'pointer' : 'default', backgroundColor: 'var(--color-navy)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 800, fontSize: '16px' }}>{(post.author || '?').slice(0, 2).toUpperCase()}</div>
        }
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' }}>
            <div>
              <div onClick={() => post.orgName ? (post.orgId && viewOrg(post.orgId)) : (!post.isAnonymous && post.authorId && openProfile(post.authorId))} style={{ display: 'flex', alignItems: 'center', gap: '5px', fontWeight: 800, fontSize: '15px', color: 'var(--color-text-1)', cursor: (post.orgName ? post.orgId : (!post.isAnonymous && post.authorId)) ? 'pointer' : 'default', marginBottom: '3px' }}>
                {post.isAnonymous ? 'Anonymous' : post.orgName ?? post.author}
                {!post.isAnonymous && !post.orgName && (post.badges ?? []).includes('verified') && <VerifiedBadge size={14} />}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: '4px' }}>
                {(post.badges ?? []).filter(b => b !== 'verified').map((b, i) => <Badge key={i} variant={b} />)}
              </div>
              {!post.isAnonymous && !post.orgName && (
                <div style={{ fontSize: '12px', color: 'var(--color-text-3)' }}>
                  {post.title} · {post.church} · {post.location}
                </div>
              )}
              {post.orgName && (
                <div
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', marginTop: '3px', padding: '2px 8px', borderRadius: '6px', backgroundColor: 'var(--color-gold-bg)', border: '1px solid var(--color-gold-border)' }}
                >
                  <span style={{ fontSize: '11px' }}>🏛</span>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--color-gold)' }}>{post.orgId === 'org_fmci' ? 'FMCI Official' : 'Official'}</span>
                </div>
              )}
              {post.postedOnOrgName && (
                <div
                  onClick={() => post.orgId && viewOrg(post.orgId)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', marginTop: '3px', padding: '2px 8px', borderRadius: '6px', backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)', cursor: post.orgId ? 'pointer' : 'default' }}
                >
                  <span style={{ fontSize: '11px' }}>🏛</span>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--color-text-2)' }}>Posted on {post.postedOnOrgName}'s page</span>
                </div>
              )}
              {post.visibility === 'private' && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', marginTop: '3px', padding: '2px 8px', borderRadius: '6px', backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                  <span style={{ fontSize: '11px' }}>🔒</span>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--color-text-2)' }}>Members Only</span>
                </div>
              )}
              {post.wallUserId && post.wallUserId !== post.authorId && post.wallUserName && (
                <div
                  onClick={() => openProfile(post.wallUserId!)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', marginTop: '3px', padding: '2px 8px', borderRadius: '6px', backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)', cursor: 'pointer' }}
                >
                  <span style={{ fontSize: '11px' }}>📝</span>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--color-text-2)' }}>Wrote on {post.wallUserName}'s page</span>
                </div>
              )}
              {untaggedInText.length > 0 && (
                <div style={{ fontSize: '12px', color: 'var(--color-text-3)', marginTop: '3px' }}>
                  with{' '}
                  {untaggedInText.map((t, i, arr) => (
                    <span key={t.id}>
                      <span onClick={() => openProfile(t.id)} style={{ fontWeight: 700, color: 'var(--color-text-2)', cursor: 'pointer' }}>{t.name}</span>
                      {i < arr.length - 1 && (i === arr.length - 2 ? ' and ' : ', ')}
                    </span>
                  ))}
                </div>
              )}
              <div style={{ fontSize: '11px', color: 'var(--color-text-3)', marginTop: '2px' }}>{post.time}</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
              {post.type !== 'post' && (
                <span style={{
                  fontSize: '11px', fontWeight: 700, padding: '3px 10px',
                  borderRadius: '20px', backgroundColor: ts.bg, color: ts.color,
                  border: `1px solid ${ts.color}22`,
                }}>{ts.label}</span>
              )}
              {post.type === 'testimony' && post.testimonyCategory && (
                <span style={{
                  fontSize: '11px', fontWeight: 700, padding: '3px 10px', borderRadius: '20px',
                  backgroundColor: TESTIMONY_CATEGORY_STYLE[post.testimonyCategory].bg,
                  color: TESTIMONY_CATEGORY_STYLE[post.testimonyCategory].color,
                  border: `1px solid ${TESTIMONY_CATEGORY_STYLE[post.testimonyCategory].color}22`,
                }}>{TESTIMONY_CATEGORY_STYLE[post.testimonyCategory].icon} {TESTIMONY_CATEGORY_STYLE[post.testimonyCategory].label}</span>
              )}
              {post.type === 'prayer' && (
                canModify ? (
                  <button
                    onClick={togglePrayerStatus}
                    disabled={setPrayerStatus.isPending}
                    title={post.prayerStatus === 'answered' ? 'Mark as unanswered' : 'Mark as answered'}
                    style={{
                      fontSize: '11px', fontWeight: 700, padding: '3px 10px', borderRadius: '20px',
                      border: `1px solid ${post.prayerStatus === 'answered' ? '#05966922' : '#f59e0b22'}`,
                      backgroundColor: post.prayerStatus === 'answered' ? '#ECFDF5' : '#FFFBEB',
                      color: post.prayerStatus === 'answered' ? '#047857' : '#b45309',
                      cursor: setPrayerStatus.isPending ? 'default' : 'pointer', fontFamily: 'var(--font-sans)',
                      opacity: setPrayerStatus.isPending ? 0.6 : 1,
                    }}
                  >{post.prayerStatus === 'answered' ? '✓ Answered' : '○ Unanswered'}</button>
                ) : (
                  <span style={{
                    fontSize: '11px', fontWeight: 700, padding: '3px 10px', borderRadius: '20px',
                    border: `1px solid ${post.prayerStatus === 'answered' ? '#05966922' : '#f59e0b22'}`,
                    backgroundColor: post.prayerStatus === 'answered' ? '#ECFDF5' : '#FFFBEB',
                    color: post.prayerStatus === 'answered' ? '#047857' : '#b45309',
                  }}>{post.prayerStatus === 'answered' ? '✓ Answered' : '○ Unanswered'}</span>
                )
              )}
              <SaveItemButton kind="post" id={post.id} />
              {(canEdit || canDelete || canReport) && (
                <div style={{ position: 'relative' }}>
                  <button onClick={() => setMenuOpen(o => !o)} style={{
                    background: 'none', border: 'none', cursor: 'pointer', padding: '4px 6px',
                    color: 'var(--color-text-3)', fontSize: '16px', lineHeight: 1, borderRadius: '6px',
                  }}>⋯</button>
                  {menuOpen && (
                    <>
                      <div onClick={() => setMenuOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 9 }} />
                      <div style={{
                        position: 'absolute', top: '26px', right: 0, zIndex: 10,
                        backgroundColor: 'var(--color-card)', border: '1px solid var(--color-border)',
                        borderRadius: '8px', boxShadow: '0 8px 24px rgba(0,0,0,0.15)', overflow: 'hidden',
                        minWidth: '120px',
                      }}>
                        {canEdit && (
                          <button onClick={startEdit} style={{
                            display: 'block', width: '100%', padding: '9px 14px', border: 'none', background: 'none',
                            cursor: 'pointer', fontSize: '13px', fontWeight: 600, color: 'var(--color-text-1)',
                            textAlign: 'left', fontFamily: 'var(--font-sans)',
                          }}>✏️ Edit</button>
                        )}
                        {canDelete && (
                        <button onClick={handleDelete} disabled={deletePost.isPending} style={{
                          display: 'block', width: '100%', padding: '9px 14px', border: 'none', background: 'none',
                          cursor: deletePost.isPending ? 'default' : 'pointer', fontSize: '13px', fontWeight: 600, color: 'var(--color-red-text)',
                          textAlign: 'left', fontFamily: 'var(--font-sans)', opacity: deletePost.isPending ? 0.5 : 1,
                        }}>{deletePost.isPending ? 'Deleting…' : '🗑 Delete'}</button>
                        )}
                        {canReport && (
                          <button onClick={() => { setMenuOpen(false); setReporting({ type: 'post', id: post.id, authorId: post.authorId, label: 'this post' }) }} style={{
                            display: 'block', width: '100%', padding: '9px 14px', border: 'none', background: 'none',
                            cursor: 'pointer', fontSize: '13px', fontWeight: 600, color: 'var(--color-text-1)',
                            textAlign: 'left', fontFamily: 'var(--font-sans)',
                          }}>🚩 Report</button>
                        )}
                        {canBlock && (
                          <button onClick={handleBlock} disabled={blockMember.isPending} style={{
                            display: 'block', width: '100%', padding: '9px 14px', border: 'none', background: 'none',
                            cursor: blockMember.isPending ? 'default' : 'pointer', fontSize: '13px', fontWeight: 600,
                            color: 'var(--color-red-text)', textAlign: 'left', fontFamily: 'var(--font-sans)',
                            opacity: blockMember.isPending ? 0.5 : 1,
                          }}>{blockMember.isPending ? 'Blocking…' : '🚫 Block member'}</button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Scripture */}
      {post.scripture && (
        <div style={{ padding: '12px 16px 0' }}>
          <span style={{
            display: 'inline-flex', alignItems: 'center', gap: '6px',
            fontSize: '12px', fontWeight: 700, padding: '4px 12px', borderRadius: '20px',
            backgroundColor: 'var(--color-gold-bg)', border: '1px solid var(--color-gold-border)',
            color: 'var(--color-gold)', cursor: 'pointer',
          }}>📖 {post.scripture}</span>
        </div>
      )}

      {/* Content */}
      <div style={{ padding: '12px 16px' }}>
        {editing ? (
          <div>
            <textarea
              value={editText}
              onChange={e => setEditText(e.target.value)}
              rows={4}
              autoFocus
              style={{
                width: '100%', boxSizing: 'border-box', padding: '10px 12px', resize: 'vertical',
                border: '1px solid var(--color-border)', borderRadius: '8px',
                fontSize: '15px', fontFamily: 'var(--font-sans)', lineHeight: 1.6,
                color: 'var(--color-text-1)', backgroundColor: 'var(--color-surface)', outline: 'none',
              }}
            />
            {editPost.isError && (
              <div style={{ marginTop: '6px', fontSize: '12px', color: 'var(--color-red-text)' }}>
                {(editPost.error as any)?.message ?? 'Failed to save changes.'}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
              <button onClick={() => setEditing(false)} style={{
                padding: '7px 16px', borderRadius: '8px', border: '1px solid var(--color-border)',
                background: 'none', color: 'var(--color-text-2)', fontSize: '13px', fontWeight: 600,
                cursor: 'pointer', fontFamily: 'var(--font-sans)',
              }}>Cancel</button>
              <button onClick={saveEdit} disabled={!editText.trim() || editPost.isPending} style={{
                padding: '7px 18px', borderRadius: '8px', border: 'none',
                backgroundColor: editText.trim() ? 'var(--color-navy)' : 'var(--color-border)',
                color: editText.trim() ? '#fff' : 'var(--color-text-3)',
                fontSize: '13px', fontWeight: 700, fontFamily: 'var(--font-sans)',
                cursor: editText.trim() && !editPost.isPending ? 'pointer' : 'default',
              }}>{editPost.isPending ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        ) : (
          <>
            {bodyText !== '' && bodyText.split('\n').map((line, i) => (
              <p key={i} style={{ margin: i === 0 ? '0 0 8px' : '8px 0 0', fontSize: '15px', lineHeight: 1.7, color: 'var(--color-text-1)' }}>
                {segmentLine(line, post.taggedUsers ?? []).map((seg, j) => {
                  if (seg.kind === 'hashtag') {
                    return <span key={j} onClick={() => viewHashtag(seg.tag)} style={{ color: 'var(--color-gold)', fontWeight: 700, cursor: 'pointer' }}>{seg.text}</span>
                  }
                  if (seg.kind === 'mention') {
                    return <span key={j} onClick={() => openProfile(seg.userId)} style={{ color: 'var(--color-navy-text)', fontWeight: 700, cursor: 'pointer' }}>{seg.text}</span>
                  }
                  if (seg.kind === 'url') {
                    return <a key={j} href={seg.href} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--color-navy-text)', textDecoration: 'underline', overflowWrap: 'anywhere' }}>{seg.text}</a>
                  }
                  return <span key={j}>{seg.text}</span>
                })}
              </p>
            ))}
            {post.editedAt && (
              <div style={{ fontSize: '11px', color: 'var(--color-text-3)', marginTop: '4px' }}>(edited)</div>
            )}
          </>
        )}
      </div>

      {/* Image */}
      {post.image && (
        <div style={{ overflow: 'hidden', backgroundColor: '#E2E8F0' }}>
          <img src={post.image} alt={post.imageAlt ?? ''} loading={imagePriority ? 'eager' : 'lazy'} fetchPriority={imagePriority ? 'high' : 'auto'} decoding="async" style={{ width: '100%', display: 'block', maxHeight: '420px', objectFit: 'cover' }} />
        </div>
      )}

      {videoId && (
        <div style={{ position: 'relative', paddingTop: '56.25%', backgroundColor: '#000' }}>
          <YouTubePreview key={videoId} videoId={videoId} />
        </div>
      )}

      <div className="post-actions">
        <ReactionPicker compact count={total} value={active} disabled={reactionMutation.isPending} onChange={value=>handleReaction(value === 'praise' ? 'amen' : value ?? active ?? 'amen')}/>
        <button className="post-comment-action" aria-label={`Open comments, ${post.comments} comments`} onClick={() => { setFocusComment(false); setShowComments(true) }}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 10 10 0 0 1-4-.9L3 21l1.8-5.3a8.5 8.5 0 1 1 16.2-4.2Z"/></svg>
          <span>{post.comments.toLocaleString()}</span>
        </button>
        <div className="post-reaction-summary" aria-label={`${total} reactions`}>
          {([{type:'amen',icon:'✝️'},{type:'pray',icon:'🙏'},{type:'heart',icon:'❤️'}] as const).filter(r=>reactions[r.type]>0).sort((a,b)=>reactions[b.type]-reactions[a.type]).map(r=><span key={r.type} title={`${reactions[r.type]} ${r.type}`} aria-hidden="true">{r.icon}</span>)}
        </div>
      </div>

      {reactionMutation.isError && <p role="alert" style={{ padding: "0 16px", color: "var(--color-red-text)" }}>Unable to save your reaction. Please try again.</p>}
      {/* Comments */}
      {showComments && (
        <PostCommentsPanel title={`${post.author}’s post`} count={post.comments} onClose={()=>setShowComments(false)}>
          <CommentThread
            postPreview={<div className="discussion-post"><div className="discussion-author">{post.avatar && <img src={post.avatar} alt="" />}<div><strong>{post.author}</strong><small>{post.time}</small></div></div><p>{post.content}</p>{post.image && <img className="discussion-image" src={post.image} alt={post.imageAlt ?? ''} />}{videoId && <YouTubePreview videoId={videoId} />}<div className="post-actions"><ReactionPicker compact count={total} value={active} disabled={reactionMutation.isPending} onChange={value=>handleReaction(value === 'praise' ? 'amen' : value ?? active ?? 'amen')}/><button className="post-comment-action" onClick={()=>setFocusComment(true)} aria-label="Write a comment"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 10 10 0 0 1-4-.9L3 21l1.8-5.3a8.5 8.5 0 1 1 16.2-4.2Z"/></svg>{post.comments}</button></div></div>}
            composerAvatar={currentUser?.avatarUrl ?? undefined}
            highlightedCommentId={initialCommentId}
            comments={post.commentsList ?? []}
            onNavigate={()=>setShowComments(false)}
            autoFocus={focusComment}
            onReact={(cm,reaction)=>commentReaction.mutateAsync({postId:post.id,commentId:cm.id,reaction})}
            onSubmit={(text,parentId) => addComment.mutateAsync({ postId: post.id, text, parentId })}
            onDelete={removeComment}
            submitting={addComment.isPending}
            currentUserId={currentUser?.id}
            isAdmin={isAdmin}
            onReport={currentUser ? cm => {setShowComments(false);setReporting({ type: 'comment', id: cm.id, authorId: cm.authorId, label: 'this comment' })} : undefined}
          />
        </PostCommentsPanel>
      )}

      {reporting && (
        <ReportModal
          targetType={reporting.type}
          targetId={reporting.id}
          targetAuthorId={reporting.authorId}
          targetLabel={reporting.label}
          onClose={() => setReporting(null)}
        />
      )}
    </div>
  )
}
