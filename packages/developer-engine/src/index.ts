export {
  createGoalWorktree,
  goalWorktreeStatus,
  reviewGoalWorktree,
  type GoalWorktreeRequest,
} from './goal-worktrees.js';
export { artifactStatus, stageArtifacts, finishArtifacts } from './artifact-cleanup.js';
export { storagePreflight } from './artifact-preflight.js';
export { withArtifactBuild, withArtifactRead } from './artifact-io.js';
export { artifactInventory, type InventoryOptions } from './artifact-inventory.js';
export * from './check-report.js';
export * from './project-goals.js';
export {
  loadScene,
  sceneSchema,
  type SceneProfile,
  type SceneAsset,
  type SceneEntity,
  type SceneRef,
  type SceneAssetKind,
  type SceneIssue,
} from './scene.js';
export {
  acquireClaim,
  listClaims,
  releaseClaim,
  handoffClaim,
  type ClaimRequest,
} from './project-claims.js';
export * from './disclosure.js';
export { srijikaMark, srijikaMarkUri } from './brand.js';
export { checkSrijikaArchitecture, SrijikaArchitectureIndex } from './architecture.js';
export { createSrijikaDoctorReport } from './doctor.js';
export {
  discoverSrijikaProjectAliases,
  findSrijikaProjectRoot,
  inspectSrijikaProject,
} from './project.js';
export {
  adoptSrijikaNextProject,
  planSrijikaNextAdoption,
  SRIJIKA_NEXT_ADOPTION_VERSION,
  verifySrijikaNextAdoption,
} from './next-adoption.js';
export {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  SrijikaProjectFileSystem,
} from './project-filesystem.js';
export type {
  SrijikaSafeProjectFile,
  SrijikaSafeProjectWalkOptions,
  SrijikaSafeTextFile,
} from './project-filesystem.js';
export {
  formatSrijikaCommand,
  inspectSrijikaTool,
  planSrijikaProjectCommand,
  runSrijikaCommand,
  selectSrijikaRuntime,
} from './runtime.js';
export {
  inspectSrijikaNextLivePreview,
  resolveSrijikaNextPreviewPath,
} from './next-live-preview.js';
export { scaffoldSrijikaStructure } from './structure.js';
export {
  collectSrijikaTestEvidence,
  inspectSrijikaTestContract,
  planSrijikaNextApp,
  planSrijikaNextTests,
  planSrijikaViteTests,
  synchronizeSrijikaNextApp,
  synchronizeSrijikaNextTests,
  synchronizeSrijikaViteTests,
  verifySrijikaOwnerTests,
} from './testing.js';
export {
  checkSrijikaWorkspace,
  findSrijikaWorkspaceRoot,
  initializeSrijikaWorkspace,
  WorkspaceInitBlocked,
  inspectSrijikaWorkspace,
  parseSrijikaWorkspaceManifest,
  synchronizeSrijikaWorkspaceTests,
  verifySrijikaWorkspaceTests,
} from './workspace.js';
export {
  assertSrijikaUiWritesValid,
  checkSrijikaUiDiagnostics,
  formatSrijikaUiDiagnostic,
} from './ui-diagnostics.js';
export type {
  SrijikaNextAdoptionBaselineFile,
  SrijikaNextAdoptionCommand,
  SrijikaNextAdoptionFile,
  SrijikaNextAdoptionFinding,
  SrijikaNextAdoptionMergeInstruction,
  SrijikaNextAdoptionPlan,
  SrijikaNextAdoptionRequest,
  SrijikaNextAdoptionResult,
  SrijikaNextAdoptionRouteFile,
  SrijikaNextAdoptionVerificationGate,
} from './next-adoption.js';
export type {
  SrijikaNextLivePreviewManifest,
  SrijikaNextPreviewBoundaryKind,
  SrijikaNextPreviewParameter,
  SrijikaNextPreviewRoute,
} from './next-live-preview.js';
export type {
  SrijikaProspectiveUiWrite,
  SrijikaUiDiagnosticCheckResult,
} from './ui-diagnostics.js';
export {
  applyReactMigrationSlice,
  attestReactMigrationParity,
  buildReactMigrationCliArguments,
  discardReactMigrationSliceReview,
  finalizeReactMigration,
  getReactMigrationStatus,
  inspectReactMigrationArchitecture,
  replanPendingReactMigration,
  getReactMigrationSliceContext,
  planReactMigration,
  reviewReactMigrationSlice,
  reviewReactMigrationOwnership,
  runReactMigrationVerificationGates,
  scanReactMigrationSource,
  startReactMigration,
  synchronizeReactMigrationTestHarness,
  synchronizeReactMigrationValidator,
  verifyReactMigration,
  verifyReactMigrationSlice,
} from './react-migration.js';
export {
  captureReactMigrationBrowserParity,
  loadReactMigrationBrowserParity,
} from './react-migration-browser-parity.js';
export type {
  CaptureReactMigrationBrowserParityRequest,
  ReactMigrationBrowserDomTrace,
  ReactMigrationBrowserParityCase,
  ReactMigrationBrowserParityManifest,
  ReactMigrationBrowserSideCapture,
  ReactMigrationParityServerBinding,
  ReactMigrationParityViewport,
} from './react-migration-browser-parity.js';
export type {
  ApplyReactMigrationSliceRequest,
  AttestReactMigrationParityRequest,
  DiscardReactMigrationSliceReviewRequest,
  GetReactMigrationSliceContextRequest,
  ReviewReactMigrationSliceRequest,
  ReviewReactMigrationOwnershipRequest,
  ReactMigrationCompletionObligation,
  ReactMigrationConversionMode,
  ReactMigrationDelete,
  ReactMigrationAppliedSlice,
  ReactMigrationArchitectureInspection,
  ReactMigrationCliOperation,
  ReactMigrationCliRequest,
  ReactMigrationCommandStatus,
  ReactMigrationFileCategory,
  ReactMigrationIgnoredSource,
  ReactMigrationLegacyAdapterApproval,
  ReactMigrationLegacyAdapterId,
  ReactMigrationInventory,
  ReactMigrationInventoryFile,
  ReactMigrationPhase,
  ReactMigrationModuleDependency,
  ReactMigrationOwnerKind,
  ReactMigrationOwnerRole,
  ReactMigrationOwnershipOverride,
  ReactMigrationPackageDependency,
  ReactMigrationPackageDependencyScope,
  ReactMigrationSourcePackageDependency,
  ReactMigrationOwnershipDecision,
  ReactMigrationPlan,
  ReactMigrationPlanSlice,
  ReactMigrationSession,
  ReactMigrationSliceReview,
  ReactMigrationSlice,
  ReactMigrationSliceContext,
  ReactMigrationSliceContextItem,
  ReactMigrationSliceVerification,
  ReactMigrationSourceMapping,
  ReactMigrationVerification,
  ReactMigrationWrite,
  ReactMigrationToolchainFacts,
  ReactMigrationTargetModule,
  ReactMigrationTargetModuleImport,
  ReactMigrationTargetRole,
  RunReactMigrationVerificationGatesRequest,
  StartReactMigrationRequest,
  SynchronizeReactMigrationTestHarnessRequest,
  SynchronizeReactMigrationValidatorRequest,
  VerifyReactMigrationRequest,
} from './react-migration.js';
export type {
  ScaffoldSrijikaStructureRequest,
  ScaffoldSrijikaStructureResult,
  SrijikaStructureKind,
} from './structure.js';
export type {
  CollectSrijikaTestEvidenceRequest,
  CollectSrijikaTestEvidenceResult,
  InspectSrijikaTestContractRequest,
  InspectSrijikaTestContractResult,
  PlanSrijikaNextAppRequest,
  PlanSrijikaNextAppResult,
  PlanSrijikaNextTestsRequest,
  PlanSrijikaNextTestsResult,
  PlanSrijikaViteTestsRequest,
  PlanSrijikaViteTestsResult,
  SynchronizeSrijikaNextAppRequest,
  SynchronizeSrijikaNextAppResult,
  SynchronizeSrijikaNextTestsRequest,
  SynchronizeSrijikaNextTestsResult,
  SynchronizeSrijikaViteTestsRequest,
  SynchronizeSrijikaViteTestsResult,
  SrijikaTestVerificationCommand,
  SrijikaTestVerificationGate,
  SrijikaTestVerificationGateName,
  VerifySrijikaOwnerTestsRequest,
  VerifySrijikaOwnerTestsResult,
} from './testing.js';
export type {
  CheckSrijikaWorkspaceRequest,
  CheckSrijikaWorkspaceResult,
  InitializeSrijikaWorkspaceRequest,
  InitializeSrijikaWorkspaceResult,
  SrijikaWorkspaceFramework,
  SrijikaWorkspaceManifest,
  SrijikaWorkspaceMetadata,
  SrijikaWorkspaceProject,
  SrijikaWorkspaceProjectCheck,
  SrijikaWorkspaceProjectConfig,
  SrijikaWorkspaceTestSynchronization,
  SrijikaWorkspaceTestVerification,
  SynchronizeSrijikaWorkspaceTestsRequest,
  SynchronizeSrijikaWorkspaceTestsResult,
  VerifySrijikaWorkspaceTestsRequest,
  VerifySrijikaWorkspaceTestsResult,
} from './workspace.js';
export { planSrijikaTestVerificationCommands } from './testing.js';
export type {
  SrijikaArchitectureCheckResult,
  SrijikaCommandPlan,
  SrijikaDoctorReport,
  SrijikaJavaScriptRuntime,
  SrijikaPackageManager,
  SrijikaProjectCommandKind,
  SrijikaProjectMetadata,
  SrijikaRuntimePreference,
  SrijikaToolAvailability,
} from './types.js';
export {
  backendIRSchema,
  checkIRBindings,
  createBackendIR,
  inspectBackendIR,
  parseBackendIR,
  serializeBackendIR,
  type BackendIR,
} from './backend/ir.js';
export type {
  BackendAnalyzer,
  BackendSource,
  BackendImport,
  ImportTarget,
  SourceFacts,
} from './backend/analyzer.js';
export {
  planBackendGeneration,
  applyBackendGeneration,
  typescriptGenerator,
  type GenerationManifest,
  type GenerationPlan,
  type GenerationChange,
  type BackendGenerator,
  type GeneratedBackendFile,
} from './backend/generation.js';
export { rustPostgresGenerator } from './backend/rust-postgres-generator.js';
export { goPostgresGenerator } from './backend/go-postgres-generator.js';
export { pythonGenerator } from './backend/python-generator.js';
export { goGenerator } from './backend/go-generator.js';
export { rustGenerator } from './backend/rust-generator.js';
export { inspectBackendArchitecture } from './backend/architecture-only.js';
export { inspectGoIncremental } from './backend/go-incremental.js';
export { inspectGoPackages } from './backend/go-analyzer.js';
export { architectureImpact } from './backend/architecture-impact.js';
export { analyzeBackendSources } from './backend/ownership.js';
export {
  typescriptAnalyzer,
  type TypeScriptAnalysisOptions,
} from './backend/typescript-analyzer.js';
export {
  backendTarget,
  bindingReport,
  type BackendTarget,
  type BindingPlan,
} from './backend/binding-plan.js';
export { compileBackend, inspectBackend } from './backend/compiler.js';
export type {
  BackendCompileResult,
  BackendDiagnostic,
  SourceLocation,
  BackendModel,
  BackendResource,
  BackendField,
  BackendOperation,
} from './backend/model.js';
export { setBackendOwner } from './backend/owner.js';
export { inspectBackendSetup, applyBackendSetup, verifyBackendSetup } from './backend/setup.js';
export {
  planBackendMigration,
  runBackendMigrations,
  verifyBackendRuntime,
} from './backend/migrations.js';
export { initializeBackend, isDatabaseDriver, openBackendDatabase } from './backend/database.js';
export { staticAdminConfig } from './backend/static-admin.js';
export { promoteLocalDatabase } from './backend/promote.js';
export { createBackendHttpApp, serveBackend } from './backend/http.js';
export { createBackendService } from './backend/service.js';
export { OperationError, type RuntimeBindings } from './backend/operation-types.js';
export { generateSdk, type SdkOptions } from './backend/sdk.js';
export { exportBackend } from './backend/export.js';
export {
  publicContract,
  openApi,
  breakingChanges,
  type PublicContract,
} from './backend/public-contract.js';

