import { showInstallMark } from '../../terminal-mark.js';
import { reportFlags, reportOptions, reactCheckReport } from './check-report.js';
import { backendCheckSummary } from './backend-summary.js';
import { constants, existsSync, realpathSync, watch } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { basename, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { pathToFileURL } from 'node:url';

import {
  diagnosticExport,
  backendCheckReport,
  discloseGraph,
  discloseDiagnostic,
  disclosurePolicy,
  loadProjectImpact,
  checkSrijikaArchitecture,
  checkSrijikaUiDiagnostics,
  collectSrijikaTestEvidence,
  adoptSrijikaNextProject,
  applyReactMigrationSlice,
  captureReactMigrationBrowserParity,
  createSrijikaDoctorReport,
  discardReactMigrationSliceReview,
  finalizeReactMigration,
  findSrijikaProjectRoot,
  formatSrijikaCommand,
  formatSrijikaUiDiagnostic,
  addServiceDashboard,
  serviceWorkspaceAt,
  checkServiceWorkspace,
  verifyBackendSetup,
  applyBackendGeneration,
  planBackendGeneration,
  pythonGenerator,
  goGenerator,
  goPostgresGenerator,
  rustGenerator,
  rustPostgresGenerator,
  backendTarget,
  inspectPythonTypes,
  bindingReport,
  inspectBackend,
  inspectBackendArchitecture,
  inspectGoIncremental,
  inspectGoPackages,
  inspectBackendIR,
  serializeBackendIR,
  backendIRSchema,
  type BackendCompileResult,
  exportBackend,
  serveBackend,
  initializeBackend,
  isDatabaseDriver,
  promoteLocalDatabase,
  planBackendMigration,
  runBackendMigrations,
  verifyBackendRuntime,
  discoverBackendDatabase,
  inspectSrijikaProject,
  inspectSrijikaWorkspace,
  initializeSrijikaWorkspace,
  WorkspaceInitBlocked,
  planSrijikaProjectCommand,
  runSrijikaCommand,
  startReactMigration,
  getReactMigrationStatus,
  replanPendingReactMigration,
  getReactMigrationSliceContext,
  reviewReactMigrationOwnership,
  reviewReactMigrationSlice,
  runReactMigrationVerificationGates,
  synchronizeReactMigrationTestHarness,
  synchronizeReactMigrationValidator,
  synchronizeSrijikaNextTests,
  synchronizeSrijikaWorkspaceTests,
  synchronizeSrijikaViteTests,
  verifySrijikaOwnerTests,
  verifySrijikaWorkspaceTests,
  verifyReactMigration,
  verifyReactMigrationSlice,
  SrijikaArchitectureIndex,
  checkSrijikaWorkspace,
  type ReactMigrationCommandStatus,
  type ReactMigrationSession,
  type ReactMigrationSlice,
  type ReviewReactMigrationOwnershipRequest,
  type SrijikaProjectCommandKind,
  type SrijikaRuntimePreference,
} from '@srijika/developer-engine';
import {
  resolveSrijikaArchitectureConfig,
  type ResolvedSrijikaBrownfieldAdoptionConfig,
  type SrijikaArchitectureConfig,
} from '@srijika/architecture-rules';
import { projectMcpProfile, writeSrijikaProject } from '@srijika/project-scaffold';

import { buildStaticAdmin } from './admin-build.js';
import { runWorkspaceCreate, workspaceOptions } from './workspace-create.js';
import { browserConfig, checkBrowser, createBrowser, addLevel } from './browser/commands.js';
import { runSetup } from './setup.js';
import { runOwner } from './owner.js';
import { runBackendTools } from './backend-tools.js';
import { runMixedWorkspace } from './workspace-mixed.js';
import { runStrictWorkspace } from './workspace-strict.js';
import {
  checkProjectPolicy,
  printProjectPolicy,
  productPolicyReadFailure,
  projectPolicyFile,
  runProjectPolicy,
  summarizeProjectPolicy,
} from './project-policy.js';
import { printWorkspacePolicy, workspacePolicyLayers } from './project-policy-workspace.js';
import { runChangeContext, runVerificationPlan } from './change-context.js';
import { runPerformance } from './performance/index.js';
import { runAffectedTests } from './affected-tests.js';
import { runSummary } from './summary.js';
import { runWorkflow } from './workflow.js';
import { guardHelp, runGuard } from './guard.js';
import { runWork, workHelp } from './product-work.js';
import { runPack, packHelp } from './product-pack.js';
import { runGame } from './browser/game.js';
import { runBlueprintCreation } from './blueprint-create.js';
import { runFeatures } from './features.js';
import { moduleHelp, runModuleCommand } from './modules/command.js';
import { runWorkspaceSymbols } from './workspace-symbols.js';
import { runWasm } from './wasm.js';
import { runArtifacts } from './artifacts.js';
import { runQuery } from './query.js';
import { runClaims } from './claims.js';
import { runWorktrees } from './worktrees.js';
import { runSdk } from './sdk.js';
import { runLibrary } from './library.js';
import { runUsage } from './usage.js';
import { runWorkspaceSync } from './workspace-sync.js';
import { runExplorer } from './explorer/command.js';
import { runWorkspaceDev } from './workspace-dev.js';
import { runWorkspaceServices } from './workspace-services.js';
import { runWorkspaceGraph } from './workspace-graph.js';
import { runWorkspaceBuildCommand } from './workspace-build.js';
import { runWorkspaceCompare } from './workspace-compare.js';
import { runWorkspaceDiscover } from './workspace-discovery.js';
import { runScene } from './scene.js';
import { runProvider } from './provider.js';
import { runGoals } from './goals.js';
import { runTask, runMemory } from './task.js';
import { runLive } from './live.js';
import { runFocus } from './focus.js';
import { runContext } from './context.js';
import { runExpand } from './expand.js';
import { isModule, runModules } from './modules/index.js';
import { addSrijikaStructure } from './add.js';
import {
  assertKnownOptions,
  booleanOption,
  parseSrijikaArguments,
  stringOption,
  type ParsedArguments,
} from './arguments.js';
import { findSrijikaStudioExecutable, openSrijikaStudio } from './studio.js';
import {
  installSrijikaVSCodeExtension,
  openProjectInVSCode,
  resolveVSCodeLaunch,
  SRIJIKA_VSCODE_EXTENSION_ID,
} from './vscode.js';

export const SRIJIKA_CLI_VERSION = '0.31.1';

const HELP = `Srijika CLI ${SRIJIKA_CLI_VERSION}

Guide: https://srijika.com/docs/code-first-plan/

Usage:
  srijika backend inspect [directory] [--target language] [--architecture-only] [--search term]
  srijika backend impact [directory] [--target language] [--architecture-only] --node id [--direction upstream|downstream]
  srijika backend <plan|apply> [directory] --resource id --operation name --enabled true|false [--policy name] [--plan-id id]
  srijika backend workspace options [--json]
  srijika backend admin build [workspace] --out <new directory> [--mount /admin] [--brand <name>] [--bundle]
  srijika backend workspace create <directory> [--dry-run] [--interactive | --config srijika.backend.json]
  srijika backend workspace create <directory> [--strict] [--mcp-profile discover|context|full] [--dry-run] [--target typescript|rust|go|python] [--mode managed|hybrid|architecture-only] [--adapter starter|custom|none|asgi|wsgi|fastapi] [--apps admin,storefront,seller] [--auth builtin|custom] [--database pglite|postgres|sqlite]
  srijika backend workspace add <directory> --app <name>
  srijika backend workflow [directory] [--target typescript|rust|go|python] [--headless] [--verify | --apply <planId>] [--json]
  srijika backend export [directory] [--previous contract.json] [--react] [--target typescript|rust|go|python] [--json]
  srijika backend setup [directory] [--apply <plan-id>|--verify] [--json]
  srijika backend owner <create|recover> [directory] --username <name>  (password from stdin)
  srijika backend serve [directory] [--port 3000]
  srijika backend init [directory] [--database pglite|postgres|sqlite]
  srijika backend promote [directory] [--target typescript|rust|go|python] [--dry-run | --review <reviewId>]
  srijika disclosure preview [directory] [--json]
  srijika backend check [directory] [--json [--summary] | --report]
  srijika backend check [directory] --architecture-only [--target typescript|rust|go|python] [--json]
  srijika backend check [directory] --architecture-only --target go [--check-packages | --incremental] [--json]
  srijika backend generate [directory] [--generator typescript|rust|rust-postgres|go|go-postgres|python] [--target typescript|rust|go|python] [--dry-run | --apply <planId>] [--json]
  srijika backend bindings [directory] [--target typescript|rust|go|python] [--json]
  srijika backend ir [directory] [--target typescript|rust|go|python] [--locations]
  srijika backend ir --schema
  srijika backend types [directory] --target python --checker <absolute-path> [--json]
  srijika backend discover [directory] --schemas <schema,...> [--map <file> [--adopt <reviewId>]] [--json]
  srijika backend discover [directory] --verify [--json]
  srijika backend migrate plan [directory] [--target typescript|rust|go|python] [--rename orders.old=new] [--dry-run]
  srijika backend migrate inspect [directory]
  srijika backend migrate apply [directory] [--review <reviewId>]
  srijika backend migrate verify [directory] [--target typescript|rust|go|python]
  srijika create <directory> --blueprint <restaurant|commerce|crm|saas|game|custom|file.json> [--apply <planId>] [--json]
  srijika create <directory> --template <vanilla|three|phaser> [--bundle] [--json]
  srijika add level <id> [--project directory] [--dry-run] [--apply <planId>] [--json]
  srijika game generate <id> [--project directory] [--seed value] [--count n] [--width n] [--height n]
                         [--difficulty easy|normal|hard] [--layout-only] [--apply <planId>] [--json]
  srijika game check [--project directory] [--algorithm bfs|astar] [--max-states n] [--json]
  srijika game undo [--project directory] [--apply <planId>] [--json]
  srijika create [directory] [--name package-name] [--display-name "App Name"]
                 [--mcp-profile discover|context|full] [--react-query] [--no-install] [--no-vscode] [--no-extension] [--no-studio]
  srijika init [directory] [--name package-name] [--display-name "App Name"] [--react-query] [--mcp-profile discover|context|full] [--install]
  srijika add feature <Name> [--hook] [--store] [--logic] [--api] [--types]
  srijika change-context (--commit <rev> | --working-tree [--untracked]) [--base <rev>] [--project <root>] [--json]
  srijika verification-plan <paths...> [--project <root>] [--revision <hash>] [--json]
  srijika performance trace --url http://127.0.0.1:3000/healthz [--runs 21]
  srijika performance inspect|check|benchmark [trace.json] [--budget file] [--baseline file] [--json]
  srijika performance check [trace.json] --strict
  srijika performance fix --preview [trace.json] [--json]
  srijika affected-tests <selectors...> [--project <root>] [--runner node [--report [--investigate]]] [--json]
  srijika affected-tests --all [--project <root>] [--runner node [--report [--investigate]]] [--json]
  srijika summary refresh|check [--project <root>] [--watch] [--json]
${moduleHelp}
${packHelp}
${workHelp}
${guardHelp}
  srijika features --list [--json]
  srijika features restaurant|<recipe>|<module> [module...] [--project <dir>] [--app api] [--ui <app>] [--dry-run | --plan-id <id>] [--json]
  srijika wasm snapshot [directory] [--json]
  srijika wasm check [directory] --baseline <path> [--json]
  srijika wasm client [directory] --module <path> [--apply <plan-id>] [--json]
  srijika artifacts preview [--project <root>] [--max-bytes <n>] [--min-age-days <n>] [--json]
  srijika artifacts apply <revision> [--project <root>] [--max-bytes <n>] [--min-age-days <n>]
  srijika artifacts status [--project <root>]
  srijika artifacts restore|purge <review> [--project <root>]
  srijika query capabilities|<JSON-array> [--project <root>] [--query-decisions] [--query-usage]
  srijika claims acquire <goal> --owner <name> --base <revision> (--path <file> [--symbol <name>] | --output <path>) [--mode read|write] [--ttl <seconds>] [--project <root>]
  srijika claims list [--project <root>]
  srijika claims handoff <id> --owner <name> --to <new-owner> --goal <goal> --base <revision> [--approve <review>] [--project <root>]
  srijika claims release <id> --owner <name> [--project <root>]
  srijika worktrees create <goal> --owner <name> --claim <id> --revision <hash> --commit <commit> [--approve <review>] [--project <root>]
  srijika worktrees status <id> [--project <root>]
  srijika worktrees remove|detach|reconcile <id> [--approve <review>] [--project <root>]
  srijika library graph [directory] [--package <name>] [--json]
  srijika library impact [directory] --package <name> [--json]
  srijika library context [directory] --package <name> [--tokens <n>] [--json]
  srijika library types [directory] [--json]
  srijika sdk generate [api] --language go|rust|python [--target typescript|go|rust|python | --contract contract.json] [--json]
  srijika usage [enable|disable|status] [--project <root>] [--json]
  srijika usage [show|record|clear] [--project <root>] [--format html|json|text] [--task <name>] [--json]
  srijika usage show [--project <root>] --scope workspace [--app <id>] [--feature <id>] [--model <id>] [--provider <id>] [--format html|json|text]
  srijika usage record --task <name> [--input <n>] [--cached <n>] [--output <n>] [--reasoning <n>] [--cost-usd <amount>]
  srijika goals dashboard [ids...] [--storage] [--limit <n>] [--offset <n> --page-revision <hash>] [--project <root>] [--json]
  srijika goals progress [ids...] [--limit <n>] [--offset <n> --page-revision <hash>] [--project <root>] [--json]
  srijika scene schema [--json]
  srijika scene inspect [--project <root>] [--json]
  srijika scene material-schema [--json]
  srijika scene materials [--project <root>] [--suggestions] [--json]
  srijika provider list [--project <root>] [--json]
  srijika provider <id.operation> <subject> [--project <root>] [--apply <planId>] [--json]
  srijika goals status [--project <root>] [--json]
  srijika goals create <id> --title <text> --criteria <a|b> [--depends-on <ids>] [--requires <items>] [--retries <n>] [--project <root>]
  srijika goals start|checkpoint|pause|resume|fail|block|cancel|verify|revalidate <id> --revision <hash> [--step <text>] [--proof <a|b>] [--confirmed <items>] [--missing <item>] [--project <root>]
  srijika task <selector> [--project <root>] [--app <name>] [--target <language>] [--profile auto [--limit <n>] [--evidence] [--session <name> [--ack <hash>] [--cache memory|disk|off|clear]]] [--tokens <n>] [--offset <n>] [--revision <hash>] [--memory] [--json]
  srijika memory save <selector> --note <text> [--kind decision|rejected|fix|dependency] [--test <file>] [--supersedes <id>] [--target <language>] [--project <root>] [--json]
  srijika memory list [selector] [--target <language>] [--project <root>] [--json]
  srijika memory history [--target <language>] [--project <root>] [--json]
  srijika memory compact|rollback|export <id> [--approve <review>] [--project <root>] [--json]
  srijika memory forget <id> [--project <root>] [--json]
  srijika expand <item-id> --layer 2|3|4 (--page <file|-> | --from <selector> --revision <hash>) [--estimate] [--tokens <n>] [--bytes <n>] [--deep-depth <n>] [--offset <n>] [--limit <n>] [--project <root>] [--app <name>] [--cache memory|disk|off] [--stats]
  srijika live serve|stop [--project <root>]
  srijika live read <selector> [--require-live] [--tokens <n>] [--limit <n>] [--revision <hash>] [--ack <hash>] [--project <root>]
  srijika focus <goal> [--project <root>] [--app <id>] [--target <language>] [--tokens <n>] [--limit <n>] [--layer 2|3|4 --expand <id> --revision <hash> [--offset <n>]] [--json]
  srijika context <selector> [--layer 1 [--estimate]] [--app <name>] [--evidence] [--quality] [--expand <item-id> --revision <hash>] [--compact-v2] [--delta new|<receipt> | --session <name> [--ack <hash>]] [--budget small|medium|large|auto] [--record|--no-record] [--cache memory|disk|off|clear] [--stats] [--rank relevance|distance] [--compact] [--tokens <n>] [--project <root>] [--depth <n>] [--bytes <n>] [--offset <n>] [--limit <n>] [--revision <hash>] [--format json|text] [--json]
  srijika context --graph [--app <name>] [--record|--no-record] [--cache memory|disk|off|clear] [--stats] [--format markdown|json] [--project <root>] [--check <file>]
  srijika add --list [--json]
  srijika add <auth|roles|audit|settings|file-upload|notifications|reporting|inventory> [--project <root>] [--app <name>] [--ui <name>] [--dry-run] [--plan-id <hash>] [--json]
  srijika add slot <Name> --in <feature-folder> [optional capability flags]
  srijika add part <Name> --in <slot-folder> [optional capability flags]
  srijika add shared-ui <Name> [--types]
  srijika add shared-widget <Name> [--hook] [--store] [--logic] [--api] [--types]
  srijika add shared-capability <Name> <--hook|--store|--logic|--api> [other capability flags]
  srijika add <hook|store|logic|api|types> --to <owner-folder>
  srijika add behavior-hook <Behavior> --in <owner-folder>
  srijika add store-slice <Concern> --in <owner-folder>
  srijika check [project] [--code|--visual|--all] [--watch] [--json] [--report]
    --report   JSON evidence for check, backend check or affected-tests --runner node.
               [--edited <path[:line]>] [--history save|clear|off]
  srijika check <directory> --code [--check-js] [--json]
    --code     Check architecture and ownership only. Run tsc separately.
    --visual   Check visual TSX v1 compatibility only.
    --all      Check both layers (default).
  srijika policy [directory] [--app <id>] [--json]
  srijika adoption plan [project] [--json]
  srijika tests sync [project] [--framework vite|next] [--dry-run] [--port 4174] [--json]
  srijika tests evidence [project] [--framework vite|next] [--json]
  srijika tests verify [project] [--framework vite|next] [--skip-install] [--port 4174] [--json]
  srijika workspace view [root] [--port <number>] [--no-activity] [--json]
  srijika workspace dev [root] [--app <id>] [--apply <planId>] [--json]
  srijika workspace bind [root] --app <consumer> [--json]
  srijika workspace contracts [root] --app <provider> --previous <baseline.json> [--json]
  srijika workspace graph [root] [--node <app::id>] [--trace-storage forward|reverse] [--compact --tokens <n>] [--limit <n>] [--offset <n> --revision <hash>] [--json]
  srijika workspace build [root] --cargo [--platform native|web] [--changed <path,...> | --full] [--cache off|local] [--json]
  srijika workspace build [root] [--changed <path,...> | --full] [--cache off|local [--cache-from <worktree>]] [--apply <planId>] [--json]
  srijika workspace discover [root] [--cargo] [--json]
  srijika workspace sync [root] [--move <id>=<new-root>] [--apply <revision>] [--json]
  srijika workspace compare <before-directory> <after-directory> [--limit n] [--offset n --revision hash] [--json]
  srijika workspace init [root] [--mcp-profile discover|context|full] [--dry-run] [--json]
  srijika workspace symbols [root] --node <app::file/path[#name]> [--evidence] [--bytes <n>] [--json]
  srijika workspace inspect [root] [--project-id <id>] [--json]
  srijika workspace check [root] [--project-id <id>] [--strict [--incremental] [--checker <absolute Python checker>] [--ui-max-lines <n>]] [--json]
  srijika workspace tests sync [root] [--project-id <id>] [--dry-run] [--json]
  srijika workspace tests verify [root] [--project-id <id>] [--skip-install] [--json]
  srijika adopt [project] --framework next [--dry-run] [--json]
  srijika migrate react --source <existing-react> --target <new-srijika> [--dry-run] [--json]
  srijika migrate next --source <existing-next> --target <new-srijika> [--dry-run] [--json]
  srijika migrate status --target <new-srijika> [--json]
  srijika migrate plan --target <new-srijika> [--json]
  srijika migrate context --target <new-srijika> --slice <id> [--cursor <cursor>] [--limit <n>] [--max-bytes <n>] --json
  srijika migrate ownership --target <new-srijika> --review-file <reviewed.json> [--json]
  srijika migrate review --target <new-srijika> --slice-file <reviewed.json> [--json]
  srijika migrate discard-review --target <new-srijika> --review-token <token> [--json]
  srijika migrate apply --target <new-srijika> --review-token <token> [--json]
  srijika migrate verify-slice --target <new-srijika> --slice <id> [--json]
  srijika migrate replan --target <new-srijika> [--json]
  srijika migrate sync-validator --target <new-srijika> [--json]
  srijika migrate sync-test-harness --target <new-srijika> [--include-install] [--json]
  srijika migrate parity --target <new-srijika> [--include-install] [--json]
  srijika migrate verify --target <new-srijika> [--json]
  srijika migrate finalize --target <new-srijika> [--json]
  srijika dev [project] [--runtime node|bun] [--port 5173]
  srijika install|build|preview|validate [project]
  srijika doctor [project] [--runtime node|bun] [--json]
  srijika studio [project]

Node is the compatibility default. Bun is an optional Vite turbo runtime.
\`create\` is the complete CLI-first onboarding flow; Desktop Studio is optional.
`;

interface CreatedProject {
  target: string;
  projectName: string;
  displayName: string;
  files: readonly string[];
  migration?: ReactMigrationSession;
}

type ProjectDirectoryPrompt = () => Promise<string>;

async function promptForProjectDirectory(): Promise<string> {
  if (!stdin.isTTY || !stdout.isTTY) {
    throw new Error(
      'A project name is required in non-interactive mode. Example: npm create srijika@latest my-app',
    );
  }
  const prompt = createInterface({ input: stdin, output: stdout });
  try {
    while (true) {
      const directory = (await prompt.question('Project name: ')).trim();
      if (directory) return directory;
      console.log('! Enter a project name to continue.');
    }
  } finally {
    prompt.close();
  }
}

export async function resolveCreationDirectory(
  parsed: ParsedArguments,
  prompt: ProjectDirectoryPrompt = promptForProjectDirectory,
): Promise<string> {
  if (parsed.positionals.length > 1) {
    throw new Error('Only one new project directory can be provided.');
  }
  const provided = parsed.positionals[0]?.trim();
  if (provided) return provided;
  if (booleanOption(parsed, 'json')) {
    throw new Error(
      'A project name is required with --json. Example: npm create srijika@latest my-app -- --json',
    );
  }
  return prompt();
}

async function createProjectFiles(parsed: ParsedArguments): Promise<CreatedProject> {
  const directory = await resolveCreationDirectory(parsed);
  const target = resolve(directory);
  const projectName = stringOption(parsed, 'name') ?? kebabName(basename(target));
  const displayName = stringOption(parsed, 'display-name') ?? basename(target);
  const migrationSource = stringOption(parsed, 'from');
  if (migrationSource) {
    if (parsed.options.has('mcp-profile'))
      throw new Error('--mcp-profile cannot be combined with --from.');
    if (booleanOption(parsed, 'react-query')) {
      throw new Error(
        '--react-query is not supported with --from; migrate providers as a reviewed slice.',
      );
    }
    const migration = await startReactMigration({
      source: resolve(migrationSource),
      target,
      projectName,
      displayName,
    });
    return {
      target,
      projectName,
      displayName,
      files: [`.srijika/migrations/react/session.json`],
      migration,
    };
  }
  const result = await writeSrijikaProject(target, {
    projectName,
    displayName,
    reactQuery: booleanOption(parsed, 'react-query'),
    mcpProfile: projectMcpProfile(stringOption(parsed, 'mcp-profile')),
  });
  return { target, projectName, displayName, files: result.files };
}

function runtimeOption(parsed: ParsedArguments): SrijikaRuntimePreference {
  const value = stringOption(parsed, 'runtime') ?? 'auto';
  if (value !== 'auto' && value !== 'node' && value !== 'bun') {
    throw new Error('--runtime must be auto, node, or bun.');
  }
  return value;
}

function numberOption(parsed: ParsedArguments, name: string): number | undefined {
  const value = stringOption(parsed, name);
  if (value === undefined) return undefined;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 65_535) {
    throw new Error(`--${name} must be an integer between 1 and 65535.`);
  }
  return number;
}

