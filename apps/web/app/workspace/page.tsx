'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ThemeToggle } from '../components/theme-toggle';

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
    value?: string;
    minCount?: number;
    evidenceId: string;
    viewportProjectIds: string[];
  }>;
  expectedResults: string[];
  evidenceIds: string[];
  evidenceClass: string;
  confidence: number;
  reviewStatus: string;
  executable: boolean;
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
  scenarioPrompt?: string;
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
    throw Object.assign(
      new Error(body.error?.message || body.message || `Request failed (${response.status}).`),
      { status: response.status },
    );
  return body as T;
}

const PIPELINE = ['QUEUED', 'INSPECTING', 'GENERATING_SCENARIOS', 'SCENARIOS_READY'];
// The API cancels scans only; a test run always finishes.
const CANCELLABLE = PIPELINE.slice(0, 3);
const isUnfinished = (status: string) => ['QUEUED', 'RUNNING'].includes(status);
const POLL_MS = 2500;
const SCAN_PAGE = 30;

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

function Icon({ children }: { children: React.ReactNode }) {
  return (
    <svg
      className="ui-icon"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

const Icons = {
  overview: () => (
    <Icon>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </Icon>
  ),
  plus: () => (
    <Icon>
      <path d="M12 5v14M5 12h14" />
    </Icon>
  ),
  menu: () => (
    <Icon>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </Icon>
  ),
  lock: () => (
    <Icon>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </Icon>
  ),
  link: () => (
    <Icon>
      <path d="M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L10.7 5.23" />
      <path d="M14 11a5 5 0 0 0-7.07 0L4.81 13.12a5 5 0 0 0 7.07 7.07L13.3 18.77" />
    </Icon>
  ),
  external: () => (
    <Icon>
      <path d="M14 5h5v5M19 5l-9 9" />
      <path d="M10 5H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4" />
    </Icon>
  ),
  refresh: () => (
    <Icon>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </Icon>
  ),
  chevron: () => (
    <Icon>
      <path d="M6 9l6 6 6-6" />
    </Icon>
  ),
  pipeline: () => (
    <Icon>
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="12" r="2.5" />
      <circle cx="6" cy="18" r="2.5" />
      <path d="M8.5 7.5 15.5 11M8.5 16.5 15.5 13" />
    </Icon>
  ),
  desktop: () => (
    <Icon>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </Icon>
  ),
  mobile: () => (
    <Icon>
      <rect x="7" y="2" width="10" height="20" rx="2" />
      <path d="M11 18h2" />
    </Icon>
  ),
  camera: () => (
    <Icon>
      <path d="M4 8h3l2-2h6l2 2h3v11H4z" />
      <circle cx="12" cy="13" r="3.5" />
    </Icon>
  ),
  check: () => (
    <Icon>
      <path d="M20 6 9 17l-5-5" />
    </Icon>
  ),
  alert: () => (
    <Icon>
      <path d="M12 9v4M12 17h.01" />
      <path d="M10.3 4.3 2.8 17.5A2 2 0 0 0 4.5 20.5h15a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0z" />
    </Icon>
  ),
  shield: () => (
    <Icon>
      <path d="M12 3 4 7v5c0 5 3.5 8.5 8 9 4.5-.5 8-4 8-9V7z" />
      <path d="m9 12 2 2 4-4" />
    </Icon>
  ),
  activity: () => (
    <Icon>
      <path d="M3 12h4l3-7 4 14 3-7h4" />
    </Icon>
  ),
  scenario: () => (
    <Icon>
      <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
      <rect x="9" y="3" width="6" height="4" rx="1" />
      <path d="M9 12h6M9 16h4" />
    </Icon>
  ),
  code: () => (
    <Icon>
      <path d="m8 8-4 4 4 4M16 8l4 4-4 4" />
    </Icon>
  ),
};

export default function HomePage() {
  const [scans, setScans] = useState<ScanListItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ScanDetail | null>(null);
  const [url, setUrl] = useState('http://golden-site:8080');
  const [requirements, setRequirements] = useState('');
  const [scenarioPrompt, setScenarioPrompt] = useState('');
  const [composingPrompt, setComposingPrompt] = useState(false);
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
  const [provider, setProvider] = useState('');
  const [listedAt, setListedAt] = useState<Date | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [scanLimit, setScanLimit] = useState(SCAN_PAGE);
  const scanLimitRef = useRef(scanLimit);
  scanLimitRef.current = scanLimit;
  const [navOpen, setNavOpen] = useState(false);
  const [view, setView] = useState<'overview' | 'new' | 'scan'>('overview');
  const [pipelineOpen, setPipelineOpen] = useState(true);
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;
  const pollFastRef = useRef(true);

  const refresh = useCallback(async (explicitId?: string | null) => {
    // Separate requests: without Redis the health check fails, but the scans can still be read.
    // The banner reports failures; a notice would come back on every poll.
    const [listed] = await Promise.all([
      api<ScanListItem[]>(`/scans?limit=${scanLimitRef.current}`).then(
        (list) => {
          setScans(list);
          setListedAt(new Date());
          return true;
        },
        () => false,
      ),
      api<{ scenarioProvider: string }>('/health').then(
        (health) => {
          setApiReady(true);
          setProvider(health.scenarioProvider);
        },
        () => setApiReady(false),
      ),
    ]);
    setListFailed(!listed);
    if (!listed) return;
    const id = explicitId !== undefined ? explicitId : selectedIdRef.current;
    if (!id) return;
    selectedIdRef.current = id;
    setSelectedId(id);
    try {
      const next = await api<ScanDetail>(`/scans/${id}`);
      // Another scan may have been selected while this was loading.
      if (selectedIdRef.current === id) setDetail(next);
    } catch (error) {
      if (selectedIdRef.current !== id) return;
      if ([400, 404].includes((error as { status?: number }).status ?? 0)) showOverview();
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Could not load scan.',
      });
    }
  }, []);

  useEffect(() => {
    let ticks = 0;
    let loading = false;
    const poll = async () => {
      if (loading || document.hidden) return;
      loading = true;
      await refresh();
      loading = false;
    };
    // Come back to the same scan after a reload.
    const saved = new URLSearchParams(window.location.search).get('scan');
    if (saved) {
      selectedIdRef.current = saved;
      setSelectedId(saved);
      setView('scan');
    }
    void poll();
    // When nothing is running, only every sixth tick asks for changes made in another window.
    const timer = window.setInterval(() => {
      ticks += 1;
      if (pollFastRef.current || ticks % 6 === 0) void poll();
    }, POLL_MS);
    const onVisible = () => void poll();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  useEffect(() => {
    if (selectedId) window.history.replaceState(null, '', `?scan=${selectedId}`);
    // On the first render the address may still hold a scan to open.
    else if (listedAt) window.history.replaceState(null, '', window.location.pathname);
  }, [selectedId, listedAt]);

  useEffect(() => {
    if (scanLimit > SCAN_PAGE) void refresh();
  }, [scanLimit, refresh]);

  const approvedCount =
    detail?.scenarios.filter((scenario) => scenario.reviewStatus === 'approved').length ?? 0;
  const readyScenarioCount =
    detail?.scenarios.filter((scenario) => scenario.reviewStatus === 'ready').length ?? 0;
  const currentProject = detail?.projects[0];
  const runs = (detail?.projects ?? [])
    .flatMap(({ version, testRuns }) => testRuns.map((run) => ({ ...run, version })))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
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
          ...(scenarioPrompt.trim() ? { scenarioPrompt: scenarioPrompt.trim() } : {}),
          authorizedToTest: true,
          viewportProjectIds: viewports,
        }),
      });
      selectedIdRef.current = created.scanId;
      setSelectedId(created.scanId);
      setView('scan');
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

  async function composePrompt() {
    setComposingPrompt(true);
    try {
      const result = await api<{ prompt: string }>('/scans/compose-prompt', {
        method: 'POST',
        body: JSON.stringify({ intent: requirements.trim() }),
      });
      setScenarioPrompt(result.prompt);
      setNotice({
        kind: 'info',
        text: 'Prompt composed. Edit it before starting the scan if needed.',
      });
    } catch (error) {
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Could not compose prompt.',
      });
    } finally {
      setComposingPrompt(false);
    }
  }

  async function chooseScan(id: string) {
    selectedIdRef.current = id;
    setSelectedId(id);
    setView('scan');
    setPipelineOpen(true);
    setNavOpen(false);
    try {
      const next = await api<ScanDetail>(`/scans/${id}`);
      if (selectedIdRef.current === id) setDetail(next);
    } catch (error) {
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Could not load scan.',
      });
    }
  }

  function showOverview() {
    selectedIdRef.current = null;
    setSelectedId(null);
    setDetail(null);
    setView('overview');
    setNavOpen(false);
  }

  function startNewScanForm() {
    selectedIdRef.current = null;
    setSelectedId(null);
    setDetail(null);
    setView('new');
    setPipelineOpen(false);
    setNavOpen(false);
  }

  async function rescanFailed() {
    if (!detail || !['FAILED', 'CANCELLED'].includes(detail.status)) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await api<{ scanId: string; status: string }>(`/scans/${detail.id}/rescan`, {
        method: 'POST',
        body: '{}',
      });
      selectedIdRef.current = result.scanId;
      setSelectedId(result.scanId);
      setView('scan');
      await refresh(result.scanId);
      setNotice({
        kind: 'success',
        text: 'Re-scan queued on the same scan id. Previous inspection evidence was cleared.',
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
      // The clicked button may be gone; keep a keyboard user on the same scenario.
      window.setTimeout(() => {
        if (document.activeElement === document.body)
          document.getElementById(`review-${scenarioId}`)?.querySelector('button')?.focus();
      });
    } catch (error) {
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Could not update scenario.',
      });
    }
  }

  async function approveReady() {
    if (!detail) return;
    setBusy(true);
    try {
      const result = await api<{ approvedCount: number }>(
        `/scans/${detail.id}/scenarios/approve-ready`,
        { method: 'POST', body: '{}' },
      );
      await refresh(detail.id);
      setNotice({
        kind: 'success',
        text: `${result.approvedCount} scenarios approved. Undo any you do not want before generating.`,
      });
    } catch (error) {
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Could not approve the scenarios.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function generateProject() {
    if (!detail) return;
    setBusy(true);
    try {
      const result = await api<{ scenarioCount: number; skippedCount: number }>(
        `/scans/${detail.id}/generate`,
        { method: 'POST', body: '{}' },
      );
      await refresh(detail.id);
      setNotice({
        kind: 'success',
        text:
          `Playwright project generated with ${result.scenarioCount} scenarios. You can download it or run the tests here.` +
          (result.skippedCount
            ? ` ${result.skippedCount} approved scenarios were left out because they no longer match the captured evidence.`
            : ''),
      });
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
      const result = await api<{ status: string }>(`/scans/${detail.id}/cancel`, {
        method: 'POST',
        body: '{}',
      });
      await refresh(detail.id);
      setNotice({
        kind: 'info',
        text:
          result.status === 'CANCELLED'
            ? 'Scan cancelled.'
            : 'The scan had already finished, so nothing was cancelled.',
      });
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
      if (wasSelected) showOverview();
      const list = await api<ScanListItem[]>(`/scans?limit=${scanLimitRef.current}`);
      setScans(list);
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

  const activeCount = scans.filter((scan) =>
    [
      'QUEUED',
      'INSPECTING',
      'GENERATING_SCENARIOS',
      'GENERATING_PROJECT',
      'EXECUTING_TESTS',
    ].includes(scan.status),
  ).length;
  pollFastRef.current =
    !apiReady ||
    activeCount > 0 ||
    Boolean(detail?.projects.some((item) => item.testRuns.some((run) => isUnfinished(run.status))));
  const failedCount = scans.filter((scan) => scan.status === 'FAILED').length;
  const readyCount = scans.filter((scan) =>
    ['SCENARIOS_READY', 'PROJECT_READY', 'COMPLETED', 'COMPLETED_WITH_ISSUES'].includes(
      scan.status,
    ),
  ).length;

  const mayHaveMore = scans.length >= scanLimit;
  const scanCount = !listedAt ? '–' : mayHaveMore ? `${scans.length}+` : scans.length;

  const crumb =
    view === 'scan' && detail
      ? stageLabel(detail.currentStage || detail.status)
      : view === 'new'
        ? 'New scan'
        : 'Overview';

  return (
    <main className="app-shell" aria-busy={busy}>
      {navOpen && (
        <button
          type="button"
          className="sidebar-backdrop"
          aria-label="Close navigation"
          onClick={() => setNavOpen(false)}
        />
      )}
      <aside className={`sidebar ${navOpen ? 'open' : ''}`} aria-label="Workspace navigation">
        <a className="brand" href="/">
          <div className="brand-mark" aria-hidden="true">
            TA
          </div>
          <div>
            <strong>Test Architect</strong>
            <span>LOCAL WORKSPACE</span>
          </div>
        </a>
        <div className="nav-label">WORKSPACE</div>
        <button
          className={`side-link ${view === 'overview' ? 'active' : ''}`}
          onClick={showOverview}
        >
          <span className="side-icon">{Icons.overview()}</span>
          Overview
        </button>
        <button
          className={`side-link ${view === 'new' ? 'active' : ''}`}
          onClick={startNewScanForm}
        >
          <span className="side-icon">{Icons.plus()}</span>
          New scan
        </button>
        <div className="nav-label recent-label">
          RECENT SCANS <span>{scanCount}</span>
        </div>
        <div className="scan-list">
          {listedAt && scans.length === 0 && (
            <div className="empty-side">Your completed and active scans will show here.</div>
          )}
          {scans.map((scan) => (
            <div
              key={scan.id}
              className={`scan-list-item ${view === 'scan' && selectedId === scan.id ? 'selected' : ''}`}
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
          {mayHaveMore && (
            <button
              type="button"
              className="side-link"
              onClick={() => setScanLimit((limit) => limit + SCAN_PAGE)}
            >
              Show older scans
            </button>
          )}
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
          <button
            type="button"
            className="menu-toggle"
            aria-label={navOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={navOpen}
            onClick={() => setNavOpen((open) => !open)}
          >
            {Icons.menu()}
          </button>
          <div className="breadcrumb">
            Workspace <span>/</span> <strong>{crumb}</strong>
          </div>
          <div className="topbar-right">
            <ThemeToggle />
            <span className="privacy-pill">
              <span className="lock-icon">{Icons.lock()}</span>
              Local-first · API key stays on server
            </span>
            <div className="avatar" aria-hidden="true">
              QA
            </div>
          </div>
        </header>
        <div className="content-wrap">
          <div className={`page-header hero-row ${view === 'new' ? 'compact' : ''}`}>
            <div>
              <p className="eyebrow">
                {view === 'new'
                  ? 'NEW INSPECTION'
                  : view === 'scan'
                    ? 'EVIDENCE REVIEW'
                    : 'EVIDENCE BEFORE ASSERTIONS'}
              </p>
              <h1>
                {view === 'scan'
                  ? 'Review evidence, then assert.'
                  : view === 'new'
                    ? 'Inspect a webpage'
                    : 'Local test workspace.'}
              </h1>
              <p className="hero-copy">
                {view === 'scan'
                  ? 'Approve only what the captured evidence supports. Generation waits on your review.'
                  : view === 'new'
                    ? 'One authorized staging URL. Enter target, profiles, and intent — then start.'
                    : 'Scan status, failures, and ready runs at a glance. Open a recent scan or start a new inspection.'}
              </p>
            </div>
            {view !== 'new' && (
              <div className="hero-stat">
                <div className="stat-orbit">{Icons.activity()}</div>
                <div>
                  <strong>{scanCount}</strong>
                  <span>local scans</span>
                </div>
              </div>
            )}
          </div>

          {view === 'scan' && detail && (
            <nav className="section-jump" aria-label="Scan sections">
              <a href="#scan-pipeline" onClick={() => setPipelineOpen(true)}>
                {Icons.pipeline()} Pipeline
              </a>
              <a href="#observations">{Icons.camera()} Observations</a>
              {detail.responsiveFindings && detail.responsiveFindings.length > 0 && (
                <a href="#responsive">{Icons.desktop()} Responsive</a>
              )}
              {detail.scenarios.length > 0 && <a href="#scenarios">{Icons.scenario()} Scenarios</a>}
              {currentProject && <a href="#project">{Icons.code()} Project</a>}
            </nav>
          )}

          {(listFailed || (listedAt && !apiReady)) && (
            <div className="service-banner">
              <div className="banner-icon">{Icons.alert()}</div>
              <div>
                {!listFailed && listedAt ? (
                  <>
                    <strong>The job queue is not answering.</strong>
                    <p>
                      You can still read your scans, but new scans and test runs cannot start. Check
                      that Redis is running.
                    </p>
                  </>
                ) : listedAt ? (
                  <>
                    <strong>The connection to the API was lost.</strong>
                    <p>This page shows data from {listedAt.toLocaleTimeString()}. Retrying.</p>
                  </>
                ) : (
                  <>
                    <strong>Local services are not connected yet.</strong>
                    <p>
                      Copy <code>.env.example</code> to <code>.env</code>, start PostgreSQL + Redis
                      + the browser workers, then run the API. See the README for Windows PowerShell
                      steps.
                    </p>
                  </>
                )}
              </div>
            </div>
          )}
          {/* Always present: screen readers announce changes only inside an existing live region. */}
          <div className="notice-region" role="status">
            <span className="visually-hidden">
              {view === 'scan' && detail ? `Scan status: ${stageLabel(detail.status)}` : ''}
            </span>
            {notice && (
              <div className={`notice ${notice.kind}`}>
                <span className="notice-icon">
                  {notice.kind === 'success'
                    ? Icons.check()
                    : notice.kind === 'error'
                      ? Icons.alert()
                      : Icons.activity()}
                </span>
                <p>{notice.text}</p>
                <button aria-label="Dismiss notice" onClick={() => setNotice(null)}>
                  ×
                </button>
              </div>
            )}
          </div>

          {view === 'overview' && (
            <section className="card dashboard-card">
              <div className="card-heading">
                <div>
                  <p className="eyebrow">DASHBOARD</p>
                  <h2>Workspace overview</h2>
                </div>
                <button className="primary-button" type="button" onClick={startNewScanForm}>
                  New scan <span className="button-arrow">→</span>
                </button>
              </div>
              <div className="dashboard-stats">
                <div className="stat-tile">
                  <strong>{scanCount}</strong>
                  <span>Total</span>
                </div>
                <div className={`stat-tile ${activeCount ? 'tone-working' : ''}`}>
                  <strong>{activeCount}</strong>
                  <span>In progress</span>
                </div>
                <div className={`stat-tile ${readyCount ? 'tone-good' : ''}`}>
                  <strong>{readyCount}</strong>
                  <span>Ready</span>
                </div>
                <div className={`stat-tile ${failedCount ? 'tone-bad' : ''}`}>
                  <strong>{failedCount}</strong>
                  <span>Failed</span>
                </div>
              </div>
              {!listedAt ? (
                <div className="dashboard-empty">
                  <strong>{listFailed ? 'Could not load your scans' : 'Loading scans…'}</strong>
                </div>
              ) : scans.length === 0 ? (
                <div className="dashboard-empty">
                  <strong>No scans yet</strong>
                  <p>Start an inspection from New scan when local services are connected.</p>
                </div>
              ) : (
                <div className="dashboard-list">
                  <div className="dashboard-list-head">
                    <span>Recent scans</span>
                    <small>Open one for evidence and pipeline details</small>
                  </div>
                  {scans.slice(0, 8).map((scan) => (
                    <button
                      key={scan.id}
                      type="button"
                      className="dashboard-row"
                      onClick={() => void chooseScan(scan.id)}
                    >
                      <span className={`tiny-dot ${statusTone(scan.status)}`} />
                      <span className="dashboard-row-copy">
                        <strong>{scan.url.replace(/^https?:\/\//, '')}</strong>
                        <small>
                          {scan.observationCount} obs · {scan.scenarioCount} scenarios ·{' '}
                          {timeAgo(scan.createdAt)}
                        </small>
                      </span>
                      <span className={`status-pill ${statusTone(scan.status)}`}>
                        {stageLabel(scan.status)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}

          {view !== 'overview' && (
            <div
              className={`work-grid ${view === 'scan' ? 'viewing-scan' : ''} ${view === 'new' ? 'composing-scan' : ''}`}
            >
              {view === 'new' && (
                <section className="card scan-form-card">
                  <div className="card-heading">
                    <div>
                      <p className="eyebrow">START A NEW RUN</p>
                      <h2>Target &amp; options</h2>
                    </div>
                    <span className="step-number">Required first</span>
                  </div>
                  <form onSubmit={submitScan} className="scan-form">
                    <fieldset className="form-section">
                      <legend className="form-section-legend">
                        <span className="form-step">1</span>
                        Target URL
                        <span className="required">Required</span>
                      </legend>
                      <label className="visually-hidden" htmlFor="target-url">
                        Target URL
                      </label>
                      <div className="url-field">
                        <span className="url-prefix">{Icons.link()}</span>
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
                        Public test/staging page you control. Private and localhost targets need an
                        allowlist.
                      </p>
                    </fieldset>

                    <fieldset className="form-section scenario-prompt-block">
                      <legend className="form-section-legend">
                        <span className="form-step">2</span>
                        Scenario prompt
                        <span className="optional">Optional</span>
                      </legend>
                      {provider === 'engine' && (
                        <p className="field-hint" role="note">
                          The built-in engine is active. It tests what the page shows and does not
                          read these fields. Set an AI provider in <code>.env</code> to use them.
                        </p>
                      )}
                      <label className="field-label" htmlFor="requirements">
                        Your intent
                      </label>
                      <textarea
                        id="requirements"
                        value={requirements}
                        onChange={(event) => setRequirements(event.target.value)}
                        maxLength={3000}
                        placeholder="Describe what scenarios should focus on. Example: “Selecting a size updates the visible size label.”"
                        rows={3}
                      />
                      <div className="field-hint right-align">
                        {requirements.length}/3000 · Avoid secrets or customer data.
                      </div>
                      <div className="prompt-compose-row">
                        <button
                          type="button"
                          className="fixture-btn"
                          onClick={() => void composePrompt()}
                          disabled={busy || composingPrompt}
                        >
                          {composingPrompt ? 'Building…' : 'Build prompt'}
                        </button>
                        <span className="field-hint">
                          Merges your intent with the server default into an editable prompt.
                        </span>
                      </div>
                      <label className="field-label" htmlFor="scenarioPrompt">
                        AI prompt for scenario generation
                      </label>
                      <textarea
                        id="scenarioPrompt"
                        value={scenarioPrompt}
                        onChange={(event) => setScenarioPrompt(event.target.value)}
                        maxLength={8000}
                        placeholder="Leave blank to use the server default from AI_SYSTEM_PROMPT in .env."
                        rows={4}
                      />
                      <div className="field-hint right-align">
                        {scenarioPrompt.length}/8000 · Blank uses .env default at generation time.
                      </div>
                    </fieldset>

                    <fieldset className="form-section">
                      <legend className="form-section-legend">
                        <span className="form-step">3</span>
                        Browser profiles
                        <span className="optional">Desktop + mobile</span>
                      </legend>
                      <div className="viewport-options">
                        {(
                          [
                            ['desktop-chromium', 'Desktop', 'Chromium · 1440 × 900', 'desktop'],
                            [
                              'mobile-chromium',
                              'Mobile Android',
                              'Chromium · Pixel emulation',
                              'mobile',
                            ],
                            ['mobile-webkit', 'Mobile iOS', 'WebKit · iPhone emulation', 'mobile'],
                          ] as const
                        ).map(([id, label, sub, device]) => (
                          <button
                            key={id}
                            type="button"
                            className={`viewport-chip ${viewports.includes(id) ? 'checked' : ''}`}
                            onClick={() => toggleViewport(id)}
                            aria-pressed={viewports.includes(id)}
                          >
                            <span className="device-icon">
                              {device === 'desktop' ? Icons.desktop() : Icons.mobile()}
                            </span>
                            <span>
                              <strong>{label}</strong>
                              <small>{sub}</small>
                            </span>
                            <span className="checkmark">
                              {viewports.includes(id) ? Icons.check() : null}
                            </span>
                          </button>
                        ))}
                      </div>
                    </fieldset>

                    <div className="form-actions">
                      <label className="authorize-check">
                        <input
                          type="checkbox"
                          checked={authorized}
                          onChange={(event) => setAuthorized(event.target.checked)}
                        />
                        <span>
                          I own or am authorized to test this target. I will not submit forms or
                          trigger external actions.
                        </span>
                      </label>
                      <button
                        className="primary-button full-width"
                        type="submit"
                        disabled={busy || !apiReady}
                      >
                        <span>{busy ? 'Queueing scan…' : 'Start page inspection'}</span>
                        <span className="button-arrow" aria-hidden="true">
                          →
                        </span>
                      </button>
                      <div className="form-footnote">
                        <span className="spark">{Icons.shield()}</span> Page text is untrusted
                        evidence; AI cannot execute actions.
                      </div>
                    </div>
                  </form>
                </section>
              )}

              {(view === 'new' || view === 'scan') && (
                <section
                  className={`card run-card accordion ${pipelineOpen ? 'open' : 'collapsed'}`}
                  id="scan-pipeline"
                >
                  <button
                    type="button"
                    className="accordion-trigger"
                    aria-expanded={pipelineOpen}
                    aria-controls="scan-pipeline-panel"
                    onClick={() => setPipelineOpen((open) => !open)}
                  >
                    <span className="accordion-title">
                      <span className="accordion-logo">{Icons.pipeline()}</span>
                      <span>
                        <p className="eyebrow">SCAN PIPELINE</p>
                        <h2>{view === 'scan' && detail ? 'Current scan' : 'Your workspace'}</h2>
                      </span>
                    </span>
                    <span className="accordion-meta">
                      {view === 'scan' && detail && (
                        <span className={`status-pill ${statusTone(detail.status)}`}>
                          <span />
                          {stageLabel(detail.status)}
                        </span>
                      )}
                      <span
                        className={`accordion-chevron ${pipelineOpen ? 'open' : ''}`}
                        aria-hidden="true"
                      >
                        {Icons.chevron()}
                      </span>
                    </span>
                  </button>
                  <div id="scan-pipeline-panel" className="accordion-panel" hidden={!pipelineOpen}>
                    {view !== 'scan' || !detail ? (
                      <div className="workspace-empty">
                        <div className="empty-illustration">
                          <div className="empty-window">
                            <span />
                            <span />
                            <span />
                            <div className="empty-line" />
                            <div className="empty-line short" />
                          </div>
                          <div className="empty-check">{Icons.check()}</div>
                        </div>
                        <strong>Ready when you are</strong>
                        <p>
                          Launch an inspection to capture rendered-page evidence, responsive
                          differences and reviewable scenarios.
                        </p>
                        <div className="checklist">
                          <span>
                            <i>{Icons.check()}</i> One submitted page only
                          </span>
                          <span>
                            <i>{Icons.check()}</i> Desktop + mobile observations
                          </span>
                          <span>
                            <i>{Icons.check()}</i> Human approval before test generation
                          </span>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="selected-url">
                          <span className="url-icon">{Icons.external()}</span>
                          <span>{detail.url}</span>
                          <button onClick={() => void refresh(detail.id)} aria-label="Refresh scan">
                            {Icons.refresh()}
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
                                      : '100%',
                            }}
                          />
                        </div>
                        <div className="pipeline-list">
                          {PIPELINE.map((stage, index) => {
                            // A stage is done when a later one has started; the last ends the scan.
                            const found =
                              detail.stageEvents.some(
                                (event) => PIPELINE.indexOf(event.stage) > index,
                              ) ||
                              (index === PIPELINE.length - 1 &&
                                detail.stageEvents.some((event) => event.stage === stage));
                            const current = !found && detail.currentStage === stage;
                            return (
                              <div
                                className={`pipeline-step ${found ? 'done' : current ? 'current' : ''}`}
                                key={stage}
                              >
                                <div className="pipeline-marker">
                                  {found ? Icons.check() : index + 1}
                                </div>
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
                          })}
                        </div>
                        {detail.errorMessage && (
                          <div className="error-box">
                            <strong>Scan stopped</strong>
                            <p>{detail.errorMessage}</p>
                          </div>
                        )}
                        <div className="run-actions">
                          {CANCELLABLE.includes(detail.status) && (
                            <button
                              className="text-button cancel-button"
                              onClick={() => void cancelScan()}
                            >
                              Cancel scan
                            </button>
                          )}
                          {['FAILED', 'CANCELLED'].includes(detail.status) && (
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
                  </div>
                </section>
              )}
            </div>
          )}

          {view === 'scan' && detail && (
            <>
              <section className="section-block" id="observations">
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
                              {observation.viewportProjectId === 'desktop-chromium'
                                ? Icons.desktop()
                                : Icons.mobile()}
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
                                loading="lazy"
                              />
                            </div>
                            <a
                              className="screenshot-open"
                              href={`/api/v1/artifacts/${observation.screenshotArtifactId}/download`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Open full screenshot {Icons.external()}
                            </a>
                          </div>
                        ) : (
                          <div className="screenshot-placeholder">
                            <span>{Icons.camera()}</span>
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
                <section className="section-block" id="responsive">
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
                          {finding.severity === 'low' ? Icons.alert() : Icons.desktop()}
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
                <section className="section-block" id="scenarios">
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
                          <div className="scenario-icon">{Icons.scenario()}</div>
                          <div className="scenario-copy">
                            <div className="scenario-title-row">
                              <h3>{scenario.title}</h3>
                              <span className={`evidence-badge ${scenario.evidenceClass}`}>
                                {scenario.evidenceClass.replaceAll('_', ' ')}
                              </span>
                            </div>
                            <p>{scenario.expectedResults.join(' ')}</p>
                            {scenario.description && <p>{scenario.description}</p>}
                            <div className="scenario-meta">
                              <span>{scenario.category}</span>
                              <span>{scenario.priority} priority</span>
                              <span>{scenario.evidenceIds.length} evidence ref(s)</span>
                              <span>
                                confidence estimate {Math.round(scenario.confidence * 100)}%
                              </span>
                            </div>
                            <div className="scenario-assertion">
                              {scenario.steps.map((step, index) => (
                                <span key={index}>
                                  ✓ {step.kind.replaceAll('_', ' ')}: “{step.expected}”
                                  {step.value && step.value !== step.expected && ` → ${step.value}`}
                                  {step.minCount && `, at least ${step.minCount} times`}
                                  {step.kind !== 'page_language' &&
                                    /\d/.test(step.expected) &&
                                    ' (its numbers may change)'}
                                  {` · ${step.viewportProjectIds.map(stageLabel).join(', ')}`}
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>
                        <div className="scenario-actions" id={`review-${scenario.id}`}>
                          {['approved', 'excluded'].includes(scenario.reviewStatus) ? (
                            <>
                              <span className={`${scenario.reviewStatus}-label`}>
                                {scenario.reviewStatus === 'approved' ? '✓ Approved' : 'Excluded'}
                              </span>
                              <button
                                // Keys, so that a double-click on Undo cannot land on Exclude.
                                key="undo"
                                className="exclude-button"
                                aria-label={`Undo review: ${scenario.title}`}
                                onClick={() => void reviewScenario(scenario.id, 'needs_review')}
                              >
                                Undo
                              </button>
                            </>
                          ) : (
                            <>
                              {scenario.executable ? (
                                <button
                                  className="approve-button"
                                  aria-label={`Approve: ${scenario.title}`}
                                  onClick={() => void reviewScenario(scenario.id, 'approved')}
                                >
                                  Approve
                                </button>
                              ) : (
                                <span className="excluded-label">Not testable: weak evidence</span>
                              )}
                              <button
                                key="exclude"
                                className="exclude-button"
                                aria-label={`Exclude: ${scenario.title}`}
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
                  <div className="review-footer sticky">
                    <div>
                      <strong>{approvedCount} approved</strong>
                      <span> · Only evidence-backed checks are exported. Clicks run offline.</span>
                    </div>
                    {readyScenarioCount > 0 && (
                      <button
                        className="secondary-button"
                        disabled={busy}
                        onClick={() => void approveReady()}
                      >
                        Approve all {readyScenarioCount} ready
                      </button>
                    )}
                    <button
                      className="primary-button"
                      disabled={busy || approvedCount === 0}
                      onClick={() => void generateProject()}
                    >
                      {busy ? 'Generating…' : 'Generate Playwright project'}
                      <span className="button-arrow" aria-hidden="true">
                        →
                      </span>
                    </button>
                  </div>
                </section>
              )}

              {currentProject && (
                <section className="section-block" id="project">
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
                    <div className="project-icon">{Icons.code()}</div>
                    <div className="project-info">
                      <strong>TypeScript · Playwright Test</strong>
                      <p>
                        {detail.viewportProjectIds?.map(stageLabel).join(', ')} · JSON + HTML
                        reports · Network policy included
                      </p>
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
                  {runs.map((run, index) => (
                    <details
                      className="run-result"
                      key={run.id}
                      // An older run stays open while one of its repairs still waits for a decision.
                      open={
                        index === 0 ||
                        run.repairProposals.some((item) =>
                          ['PROPOSED', 'APPLIED'].includes(item.status),
                        )
                      }
                    >
                      <summary className="run-result-title">
                        <strong>
                          {index === 0 ? 'Latest run' : 'Earlier run'} · project v{run.version}
                          {run.repairProposals.some((item) => item.rerunId === run.id) &&
                            ' · repair rerun of one test'}
                        </strong>
                        <small>{timeAgo(run.createdAt)}</small>
                        <span className={`status-pill ${statusTone(run.status)}`}>
                          {stageLabel(run.status)}
                        </span>
                      </summary>
                      {run.reportUrl && (
                        <a className="secondary-button" href={run.reportUrl}>
                          Download report + artifacts ↓
                        </a>
                      )}
                      {typeof run.summary?.failureMessage === 'string' && (
                        <p className="run-failure">{run.summary.failureMessage}</p>
                      )}
                      {run.summary ? (
                        <div className="result-stats">
                          {[
                            ['Total', run.summary.total],
                            ['Passed', run.summary.passed],
                            ['Failed', run.summary.failed],
                            ['Skipped', run.summary.skipped],
                          ].map(([label, value]) => (
                            <div key={String(label)}>
                              <strong>{String(value ?? '—')}</strong>
                              <span>{String(label)}</span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                      {run.results
                        .filter((result) => result.outcome === 'failed')
                        .map((result) => (
                          <div className="failed-result" key={result.id}>
                            <strong>{result.testKey}</strong>
                            <span>{result.projectName}</span>
                            <p>{result.error?.message || 'Assertion did not pass.'}</p>
                          </div>
                        ))}
                      {run.results.some((result) => result.outcome === 'failed') &&
                        run.repairProposals.every((proposal) => proposal.testRunId !== run.id) && (
                          <button
                            className="secondary-button repair-analyze"
                            disabled={busy}
                            onClick={() => void analyzeRepairs(run.id)}
                          >
                            Diagnose failure · review repair options
                          </button>
                        )}
                      {run.repairProposals.length > 0 && (
                        <div className="repair-list">
                          <h3>Failure diagnosis & repair history</h3>
                          {run.repairProposals.map((proposal) => (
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
                    </details>
                  ))}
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