export {
  createServiceWorkspace,
  createConfiguredWorkspace,
  addServiceDashboard,
  serviceWorkspaceAt,
  checkServiceWorkspace,
  validateServiceWorkspace,
  type ServiceWorkspace,
} from './backend/workspace.js';
export {
  BackendImpactIndex,
  traceImpact,
  type BackendImpactGraph,
  type ImpactNode,
  type ImpactPart,
  type ImpactEdge,
} from './backend/impact.js';
export { loadBackendImpact } from './backend/workspace-impact.js';
export { implementationLocation } from './backend/binding-symbols.js';
export { nativeImpact } from './backend/impact-native.js';

export {
  applyBackendEdit,
  planBackendEdit,
  queryBackend,
  queryImpact,
  type BackendEdit,
} from './backend/authoring.js';
export * from './browser/index.js';
export * from './backend/context.js';
export * from './backend/context-layers.js';
export {
  contextAcknowledgement,
  restoreContextSession,
  type ContextSession,
  type SessionPatch,
} from './backend/context-session.js';
export { resourceWorkflow } from './backend/workflow.js';
export {
  parsePortableModule,
  planFeatureExport,
  packFeature,
  planArchiveInstall,
  applyArchiveInstall,
  type ArchiveOptions,
  exportFeature,
  type FeatureSelection,
  planPortableModules,
  type PortableModuleManifest,
  type PortableModulePlan,
} from './backend/modules/portable/index.js';
export {
  inspectModuleImpact,
  planModuleDeparture,
  applyModuleDeparture,
} from './backend/modules/lifecycle/departure.js';
export { inspectInstalledModules } from './backend/modules/lifecycle/inspection.js';
export { planModuleActivation, applyModuleActivation } from './backend/modules/activation/index.js';
export { featureSets, planFeatures, applyFeatures } from './backend/modules/features.js';
export { featureRecipes, recipeSupport, type FeatureRecipe } from './backend/modules/recipes.js';
export { BackendAnalysisIndex, type BackendAnalysisStats } from './backend/analysis-index.js';
export { refreshProjectSummary } from './backend/project-summary.js';
export { changeContext } from './change-context.js';
export { verificationPlan } from './verification-plan.js';
export {
  supportsNodeTestFile,
  planAffectedTests,
  type AffectedTestPlan,
} from './backend/affected-tests.js';
export type { ImpactCacheOptions, ImpactCacheStats } from './backend/impact-cache.js';
export {
  moduleSupport,
  moduleNames,
  isModule,
  planModules,
  applyModules,
} from './backend/modules/index.js';

