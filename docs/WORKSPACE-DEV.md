# Start a mixed development workspace

A development plan launches local servers from their registered roots. It
uses a [version 3 registry](MIXED_WORKSPACES.md) and an explicit command
list. Preview is read-only. Apply runs trusted programs with the privileges
and environment of the current terminal. Review the selected sources,
executable search path and command arguments in a trusted checkout.

## Try two independent services

Create an empty directory with `api` and `web` subdirectories. For a
standalone exercise put `{}` in each directory's `package.json`. Save
`srijika.workspace.json` in their parent.

```json
{
  "version": 3,
  "apps": [
    { "id": "api", "kind": "package", "root": "api" },
    { "id": "web", "kind": "package", "root": "web", "dependsOn": ["api"] }
  ]
}
```

Save a short server as `server.mjs` in each directory.

```js
import { createServer } from 'node:http';

const port = Number(process.argv[2]);
createServer((request, response) => response.end('Local service ' + port)).listen(
  port,
  '127.0.0.1',
);
```

Save `srijika.dev.json` alongside the registry. Keys must match registered
IDs. Choose available loopback ports and keep their command arguments and
readiness settings in sync.

```json
{
  "version": 1,
  "commands": {
    "api": { "argv": ["node", "server.mjs", "4101"], "readyPort": 4101 },
    "web": { "argv": ["node", "server.mjs", "4102"], "readyPort": 4102 }
  }
}
```

Run from the parent.

```sh
srijika workspace dev . --app web --json
```

Review the ordered `steps`. Expect `api` followed by `web`, each with its
own working directory. Copy the returned `planId` into the next command.

```sh
srijika workspace dev . --app web --apply REVIEWED_PLAN_ID
```

Open [the first server](http://127.0.0.1:4101) and
[the second server](http://127.0.0.1:4102). Stop both with Ctrl+C.
Omit `--app web` from both commands to select every configured process.
Preview again after a change to the selection, command file, registry,
workspace build inputs, relevant environment or disclosure settings.
Before launching each subsequent process, the CLI rechecks the reviewed
inputs. A changed script or a new file under a pending root stops startup
and shuts down the processes it started. Running services may create new
files in their own roots, such as a process ID file.

## Configure a real project

Reuse your existing API, React or service entries. For example, use
`["cargo", "run", "--locked"]` in a Rust crate or
`["go", "run", "./cmd/server"]` in a Go module. Use a direct executable
name and separate literal arguments. The launcher uses the current runtime
for `node`. Other programs are resolved by the operating system. It does
not expand shell syntax. On Windows, use a native executable or launch a
script through its interpreter. Command wrappers ending in `.cmd` or
`.bat` are unsupported. Keep credentials out of both configuration files.
The preview includes every selected command argument.

- Every selected app and every transitive dependency needs a command.
  Dependencies start once in dependency order. Cycles and repeated readiness
  ports fail before launch. Use up to 16 processes, a 64 KiB command file and
  64 entries per argument vector, including the executable.
- With `readyPort`, a dependent starts after the launcher can connect to
  `127.0.0.1` on that port. This is a TCP check. Perform application-level
  health checks separately. A port in use before launch fails the step.
  `timeoutMs` accepts 100–120000 milliseconds and defaults to 30000.
  Without a port, the launcher waits for successful process creation only.
- Keep programs in the foreground. The first exit or startup failure stops
  the group. On POSIX, groups receive a termination signal followed by a
  forced stop after a grace period. On Windows the launcher stops active
  process trees. A detached or daemonized process can escape that lifecycle.
- Child output goes to stderr. With `--json`, stdout carries the preview
  or the final lifecycle result. An interrupted run returns 130, a termination
  request returns 143, and a launch, readiness or child failure returns 1.
  A clean exit after all steps start returns 0.

The plan uses the same bounded input scan as
[workspace builds](WORKSPACE-BUILD.md). It does not install dependencies,
apply database migrations or route traffic. Prepare each project first.

## Windows process behavior

Use a local Windows installation and matching platform dependencies.
Check executable resolution with `Get-Command node.exe` or
`Get-Command cargo.exe` before approving the plan. Launch from a trusted
terminal with a trusted working directory, `PATH` and `SystemRoot`.
For active Windows children, cleanup invokes
`%SystemRoot%\System32\taskkill.exe /PID <pid> /T /F` directly. A forced
stop can skip application shutdown hooks.

Windows checks covered a successful exit, a nonzero exit, a readiness
timeout and a missing executable. Both a running sibling and its child
stopped in each case. An executable that exits after detaching its workers
can leave them outside the launcher's control. Closing a terminal forcibly
may also prevent cleanup. Check the local service ports after an abrupt
terminal closure.
