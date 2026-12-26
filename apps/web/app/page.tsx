import Link from 'next/link';

function IconGrid() {
  return (
    <svg
      className="ui-icon"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </svg>
  );
}

function IconEye() {
  return (
    <svg
      className="ui-icon"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function IconCheck() {
  return (
    <svg
      className="ui-icon"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function IconCode() {
  return (
    <svg
      className="ui-icon"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d="m8 8-4 4 4 4M16 8l4 4-4 4" />
    </svg>
  );
}

function IconShield() {
  return (
    <svg
      className="ui-icon"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d="M12 3 4 7v5c0 5 3.5 8.5 8 9 4.5-.5 8-4 8-9V7z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

function IconArrow() {
  return (
    <svg
      className="ui-icon"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

const features = [
  {
    title: 'Inspect one page',
    copy: 'Capture desktop and mobile evidence from an authorized staging URL — no crawling, no form submits.',
    Icon: IconEye,
  },
  {
    title: 'Review before assert',
    copy: 'Scenarios stay human-gated. Approve only what the rendered evidence actually supports.',
    Icon: IconCheck,
  },
  {
    title: 'Export Playwright',
    copy: 'Generate a standalone TypeScript project you can run outside this app with your own BASE_URL.',
    Icon: IconCode,
  },
];

const steps = [
  { n: '01', label: 'Point at a staging URL' },
  { n: '02', label: 'Review viewport evidence' },
  { n: '03', label: 'Approve scenarios' },
  { n: '04', label: 'Download & run tests' },
];

export default function LandingPage() {
  return (
    <div className="landing">
      <div className="landing-bg" aria-hidden="true">
        <span className="landing-orb landing-orb-a" />
        <span className="landing-orb landing-orb-b" />
        <span className="landing-orb landing-orb-c" />
        <span className="landing-grid" />
      </div>

      <header className="landing-nav glass-panel">
        <div className="landing-brand">
          <span className="landing-mark">TA</span>
          <div>
            <strong>Test Architect</strong>
            <span>AI Web Test Architect</span>
          </div>
        </div>
        <nav className="landing-nav-links" aria-label="Landing">
          <a href="#features">Capabilities</a>
          <a href="#flow">Flow</a>
          <Link className="landing-nav-cta" href="/workspace">
            Open workspace <IconArrow />
          </Link>
        </nav>
      </header>

      <main>
        <section className="landing-hero">
          <p className="landing-eyebrow">LOCAL-FIRST · EVIDENCE BEFORE ASSERTIONS</p>
          <h1>
            Test Architect
            <span>Build Playwright coverage from what the page actually shows.</span>
          </h1>
          <p className="landing-lead">
            Inspect one authorized webpage, review evidence-backed scenarios, then export an
            independent TypeScript project — keys stay on your server.
          </p>
          <div className="landing-cta-row">
            <Link className="landing-btn-primary" href="/workspace">
              Launch workspace <IconArrow />
            </Link>
            <a className="landing-btn-ghost glass-panel" href="#features">
              See how it works
            </a>
          </div>
          <div className="landing-trust glass-panel">
            <IconShield />
            <span>No product sign-in · No crawl · API keys never in the browser</span>
          </div>
        </section>

        <section className="landing-features" id="features">
          <div className="landing-section-head">
            <p className="landing-eyebrow">CAPABILITIES</p>
            <h2>Modern workflow, grounded in evidence</h2>
          </div>
          <div className="landing-feature-grid">
            {features.map(({ title, copy, Icon }) => (
              <article className="glass-card landing-feature-card" key={title}>
                <div className="landing-feature-icon">
                  <Icon />
                </div>
                <h3>{title}</h3>
                <p>{copy}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="landing-flow" id="flow">
          <div className="glass-card landing-flow-card">
            <div className="landing-section-head">
              <p className="landing-eyebrow">FLOW</p>
              <h2>Four steps from URL to runnable tests</h2>
            </div>
            <ol className="landing-steps">
              {steps.map((step) => (
                <li key={step.n}>
                  <span>{step.n}</span>
                  <strong>{step.label}</strong>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="landing-closing">
          <div className="glass-card landing-closing-card">
            <div className="landing-closing-copy">
              <p className="landing-eyebrow">READY LOCALLY</p>
              <h2>Open the workspace and inspect a page you control.</h2>
              <p>
                Prefer the golden fixture for a smoke path, or paste your staging URL after you
                confirm authorization.
              </p>
            </div>
            <Link className="landing-btn-primary" href="/workspace">
              <IconGrid /> Enter workspace
            </Link>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <span>AI Web Test Architect · Local MVP</span>
        <span>Evidence-backed tests · no 100% accuracy claim</span>
      </footer>
    </div>
  );
}
