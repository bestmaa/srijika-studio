# Run product policy checks

Place a version 2 `srijika.rules.json` in the project directory. For example,
this SaaS project limits files to 40 meaningful lines and verifies its tests
separately.

```json
{
  "version": 2,
  "profile": "saas",
  "maxMeaningfulLines": 40,
  "tests": false
}
```

The selected profile supplies defaults. See the effective values, including
the resolved ownership directories, test requirements and library choices,
before running a check.

```sh
srijika policy ./shop --json
srijika policy ./workspace --app storefront --json
```

The effective view reads the selected root's policy. `unconfigured` means the
root has no version 2 product policy. A legacy version 1 backend rules file
continues to control its existing backend line limit. `disabled` means a valid
version 2 policy has `enabled` set to false. The command validates the policy
and returns a nonzero exit code if it cannot read or resolve it.

## Check saved files

```sh
srijika check ./shop --code
srijika check ./browser-app
srijika backend check ./api --architecture-only
srijika workspace check ./workspace --strict --json
```

Code checks for React, browser projects and backends run the product evaluator
alongside their usual checks. A React visual-only check runs the visual
compiler. Add `--json` to get the same legacy fields with a `productPolicy`
block when version 2 policy is present. A configured policy failure makes the
check exit nonzero. Text and full JSON results identify the rule, a file and
location, and how to address the finding. The backend summary and the compact
check report return a bounded view of findings. Use the full check output for
the remaining details.

The evaluator analyzes saved JavaScript and TypeScript. The `checkedFiles`
count describes a scan of up to 4,096 source files and 16 MiB total. Each file
has a 512 KiB limit and each policy file has a 4 KiB limit. At most 500 findings
are included in a full evaluation, and `truncated` identifies any findings
beyond that limit. The policy test requirement checks static ownership
evidence. Run the project test suite to verify behavior.

## Check a workspace

A workspace check evaluates the workspace policy and the policies in selected
members. Each member has its own policy file and directory layout. Mixed
workspace strict checks include declared dependencies of a selected project.
Nested service workspaces use the same policy rules for their service root and
members. Strict output adds a `product policy` layer for each configured root,
including when compiler results are reused under `--incremental`.

To recover from an invalid policy, start with its configuration diagnostic,
correct the rule or path, and repeat the same check. Ownership and compiler
diagnostics appear alongside policy findings. When a rule is violated, use the
reported location and remediation, then recheck the affected project. Workspace
disclosure rules can withhold paths or finding details while preserving the check
result.