function kebabName(value: string): string {
  const normalized = value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,213}$/.test(normalized)) {
    throw new Error('The project name must normalize to a valid unscoped npm package name.');
  }
  return normalized;
}

async function runInit(parsed: ParsedArguments): Promise<number> {
  assertKnownOptions(parsed, [
    'name',
    'display-name',
    'install',
    'json',
    'react-query',
    'mcp-profile',
  ]);
  const result = await createProjectFiles(parsed);
  const { target, projectName } = result;
  const install = booleanOption(parsed, 'install');
  if (booleanOption(parsed, 'json')) {
    console.log(JSON.stringify({ ...result, projectName, installed: install }, null, 2));
  } else {
    console.log(`✓ Created ${projectName} with ${result.files.length} pinned files at ${target}`);
  }
  if (install) {
    const project = await inspectSrijikaProject(target);
    const plan = planSrijikaProjectCommand(project, 'install');
    console.log(`→ ${formatSrijikaCommand(plan)}`);
    return runSrijikaCommand(plan);
  }
  return 0;
}

async function runCreate(parsed: ParsedArguments): Promise<number> {
  assertKnownOptions(parsed, [
    'name',
    'display-name',
    'json',
    'no-install',
    'no-open',
    'no-vscode',
    'no-studio',
    'no-extension',
    'extension',
    'react-query',
    'mcp-profile',
    'from',
  ]);
  const result = await createProjectFiles(parsed);
  const json = booleanOption(parsed, 'json');
  const statuses: Record<string, string> = {
    scaffold: result.migration
      ? `migration ${result.migration.id}, ${result.migration.inventory.files.length} inventoried source files`
      : `${result.files.length} pinned files`,
  };
  if (!json) {
    console.log(
      `✓ Created ${result.projectName} with ${result.files.length} pinned files at ${result.target}`,
    );
  }

  if (!booleanOption(parsed, 'no-install')) {
    const project = await inspectSrijikaProject(result.target);
    const plan = planSrijikaProjectCommand(project, 'install');
    if (!json) console.log(`→ ${formatSrijikaCommand(plan)}`);
    const installCode = await runSrijikaCommand(plan, json ? { stdio: 'ignore' } : {});
    if (installCode !== 0) return installCode;
    statuses['dependencies'] = 'installed';
  } else statuses['dependencies'] = 'skipped';

  const architecture = await checkSrijikaArchitecture(result.target);
  if (architecture.diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    if (!json) {
      for (const diagnostic of architecture.diagnostics) {
        console.error(`✗ ${diagnostic.ruleId ?? diagnostic.code} ${diagnostic.message}`);
      }
    }
    return 1;
  }
  statuses['architecture'] = `${architecture.checkedFiles} files, 0 errors`;
  if (!json) console.log(`✓ Architecture valid across ${architecture.checkedFiles} source files.`);
  const uiDiagnostics = await checkSrijikaUiDiagnostics(result.target);
  if (uiDiagnostics.diagnostics.length > 0) {
    if (!json) {
      for (const diagnostic of uiDiagnostics.diagnostics) {
        console.error(`✗ ${formatSrijikaUiDiagnostic(diagnostic)}`);
      }
    }
    return 1;
  }
  statuses['srijikaDiagnostics'] = `${uiDiagnostics.checkedFiles} UI files, zero diagnostics`;
  if (!json)
    console.log(`✓ Zero Srijika diagnostics across ${uiDiagnostics.checkedFiles} UI files.`);

  const open = !booleanOption(parsed, 'no-open');
  const vscodeEnabled = open && !booleanOption(parsed, 'no-vscode');
  if (vscodeEnabled) {
    const launch = await resolveVSCodeLaunch();
    if (!launch) statuses['vscode'] = 'not installed; skipped';
    else {
      if (!booleanOption(parsed, 'no-extension')) {
        const extension = stringOption(parsed, 'extension') ?? SRIJIKA_VSCODE_EXTENSION_ID;
        try {
          statuses['vscodeExtension'] = (await installSrijikaVSCodeExtension(launch, extension))
            ? `installed: ${extension}`
            : `installation unavailable; workspace recommendation retained: ${extension}`;
        } catch {
          statuses['vscodeExtension'] =
            `installation unavailable; workspace recommendation retained: ${extension}`;
        }
      } else statuses['vscodeExtension'] = 'skipped';
      try {
        statuses['vscode'] = (await openProjectInVSCode(launch, result.target))
          ? 'opened exact project folder'
          : 'launch failed';
      } catch {
        statuses['vscode'] = 'launch failed';
      }
    }
  } else statuses['vscode'] = 'skipped';

  const studioEnabled = open && !booleanOption(parsed, 'no-studio');
  if (studioEnabled) {
    const executable = await findSrijikaStudioExecutable();
    if (!executable) statuses['studio'] = 'not installed; skipped';
    else {
      try {
        await openSrijikaStudio(result.target);
        statuses['studio'] = 'opened exact project folder';
      } catch {
        statuses['studio'] = 'launch failed; project remains usable from CLI and VS Code';
      }
    }
  } else statuses['studio'] = 'skipped';

  if (json) console.log(JSON.stringify({ ...result, statuses }, null, 2));
  else
    for (const [surface, status] of Object.entries(statuses))
      console.log(`· ${surface}: ${status}`);
  return 0;
}

