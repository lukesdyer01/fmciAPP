import { openExternal } from '../lib/openExternal'
import './GivingBanner.css'

const ABOUT_FMCI_URL = 'https://fmci.network/about'

export default function AboutBanner() {
  return (
    <section className="fmci-giving-banner fmci-about-banner" aria-labelledby="fmci-about-title">
      <svg className="fmci-giving-art" viewBox="0 0 320 300" aria-hidden="true">
        <circle cx="220" cy="150" r="145" />
        <circle cx="220" cy="150" r="105" />
        <circle cx="220" cy="150" r="65" />
        <path d="M220 85c5 31 18 48 47 65-29 17-42 34-47 65-5-31-18-48-47-65 29-17 42-34 47-65Z" />
      </svg>
      <div className="fmci-giving-copy">
        <span className="fmci-giving-eyebrow">About FMCI</span>
        <h2 id="fmci-about-title">Discover the heart behind FMCI</h2>
        <p>Learn about our mission, our story, and the vision connecting this community.</p>
        <span className="fmci-giving-note">Explore what God is doing through FMCI.</span>
      </div>
      <div className="fmci-giving-action">
        <button type="button" onClick={() => openExternal(ABOUT_FMCI_URL)} aria-label="Learn about FMCI">
          About FMCI <span aria-hidden="true">→</span>
        </button>
        <span>Visit fmci.network/about</span>
      </div>
    </section>
  )
}
