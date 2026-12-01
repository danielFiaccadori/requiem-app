import { useEffect } from 'react';
import { X, ShieldCheck, FileText } from 'lucide-react';

export type LegalTab = 'terms' | 'privacy';

interface LegalModalProps {
  activeTab: LegalTab;
  onTabChange: (tab: LegalTab) => void;
  onClose: () => void;
}

export function LegalModal({ activeTab, onTabChange, onClose }: LegalModalProps) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-fade-in select-text"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
    >
      <div
        className="relative w-full max-w-2xl max-h-[85vh] flex flex-col rounded-3xl bg-[#0b0d12] border border-white/[0.1] shadow-[0_24px_90px_rgba(0,0,0,0.9)] overflow-hidden text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08] bg-white/[0.02]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onTabChange('terms')}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                activeTab === 'terms'
                  ? 'bg-[#a2b897] text-[#070907] shadow-sm'
                  : 'text-white/60 hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              Terms of Service
            </button>
            <button
              type="button"
              onClick={() => onTabChange('privacy')}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                activeTab === 'privacy'
                  ? 'bg-[#a2b897] text-[#070907] shadow-sm'
                  : 'text-white/60 hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Privacy Policy (LGPD)
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-white/45 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
            aria-label="Close legal document"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 text-xs sm:text-sm text-white/75 leading-relaxed">
          {activeTab === 'privacy' ? <PrivacyPolicyContent /> : <TermsOfServiceContent />}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-3.5 border-t border-white/[0.08] bg-white/[0.02] text-[11px] text-white/45">
          <span>Requiem Labs · Governed by Brazilian Law (LGPD — Law No. 13.709/2018)</span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl text-xs font-semibold text-white bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.1] transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function PrivacyPolicyContent() {
  return (
    <div className="space-y-4">
      <div>
        <h2 id="legal-modal-title" className="text-lg sm:text-xl font-semibold text-white">
          Privacy Policy (LGPD Compliance)
        </h2>
        <p className="text-[11px] text-white/45 mt-1 font-mono">
          Last Updated: November 29, 2026 · Law No. 13.709/2018 (Brazil)
        </p>
      </div>

      <p>
        This Privacy Policy explains how <strong className="text-white">Requiem</strong> (&ldquo;we&rdquo;, &ldquo;us&rdquo;,
        or &ldquo;our&rdquo;) collects, processes, stores, shares, and protects personal data in strict compliance with
        the <strong className="text-white">Brazilian General Data Protection Law (LGPD — Law No. 13.709/2018)</strong>{' '}
        and the Brazilian Internet Bill of Rights (Marco Civil da Internet — Law No. 12.965/2014).
      </p>

      <section className="space-y-1.5">
        <h3 className="text-sm font-semibold text-white">1. Data Controller &amp; DPO (Encarregado — Art. 41, LGPD)</h3>
        <p>
          The Data Controller responsible for processing personal data in Requiem is <strong className="text-white">Requiem Labs</strong>.
          For any questions, requests, or to exercise your rights under the LGPD, contact our Data Protection Officer
          (Encarregado) at <span className="text-[#a2b897]">privacy@requiemlabs.app</span>.
        </p>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-white">2. Personal Data We Process (Art. 5 &amp; Art. 6, LGPD)</h3>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong className="text-white">Account &amp; Authentication Data:</strong> full name, email address,
            non-plaintext authentication credentials, unique user ID, and account creation timestamp.
          </li>
          <li>
            <strong className="text-white">Session &amp; Musical Composition Data:</strong> session titles, chord
            progressions, symbolic MIDI/note events (pitch, timestamps, normalized amplitude), key/tonality, BPM,
            time signature, and optional session messages.
          </li>
          <li>
            <strong className="text-white">Community Preset Store (Optional &amp; Public):</strong> if you choose to
            publish an arrangement, your display name (<code>authorName</code>), preset title, description, genre, tags,
            and musical configuration become publicly visible to other users.
          </li>
          <li>
            <strong className="text-white">Microphone Audio (Processed Strictly Locally):</strong> live microphone input
            is analyzed exclusively in volatile memory on your device (via Web Audio API, YIN pitch detection, and local
            TensorFlow.js inference). <strong className="text-white">Raw audio recordings are never uploaded, stored, or
            transmitted to Requiem servers</strong>, nor used for biometric voiceprinting (Art. 11, LGPD).
          </li>
          <li>
            <strong className="text-white">Local Client Storage (No Tracking Cookies):</strong> Requiem does not use
            advertising or tracking cookies. We use <code>localStorage</code> strictly for essential functionality
            (authentication token <code>requiem_token</code> and local custom song/draft manifests).
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-white">3. Legal Bases for Processing (Art. 7, LGPD)</h3>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <strong className="text-white">Performance of a Contract (Art. 7, V):</strong> account registration,
            authentication, saving/exporting accompaniment sessions, and user-requested Preset Store publishing.
          </li>
          <li>
            <strong className="text-white">Consent (Art. 7, I):</strong> device microphone permission (revocable at any
            time via browser/OS settings) and voluntary publication of presets to the Community Store.
          </li>
          <li>
            <strong className="text-white">Legitimate Interest (Art. 7, IX; Art. 10):</strong> service security,
            abuse/fraud prevention, and API availability.
          </li>
          <li>
            <strong className="text-white">Legal Obligation (Art. 7, II):</strong> compliance with applicable Brazilian
            statutory or judicial requirements.
          </li>
        </ul>
      </section>

      <section className="space-y-1.5">
        <h3 className="text-sm font-semibold text-white">4. Data Sharing &amp; International Transfers (Art. 7, §5 &amp; Art. 33)</h3>
        <p>
          We do not sell or commercialize personal data. Data may be accessed only by authorized infrastructure/hosting
          processors under confidentiality obligations, by other users when you voluntarily publish a public preset, or by
          competent authorities when legally required. To deliver static piano samples (<code>tonejs.github.io</code>),
          neural model weights (<code>unpkg.com</code>), and showcase images (<code>images.unsplash.com</code>), your
          client sends standard HTTP requests that expose basic network metadata (such as IP address) to those CDNs. Any
          international data transfer complies with Article 33 of the LGPD.
        </p>
      </section>

      <section className="space-y-1.5">
        <h3 className="text-sm font-semibold text-white">5. Data Retention &amp; Deletion (Art. 15 &amp; Art. 16, LGPD)</h3>
        <p>
          Account, session, and preset data are retained while your account is active or until you delete specific
          sessions/presets or request full account deletion, except where retention is required by law (Art. 16).
          Microphone audio is discarded in real time and never persisted.
        </p>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-white">6. Your Rights Under the LGPD (Art. 18 &amp; Art. 20)</h3>
        <p>You may request, free of charge, via our DPO email:</p>
        <ul className="list-disc pl-5 space-y-1">
          <li>Confirmation of the existence of processing and access to your data (Art. 18, I–II);</li>
          <li>Correction of incomplete, inaccurate, or outdated data (Art. 18, III);</li>
          <li>Anonymization, blocking, or deletion of unnecessary or non-compliant data (Art. 18, IV);</li>
          <li>Data portability (Art. 18, V — including JSON session export in-app);</li>
          <li>Deletion of data processed with consent and revocation of consent (Art. 18, VI &amp; IX);</li>
          <li>Information about shared entities and the consequences of denying consent (Art. 18, VII–VIII);</li>
          <li>Review of solely automated decisions (Art. 20) and right to petition the ANPD (Art. 18, §1).</li>
        </ul>
        <p>
          Access and confirmation requests are fulfilled promptly in simplified form or within 15 days in full declaration
          (Art. 19, LGPD).
        </p>
      </section>

      <section className="space-y-1.5">
        <h3 className="text-sm font-semibold text-white">7. Children, Security &amp; Incident Notice (Art. 14, 46 &amp; 48)</h3>
        <p>
          Requiem is not directed to children under 13; minors require parental/guardian consent under Article 14 of the
          LGPD. We apply technical and administrative safeguards (Art. 46) and will notify the ANPD and affected users
          within a reasonable timeframe in the event of any security incident creating relevant risk or damage (Art. 48).
        </p>
      </section>
    </div>
  );
}

