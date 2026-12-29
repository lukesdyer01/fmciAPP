import { useUIStore } from '../store/ui'
import './GivingBanner.css'

export default function BlogBanner() {
  const setActiveView = useUIStore(state => state.setActiveView)

  return (
    <section className="fmci-giving-banner fmci-blog-banner" aria-labelledby="fmci-blog-title">
      <svg className="fmci-giving-art" viewBox="0 0 320 300" aria-hidden="true">
        <circle cx="220" cy="150" r="145" />
        <circle cx="220" cy="150" r="105" />
        <circle cx="220" cy="150" r="65" />
        <path d="M220 85c5 31 18 48 47 65-29 17-42 34-47 65-5-31-18-48-47-65 29-17 42-34 47-65Z" />
      </svg>
      <div className="fmci-giving-copy">
        <span className="fmci-giving-eyebrow">FMCI Blog</span>
        <h2 id="fmci-blog-title">Read and share what God is doing</h2>
        <p>Catch up on recent stories, teaching, and reflections—or publish a post for the FMCI community.</p>
        <span className="fmci-giving-note">Your voice can encourage someone across the network.</span>
      </div>
      <div className="fmci-giving-action">
        <button type="button" onClick={() => setActiveView('blog')} aria-label="Read recent blog posts or publish a blog post">
          Visit the Blog <span aria-hidden="true">→</span>
        </button>
        <span>Read or publish a post</span>
      </div>
    </section>
  )
}
