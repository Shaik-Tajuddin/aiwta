-- CreateTable
CREATE TABLE "scans" (
    "id" UUID NOT NULL,
    "requestedUrl" TEXT NOT NULL,
    "displayUrl" TEXT NOT NULL,
    "requirements" TEXT NOT NULL DEFAULT '',
    "authorized" BOOLEAN NOT NULL DEFAULT false,
    "status" VARCHAR(40) NOT NULL DEFAULT 'CREATED',
    "currentStage" VARCHAR(60) NOT NULL DEFAULT 'CREATED',
    "errorCode" VARCHAR(80),
    "errorMessage" TEXT,
    "config" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "scans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scan_stage_events" (
    "id" UUID NOT NULL,
    "scanId" UUID NOT NULL,
    "stage" VARCHAR(60) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "message" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scan_stage_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "page_observations" (
    "id" UUID NOT NULL,
    "scanId" UUID NOT NULL,
    "viewportProjectId" VARCHAR(40) NOT NULL,
    "pageModel" JSONB NOT NULL,
    "screenshotKey" TEXT,
    "capturedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "page_observations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "responsive_findings" (
    "id" UUID NOT NULL,
    "scanId" UUID NOT NULL,
    "findingKey" VARCHAR(180) NOT NULL,
    "type" VARCHAR(60) NOT NULL,
    "severity" VARCHAR(20) NOT NULL,
    "details" JSONB NOT NULL,
    "evidenceIds" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "responsive_findings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "test_scenarios" (
    "id" UUID NOT NULL,
    "scanId" UUID NOT NULL,
    "scenarioKey" VARCHAR(160) NOT NULL,
    "title" VARCHAR(140) NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "category" VARCHAR(40) NOT NULL,
    "priority" VARCHAR(20) NOT NULL,
    "steps" JSONB NOT NULL,
    "expectedResults" JSONB NOT NULL,
    "evidenceIds" JSONB NOT NULL,
    "evidenceClass" VARCHAR(30) NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "reviewStatus" VARCHAR(30) NOT NULL DEFAULT 'needs_review',
    "risk" VARCHAR(30) NOT NULL,
    "requirementRef" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "test_scenarios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence_artifacts" (
    "id" UUID NOT NULL,
    "scanId" UUID NOT NULL,
    "type" VARCHAR(40) NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evidence_artifacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generated_projects" (
    "id" UUID NOT NULL,
    "scanId" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" VARCHAR(30) NOT NULL DEFAULT 'READY',
    "projectPath" TEXT NOT NULL,
    "zipPath" TEXT,
    "manifest" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generated_projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "test_runs" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'QUEUED',
    "baseUrlHash" CHAR(64),
    "summary" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMPTZ(6),
    "completedAt" TIMESTAMPTZ(6),
    "logPath" TEXT,
    "reportPath" TEXT,
    "testFilter" TEXT,
    "projectFilter" VARCHAR(60),

    CONSTRAINT "test_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "test_results" (
    "id" UUID NOT NULL,
    "testRunId" UUID NOT NULL,
    "testKey" VARCHAR(180) NOT NULL,
    "projectName" VARCHAR(60) NOT NULL,
    "outcome" VARCHAR(20) NOT NULL,
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "error" JSONB,

    CONSTRAINT "test_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "repair_proposals" (
    "id" UUID NOT NULL,
    "testRunId" UUID NOT NULL,
    "testResultId" UUID NOT NULL,
    "sourceProjectId" UUID NOT NULL,
    "appliedProjectId" UUID,
    "rerunId" UUID,
    "testKey" VARCHAR(180) NOT NULL,
    "projectName" VARCHAR(60) NOT NULL,
    "failureCategory" VARCHAR(40) NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'NEEDS_REVIEW',
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "reason" TEXT NOT NULL,
    "evidenceIds" JSONB NOT NULL,
    "patch" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMPTZ(6),
    "rerunCompletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "repair_proposals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_executions" (
    "id" UUID NOT NULL,
    "scanId" UUID NOT NULL,
    "agentName" VARCHAR(60) NOT NULL,
    "promptVersion" VARCHAR(60) NOT NULL,
    "provider" VARCHAR(80) NOT NULL,
    "model" VARCHAR(160) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "usage" JSONB,
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_executions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "scans_createdAt_idx" ON "scans"("createdAt" DESC);

-- CreateIndex
CREATE INDEX "scans_status_createdAt_idx" ON "scans"("status", "createdAt");

-- CreateIndex
CREATE INDEX "scan_stage_events_scanId_createdAt_idx" ON "scan_stage_events"("scanId", "createdAt");

-- CreateIndex
CREATE INDEX "page_observations_scanId_idx" ON "page_observations"("scanId");

-- CreateIndex
CREATE UNIQUE INDEX "page_observations_scanId_viewportProjectId_key" ON "page_observations"("scanId", "viewportProjectId");

-- CreateIndex
CREATE INDEX "responsive_findings_scanId_severity_idx" ON "responsive_findings"("scanId", "severity");

-- CreateIndex
CREATE UNIQUE INDEX "responsive_findings_scanId_findingKey_key" ON "responsive_findings"("scanId", "findingKey");

-- CreateIndex
CREATE INDEX "test_scenarios_scanId_reviewStatus_idx" ON "test_scenarios"("scanId", "reviewStatus");

-- CreateIndex
CREATE UNIQUE INDEX "test_scenarios_scanId_scenarioKey_key" ON "test_scenarios"("scanId", "scenarioKey");

-- CreateIndex
CREATE INDEX "evidence_artifacts_scanId_type_idx" ON "evidence_artifacts"("scanId", "type");

-- CreateIndex
CREATE INDEX "generated_projects_scanId_createdAt_idx" ON "generated_projects"("scanId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "generated_projects_scanId_version_key" ON "generated_projects"("scanId", "version");

-- CreateIndex
CREATE INDEX "test_runs_projectId_startedAt_idx" ON "test_runs"("projectId", "startedAt" DESC);

-- CreateIndex
CREATE INDEX "test_results_testRunId_projectName_testKey_idx" ON "test_results"("testRunId", "projectName", "testKey");

-- CreateIndex
CREATE UNIQUE INDEX "repair_proposals_rerunId_key" ON "repair_proposals"("rerunId");

-- CreateIndex
CREATE INDEX "repair_proposals_sourceProjectId_testKey_createdAt_idx" ON "repair_proposals"("sourceProjectId", "testKey", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "repair_proposals_testRunId_testResultId_key" ON "repair_proposals"("testRunId", "testResultId");

-- CreateIndex
CREATE INDEX "agent_executions_scanId_createdAt_idx" ON "agent_executions"("scanId", "createdAt");

-- AddForeignKey
ALTER TABLE "scan_stage_events" ADD CONSTRAINT "scan_stage_events_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "scans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_observations" ADD CONSTRAINT "page_observations_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "scans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "responsive_findings" ADD CONSTRAINT "responsive_findings_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "scans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_scenarios" ADD CONSTRAINT "test_scenarios_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "scans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_artifacts" ADD CONSTRAINT "evidence_artifacts_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "scans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_projects" ADD CONSTRAINT "generated_projects_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "scans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_runs" ADD CONSTRAINT "test_runs_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "generated_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_results" ADD CONSTRAINT "test_results_testRunId_fkey" FOREIGN KEY ("testRunId") REFERENCES "test_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repair_proposals" ADD CONSTRAINT "repair_proposals_testRunId_fkey" FOREIGN KEY ("testRunId") REFERENCES "test_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repair_proposals" ADD CONSTRAINT "repair_proposals_testResultId_fkey" FOREIGN KEY ("testResultId") REFERENCES "test_results"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repair_proposals" ADD CONSTRAINT "repair_proposals_sourceProjectId_fkey" FOREIGN KEY ("sourceProjectId") REFERENCES "generated_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repair_proposals" ADD CONSTRAINT "repair_proposals_appliedProjectId_fkey" FOREIGN KEY ("appliedProjectId") REFERENCES "generated_projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repair_proposals" ADD CONSTRAINT "repair_proposals_rerunId_fkey" FOREIGN KEY ("rerunId") REFERENCES "test_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_executions" ADD CONSTRAINT "agent_executions_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "scans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

