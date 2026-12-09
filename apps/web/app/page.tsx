'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

type ScanListItem = {
  id: string;
  url: string;
  status: string;
  currentStage: string;
  createdAt: string;
  observationCount: number;
  scenarioCount: number;
  projectCount: number;
  errorMessage?: string | null;
};
type Scenario = {
  id: string;
  scenarioKey: string;
  title: string;
  description: string;
  category: string;
  priority: string;
  steps: Array<{
    kind: string;
    expected: string;
    evidenceId: string;
    viewportProjectIds: string[];
  }>;
  expectedResults: string[];
  evidenceIds: string[];
  evidenceClass: string;
  confidence: number;
  reviewStatus: string;
  risk: string;
};
type Observation = {
  id: string;
  viewportProjectId: string;
  title: string | null;
  screenshotArtifactId?: string;
  pageStatus: string;
  viewport?: { width: number; height: number; isMobile: boolean };
  headings: Array<{ level: number; text: string }>;
  elements: Array<{ type: string; accessibleName?: string; label?: string }>;
  documentOverflow?: boolean;
};
type RepairProposal = {
  id: string;
  testRunId: string;
  testResultId: string;
  sourceProjectId: string;
  appliedProjectId: string | null;
  rerunId: string | null;
  rerunStatus: string | null;
  testKey: string;
  projectName: string;
  failureCategory: string;
  status: string;
  attempt: number;
  reason: string;
  evidenceIds: string[];
  patch: { type: string; fromMs: number; toMs: number } | null;
  createdAt: string;
  reviewedAt: string | null;
  rerunCompletedAt: string | null;
};
type ScanDetail = {
  id: string;
  url: string;
  requirements: string;
  status: string;
  currentStage: string;
  errorMessage?: string | null;
  createdAt: string;
  viewportProjectIds?: string[];
  observations: Observation[];
  scenarios: Scenario[];
  stageEvents: Array<{
    id: string;
    stage: string;
    status: string;
    message: string;
    createdAt: string;
  }>;
  projects: Array<{
    id: string;
    version: number;
    status: string;
    zipUrl: string | null;
    createdAt: string;
    testRuns: Array<{
      id: string;
      status: string;
      summary?: Record<string, unknown> | null;
      reportUrl: string | null;
      createdAt: string;
      startedAt: string | null;
      completedAt: string | null;
      results: Array<{
        id: string;
        testKey: string;
        projectName: string;
        outcome: string;
        durationMs: number;
        error?: { message?: string } | null;
      }>;
      repairProposals: RepairProposal[];
    }>;
  }>;
  responsiveFindings?: Array<{
    id: string;
    type: string;
    severity: string;
    details: { message?: string; desktopOnly?: string[]; mobileOnly?: string[] };
    evidenceIds: string[];
  }>;
};

type ApiResponse<T> = T;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers || {}) },
    cache: 'no-store',
  });
  const body = (await response.json().catch(() => ({}))) as {
    error?: { message?: string };
    message?: string;
  };
  if (!response.ok)
    throw new Error(body.error?.message || body.message || `Request failed (${response.status}).`);
  return body as ApiResponse<T>;
}

