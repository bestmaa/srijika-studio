# Review GitHub issues and link project goals

An embedding host can opt into GitHub issue intake. The entry points in
@srijika/mcp-server use the host's existing work permissions and an explicit
transport. Select a repository and issue numbers to read. The resulting plan
shows title, body, state, milestone, issue references and unchecked or checked
acceptance checkboxes as untrusted text. Referenced issues and milestones
remain advisory until someone reviews them.

## Set up access

Use a GitHub App installation token or a fine-grained personal access token
restricted to the selected repository. For intake and duplicate checks use
Issues read access. For publication provide a separate host credential with
Issues write access. Keep credentials in the host's credential store.
Set host.credential to its lookup name. The adapters never read environment
variables for credentials. githubHttpsTransport uses HTTPS on api.github.com
and rejects redirects. Tests or offline hosts can supply an in-memory
transport. [GitHub issue permissions](https://docs.github.com/en/rest/issues/issues?apiVersion=2022-11-28)

Configure currentRevision on the permission boundary. It should return the
active checkout revision for the operation's task. Grant the host task read
access to its project root for disclosure and goal lookup, and grant network
access for the destination from githubDestination(repository). Scope that
grant to the read credential. Request approval for each selected read
operation. Issue publication requires a separate release grant and approval
for the exact reviewed operation, scoped to the write credential. Use the
target goal's task scope for goal read and write grants.

## Read and review a local goal

With host, repository and the selected issue numbers already configured:

```ts
const numbers = [12, 18];
const request = { kind: 'intake', numbers } as const;
const operation = githubIssueReadOperation(host, repository, request);
// After reviewing the selected repository and issue numbers:
const permission = await host.boundary.approve(operation);
const intake = await intakeGitHubIssues(host, repository, numbers, permission);

const draft = await previewGitHubGoal(host, intake.issues[0]!, {
  acceptance: ['Verify the offline inventory queue'],
});
// Inspect draft.plan before approving the local write.
const goalPermission = await host.boundary.approve(draft.operation);
await applyGitHubGoal(host, draft.plan, goalPermission);
```

You can pass { goal: 'existing-goal' } to link an existing goal while
preserving its title, criteria and state. Links use the canonical repository
and GitHub's stable issue ID, so changing the issue title has no effect. A
repeat import of the same issue returns its linked goal after approval.
A checklist item can supply a proposed criterion. Imported text cannot
select requirements, run commands or independently verify a goal. View
issue descriptions as text. Review any rendered markup or links separately.

## Review a publication

For a new issue, previewGitHubIssueChange fetches pages of open and closed
issues and shows similar titles. Its title scorer reports token overlap.
Exact normalized titles block creation, including closed issues. The review
reports its coverage. It blocks if the page limit ends the scan early or
disclosure rules hide candidate titles. For a repository beyond the maximum
review window of 20 pages of 50 entries, search GitHub directly and review
existing work before creating an issue manually.

```ts
const query = {
  kind: 'create',
  title: 'Document warehouse picker routes',
  body: 'Describe the approved route and its test coverage.',
} as const;
const read = await host.boundary.approve(githubIssueReadOperation(host, repository, query));
const draft = await previewGitHubIssueChange(host, repository, query, read);
console.log(JSON.stringify({ dryRun: draft.dryRun, blocker: draft.blocker, plan: draft.plan }));
```

A successful dry run reports dryRun: true, blocker: null, the proposed
title and body, and duplicateReview with pagesRead, complete and candidates.
An exact match reports blocker: 'exact-duplicate' and operation: null.
Use kind: 'update' and a selected number to preview editing an issue. Review
the current issue from intake and the proposed replacement text together.
The preview refuses updates to partly withheld or truncated issues.

After reviewing the complete draft, use a publication host with the same
checkout scope and the separate write credential.

```ts
if (draft.operation) {
  const operation = githubIssueWriteOperation(publicationHost, draft.plan);
  const approval = await publicationHost.boundary.approve(operation);
  await applyGitHubIssueChange(publicationHost, draft.plan, approval);
}
```

Apply rechecks remote candidates or the original issue before sending one
mutation. It sends only the reviewed title and body. The host should present
these steps separately from intake.

## Recover an interrupted request

A denied or unavailable read can be reviewed again after checking repository
access. Temporary HTTP errors on a read get at most two retries. An issue
publication is never automatically retried. The private checkout journal
records the attempt immediately before sending the mutation, so reapproving
the same request cannot send it again. Check the issue directly on GitHub
after an ambiguous result. Link the existing issue if the mutation reached
GitHub. When a remote change conflicts with the draft, load a fresh preview
and obtain approval for the new draft. Keep the attempt journal when
recovering local state.

## Offline verification

```sh
SRIJIKA_GITHUB_ISSUE_BENCHMARK=1 pnpm exec vitest run --project unit tests/unit/github-issues.unit.test.ts
```

The fixture contains 54 issues and three labeled matches spanning both states
and both pages. The detector returned four candidates with 75% precision and
100% recall. On Node.js 22.23.4 under WSL2 on a Ryzen 7 8700G, duplicate review
took 11.8 ms and two mock requests. Intake of three selected issues took
14.1 ms and three mock requests, with zero writes. These observations include
local permission and checkout validation and exclude real network latency.