async function runAdd(parsed: ParsedArguments): Promise<number> {
  const result = await addSrijikaStructure(parsed);
  const json = booleanOption(parsed, 'json');
  const payload = {
    root: result.root,
    owner: result.plan.ownerName,
    dryRun: result.dryRun,
    created: result.plan.files.map((file) => file.relativePath),
    updated: result.plan.updates.map((file) => file.relativePath),
    moved: (result.plan.moves ?? []).map((move) => ({
      from: move.fromRelativePath,
      to: move.toRelativePath,
    })),
  };
  if (json) console.log(JSON.stringify(payload, null, 2));
  else {
    const prefix = result.dryRun ? 'Would create' : 'Created';
    for (const path of payload.created) console.log(`✓ ${prefix}: ${path}`);
    for (const move of payload.moved) console.log(`↪ Safe move: ${move.from} → ${move.to}`);
    for (const path of payload.updated) console.log(`↻ Safe rewire: ${path}`);
  }
  return 0;
}

async function runTests(parsed: ParsedArguments): Promise<number> {
  assertKnownOptions(parsed, ['project', 'dry-run', 'port', 'json', 'framework', 'skip-install']);
  const [operation, positionalProject] = parsed.positionals;
  if (!operation || (operation !== 'sync' && operation !== 'evidence' && operation !== 'verify')) {
    throw new Error('tests requires sync, evidence, or verify.');
  }
  if (parsed.positionals.length > 2) throw new Error('tests accepts at most one project path.');
  const start = positionalProject ?? stringOption(parsed, 'project') ?? process.cwd();
  const project = await inspectSrijikaProject(start);
  const requestedFramework = stringOption(parsed, 'framework');
  if (requestedFramework && requestedFramework !== 'vite' && requestedFramework !== 'next') {
    throw new Error('--framework must be vite or next.');
  }
  let payload: unknown;
  if (operation === 'sync') {
    const dryRun = booleanOption(parsed, 'dry-run');
    const port = numberOption(parsed, 'port');
    const framework =
      requestedFramework ??
      (project.nextProject && !project.viteProject
        ? 'next'
        : project.viteProject && !project.nextProject
          ? 'vite'
          : undefined);
    if (framework === 'next') {
      payload = await synchronizeSrijikaNextTests({
        project: project.root,
        dryRun,
        ...(port === undefined ? {} : { port }),
      });
    } else if (framework === 'vite') {
      payload = await synchronizeSrijikaViteTests({
        project: project.root,
        dryRun,
        ...(port === undefined ? {} : { port }),
      });
    } else {
      throw new Error('Select a project with exactly one supported Vite or Next.js framework.');
    }
  } else if (operation === 'evidence') {
    payload = await collectSrijikaTestEvidence({
      project: project.root,
      ...(requestedFramework
        ? { framework: requestedFramework === 'next' ? 'next-app-router' : 'vite' }
        : {}),
    });
  } else {
    const port = numberOption(parsed, 'port');
    payload = await verifySrijikaOwnerTests({
      project: project.root,
      ...(requestedFramework
        ? { framework: requestedFramework === 'next' ? 'next-app-router' : 'vite' }
        : {}),
      ...(port === undefined ? {} : { port }),
      skipInstall: booleanOption(parsed, 'skip-install'),
    });
  }
  if (booleanOption(parsed, 'json')) console.log(JSON.stringify(payload, null, 2));
  else if (operation === 'sync') {
    const result = payload as Awaited<ReturnType<typeof synchronizeSrijikaViteTests>>;
    console.log(
      `✓ ${result.adapter.framework} owner tests: ${result.write?.created.length ?? 0} created, ${result.write?.updated.length ?? 0} updated, ${result.write?.preserved.length ?? 0} preserved`,
    );
    for (const [name, command] of Object.entries(result.adapter.scripts)) {
      console.log(`· package script ${name}: ${command}`);
    }
  } else if (operation === 'evidence') {
    const result = payload as Awaited<ReturnType<typeof collectSrijikaTestEvidence>>;
    console.log(`✓ ${result.manifest.framework} evidence status: ${result.manifest.status}`);
    for (const owner of result.manifest.owners) console.log(`· ${owner.ownerId}: ${owner.status}`);
  } else {
    const result = payload as Awaited<ReturnType<typeof verifySrijikaOwnerTests>>;
    console.log(
      `${result.status === 'passed' ? '✓' : '✗'} ${result.framework} owner verification: ${result.status}`,
    );
    for (const gate of result.gates) {
      console.log(`· ${gate.name}: ${gate.status}${gate.message ? ` — ${gate.message}` : ''}`);
    }
  }
  return operation === 'verify' &&
    (payload as Awaited<ReturnType<typeof verifySrijikaOwnerTests>>).status !== 'passed'
    ? 1
    : 0;
}