function stageLabel(value: string) {
  return value
    .toLowerCase()
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function statusTone(value: string) {
  if (
    ['COMPLETED', 'SCENARIOS_READY', 'PROJECT_READY', 'READY', 'APPLIED', 'VERIFIED'].includes(
      value,
    )
  )
    return 'good';
  if (['FAILED', 'COMPLETED_WITH_ISSUES', 'UNRESOLVED', 'BUDGET_EXHAUSTED'].includes(value))
    return 'bad';
  if (
    ['QUEUED', 'RERUN_QUEUED', 'CREATED', 'CANCELLED', 'NEEDS_REVIEW', 'REJECTED'].includes(value)
  )
    return 'muted';
  return 'working';
}

function timeAgo(value: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function HomePage() {
  const [scans, setScans] = useState<ScanListItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ScanDetail | null>(null);
  const [url, setUrl] = useState('http://golden-site:8080');
  const [requirements, setRequirements] = useState('');
  const [authorized, setAuthorized] = useState(false);
  const [viewports, setViewports] = useState<string[]>([
    'desktop-chromium',
    'mobile-chromium',
    'mobile-webkit',
  ]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(
    null,
  );
  const [apiReady, setApiReady] = useState(false);
  const selectedIdRef = useRef<string | null>(null);
  const didAutoSelectRef = useRef(false);
  selectedIdRef.current = selectedId;

  const refresh = useCallback(async (explicitId?: string | null) => {
    try {
      const [list, health] = await Promise.all([
        api<ScanListItem[]>('/scans'),
        api<{ status: string }>('/health'),
      ]);
      setScans(list);
      setApiReady(health.status === 'ok');
      const id = explicitId !== undefined ? explicitId : selectedIdRef.current;
      if (id) {
        selectedIdRef.current = id;
        setSelectedId(id);
        setDetail(await api<ScanDetail>(`/scans/${id}`));
        return;
      }
      if (!didAutoSelectRef.current && list[0]) {
        didAutoSelectRef.current = true;
        selectedIdRef.current = list[0].id;
        setSelectedId(list[0].id);
        setDetail(await api<ScanDetail>(`/scans/${list[0].id}`));
      }
    } catch (error) {
      setApiReady(false);
      if (error instanceof Error && error.message !== 'Failed to fetch')
        setNotice({ kind: 'error', text: error.message });
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const approvedCount =
    detail?.scenarios.filter((scenario) => scenario.reviewStatus === 'approved').length ?? 0;
  const currentProject = detail?.projects[0];
  const latestRun = detail?.projects
    .flatMap((project) => project.testRuns)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  const scanIsActive = detail
    ? ![
        'COMPLETED',
        'COMPLETED_WITH_ISSUES',
        'FAILED',
        'CANCELLED',
        'SCENARIOS_READY',
        'PROJECT_READY',
      ].includes(detail.status)
    : false;

  async function submitScan(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    if (!authorized) {
      setNotice({
        kind: 'error',
        text: 'Confirm that you own or are authorized to test this staging page.',
      });
      return;
    }
    if (viewports.length === 0) {
      setNotice({ kind: 'error', text: 'Select at least one browser profile.' });
      return;
    }
    setBusy(true);
    try {
      const created = await api<{ scanId: string }>('/scans', {
        method: 'POST',
        body: JSON.stringify({
          url: url.trim(),
          requirements: requirements.trim(),
          authorizedToTest: true,
          viewportProjectIds: viewports,
        }),
      });
      didAutoSelectRef.current = true;
      selectedIdRef.current = created.scanId;
      setSelectedId(created.scanId);
      await refresh(created.scanId);
      setNotice({
        kind: 'success',
        text: 'Scan queued. Browser evidence will appear here as the worker progresses.',
      });
    } catch (error) {
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Could not create scan.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function chooseScan(id: string) {
    didAutoSelectRef.current = true;
    selectedIdRef.current = id;
    setSelectedId(id);
    try {
      setDetail(await api<ScanDetail>(`/scans/${id}`));
    } catch (error) {
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Could not load scan.',
      });
    }
  }

  function startNewScanForm() {
    didAutoSelectRef.current = true;
    selectedIdRef.current = null;
    setSelectedId(null);
    setDetail(null);
  }

  async function rescanFailed() {
    if (!detail || detail.status !== 'FAILED') return;
    setBusy(true);
    setNotice(null);
    try {
      const created = await api<{ scanId: string }>('/scans', {
        method: 'POST',
        body: JSON.stringify({
          url: detail.url,
          requirements: detail.requirements || '',
          authorizedToTest: true,
          viewportProjectIds:
            detail.viewportProjectIds && detail.viewportProjectIds.length
              ? detail.viewportProjectIds
              : viewports,
        }),
      });
      didAutoSelectRef.current = true;
      selectedIdRef.current = created.scanId;
      setSelectedId(created.scanId);
      await refresh(created.scanId);
      setNotice({
        kind: 'success',
        text: 'Re-scan queued with the same URL and browser profiles.',
      });
    } catch (error) {
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Could not re-scan.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function reviewScenario(
    scenarioId: string,
    reviewStatus: 'approved' | 'excluded' | 'needs_review',
  ) {
    if (!detail) return;
    try {
      await api(`/scans/${detail.id}/scenarios/${scenarioId}`, {
        method: 'PATCH',
        body: JSON.stringify({ reviewStatus }),
      });
      await refresh(detail.id);
      setNotice({ kind: 'success', text: `Scenario marked ${reviewStatus.replace('_', ' ')}.` });
    } catch (error) {
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Could not update scenario.',
      });
    }
  }

  async function generateProject() {
    if (!detail) return;
    setBusy(true);
    try {
      const result = await api<{ downloadUrl: string }>('/scans/' + detail.id + '/generate', {
        method: 'POST',
        body: '{}',
      });
      await refresh(detail.id);
      setNotice({
        kind: 'success',
        text: 'Independent Playwright project generated. You can download it or run the reviewed tests in the isolated worker.',
      });
      window.history.replaceState({}, '', window.location.pathname);
    } catch (error) {
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Project generation failed.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function executeProject(projectId: string) {
    setBusy(true);
    try {
      await api(`/projects/${projectId}/execute`, { method: 'POST', body: '{}' });
      await refresh(detail?.id);
      setNotice({ kind: 'success', text: 'Test run queued in the isolated runner.' });
    } catch (error) {
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Could not start test run.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function analyzeRepairs(executionId: string) {
    if (!detail) return;
    setBusy(true);
    try {
      await api<RepairProposal[]>(`/executions/${executionId}/repair-proposals`, {
        method: 'POST',
        body: '{}',
      });
      await refresh(detail.id);
      setNotice({
        kind: 'info',
        text: 'Failure analysis is complete. Any code change requires your explicit review and creates a new project version.',
      });
    } catch (error) {
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Could not analyze this execution.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function reviewRepair(proposalId: string, action: 'approve' | 'reject') {
    if (!detail) return;
    setBusy(true);
    try {
      await api(`/repair-proposals/${proposalId}/${action}`, { method: 'POST', body: '{}' });
      await refresh(detail.id);
      setNotice({
        kind: 'success',
        text:
          action === 'approve'
            ? 'Repair applied to a new project version; the original remains unchanged.'
            : 'Repair proposal rejected; the original project remains unchanged.',
      });
    } catch (error) {
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Could not review this repair proposal.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function rerunRepair(proposalId: string) {
    if (!detail) return;
    setBusy(true);
    try {
      await api(`/repair-proposals/${proposalId}/rerun`, { method: 'POST', body: '{}' });
      await refresh(detail.id);
      setNotice({
        kind: 'success',
        text: 'Queued a bounded rerun of only the affected scenario and browser profile.',
      });
    } catch (error) {
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Could not queue the bounded repair rerun.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function cancelScan() {
    if (!detail) return;
    try {
      await api(`/scans/${detail.id}/cancel`, { method: 'POST', body: '{}' });
      await refresh(detail.id);
      setNotice({ kind: 'info', text: 'Cancellation requested.' });
    } catch (error) {
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Could not cancel scan.',
      });
    }
  }

  async function deleteScan(scanId: string) {
    if (
      !window.confirm(
        'Delete this scan and its evidence, projects, and reports? This cannot be undone.',
      )
    )
      return;
    setBusy(true);
    setNotice(null);
    try {
      await api(`/scans/${scanId}`, { method: 'DELETE' });
      const wasSelected = selectedIdRef.current === scanId;
      if (wasSelected) {
        didAutoSelectRef.current = true;
        selectedIdRef.current = null;
        setSelectedId(null);
        setDetail(null);
      }
      const list = await api<ScanListItem[]>('/scans');
      setScans(list);
      if (wasSelected && list[0]) {
        await chooseScan(list[0].id);
      }
      setNotice({ kind: 'success', text: 'Scan deleted.' });
    } catch (error) {
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Could not delete scan.',
      });
    } finally {
      setBusy(false);
    }
  }

  function toggleViewport(id: string) {
    setViewports((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }

  const statusText = useMemo(
    () => (detail ? stageLabel(detail.currentStage || detail.status) : 'Ready for a scan'),
    [detail],
  );

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">A</div>
          <div>
            <strong>Test Architect</strong>
            <span>LOCAL WORKSPACE</span>
          </div>
        </div>
        <div className="nav-label">WORKSPACE</div>
        <button
          className={`side-link ${detail ? 'active' : ''}`}
          onClick={() => {
            if (scans[0]) void chooseScan(scans[0].id);
          }}
        >
          <span className="side-icon">▦</span>Overview
        </button>
        <button
          className={`side-link ${!detail ? 'active' : ''}`}
          onClick={startNewScanForm}
        >
          <span className="side-icon">＋</span>New scan
        </button>
        <div className="nav-label recent-label">
          RECENT SCANS <span>{scans.length}</span>
        </div>
        <div className="scan-list">
          {scans.length === 0 && (
            <div className="empty-side">Your completed and active scans will show here.</div>
          )}
          {scans.map((scan) => (
            <div
              key={scan.id}
              className={`scan-list-item ${selectedId === scan.id ? 'selected' : ''}`}
            >
              <button
                type="button"
                className="scan-list-select"
                onClick={() => void chooseScan(scan.id)}
              >
                <span className={`tiny-dot ${statusTone(scan.status)}`} />
                <span className="scan-list-copy">
                  <strong>{scan.url.replace(/^https?:\/\//, '').slice(0, 25)}</strong>
                  <small>
                    {stageLabel(scan.status)} · {timeAgo(scan.createdAt)}
                  </small>
                </span>
              </button>
              <button
                type="button"
                className="scan-list-delete"
                aria-label={`Delete scan ${scan.url}`}
                disabled={busy}
                onClick={(event) => {
                  event.stopPropagation();
                  void deleteScan(scan.id);
                }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <div className="sidebar-bottom">
          <div className={`connection-dot ${apiReady ? 'online' : ''}`} />
          <div>
            <strong>{apiReady ? 'Local services connected' : 'Waiting for local API'}</strong>
            <small>{apiReady ? 'API · PostgreSQL · Redis' : 'Start infra + API to scan'}</small>
          </div>
          <span className="local-badge">LOCAL</span>
        </div>
      </aside>

      <section className="main-area">
        <header className="topbar">
          <div className="breadcrumb">
            Workspace <span>/</span> <strong>Overview</strong>
          </div>
          <div className="topbar-right">
            <span className="privacy-pill">
              <span className="lock-icon">▣</span> Local-first · API key stays on server
            </span>
            <div className="avatar">QA</div>
          </div>
        </header>
        <div className="content-wrap">
          <div className="hero-row">
            <div>
              <p className="eyebrow">EVIDENCE BEFORE ASSERTIONS</p>
              <h1>Test a page, not assumptions.</h1>
              <p className="hero-copy">
                Inspect one authorized staging page, review the evidence-backed checks, then export
                an independent Playwright project.
              </p>
            </div>
            <div className="hero-stat">
              <div className="stat-orbit">✦</div>
              <div>
                <strong>{scans.length}</strong>
                <span>local scans</span>
              </div>
            </div>
          </div>

          {!apiReady && (
            <div className="service-banner">
              <div className="banner-icon">!</div>
              <div>
                <strong>Local services are not connected yet.</strong>
                <p>
                  Copy <code>.env.example</code> to <code>.env</code>, start PostgreSQL + Redis +
                  the browser workers, then run the API. See the README for Windows PowerShell
                  steps.
                </p>
              </div>
            </div>
          )}
          {notice && (
            <div className={`notice ${notice.kind}`} role="status">
              <span>{notice.kind === 'success' ? '✓' : notice.kind === 'error' ? '!' : 'i'}</span>
              <p>{notice.text}</p>
              <button aria-label="Dismiss notice" onClick={() => setNotice(null)}>
                ×
              </button>
            </div>
          )}

          <div className={`work-grid ${detail ? 'viewing-scan' : ''}`}>
            {!detail && (
              <section className="card scan-form-card">
                <div className="card-heading">
                  <div>
                    <p className="eyebrow">START A NEW RUN</p>
                    <h2>Inspect a webpage</h2>
                  </div>
                  <span className="step-number">01</span>
                </div>
                <form onSubmit={submitScan}>
                  <label className="field-label" htmlFor="target-url">
                    Target URL <span className="required">Required</span>
                  </label>
                  <div className="url-field">
                    <span className="url-prefix">↗</span>
                    <input
                      id="target-url"
                      type="url"
                      required
                      value={url}
                      onChange={(event) => setUrl(event.target.value)}
                      placeholder="https://staging.example.com/page"
                    />
                    <button
                      type="button"
                      className="fixture-btn"
                      onClick={() => setUrl('http://golden-site:8080')}
                      title="Use the built-in fixture"
                    >
                      Use fixture
                    </button>
                  </div>
                  <p className="field-hint">
                    Use a public test/staging page you control. Private and localhost targets are
                    blocked unless explicitly allowlisted.
                  </p>
                  <label className="field-label" htmlFor="requirements">
                    What should this page do? <span className="optional">Optional</span>
                  </label>
                  <textarea
                    id="requirements"
                    value={requirements}
                    onChange={(event) => setRequirements(event.target.value)}
                    maxLength={3000}
                    placeholder="Add an acceptance criterion only if you know the expected behavior. Example: “Selecting a size updates the visible size label.”"
                    rows={3}
                  />
                  <div className="field-hint right-align">
                    {requirements.length}/3000 · Avoid secrets or customer data.
                  </div>
                  <div className="field-label viewport-label">
                    Browser profiles <span className="optional">Desktop + mobile</span>
                  </div>
                  <div className="viewport-options">
                    {(
                      [
                        ['desktop-chromium', 'Desktop', 'Chromium · 1440 × 900', '▣'],
                        ['mobile-chromium', 'Mobile Android', 'Chromium · Pixel emulation', '▯'],
                        ['mobile-webkit', 'Mobile iOS', 'WebKit · iPhone emulation', '▯'],
                      ] as const
                    ).map(([id, label, sub, icon]) => (
                      <button
                        key={id}
                        type="button"
                        className={`viewport-chip ${viewports.includes(id) ? 'checked' : ''}`}
                        onClick={() => toggleViewport(id)}
                      >
                        <span className="device-icon">{icon}</span>
                        <span>
                          <strong>{label}</strong>
                          <small>{sub}</small>
                        </span>
                        <span className="checkmark">{viewports.includes(id) ? '✓' : ''}</span>
                      </button>
                    ))}
                  </div>
                  <label className="authorize-check">
                    <input
                      type="checkbox"
                      checked={authorized}
                      onChange={(event) => setAuthorized(event.target.checked)}
                    />
                    <span>
                      I own or am authorized to test this target. I will not submit forms or trigger
                      external actions.
                    </span>
                  </label>
                  <button
                    className="primary-button full-width"
                    type="submit"
                    disabled={busy || !apiReady}
                  >
                    <span>{busy ? 'Queueing scan…' : 'Start page inspection'}</span>
                    <span className="button-arrow">→</span>
                  </button>
                  <div className="form-footnote">
                    <span className="spark">✦</span> Page text is treated as untrusted evidence; AI
                    cannot execute actions.
                  </div>
                </form>
              </section>
            )}

            <section className="card run-card">
              <div className="card-heading">
                <div>
                  <p className="eyebrow">SCAN PIPELINE</p>
                  <h2>{detail ? 'Current scan' : 'Your workspace'}</h2>
                </div>
                {detail && (
                  <span className={`status-pill ${statusTone(detail.status)}`}>
                    <span />
                    {stageLabel(detail.status)}
                  </span>
                )}
              </div>
              {!detail ? (
                <div className="workspace-empty">
                  <div className="empty-illustration">
                    <div className="empty-window">
                      <span />
                      <span />
                      <span />
                      <div className="empty-line" />
                      <div className="empty-line short" />
                    </div>
                    <div className="empty-check">✓</div>
                  </div>
                  <strong>Ready when you are</strong>
                  <p>
                    Launch an inspection to capture rendered-page evidence, responsive differences
                    and reviewable scenarios.
                  </p>
                  <div className="checklist">
                    <span>
                      <i>✓</i> One submitted page only
                    </span>
                    <span>
                      <i>✓</i> Desktop + mobile observations
                    </span>
                    <span>
                      <i>✓</i> Human approval before test generation
                    </span>
                  </div>
                </div>
              ) : (
                <>
                  <div className="selected-url">
                    <span className="url-icon">↗</span>
                    <span>{detail.url}</span>
                    <button onClick={() => void refresh(detail.id)} aria-label="Refresh scan">
                      ↻
                    </button>
                  </div>
                  <div className="progress-track">
                    <div
                      className={`progress-fill ${scanIsActive ? 'animated' : ''}`}
                      style={{
                        width:
                          detail.status === 'QUEUED'
                            ? '8%'
                            : detail.status === 'INSPECTING'
                              ? '34%'
                              : detail.status === 'GENERATING_SCENARIOS'
                                ? '72%'
                                : [
                                      'SCENARIOS_READY',
                                      'PROJECT_READY',
                                      'COMPLETED',
                                      'COMPLETED_WITH_ISSUES',
                                    ].includes(detail.status)
                                  ? '100%'
                                  : '100%',
                      }}
                    />
                  </div>
                  <div className="pipeline-list">
                    {['QUEUED', 'INSPECTING', 'GENERATING_SCENARIOS', 'SCENARIOS_READY'].map(
                      (stage, index) => {
                        const found = detail.stageEvents.some(
                          (event) => event.stage === stage && event.status === 'COMPLETED',
                        );
                        const current = detail.currentStage === stage;
                        return (
                          <div
                            className={`pipeline-step ${found ? 'done' : current ? 'current' : ''}`}
                            key={stage}
                          >
                            <div className="pipeline-marker">{found ? '✓' : index + 1}</div>
                            <div className="pipeline-copy">
                              <strong>{stageLabel(stage)}</strong>
                              <small>
                                {stage === 'QUEUED'
                                  ? 'Queued for an isolated browser worker'
                                  : stage === 'INSPECTING'
                                    ? `${detail.observations.length} viewport observation(s) captured`
                                    : stage === 'GENERATING_SCENARIOS'
                                      ? 'Evidence-linked checks are being prepared'
                                      : `${detail.scenarios.length} scenarios ready for review`}
                              </small>
                            </div>
                            {current && <span className="mini-spinner" />}
                          </div>
                        );
                      },
                    )}
                  </div>
                  {detail.errorMessage && (
                    <div className="error-box">
                      <strong>Scan stopped</strong>
                      <p>{detail.errorMessage}</p>
                    </div>
                  )}
                  <div className="run-actions">
                    {scanIsActive && (
                      <button
                        className="text-button cancel-button"
                        onClick={() => void cancelScan()}
                      >
                        Cancel scan
                      </button>
                    )}
                    {detail.status === 'FAILED' && (
                      <button
                        className="primary-button"
                        disabled={busy || !apiReady}
                        onClick={() => void rescanFailed()}
                      >
                        {busy ? 'Queueing re-scan…' : 'Re-scan this page'}
                        <span className="button-arrow">→</span>
                      </button>
                    )}
                    <button
                      className="text-button delete-button"
                      disabled={busy || !apiReady}
                      onClick={() => void deleteScan(detail.id)}
                    >
                      Delete scan
                    </button>
                  </div>
                </>
              )}
            </section>
          </div>

          {detail && (
            <>
              <section className="section-block">
                <div className="section-heading">
                  <div>
                    <p className="eyebrow">OBSERVATIONS</p>
                    <h2>Viewport evidence</h2>
                    <p>
                      Captured from independent browser contexts; screenshots and text are evidence,
                      not a complete specification.
                    </p>
                  </div>
                  <span className="count-bubble">{detail.observations.length}</span>
                </div>
                {detail.observations.length === 0 ? (
                  <div className="empty-card">
                    Evidence will appear after the browser worker completes inspection.
                  </div>
                ) : (
                  <div className="observation-grid">
                    {detail.observations.map((observation) => (
                      <article className="observation-card" key={observation.id}>
                        <div className="observation-top">
                          <div>
                            <span className="observation-icon">
                              {observation.viewportProjectId === 'desktop-chromium' ? '▣' : '▯'}
                            </span>
                            <strong>{stageLabel(observation.viewportProjectId)}</strong>
                          </div>
                          <span
                            className={`status-pill ${observation.pageStatus === 'loaded' ? 'good' : 'bad'}`}
                          >
                            {observation.pageStatus}
                          </span>
                        </div>
                        {observation.screenshotArtifactId ? (
                          <div className="screenshot-block">
                            <div className="screenshot-frame">
                              <img
                                src={`/api/v1/artifacts/${observation.screenshotArtifactId}/download`}
                                alt={`Full-page screenshot for ${observation.viewportProjectId}`}
                              />
                            </div>
                            <a
                              className="screenshot-open"
                              href={`/api/v1/artifacts/${observation.screenshotArtifactId}/download`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Open full screenshot ↗
                            </a>
                          </div>
                        ) : (
                          <div className="screenshot-placeholder">
                            <span>▧</span>
                            <small>Screenshot unavailable</small>
                          </div>
                        )}
                        <h3>{observation.title || 'Page title unavailable'}</h3>
                        <div className="observation-meta">
                          {observation.viewport && (
                            <span>
                              {observation.viewport.width}×{observation.viewport.height} viewport
                            </span>
                          )}
                          <span>{(observation.headings ?? []).length} headings</span>
                          <span>{(observation.elements ?? []).length} controls</span>
                          {observation.documentOverflow && (
                            <span className="warning-tag">Possible overflow</span>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>

              {detail.responsiveFindings && detail.responsiveFindings.length > 0 && (
                <section className="section-block">
                  <div className="section-heading">
                    <div>
                      <p className="eyebrow">RESPONSIVE CHECKS</p>
                      <h2>Differences to review</h2>
                      <p>Findings are heuristic; a difference is not automatically a defect.</p>
                    </div>
                  </div>
                  <div className="finding-grid">
                    {detail.responsiveFindings.map((finding) => (
                      <div className="finding-card" key={finding.id}>
                        <span className={`finding-symbol ${finding.severity}`}>
                          {finding.severity === 'low' ? '!' : '↔'}
                        </span>
                        <div>
                          <strong>{stageLabel(finding.type)}</strong>
                          <p>
                            {finding.details?.message ||
                              'Visible controls differ across selected viewport profiles.'}
                          </p>
                          <small>{finding.evidenceIds.length} evidence ref(s)</small>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {detail.scenarios.length > 0 && (
                <section className="section-block">
                  <div className="section-heading">
                    <div>
                      <p className="eyebrow">HUMAN REVIEW REQUIRED</p>
                      <h2>Generated scenarios</h2>
                      <p>
                        Each executable check must match captured evidence. Confidence is a model
                        estimate, not a probability.
                      </p>
                    </div>
                    <div className="scenario-count">
                      <strong>{detail.scenarios.length}</strong>
                      <span>scenarios</span>
                    </div>
                  </div>
                  <div className="scenario-list">
                    {detail.scenarios.map((scenario) => (
                      <article className="scenario-card" key={scenario.id}>
                        <div className="scenario-main">
                          <div className="scenario-icon">
                            {scenario.category === 'smoke' ? '◉' : '⌘'}
                          </div>
                          <div className="scenario-copy">
                            <div className="scenario-title-row">
                              <h3>{scenario.title}</h3>
                              <span className={`evidence-badge ${scenario.evidenceClass}`}>
                                {scenario.evidenceClass.replaceAll('_', ' ')}
                              </span>
                            </div>
                            <p>{scenario.description || scenario.expectedResults.join(' ')}</p>
                            <div className="scenario-meta">
                              <span>{scenario.category}</span>
                              <span>{scenario.priority} priority</span>
                              <span>{scenario.evidenceIds.length} evidence ref(s)</span>
                              <span>
                                confidence estimate {Math.round(scenario.confidence * 100)}%
                              </span>
                            </div>
                            <div className="scenario-assertion">
                              {scenario.steps.map((step) => (
                                <span key={step.evidenceId}>
                                  ✓ {step.kind.replaceAll('_', ' ')}: “{step.expected}”
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>
                        <div className="scenario-actions">
                          {scenario.reviewStatus === 'approved' ? (
                            <span className="approved-label">✓ Approved</span>
                          ) : scenario.reviewStatus === 'excluded' ? (
                            <span className="excluded-label">Excluded</span>
                          ) : (
                            <>
                              <button
                                className="approve-button"
                                onClick={() => void reviewScenario(scenario.id, 'approved')}
                              >
                                Approve
                              </button>
                              <button
                                className="exclude-button"
                                onClick={() => void reviewScenario(scenario.id, 'excluded')}
                              >
                                Exclude
                              </button>
                            </>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                  <div className="review-footer">
                    <div>
                      <strong>{approvedCount} approved</strong>
                      <span> · Only read-only, evidence-backed assertions are exported.</span>
                    </div>
                    <button
                      className="primary-button"
                      disabled={busy || approvedCount === 0}
                      onClick={() => void generateProject()}
                    >
                      {busy ? 'Generating…' : 'Generate Playwright project'}
                      <span className="button-arrow">→</span>
                    </button>
                  </div>
                </section>
              )}

              {currentProject && (
                <section className="section-block">
                  <div className="section-heading">
                    <div>
                      <p className="eyebrow">INDEPENDENT EXPORT</p>
                      <h2>Playwright project · v{currentProject.version}</h2>
                      <p>
                        Runs after extraction without this app. Set <code>BASE_URL</code> in the
                        generated project to your authorized staging page.
                      </p>
                    </div>
                    <span className={`status-pill ${statusTone(currentProject.status)}`}>
                      <span />
                      {stageLabel(currentProject.status)}
                    </span>
                  </div>
                  <div className="project-card">
                    <div className="project-icon">TS</div>
                    <div className="project-info">
                      <strong>TypeScript · Playwright Test</strong>
                      <p>Three browser profiles · JSON + HTML reports · Network policy included</p>
                    </div>
                    {currentProject.zipUrl && (
                      <a className="secondary-button" href={currentProject.zipUrl}>
                        Download ZIP <span>↓</span>
                      </a>
                    )}
                    {['READY', 'COMPLETED', 'COMPLETED_WITH_ISSUES', 'FAILED'].includes(
                      currentProject.status,
                    ) && (
                      <button
                        className="primary-button"
                        disabled={busy}
                        onClick={() => void executeProject(currentProject.id)}
                      >
                        Run reviewed tests <span className="button-arrow">→</span>
                      </button>
                    )}
                  </div>
                  {latestRun && (
                    <div className="run-result">
                      <div className="run-result-title">
                        <strong>Latest execution</strong>
                        <span className={`status-pill ${statusTone(latestRun.status)}`}>
                          {stageLabel(latestRun.status)}
                        </span>
                        {latestRun.reportUrl && (
                          <a className="secondary-button" href={latestRun.reportUrl}>
                            Download report + artifacts ↓
                          </a>
                        )}
                      </div>
                      {latestRun.summary ? (
                        <div className="result-stats">
                          {[
                            ['Total', latestRun.summary.total],
                            ['Passed', latestRun.summary.passed],
                            ['Failed', latestRun.summary.failed],
                            ['Skipped', latestRun.summary.skipped],
                          ].map(([label, value]) => (
                            <div key={String(label)}>
                              <strong>{String(value ?? '—')}</strong>
                              <span>{String(label)}</span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                      {latestRun.results
                        .filter((result) => result.outcome === 'failed')
                        .map((result) => (
                          <div className="failed-result" key={result.id}>
                            <strong>{result.testKey}</strong>
                            <span>{result.projectName}</span>
                            <p>{result.error?.message || 'Assertion did not pass.'}</p>
                          </div>
                        ))}
                      {latestRun.results.some((result) => result.outcome === 'failed') &&
                        latestRun.repairProposals.every(
                          (proposal) => proposal.testRunId !== latestRun.id,
                        ) && (
                          <button
                            className="secondary-button repair-analyze"
                            disabled={busy}
                            onClick={() => void analyzeRepairs(latestRun.id)}
                          >
                            Diagnose failure · review repair options
                          </button>
                        )}
                      {latestRun.repairProposals.length > 0 && (
                        <div className="repair-list">
                          <h3>Failure diagnosis & repair history</h3>
                          {latestRun.repairProposals.map((proposal) => (
                            <article className="repair-card" key={proposal.id}>
                              <div className="repair-card-head">
                                <strong>{stageLabel(proposal.failureCategory)}</strong>
                                <span className={`status-pill ${statusTone(proposal.status)}`}>
                                  {stageLabel(proposal.status)}
                                </span>
                              </div>
                              <p className="repair-test-name">
                                {proposal.testKey} · {proposal.projectName}
                              </p>
                              <p>{proposal.reason}</p>
                              {proposal.patch && (
                                <div className="patch-preview">
                                  <strong>Proposed patch · attempt {proposal.attempt}</strong>
                                  <code>
                                    playwright.config.ts: assertion timeout {proposal.patch.fromMs}{' '}
                                    ms → {proposal.patch.toMs} ms
                                  </code>
                                  <small>Expected text and assertion remain unchanged.</small>
                                </div>
                              )}
                              {proposal.evidenceIds.length > 0 && (
                                <small className="repair-evidence">
                                  Evidence refs: {proposal.evidenceIds.join(', ')}
                                </small>
                              )}
                              {proposal.status === 'PROPOSED' && (
                                <div className="repair-actions">
                                  <button
                                    className="approve-button"
                                    disabled={busy}
                                    onClick={() => void reviewRepair(proposal.id, 'approve')}
                                  >
                                    Apply to a new version
                                  </button>
                                  <button
                                    className="exclude-button"
                                    disabled={busy}
                                    onClick={() => void reviewRepair(proposal.id, 'reject')}
                                  >
                                    Reject
                                  </button>
                                </div>
                              )}
                              {proposal.status === 'APPLIED' && (
                                <div className="repair-actions">
                                  <button
                                    className="primary-button"
                                    disabled={busy}
                                    onClick={() => void rerunRepair(proposal.id)}
                                  >
                                    Rerun only this test/profile
                                  </button>
                                  <span>Original project preserved</span>
                                </div>
                              )}
                            </article>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}
            </>
          )}

          <footer className="page-footer">
            <span>
              AI Web Test Architect <b>·</b> Local MVP
            </span>
            <span>Evidence-backed tests · no 100% accuracy claim</span>
          </footer>
        </div>
      </section>
    </main>
  );
}