export {
  discoverBackendDatabase,
  type DiscoveryOptions,
  type DiscoveryReport,
} from './backend/postgres-discovery.js';
export type { CatalogTable } from './backend/postgres-catalog.js';

export * from './backend/workspace-choice.js';

export { inspectPythonTypes } from './backend/python-types.js';
export type { PythonTypeChecker, PythonTypeRequest } from './backend/python-type-adapter.js';

export * from './workspace-discovery.js';
export * from './mixed-workspace.js';
export * from './workspace-services.js';
export * from './workspace-focus.js';
export * from './backend/context-compact.js';
export type {
  WorkspaceGraph,
  WorkspaceGraphNode,
  WorkspaceGraphEdge,
} from './workspace-graph-model.js';
export {
  incrementalWorkspaceChecks,
  type TypeScriptVerification,
} from './workspace-incremental.js';
export * from './workspace-symbols.js';
export * from './backend/task-brief.js';
export * from './backend/task-context.js';
export * from './backend/selection.js';
export {
  loadWorkspaceGraph,
  traceWorkspaceGraph,
  workspaceGraphPage,
  type WorkspaceGraphQuery,
} from './workspace-graph.js';
export {
  planWorkspaceBuild,
  prepareWorkspaceBuild,
  type WorkspaceBuildTarget,
  type WorkspaceBuildPlanOptions,
} from './workspace-build-plan.js';
export {
  runWorkspaceBuild,
  type WorkspaceBuildHooks,
  type WorkspaceBuildContext,
} from './workspace-build.js';
export { compareWorkspaces } from './workspace-compare.js';
export type { WorkspaceGraphOptions } from './workspace-graph-inputs.js';
export {
  usagePreference,
  readUsage,
  saveUsage,
  taskName,
  type Sample,
} from './local/usage-store.js';
export { usageSummary, type UsageSummary } from './local/usage-summary.js';
export { categoryOf, gitHead } from './local/decision-history.js';
export {
  listDecisions,
  decisionHistory,
  saveDecision,
  forgetDecision,
  reviewDecision,
} from './local/project-memory.js';
export * from './project-queries.js';
export * from './work-permissions.js';
export { reactCheckReport } from './react-check-report.js';
export * from './task-scheduler.js';
export * from './project-handoffs.js';
export * from './integration-checks.js';
export * from './work-budget.js';
export * from './budgeted-schedule.js';
export * from './task-routing.js';
export * from './github-host.js';
export * from './github-issues.js';
export { draftDelivery, type DeliveryRequest, type AcceptanceProof } from './delivery.js';
export { planDelivery, runDelivery } from './delivery-host.js';
export * from './cargo-targets.js';
export { readWebBindings, type WebBinding } from './web-bindings.js';
export * from './wasm-compatibility.js';
export { applyWasmClient, planWasmClient } from './wasm-client.js';
export * from './cargo-build.js';
export * from './materials.js';
export * from './simulation-replay.js';
export * from './frame-metrics.js';
export * from './project-providers.js';
export { openInspectionSource, type InspectionHost } from './extension-view-host.js';
export {
  selectInspection,
  type InspectionLocation,
  type InspectionNode,
} from './extension-view.js';
export * from './goal-dashboard.js';
export * from './backend/modules/registry/index.js';
export { inspectPublisherPackage } from './backend/modules/portable/publisher.js';
export * from './backend/modules/connector/index.js';
export { inspectPortableModuleReceipts } from './backend/modules/portable/archive/inventory.js';
export {
  listModuleRecoveries,
  planModuleRecovery,
  applyModuleRecovery,
} from './backend/modules/recovery.js';
export {
  planArchiveUpgrade,
  applyArchiveUpgrade,
  type ArchiveUpgradeOptions,
} from './backend/modules/portable/archive/upgrade.js';
export {
  planBundledUpgrade,
  applyBundledUpgrade,
  type BundledUpgradeOptions,
} from './backend/modules/upgrade.js';
export { libraryGraph, libraryImpact, type LibraryGraph } from './library-graph.js';
export * from './backend/focus.js';
export * from './backend/live.js';
export { libraryContext } from './library-context.js';

export * from './product-rules/index.js';
export * from './product-findings.js';
export * from './blueprints/index.js';
export * from './game-rules/index.js';
export * from './game-adapters/index.js';
export * from './game-workflow/index.js';
export * from './game-generation/index.js';
export * from './product-packs/index.js';
export * from './pack-lifecycle/index.js';
export * from './pack-lifecycle/device.js';
export * from './work-planner/index.js';
export * from './work-policy/index.js';
export * from './work-verify/index.js';
export * from './work-runner/index.js';
export * from './guard/memory.js';
export * from './guard/policy.js';
export * from './guard/gate.js';
export * from './guard/wiring.js';