async function selectDatabase(parsed: ParsedArguments) {
  let driver = stringOption(parsed, 'database');
  if (!driver && stdin.isTTY) {
    const prompt = createInterface({ input: stdin, output: stdout });
    try {
      driver =
        (await prompt.question('Database [pglite/postgres/sqlite] (pglite): ')).trim() || 'pglite';
    } finally {
      prompt.close();
    }
  }
  driver ??= 'pglite';
  if (!isDatabaseDriver(driver)) throw new Error('Choose pglite, postgres or sqlite.');
  return driver;
}

async function runWorkspace(parsed: ParsedArguments): Promise<number> {
  const [operation, subOperation, positionalRoot, ...extra] = parsed.positionals;
  const json = booleanOption(parsed, 'json');
  if (!operation)
    throw new Error(
      'workspace requires discover, sync, graph, view, compare, symbols, build, init, inspect, check, tests, bind, contracts, or dev.',
    );
  if (operation === 'view') return runExplorer(parsed);
  if (operation === 'dev') return runWorkspaceDev(parsed);
  if (operation === 'bind' || operation === 'contracts') return runWorkspaceServices(parsed);
  if (operation === 'graph') return runWorkspaceGraph(parsed);
  if (operation === 'build') return runWorkspaceBuildCommand(parsed);
  if (operation === 'compare') return runWorkspaceCompare(parsed);
  if (operation === 'discover') return runWorkspaceDiscover(parsed);
  if (operation === 'sync') return runWorkspaceSync(parsed);
  if (operation === 'symbols') return runWorkspaceSymbols(parsed);
  if (operation === 'init') {
    assertKnownOptions(parsed, ['dry-run', 'json', 'mcp-profile']);
    if (positionalRoot || extra.length > 0) {
      throw new Error('workspace init accepts at most one workspace root.');
    }
    const root = subOperation ?? process.cwd();
    const dryRun = booleanOption(parsed, 'dry-run');
    const result = await initializeSrijikaWorkspace({
      mcpProfile: projectMcpProfile(stringOption(parsed, 'mcp-profile')),
      workspace: root,
      dryRun,
    }).catch((error: unknown) => {
      if (!json || !(error instanceof WorkspaceInitBlocked)) throw error;
      console.log(
        JSON.stringify(
          {
            dryRun,
            blocked: true,
            omittedRoots: error.omittedRoots,
            guidance: error.message,
            created: [],
          },
          null,
          2,
        ),
      );
    });
    if (!result) return 1;
    if (json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(
        `${result.dryRun ? '→ Planned' : '✓ Initialized'} Srijika workspace with ${result.manifest.projects.length} project(s) at ${result.root}`,
      );
      for (const project of result.manifest.projects) {
        console.log(
          `· ${project.id}: ${project.root} (${project.framework}, Playwright port ${project.testPort})`,
        );
      }
      for (const file of result.created) console.log(`✓ Created: ${file}`);
      for (const file of result.preserved) console.log(`· Preserved existing: ${file}`);
    }
    return 0;
  }
  if (operation === 'inspect' || operation === 'check') {
    if (operation === 'check' && booleanOption(parsed, 'strict')) return runStrictWorkspace(parsed);
    assertKnownOptions(parsed, ['project-id', 'json']);
    if (positionalRoot || extra.length > 0) {
      throw new Error(`workspace ${operation} accepts at most one workspace root.`);
    }
    const root = subOperation ?? process.cwd();
    const projectId = stringOption(parsed, 'project-id');
    const mixed = await runMixedWorkspace(root, operation, projectId, json);
    if (mixed !== undefined) return mixed;
    const service = await serviceWorkspaceAt(root);
    if (service) {
      const selected = service.workspace.apps.filter((app) => !projectId || app.id === projectId);
      if (!selected.length) throw new Error('Unknown app in service workspace.');
      const productPolicy =
        operation === 'check'
          ? await workspacePolicyLayers(
              service.root,
              service.workspace.apps.filter((app) => app.kind === 'api' || selected.includes(app)),
            )
          : [];
      const blocked = productPolicy.some(({ status }) => status === 'failed');
      const diagnostics =
        operation === 'check'
          ? await checkServiceWorkspace(root)
              .then(({ diagnostics }) => diagnostics)
              .catch((error: unknown) => {
                if (!blocked || !productPolicyReadFailure(error)) throw error;
                return [];
              })
          : [];
      if (json)
        console.log(
          JSON.stringify(
            {
              root: service.root,
              apps: selected,
              diagnostics,
              ...(productPolicy.length && { productPolicy }),
            },
            null,
            2,
          ),
        );
      else {
        for (const app of selected)
          console.log(app.id + ' ' + app.root + ' ' + app.host + app.mount);
        for (const d of diagnostics) console.error(d.file + ':' + d.line + ' ' + d.message);
        printWorkspacePolicy(productPolicy);
      }
      return diagnostics.length || blocked ? 1 : 0;
    }
    if (operation === 'inspect') {
      const inspected = await inspectSrijikaWorkspace(root);
      if (json) console.log(JSON.stringify(inspected, null, 2));
      else {
        console.log(
          `✓ Srijika workspace: ${inspected.projects.length} project(s), ${inspected.packageManager}, ${inspected.lockfile}`,
        );
        for (const project of inspected.projects)
          console.log(`· ${project.id}: ${project.relativeRoot} (${project.framework})`);
      }
      return 0;
    }
    const checked = await checkSrijikaWorkspace({
      workspace: root,
      ...(projectId ? { projectId } : {}),
    });
    const productPolicy = await workspacePolicyLayers(
      checked.root,
      checked.projects.map(({ id, root }) => ({
        id,
        root: relative(checked.root, root).replaceAll('\\', '/'),
      })),
    );
    const status = productPolicy.some((layer) => layer.status === 'failed')
      ? 'failed'
      : checked.status;
    if (json)
      console.log(
        JSON.stringify(
          { ...checked, status, ...(productPolicy.length && { productPolicy }) },
          null,
          2,
        ),
      );
    else {
      console.log(
        `${status === 'passed' ? '✓' : status === 'partial' ? '·' : '✗'} Workspace architecture: ${status}`,
      );
      for (const project of checked.projects) {
        console.log(
          `· ${project.id}: ${project.errors} error(s), ${project.checkedFiles} architecture file(s), ${project.uiFiles} UI file(s)`,
        );
      }
      printWorkspacePolicy(productPolicy);
    }
    return status === 'failed' ? 1 : 0;
  }
  if (operation === 'tests') {
    assertKnownOptions(parsed, ['project-id', 'dry-run', 'skip-install', 'json']);
    if ((subOperation !== 'sync' && subOperation !== 'verify') || extra.length > 0) {
      throw new Error('workspace tests requires sync or verify and accepts at most one root.');
    }
    const root = positionalRoot ?? process.cwd();
    const projectId = stringOption(parsed, 'project-id');
    const request = { workspace: root, ...(projectId ? { projectId } : {}) };
    const result =
      subOperation === 'sync'
        ? await synchronizeSrijikaWorkspaceTests({
            ...request,
            dryRun: booleanOption(parsed, 'dry-run'),
          })
        : await verifySrijikaWorkspaceTests({
            ...request,
            skipInstall: booleanOption(parsed, 'skip-install'),
          });
    if (json) console.log(JSON.stringify(result, null, 2));
    else if (subOperation === 'sync') {
      const synchronized = result as Awaited<ReturnType<typeof synchronizeSrijikaWorkspaceTests>>;
      console.log(
        `${synchronized.dryRun ? '→ Planned' : '✓ Synchronized'} owner tests for ${synchronized.projects.length} project(s).`,
      );
      for (const project of synchronized.projects) {
        console.log(
          `· ${project.id}: ${project.created.length} created, ${project.updated.length} updated, ${project.preserved.length} preserved`,
        );
      }
    } else {
      const verified = result as Awaited<ReturnType<typeof verifySrijikaWorkspaceTests>>;
      console.log(
        `${verified.status === 'passed' ? '✓' : '✗'} Workspace owner verification: ${verified.status}`,
      );
      for (const project of verified.projects) {
        console.log(`· ${project.id}: ${project.status} (${project.evidenceStatus})`);
      }
    }
    return subOperation === 'verify' && 'status' in result && result.status !== 'passed' ? 1 : 0;
  }
  throw new Error(`Unknown workspace operation: ${operation}.`);
}

async function runAdopt(parsed: ParsedArguments): Promise<number> {
  assertKnownOptions(parsed, ['framework', 'dry-run', 'json']);
  if (parsed.positionals.length > 1) throw new Error('adopt accepts at most one project path.');
  const framework = stringOption(parsed, 'framework');
  if (framework !== 'next') {
    throw new Error('adopt currently requires --framework next.');
  }
  const result = await adoptSrijikaNextProject({
    project: parsed.positionals[0] ?? process.cwd(),
    dryRun: booleanOption(parsed, 'dry-run'),
  });
  if (booleanOption(parsed, 'json')) {
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }
  console.log(
    `${result.dryRun ? '→ Planned' : '✓ Adopted'} ${result.plan.framework} project at ${result.plan.root}`,
  );
  console.log(`· ${result.plan.packageManager}: ${result.plan.lockfile}`);
  console.log(`· App Router: ${result.plan.appRoot}, UI entry: ${result.plan.entry}`);
  for (const relativePath of result.plan.files.map(({ relativePath }) => relativePath)) {
    console.log(`${result.dryRun ? '→ Would create' : '✓ Created'}: ${relativePath}`);
  }
  for (const instruction of result.plan.mergeInstructions) {
    console.log(`· Review merge: ${instruction.relativePath} — ${instruction.reason}`);
  }
  for (const gate of result.verification) console.log(`· ${gate.name}: ${gate.status}`);
  if (result.reportOnly) {
    console.log(
      `· Report only: ${result.reportOnly.architectureErrors} architecture error(s), ${result.reportOnly.uiDiagnostics} UI diagnostic(s)`,
    );
  }
  return 0;
}

