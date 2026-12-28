import { openExternal } from '../lib/openExternal'
import './GivingBanner.css'

const PAYPAL_DONATION_URL = 'https://www.paypal.com/donate/?hosted_button_id=7JGYWDEGUZ3H8'

export default function GivingBanner() {
  return (
    <section className="fmci-giving-banner" aria-labelledby="fmci-giving-title">
      <svg className="fmci-giving-art" viewBox="0 0 320 300" aria-hidden="true">
        <circle cx="220" cy="150" r="145" />
        <circle cx="220" cy="150" r="105" />
        <circle cx="220" cy="150" r="65" />
        <path d="M220 85c5 31 18 48 47 65-29 17-42 34-47 65-5-31-18-48-47-65 29-17 42-34 47-65Z" />
      </svg>
      <div className="fmci-giving-copy">
        <span className="fmci-giving-eyebrow">Tithes &amp; Donations</span>
        <h2 id="fmci-giving-title">Support the work of FMCI</h2>
        <p>Your generosity helps the vision of FMCI is to extend the Kingdom of God.</p>
        <span className="fmci-giving-note">Give securely through our PayPal donation page.</span>
      </div>
      <div className="fmci-giving-action">
        <button type="button" onClick={() => openExternal(PAYPAL_DONATION_URL)} aria-label="Give tithes or donations to FMCI with PayPal">
          Give with PayPal <span aria-hidden="true">→</span>
        </button>
        <span>Opens PayPal securely</span>
      </div>
    </section>
  )
}