function TermsOfServiceContent() {
  return (
    <div className="space-y-4">
      <div>
        <h2 id="legal-modal-title" className="text-lg sm:text-xl font-semibold text-white">
          Terms of Service
        </h2>
        <p className="text-[11px] text-white/45 mt-1 font-mono">
          Last Updated: November 29, 2026 · Requiem Live Accompaniment Engine
        </p>
      </div>

      <p>
        By creating an account, signing in, or using <strong className="text-white">Requiem</strong>, you agree to be
        bound by these Terms of Service and our{' '}
        <strong className="text-white">Privacy Policy</strong>. If you do not agree, do not use the service.
      </p>

      <section className="space-y-1.5">
        <h3 className="text-sm font-semibold text-white">1. Eligibility</h3>
        <p>
          You must be at least 13 years old (or have verifiable authorization from a parent or legal guardian, in
          accordance with Brazilian law) to register and use Requiem.
        </p>
      </section>

      <section className="space-y-1.5">
        <h3 className="text-sm font-semibold text-white">2. Description of Service</h3>
        <p>
          Requiem is an intelligent musical accompaniment application offering real-time pitch tracking, neural harmony
          prediction, MIDI score following, audio-to-MIDI transcription, session persistence, and a Community Preset
          Store.
        </p>
      </section>

      <section className="space-y-1.5">
        <h3 className="text-sm font-semibold text-white">3. User Accounts</h3>
        <p>
          You agree to provide accurate registration details and to keep your password confidential. You are responsible
          for all activities performed under your account and must notify us promptly of any unauthorized access.
        </p>
      </section>

      <section className="space-y-1.5">
        <h3 className="text-sm font-semibold text-white">4. User Content, MIDI Files &amp; Intellectual Property</h3>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            You retain full ownership of your original musical compositions, arrangements, and saved sessions.
          </li>
          <li>
            By importing MIDI files or publishing presets to the Community Store, you represent that you hold all
            necessary rights or licenses to use and share that material without infringing third-party copyrights.
          </li>
          <li>
            When you publish a preset to the Community Store, you grant Requiem a non-exclusive, worldwide, revocable
            license to host, display, and allow other users to load your published preset with attribution to your
            display name, until you remove it.
          </li>
          <li>
            All Requiem software, neural harmony weights, interface designs, logos, and documentation remain the
            intellectual property of Requiem Labs.
          </li>
        </ul>
      </section>

      <section className="space-y-1.5">
        <h3 className="text-sm font-semibold text-white">5. Acceptable Use</h3>
        <p>
          You agree not to misuse Requiem, including attempting unauthorized access to backend APIs, disrupting service
          availability, automating bulk scraping, or publishing unlawful, infringing, or abusive content in the
          Community Preset Store.
        </p>
      </section>

      <section className="space-y-1.5">
        <h3 className="text-sm font-semibold text-white">6. Third-Party Services &amp; Hardware Access</h3>
        <p>
          Live accompaniment requires microphone access on your device (processed locally) and internet access to fetch
          external piano samples and neural pitch-detection assets. We are not responsible for third-party CDN downtime
          or hardware microphone limitations.
        </p>
      </section>

      <section className="space-y-1.5">
        <h3 className="text-sm font-semibold text-white">7. Disclaimer of Warranties &amp; Limitation of Liability</h3>
        <p>
          Requiem is provided on an &ldquo;as is&rdquo; and &ldquo;as available&rdquo; basis for creative, educational,
          and musical accompaniment purposes. While we strive for low latency and high harmonic accuracy, we do not
          warrant uninterrupted operation or error-free musical recognition. To the maximum extent permitted by Brazilian
          law, Requiem Labs shall not be liable for indirect or consequential damages arising from use of the service.
        </p>
      </section>

      <section className="space-y-1.5">
        <h3 className="text-sm font-semibold text-white">8. Termination &amp; Changes</h3>
        <p>
          You may stop using Requiem or request deletion of your account at any time. We may suspend or terminate
          accounts that violate these Terms or applicable law. Material updates to these Terms will be communicated in
          the application.
        </p>
      </section>

      <section className="space-y-1.5">
        <h3 className="text-sm font-semibold text-white">9. Governing Law &amp; Jurisdiction</h3>
        <p>
          These Terms are governed by the laws of the <strong className="text-white">Federative Republic of Brazil</strong>{' '}
          (including Law No. 13.709/2018 — LGPD and Law No. 12.965/2014 — Marco Civil da Internet). Any disputes shall
          be resolved before the competent Brazilian courts, without prejudice to mandatory consumer or data protection
          forums.
        </p>
      </section>
    </div>
  );
}