export function resolveSrijikaWatchRoots(
  projectRoot: string,
  architecture: Partial<SrijikaArchitectureConfig> = {},
  adoption?: ResolvedSrijikaBrownfieldAdoptionConfig,
): readonly string[] {
  const resolvedArchitecture = resolveSrijikaArchitectureConfig(architecture);
  return Object.freeze(
    [
      ...new Set(
        adoption
          ? adoption.managedRoots
          : [resolvedArchitecture.featuresRoot, resolvedArchitecture.sharedRoot],
      ),
    ].map((relativeRoot) => resolve(projectRoot, ...relativeRoot.split('/'))),
  );
}

const SRIJIKA_WATCH_IGNORED_DIRECTORIES = new Set([
  '.git',
  '.next',
  '.srijika',
  '.turbo',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'out',
  'target',
]);

export function isSrijikaArchitectureWatchPath(
  relativePath: string | undefined,
  architecture: Partial<SrijikaArchitectureConfig> | undefined,
  entry: string,
  adoption?: ResolvedSrijikaBrownfieldAdoptionConfig,
): boolean {
  if (!relativePath) return true;
  const normalized = relativePath.replaceAll('\\', '/').replace(/^\.\//, '');
  const normalizedKey = normalized.toLowerCase();
  if (normalizedKey === 'srijika.config.json' || normalizedKey === 'tsconfig.json') return true;
  if (normalizedKey === projectPolicyFile) return true;
  if (normalizedKey === entry.toLowerCase()) return true;
  const resolved = resolveSrijikaArchitectureConfig(architecture ?? {});
  const roots = adoption?.managedRoots ?? [resolved.featuresRoot, resolved.sharedRoot];
  return roots.some((root) => {
    const rootKey = root.toLowerCase();
    if (normalizedKey === rootKey || rootKey.startsWith(`${normalizedKey}/`)) return true;
    if (!normalizedKey.startsWith(`${rootKey}/`)) return false;
    return !normalizedKey
      .slice(rootKey.length + 1)
      .split('/')
      .some((segment) => SRIJIKA_WATCH_IGNORED_DIRECTORIES.has(segment));
  });
}

async function runCheck(parsed: ParsedArguments): Promise<number> {
  const modes = ['code', 'visual', 'all'] as const;
  assertKnownOptions(parsed, ['project', 'json', 'watch', ...reportFlags, ...modes]);
  const selected = modes.filter((mode) => booleanOption(parsed, mode));
  if (selected.length > 1) throw new Error('Choose only one of --code, --visual or --all.');
  const mode = selected[0] ?? 'all';
  const projectArgument = parsed.positionals[0] ?? stringOption(parsed, 'project') ?? process.cwd();
  if (parsed.positionals.length > 1) throw new Error('check accepts at most one project path.');
  const json = booleanOption(parsed, 'json');
  const watching = booleanOption(parsed, 'watch');

  const report = reportOptions(parsed);
  if (report && watching) throw new Error('Use --report without --watch.');
  let watchPolicyChanges = false;
  const checkProject = async (root: string, index?: SrijikaArchitectureIndex) => {
    const [architecture, ui] = await Promise.all([
      mode === 'visual' ? null : index ? index.check(root) : checkSrijikaArchitecture(root),
      mode === 'code' ? null : checkSrijikaUiDiagnostics(root),
    ]);
    const architectureErrors =
      architecture?.diagnostics.filter((d) => d.severity === 'error').length ?? 0;
    const visualErrors = ui?.diagnostics.length ?? 0;
    const blocked = architecture?.adoption?.status === 'blocked';
    const productPolicy = architecture ? await checkProjectPolicy(architecture.root) : undefined;
    watchPolicyChanges = productPolicy?.enabled === true;
    if (report) {
      console.log(
        JSON.stringify(
          await reactCheckReport(
            architecture?.root ?? ui!.root,
            architecture,
            ui,
            report,
            productPolicy,
          ),
        ),
      );
    } else if (json) {
      console.log(
        JSON.stringify(
          { architecture, ui, ...(productPolicy && { productPolicy }) },
          null,
          watching ? undefined : 2,
        ),
      );
    } else {
      for (const diagnostic of ui?.diagnostics ?? []) {
        console.log(`✗ ${formatSrijikaUiDiagnostic(diagnostic)}`);
      }
      for (const diagnostic of architecture?.diagnostics ?? []) {
        console.log(
          `${diagnostic.severity === 'error' ? '✗' : '!'} ${diagnostic.fileName}:${diagnostic.span.line}:${diagnostic.span.column} ${diagnostic.ruleId ?? diagnostic.code} ${diagnostic.message}`,
        );
      }
      if (architecture?.adoption) {
        const { summary, status } = architecture.adoption;
        console.log(
          `${status === 'blocked' ? '✗' : status === 'partial' ? '·' : '✓'} Brownfield ownership: ${status}; ${summary.governed} governed, ${summary.pending} pending, ${summary.blocked} blocked, ${summary.excluded} excluded.`,
        );
      }
      console.log(
        architecture
          ? `${architectureErrors || blocked ? '✗' : '✓'} Architecture: ${architectureErrors} errors in ${architecture.checkedFiles} files, ${architecture.recommendations.length} recommendations (${architecture.durationMillis} ms).`
          : 'Architecture check skipped (--visual).',
      );
      console.log(
        ui
          ? `${visualErrors ? '✗' : '✓'} Visual compatibility (TSX v1): ${visualErrors} errors in ${ui.checkedFiles} UI files.`
          : 'Visual check skipped (--code).',
      );
      printProjectPolicy(productPolicy);
    }
    return architectureErrors || visualErrors || blocked || productPolicy?.status === 'failed'
      ? 1
      : 0;
  };
  if (!watching) return checkProject(projectArgument);
  let project = await inspectSrijikaProject(projectArgument);
  const index = mode === 'visual' ? undefined : new SrijikaArchitectureIndex();
  await checkProject(project.root, index);
  let watchAllUntilProjectIsValid = false;
  await new Promise<void>((done, reject) => {
    let timer: NodeJS.Timeout | undefined;
    const watcher = watch(project.root, { recursive: true }, (_eventType, fileName) => {
      const relativePath = fileName?.toString();
      if (
        !watchPolicyChanges &&
        !watchAllUntilProjectIsValid &&
        !isSrijikaArchitectureWatchPath(
          relativePath,
          project.architecture,
          project.entry,
          project.adoption,
        )
      ) {
        return;
      }
      if (
        (watchPolicyChanges || watchAllUntilProjectIsValid) &&
        relativePath
          ?.replaceAll('\\', '/')
          .toLowerCase()
          .split('/')
          .some((segment) => SRIJIKA_WATCH_IGNORED_DIRECTORIES.has(segment))
      ) {
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void inspectSrijikaProject(project.root)
          .then((nextProject) => {
            project = nextProject;
            watchAllUntilProjectIsValid = false;
            return checkProject(project.root, index);
          })
          .catch((error) => {
            watchAllUntilProjectIsValid = true;
            console.error(
              `✗ Srijika watch failed closed: ${error instanceof Error ? error.message : String(error)}`,
            );
          });
      }, 80);
    });
    const cleanup = (): void => {
      if (timer) clearTimeout(timer);
      watcher.close();
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    };
    const fail = (error: Error): void => {
      cleanup();
      reject(error);
    };
    const stop = (): void => {
      cleanup();
      done();
    };
    watcher.once('error', fail);
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    const announce = json ? console.error : console.log;
    announce(
      `→ Watching ${project.root} for project config, aliases, entry, Feature, and Shared changes.`,
    );
  });
  return 0;
}

async function runAdoption(parsed: ParsedArguments): Promise<number> {
  assertKnownOptions(parsed, ['project', 'json']);
  const [operation, positionalProject, ...extra] = parsed.positionals;
  if (operation !== 'plan' || extra.length > 0) {
    throw new Error('adoption requires `plan` and accepts at most one project path.');
  }
  const project = positionalProject ?? stringOption(parsed, 'project') ?? process.cwd();
  const result = await checkSrijikaArchitecture(project);
  if (!result.adoption) {
    throw new Error('Project does not declare adoption.ownership in srijika.config.json.');
  }
  if (booleanOption(parsed, 'json')) {
    console.log(JSON.stringify(result.adoption, null, 2));
  } else {
    const { summary } = result.adoption;
    console.log(
      `${result.adoption.status === 'blocked' ? '✗' : result.adoption.status === 'partial' ? '·' : '✓'} Brownfield ownership plan: ${result.adoption.status}`,
    );
    console.log(
      `· Coverage: ${summary.governed} governed, ${summary.pending} pending, ${summary.blocked} blocked, ${summary.excluded} excluded`,
    );
    for (const move of result.adoption.moves) {
      console.log(
        `${move.status === 'ready' ? '→' : '✗'} ${move.fromRelativePath} -> ${move.toRelativePath}`,
      );
    }
    for (const rewire of result.adoption.rewires) {
      console.log(
        `→ Rewire ${rewire.sourceAfterMove}: ${rewire.fromSpecifier} -> ${rewire.toSpecifier}`,
      );
    }
  }
  return result.adoption.status === 'blocked' ? 1 : 0;
}

async function runDoctor(parsed: ParsedArguments): Promise<number> {
  assertKnownOptions(parsed, ['project', 'runtime', 'json']);
  const start = parsed.positionals[0] ?? stringOption(parsed, 'project') ?? process.cwd();
  if (parsed.positionals.length > 1) throw new Error('doctor accepts at most one project path.');
  const report = await createSrijikaDoctorReport(start, runtimeOption(parsed));
  if (booleanOption(parsed, 'json')) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`Srijika Doctor: ${report.healthy ? 'healthy' : 'attention required'}`);
    console.log(`Runtime: ${report.selectedRuntime} — ${report.runtimeReason}`);
    for (const tool of report.tools) {
      console.log(
        `${tool.available ? '✓' : '·'} ${tool.name}${tool.version ? ` ${tool.version}` : ''}`,
      );
    }
    for (const issue of report.issues) console.log(`! ${issue}`);
  }
  return report.healthy ? 0 : 1;
}

async function runProjectCommand(
  command: SrijikaProjectCommandKind,
  parsed: ParsedArguments,
): Promise<number> {
  assertKnownOptions(parsed, ['project', 'runtime', 'host', 'port']);
  if (command !== 'dev' && parsed.options.has('runtime')) {
    throw new Error('--runtime is supported only by srijika dev.');
  }
  if (
    command !== 'dev' &&
    command !== 'preview' &&
    (parsed.options.has('host') || parsed.options.has('port'))
  ) {
    throw new Error(`--host and --port are not supported by srijika ${command}.`);
  }
  const start = parsed.positionals[0] ?? stringOption(parsed, 'project') ?? process.cwd();
  if (parsed.positionals.length > 1)
    throw new Error(`${command} accepts at most one project path.`);
  const project = await inspectSrijikaProject(start);
  const host = stringOption(parsed, 'host');
  const port = numberOption(parsed, 'port');
  const plan = planSrijikaProjectCommand(project, command, {
    runtime: runtimeOption(parsed),
    ...(host ? { host } : {}),
    ...(port ? { port } : {}),
  });
  if (plan.fallbackReason) console.log(`! ${plan.fallbackReason}`);
  console.log(`→ ${formatSrijikaCommand(plan)}`);
  return runSrijikaCommand(plan);
}

function printMigrationSession(session: ReactMigrationSession, json: boolean): void {
  if (json) {
    console.log(JSON.stringify(session, null, 2));
    return;
  }
  console.log(`✓ React migration ${session.id}: ${session.phase}`);
  console.log(`  Source (read-only): ${session.sourceRoot}`);
  console.log(`  Target: ${session.targetRoot}`);
  console.log(
    `  Traceability: ${session.mappings.length + session.ignoredSources.length}/${session.inventory.files.length} source files accounted for`,
  );
  if (session.verification && !session.verification.passed) {
    for (const error of session.verification.errors) console.log(`! ${error}`);
  }
}

async function readBoundedMigrationJson(filePath: string): Promise<string> {
  const before = await lstat(filePath);
  if (!before.isFile() || before.isSymbolicLink() || before.size > 24 * 1024 * 1024) {
    throw new Error(
      'Migration review input must be a regular non-symlink file no larger than 24 MiB.',
    );
  }
  const handle = await open(
    filePath,
    constants.O_RDONLY | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0),
  );
  try {
    const opened = await handle.stat();
    if (
      !opened.isFile() ||
      opened.dev !== before.dev ||
      opened.ino !== before.ino ||
      opened.size !== before.size
    ) {
      throw new Error('Migration review input changed while it was opened.');
    }
    const source = (await handle.readFile()).toString('utf8');
    const after = await lstat(filePath);
    if (after.dev !== opened.dev || after.ino !== opened.ino || after.size !== opened.size) {
      throw new Error('Migration review input changed while it was read.');
    }
    return source;
  } finally {
    await handle.close();
  }
}

async function runMigrate(parsed: ParsedArguments): Promise<number> {
  const [operation, ...extra] = parsed.positionals;
  if (!operation || extra.length > 0) {
    throw new Error('Use a supported `srijika migrate` operation with named options.');
  }
  if (operation === 'react' || operation === 'next') {
    assertKnownOptions(parsed, [
      'source',
      'target',
      'name',
      'display-name',
      'dry-run',
      'json',
      'no-install',
    ]);
    const source = stringOption(parsed, 'source');
    const target = stringOption(parsed, 'target');
    if (!source || !target) {
      throw new Error(`migrate ${operation} requires --source and --target.`);
    }
    const json = booleanOption(parsed, 'json');
    const dryRun = booleanOption(parsed, 'dry-run');
    const projectName = stringOption(parsed, 'name');
    const displayName = stringOption(parsed, 'display-name');
    const session = await startReactMigration({
      source: resolve(source),
      target: resolve(target),
      ...(projectName ? { projectName } : {}),
      ...(displayName ? { displayName } : {}),
      dryRun,
      ...(operation === 'next' ? { expectedFramework: 'next-app-router' as const } : {}),
    });
    if (!dryRun && !booleanOption(parsed, 'no-install')) {
      const project = await inspectSrijikaProject(session.targetRoot);
      const install = planSrijikaProjectCommand(project, 'install', {
        allowMissingLockfile: session.inventory.framework === 'next-app-router',
      });
      if (!json) console.log(`→ ${formatSrijikaCommand(install)}`);
      const code = await runSrijikaCommand(install, json ? { stdio: 'ignore' } : {});
      if (code !== 0) return code;
    }
    printMigrationSession(session, json);
    return 0;
  }
  if (operation === 'status') {
    assertKnownOptions(parsed, ['target', 'json']);
    const target = stringOption(parsed, 'target');
    if (!target) throw new Error('migrate status requires --target.');
    printMigrationSession(
      await getReactMigrationStatus(resolve(target)),
      booleanOption(parsed, 'json'),
    );
    return 0;
  }
  if (operation === 'replan') {
    assertKnownOptions(parsed, ['target', 'json']);
    const target = stringOption(parsed, 'target');
    if (!target) throw new Error('migrate replan requires --target.');
    printMigrationSession(
      await replanPendingReactMigration(resolve(target)),
      booleanOption(parsed, 'json'),
    );
    return 0;
  }
  if (operation === 'sync-validator') {
    assertKnownOptions(parsed, ['target', 'json']);
    const target = stringOption(parsed, 'target');
    if (!target) throw new Error('migrate sync-validator requires --target.');
    printMigrationSession(
      await synchronizeReactMigrationValidator({ target: resolve(target) }),
      booleanOption(parsed, 'json'),
    );
    return 0;
  }
  if (operation === 'sync-test-harness') {
    assertKnownOptions(parsed, ['target', 'include-install', 'json']);
    const target = stringOption(parsed, 'target');
    if (!target) throw new Error('migrate sync-test-harness requires --target.');
    printMigrationSession(
      await synchronizeReactMigrationTestHarness({
        target: resolve(target),
        includeInstall: booleanOption(parsed, 'include-install'),
      }),
      booleanOption(parsed, 'json'),
    );
    return 0;
  }
  if (operation === 'plan') {
    assertKnownOptions(parsed, ['target', 'json']);
    const target = stringOption(parsed, 'target');
    if (!target) throw new Error('migrate plan requires --target.');
    const session = await getReactMigrationStatus(resolve(target));
    console.log(
      booleanOption(parsed, 'json')
        ? JSON.stringify(session.plan, null, 2)
        : `Plan ${session.plan.id}: ${session.plan.slices.length} native owner slices.`,
    );
    return 0;
  }
  if (operation === 'context') {
    assertKnownOptions(parsed, ['target', 'slice', 'cursor', 'limit', 'max-bytes', 'json']);
    const target = stringOption(parsed, 'target');
    const sliceId = stringOption(parsed, 'slice');
    if (!target || !sliceId) throw new Error('migrate context requires --target and --slice.');
    const boundedInteger = (name: string): number | undefined => {
      const raw = stringOption(parsed, name);
      if (raw === undefined) return undefined;
      const value = Number(raw);
      if (!Number.isSafeInteger(value) || value < 1)
        throw new Error(`--${name} must be a positive safe integer.`);
      return value;
    };
    const cursor = stringOption(parsed, 'cursor');
    const limit = boundedInteger('limit');
    const maxBytes = boundedInteger('max-bytes');
    const context = await getReactMigrationSliceContext({
      target: resolve(target),
      sliceId,
      ...(cursor ? { cursor } : {}),
      ...(limit ? { limit } : {}),
      ...(maxBytes ? { maxBytes } : {}),
    });
    console.log(JSON.stringify(context, null, 2));
    return 0;
  }
  if (operation === 'ownership') {
    assertKnownOptions(parsed, ['target', 'review-file', 'json']);
    const target = stringOption(parsed, 'target');
    const reviewFile = stringOption(parsed, 'review-file');
    if (!target || !reviewFile)
      throw new Error('migrate ownership requires --target and --review-file.');
    const source = await readBoundedMigrationJson(resolve(reviewFile));
    const review = JSON.parse(source) as Omit<ReviewReactMigrationOwnershipRequest, 'target'>;
    printMigrationSession(
      await reviewReactMigrationOwnership({ ...review, target: resolve(target) }),
      booleanOption(parsed, 'json'),
    );
    return 0;
  }
  if (operation === 'review') {
    assertKnownOptions(parsed, ['target', 'slice-file', 'json']);
    const target = stringOption(parsed, 'target');
    const sliceFile = stringOption(parsed, 'slice-file');
    if (!target || !sliceFile)
      throw new Error('migrate review requires --target and --slice-file.');
    const source = await readBoundedMigrationJson(resolve(sliceFile));
    const review = await reviewReactMigrationSlice({
      target: resolve(target),
      slice: JSON.parse(source) as ReactMigrationSlice,
    });
    console.log(
      booleanOption(parsed, 'json')
        ? JSON.stringify(review, null, 2)
        : `Reviewed ${review.sliceId}; token ${review.token}`,
    );
    return 0;
  }
  if (operation === 'discard-review') {
    assertKnownOptions(parsed, ['target', 'review-token', 'json']);
    const target = stringOption(parsed, 'target');
    const reviewToken = stringOption(parsed, 'review-token');
    if (!target || !reviewToken)
      throw new Error('migrate discard-review requires --target and --review-token.');
    printMigrationSession(
      await discardReactMigrationSliceReview({ target: resolve(target), reviewToken }),
      booleanOption(parsed, 'json'),
    );
    return 0;
  }
  if (operation === 'apply') {
    assertKnownOptions(parsed, ['target', 'review-token', 'json']);
    const target = stringOption(parsed, 'target');
    const reviewToken = stringOption(parsed, 'review-token');
    if (!target || !reviewToken)
      throw new Error('migrate apply requires --target and --review-token.');
    printMigrationSession(
      await applyReactMigrationSlice({ target: resolve(target), reviewToken }),
      booleanOption(parsed, 'json'),
    );
    return 0;
  }
  if (operation === 'verify-slice') {
    assertKnownOptions(parsed, ['target', 'slice', 'json']);
    const target = stringOption(parsed, 'target');
    const sliceId = stringOption(parsed, 'slice');
    if (!target || !sliceId) throw new Error('migrate verify-slice requires --target and --slice.');
    const commands = await runReactMigrationVerificationGates({ target: resolve(target) });
    printMigrationSession(
      await verifyReactMigrationSlice(resolve(target), sliceId, commands),
      booleanOption(parsed, 'json'),
    );
    return 0;
  }
  if (operation === 'parity') {
    assertKnownOptions(parsed, ['target', 'include-install', 'json']);
    const target = stringOption(parsed, 'target');
    if (!target) throw new Error('migrate parity requires --target.');
    const manifest = await captureReactMigrationBrowserParity({
      target: resolve(target),
      includeInstall: booleanOption(parsed, 'include-install'),
    });
    console.log(
      booleanOption(parsed, 'json')
        ? JSON.stringify(manifest, null, 2)
        : `${manifest.passed ? '✓' : '✗'} Browser parity ${manifest.manifestSha256}: ${manifest.routes.length} routes × ${manifest.viewports.length} viewports.`,
    );
    return manifest.passed ? 0 : 1;
  }
  if (operation === 'verify') {
    assertKnownOptions(parsed, ['target', 'json']);
    const target = stringOption(parsed, 'target');
    if (!target) throw new Error('migrate verify requires --target.');
    const json = booleanOption(parsed, 'json');
    const project = await inspectSrijikaProject(resolve(target));
    const commands: ReactMigrationCommandStatus[] = [
      ...(await runReactMigrationVerificationGates({ target: project.root })),
    ];
    const verified = await verifyReactMigration({ target: project.root, commands });
    printMigrationSession(verified, json);
    return verified.verification?.passed ? 0 : 1;
  }
  if (operation === 'finalize') {
    assertKnownOptions(parsed, ['target', 'json']);
    const target = stringOption(parsed, 'target');
    if (!target) throw new Error('migrate finalize requires --target.');
    printMigrationSession(
      await finalizeReactMigration({ target: resolve(target) }),
      booleanOption(parsed, 'json'),
    );
    return 0;
  }
  throw new Error(`Unknown migrate operation: ${operation}.`);
}

async function runStudio(parsed: ParsedArguments): Promise<number> {
  assertKnownOptions(parsed, ['project']);
  const start = parsed.positionals[0] ?? stringOption(parsed, 'project') ?? process.cwd();
  if (parsed.positionals.length > 1) throw new Error('studio accepts at most one project path.');
  const root = await findSrijikaProjectRoot(start);
  await openSrijikaStudio(root);
  console.log(`✓ Opened Srijika Studio for ${root}`);
  return 0;
}

function reportBackendDiagnostics(diagnostics: BackendCompileResult['diagnostics']) {
  for (const { file, line, column, code, message } of diagnostics) {
    console.error(`${file}:${line}:${column} ${code} ${message}`);
  }
}

async function runPythonTypes(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['target', 'checker', 'json']);
  const [, root = process.cwd(), ...extra] = parsed.positionals;
  const checker = stringOption(parsed, 'checker');
  const json = booleanOption(parsed, 'json');
  if (extra.length || stringOption(parsed, 'target') !== 'python' || !checker)
    throw new Error(
      'Expected backend types [directory] --target python --checker <absolute-path> [--json].',
    );
  const report = await inspectPythonTypes(root, checker);
  if (json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log('Python strict types · Files checked: ' + report.files.length);
    reportBackendDiagnostics(report.diagnostics);
  }
  return report.diagnostics.length ? 1 : 0;
}

async function runBackendDiscovery(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['schemas', 'map', 'adopt', 'verify', 'json']);
  const [, root = process.cwd(), ...extra] = parsed.positionals;
  if (extra.length) throw new Error('Expected one API directory.');
  const verify = booleanOption(parsed, 'verify');
  const schemas = stringOption(parsed, 'schemas')
    ?.split(',')
    .map((s) => s.trim());
  const map = stringOption(parsed, 'map');
  const adopt = stringOption(parsed, 'adopt');
  booleanOption(parsed, 'json');
  if (!verify && !schemas)
    throw new Error('Select schemas with --schemas or check the baseline with --verify.');
  const report = await discoverBackendDatabase(root, {
    verify,
    ...(schemas && { schemas }),
    ...(map && { map }),
    ...(adopt && { adopt }),
  });
  console.log(JSON.stringify(report, null, 2));
  return 0;
}

async function runBackendGeneration(parsed: ParsedArguments): Promise<number> {
  assertKnownOptions(parsed, ['target', 'json', 'apply', 'dry-run', 'generator']);
  const name = stringOption(parsed, 'generator') ?? 'typescript';
  if (
    name !== 'typescript' &&
    name !== 'rust' &&
    name !== 'rust-postgres' &&
    name !== 'go' &&
    name !== 'go-postgres' &&
    name !== 'python'
  )
    throw new Error(
      'Choose --generator typescript, rust, rust-postgres, go, go-postgres or python.',
    );
  const generator =
    name === 'typescript'
      ? undefined
      : {
          rust: rustGenerator,
          'rust-postgres': rustPostgresGenerator,
          python: pythonGenerator,
          go: goGenerator,
          'go-postgres': goPostgresGenerator,
        }[name];
  const [, directory, ...extra] = parsed.positionals;
  if (extra.length) throw new Error('Expected one API directory.');
  const root = directory ?? process.cwd();
  const target = backendTarget(stringOption(parsed, 'target') ?? generator?.target);
  const json = booleanOption(parsed, 'json');
  const apply = stringOption(parsed, 'apply');
  if (booleanOption(parsed, 'dry-run') && apply !== undefined)
    throw new Error('Choose --dry-run or --apply.');
  const plan =
    apply === undefined
      ? await planBackendGeneration(root, generator, target)
      : await applyBackendGeneration(root, apply, generator, target);
  const conflict = plan.changes.some((change) => change.kind === 'conflict');
  if (json) console.log(JSON.stringify(plan, null, 2));
  else {
    console.log((apply ? 'Applied changes to ' : 'Preview for ') + plan.directory);
    for (const change of plan.changes)
      console.log(
        change.kind.padEnd(11) + change.path + (change.reason ? ' (' + change.reason + ')' : ''),
      );
    if (!apply && !conflict)
      console.log(
        'To apply this plan, repeat the command without --dry-run and add --apply ' + plan.planId,
      );
    if (conflict) console.error('Resolve the listed conflicts before applying a new plan.');
  }
  return conflict ? 1 : 0;
}

async function runBackendBindings(parsed: ParsedArguments): Promise<number> {
  assertKnownOptions(parsed, ['target', 'json']);
  const [, directory, ...extra] = parsed.positionals;
  if (extra.length) throw new Error('Expected one API directory.');
  const target = backendTarget(stringOption(parsed, 'target'));
  const json = booleanOption(parsed, 'json');
  const result = await inspectBackend(directory ?? process.cwd(), target);
  if (!result.model) {
    if (json) console.log(JSON.stringify({ target, diagnostics: result.diagnostics }, null, 2));
    else reportBackendDiagnostics(result.diagnostics);
    return 1;
  }
  const report = bindingReport(result.model);
  if (json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log('Backend bindings for ' + target);
    for (const route of report.routes) {
      const handler =
        route.access === 'managed'
          ? route.operation + ' (' + route.policy + ')'
          : 'outside managed enforcement';
      console.log([route.method, route.path, route.access, handler, route.owner].join('  '));
    }
  }
  return 0;
}

async function runBackendIR(parsed: ParsedArguments): Promise<number> {
  assertKnownOptions(parsed, ['schema', 'locations', 'target']);
  const target = stringOption(parsed, 'target');
  const [, directory, ...extra] = parsed.positionals;
  const schema = booleanOption(parsed, 'schema');
  const locations = booleanOption(parsed, 'locations');
  if (schema) {
    if (locations || directory !== undefined || target !== undefined)
      throw new Error('Use backend ir --schema without a directory, --target or --locations.');
    console.log(JSON.stringify(backendIRSchema, null, 2));
    return 0;
  }
  if (extra.length) throw new Error('Expected one API directory.');
  const result = await inspectBackendIR(directory ?? process.cwd(), backendTarget(target));
  if (!result.ir) {
    reportBackendDiagnostics(result.diagnostics);
    return 1;
  }
  console.log(
    locations ? JSON.stringify(result.locations, null, 2) : serializeBackendIR(result.ir),
  );
  return 0;
}

export async function runSrijikaCli(args = process.argv.slice(2)): Promise<number> {
  const [command = 'help', ...remaining] = args;
  if (command === '--help' || command === '-h' || command === 'help') {
    console.log(HELP);
    return 0;
  }
  if (command === '--version' || command === '-v' || command === 'version') {
    console.log(SRIJIKA_CLI_VERSION);
    return 0;
  }
  if (command === 'module') return runModuleCommand(remaining);
  const parsed = parseSrijikaArguments(remaining, command);
  if (booleanOption(parsed, 'help')) {
    console.log(HELP);
    return 0;
  }
  if (['create', 'init', 'install'].includes(command) && !parsed.options.has('json'))
    showInstallMark();
  switch (command) {
    case 'disclosure': {
      assertKnownOptions(parsed, ['json']);
      const [operation, root = process.cwd(), ...extra] = parsed.positionals;
      if (operation !== 'preview' || extra.length)
        throw new Error('Use disclosure preview [directory] [--json].');
      const policy = await disclosurePolicy(root);
      const raw = await loadProjectImpact(root, undefined, { cache: 'off' }).catch(() => {
        throw new Error('Preview unavailable. Check this project locally.');
      });
      const { graph, withheld } = discloseGraph(raw.graph, policy);
      const report = {
        version: 1,
        visibleNodes: graph.nodes.length,
        visibleEdges: graph.edges.length,
        withheld,
        customRules: !!policy.revision,
      };
      console.log(
        booleanOption(parsed, 'json')
          ? JSON.stringify(report)
          : 'Visible nodes ' +
              report.visibleNodes +
              ' · Visible edges ' +
              report.visibleEdges +
              ' · Withheld ' +
              withheld,
      );
      return 0;
    }
    case 'backend': {
      if (parsed.positionals[0] === 'workflow') return runWorkflow(parsed);
      if (parsed.positionals[0] === 'types') return runPythonTypes(parsed);
      if (parsed.positionals[0] === 'discover') return runBackendDiscovery(parsed);
      if (parsed.positionals[0] === 'generate') return runBackendGeneration(parsed);
      if (parsed.positionals[0] === 'bindings') return runBackendBindings(parsed);
      if (parsed.positionals[0] === 'ir') return runBackendIR(parsed);
      if (parsed.positionals[0] === 'setup') return runSetup(parsed);
      if (parsed.positionals[0] === 'owner') return runOwner(parsed);
      if (['inspect', 'impact', 'plan', 'apply'].includes(parsed.positionals[0] ?? ''))
        return runBackendTools(parsed);
      if (parsed.positionals[0] === 'admin') return buildStaticAdmin(parsed);
      if (parsed.positionals[0] === 'workspace') {
        const [, operation, target, ...extra] = parsed.positionals;
        if (operation === 'options') return workspaceOptions(parsed);
        if (!target || extra.length) throw new Error('Provide one workspace path.');
        if (operation === 'create') {
          return runWorkspaceCreate(parsed, target, () => selectDatabase(parsed));
        } else if (operation === 'add') {
          assertKnownOptions(parsed, ['app', 'json']);
          const id = stringOption(parsed, 'app');
          if (!id) throw new Error('Provide --app <name>.');
          console.log(JSON.stringify(await addServiceDashboard(target, id), null, 2));
        } else throw new Error('Expected backend workspace create, options or add.');
        return 0;
      }
      if (parsed.positionals[0] === 'export') {
        assertKnownOptions(parsed, ['previous', 'json', 'react', 'target']);
        booleanOption(parsed, 'json');
        if (parsed.positionals.length > 2) throw new Error('Expected one API directory.');
        const output = await exportBackend(
          parsed.positionals[1] ?? process.cwd(),
          stringOption(parsed, 'previous'),
          {
            react: booleanOption(parsed, 'react'),
            target: backendTarget(stringOption(parsed, 'target')),
          },
        );
        console.log(JSON.stringify(output, null, 2));
        return output.breakingChanges.length ? 1 : 0;
      }
      if (parsed.positionals[0] === 'serve') {
        assertKnownOptions(parsed, ['port']);
        if (parsed.positionals.length > 2) throw new Error('Expected one API directory.');
        await verifyBackendSetup(parsed.positionals[1] ?? process.cwd());
        const server = await serveBackend(
          parsed.positionals[1] ?? process.cwd(),
          Number(stringOption(parsed, 'port') ?? 3000),
        );
        const stop = () => {
          server.close();
        };
        process.once('SIGINT', stop);
        process.once('SIGTERM', stop);
        server.once('close', () => {
          process.off('SIGINT', stop);
          process.off('SIGTERM', stop);
        });
        return 0;
      }
      if (parsed.positionals[0] === 'init' || parsed.positionals[0] === 'promote') {
        const [operation, root = process.cwd()] = parsed.positionals;
        assertKnownOptions(
          parsed,
          operation === 'init' ? ['database', 'json'] : ['target', 'dry-run', 'review', 'json'],
        );
        if (parsed.positionals.length > 2) throw new Error('Expected one API directory.');
        if (operation === 'promote') {
          const target = backendTarget(stringOption(parsed, 'target'));
          const review = stringOption(parsed, 'review');
          const dryRun = booleanOption(parsed, 'dry-run');
          console.log(
            JSON.stringify(
              await promoteLocalDatabase(root, undefined, {
                target,
                dryRun,
                ...(review !== undefined && { review }),
              }),
            ),
          );
          return 0;
        }
        const driver = await selectDatabase(parsed);
        console.log(JSON.stringify(await initializeBackend(root, driver)));
        return 0;
      }
      if (parsed.positionals[0] === 'migrate') {
        const [, mode, root = process.cwd()] = parsed.positionals;
        if (
          parsed.positionals.length > 3 ||
          !(mode === 'plan' || mode === 'verify' || mode === 'inspect' || mode === 'apply')
        )
          throw new Error('Expected backend migrate <inspect|plan|apply|verify> [directory].');
        const modes = {
          plan: ['rename', 'dry-run', 'target'],
          verify: ['target'],
          inspect: [],
          apply: ['review'],
        };
        assertKnownOptions(parsed, ['json', ...modes[mode]]);
        booleanOption(parsed, 'json');
        const target = backendTarget(stringOption(parsed, 'target'));
        const rename = stringOption(parsed, 'rename');
        const review = stringOption(parsed, 'review');
        const output =
          mode === 'plan'
            ? await planBackendMigration(root, {
                target,
                ...(rename && { rename }),
                dryRun: booleanOption(parsed, 'dry-run'),
              })
            : mode === 'verify'
              ? await verifyBackendRuntime(root, target)
              : await runBackendMigrations(
                  root,
                  mode,
                  undefined,
                  review === undefined ? {} : { review },
                );
        console.log(JSON.stringify(output, null, 2));
        return 0;
      }
      assertKnownOptions(parsed, [
        'architecture-only',
        'check-packages',
        'incremental',
        ...reportFlags,
        'summary',
        'json',
        'target',
      ]);
      const [operation, root = process.cwd()] = parsed.positionals;
      if (operation !== 'check' || parsed.positionals.length > 2) {
        throw new Error(
          'Expected backend check [directory] [--json [--summary]] or backend check [directory] --architecture-only [--target typescript|rust|go|python] [--json].',
        );
      }
      const report = reportOptions(parsed);
      const summary = booleanOption(parsed, 'summary');
      if (report && (summary || booleanOption(parsed, 'architecture-only')))
        throw new Error('Use --report without --summary or --architecture-only.');
      if (summary && (!booleanOption(parsed, 'json') || booleanOption(parsed, 'architecture-only')))
        throw new Error('Use --summary with --json and without --architecture-only.');
      const scoped = booleanOption(parsed, 'check-packages');
      const incremental = booleanOption(parsed, 'incremental');
      if (scoped && incremental)
        throw new Error('Choose either --check-packages or --incremental.');
      if (
        (scoped || incremental) &&
        (!booleanOption(parsed, 'architecture-only') || stringOption(parsed, 'target') !== 'go')
      )
        throw new Error(
          'Use ' +
            (scoped ? '--check-packages' : '--incremental') +
            ' with --architecture-only --target go.',
        );
      if (booleanOption(parsed, 'architecture-only')) {
        const target = stringOption(parsed, 'target');
        if (
          target !== undefined &&
          target !== 'typescript' &&
          target !== 'rust' &&
          target !== 'go' &&
          target !== 'python'
        )
          throw new Error('Choose typescript, rust, go or python for --architecture-only.');
        const productPolicy = await checkProjectPolicy(root);
        const analysis = await (async () => {
          const partial = scoped ? await inspectGoPackages(root) : undefined;
          const cached = incremental ? await inspectGoIncremental(root) : undefined;
          const rawReport = partial ?? cached ?? (await inspectBackendArchitecture(root, target));
          return { partial, cached, rawReport };
        })().catch((error: unknown) => {
          if (productPolicy?.status !== 'failed' || !productPolicyReadFailure(error)) throw error;
          return null;
        });
        if (!analysis) {
          if (booleanOption(parsed, 'json'))
            console.log(JSON.stringify({ productPolicy }, null, 2));
          else printProjectPolicy(productPolicy);
          return 1;
        }
        const { partial, cached, rawReport } = analysis;
        const policy = await disclosurePolicy(root);
        const report = {
          ...rawReport,
          diagnostics: rawReport.diagnostics.map((d) => discloseDiagnostic(d, policy)),
        };
        if (booleanOption(parsed, 'json'))
          console.log(
            JSON.stringify(
              diagnosticExport({ ...report, ...(productPolicy && { productPolicy }) }, policy),
              null,
              2,
            ),
          );
        else {
          if (cached) {
            const { checkedPackages, reusedPackages, persistence } = cached.incremental;
            console.log(
              'Go packages · Checked: ' +
                checkedPackages.length +
                ' · Reused: ' +
                reusedPackages.length +
                ' · Cache: ' +
                persistence,
            );
          }
          if (partial)
            console.log(
              'Partial Go check · Packages: ' +
                partial.checkPackages
                  .map((name) => (policy.allowsText(name) ? name : '[withheld]'))
                  .join(', '),
            );
          console.log(
            `Architecture only · Files checked: ${report.files.length} · Dependencies: ${report.dependencies.length}`,
          );
          reportBackendDiagnostics(report.diagnostics);
          printProjectPolicy(productPolicy);
        }
        return report.diagnostics.length || productPolicy?.status === 'failed' ? 1 : 0;
      }
      if (parsed.options.has('target')) throw new Error('Use --target with --architecture-only.');
      const productPolicy = await checkProjectPolicy(root);
      if (report) {
        const result = await backendCheckReport(root, report, productPolicy);
        console.log(JSON.stringify(result));
        return result.status === 'passed' ? 0 : 1;
      }
      if (summary) {
        const result = await inspectBackend(root).catch(() => null);
        const policy = result && (await disclosurePolicy(root));
        const summary = backendCheckSummary(
          result && policy
            ? {
                ...result,
                diagnostics: result.diagnostics.map((d) => discloseDiagnostic(d, policy)),
              }
            : null,
        );
        const report = productPolicy
          ? {
              ...summary,
              status: productPolicy.status === 'failed' ? 'failed' : summary.status,
              productPolicy: summarizeProjectPolicy(productPolicy),
            }
          : summary;
        console.log(JSON.stringify(report));
        return report.status === 'passed' ? 0 : 1;
      }
      const result = await inspectBackend(root);
      if (result.diagnostics.length) {
        const policy = await disclosurePolicy(root);
        result.diagnostics = result.diagnostics.map((d) => discloseDiagnostic(d, policy));
      }
      if (booleanOption(parsed, 'json'))
        console.log(
          JSON.stringify({ ...result, ...(productPolicy && { productPolicy }) }, null, 2),
        );
      else {
        if (result.model) console.log('Backend resources: ' + result.model.resources.length);
        else reportBackendDiagnostics(result.diagnostics);
        printProjectPolicy(productPolicy);
      }
      return result.model && productPolicy?.status !== 'failed' ? 0 : 1;
    }
    case 'create':
      if (parsed.options.has('blueprint'))
        return runBlueprintCreation(
          parsed,
          await resolveCreationDirectory(parsed),
          SRIJIKA_CLI_VERSION,
        );
      if (parsed.options.has('template'))
        return createBrowser(parsed, await resolveCreationDirectory(parsed));
      return runCreate(parsed);
    case 'init':
      return runInit(parsed);
    case 'change-context':
      return runChangeContext(parsed);
    case 'verification-plan':
      return runVerificationPlan(parsed);
    case 'performance':
      return runPerformance(parsed);
    case 'guard':
      return runGuard(parsed);
    case 'affected-tests':
      return runAffectedTests(parsed);
    case 'summary':
      return runSummary(parsed);
    case 'features':
      return runFeatures(parsed);
    case 'wasm':
      return runWasm(parsed);
    case 'artifacts':
      return runArtifacts(parsed);
    case 'query':
      return runQuery(parsed);
    case 'claims':
      return runClaims(parsed);
    case 'worktrees':
      return runWorktrees(parsed);
    case 'library':
      return runLibrary(parsed);
    case 'sdk':
      return runSdk(parsed);
    case 'usage':
      return runUsage(parsed);
    case 'scene':
      return runScene(parsed);
    case 'provider':
      return runProvider(parsed);
    case 'goals':
      return runGoals(parsed);
    case 'task':
      return runTask(parsed);
    case 'memory':
      return runMemory(parsed);
    case 'expand':
      return runExpand(parsed);
    case 'work':
      return runWork(parsed, SRIJIKA_CLI_VERSION);
    case 'pack':
      return runPack(parsed);
    case 'game':
      return runGame(parsed);
    case 'live':
      return runLive(parsed);
    case 'focus':
      return runFocus(parsed);
    case 'context':
      return runContext(parsed);
    case 'add':
      if (parsed.options.has('list') || isModule(parsed.positionals[0])) return runModules(parsed);
      if (parsed.positionals[0] === 'level') return addLevel(parsed);
      return runAdd(parsed);
    case 'check': {
      const root = parsed.positionals[0] ?? stringOption(parsed, 'project') ?? process.cwd();
      if (existsSync(resolve(root, browserConfig))) return checkBrowser(parsed, root);
      return runCheck(parsed);
    }
    case 'policy':
      return runProjectPolicy(parsed);
    case 'adoption':
      return runAdoption(parsed);
    case 'doctor':
      return runDoctor(parsed);
    case 'tests':
      return runTests(parsed);
    case 'workspace':
      return runWorkspace(parsed);
    case 'adopt':
      return runAdopt(parsed);
    case 'migrate':
      return runMigrate(parsed);
    case 'dev':
    case 'install':
    case 'build':
    case 'preview':
    case 'validate':
      return runProjectCommand(command, parsed);
    case 'studio':
      return runStudio(parsed);
    default:
      throw new Error(`Unknown command: ${command}. Run srijika help.`);
  }
}

function isDirectExecution(): boolean {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href;
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  runSrijikaCli()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error(`Srijika: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    });
}
