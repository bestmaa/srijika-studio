# Use third-party React components

A map, chart or icon can appear directly in a React UI file. Use a static
import, keep interaction in the owning hook and pass typed props through
the connector. Studio draws a labelled placeholder without importing the SDK.
Your running app renders the installed component.

![Studio showing a map, toggle and icon with a read-only library inspector](images/react-library-preview.png)

## Try the venue example

From a Srijika Studio checkout with the frozen workspace installed, run these
commands. The browser test needs Chromium installed for Playwright.

```sh
pnpm cli:build
pnpm test:react-libraries
pnpm --filter venue-library-example dev
```

[Open the example](../examples/react-libraries). Click **Upper floor** to
switch between floors. The example uses a Radix toggle, a Lucide pin and a
small local React 19 map package. It needs no key or network service. The map
is a test double for the SDK boundary. Verify the real provider's WebGL,
credentials, navigation and cleanup in your app.

## Put the behavior in the right file

| File                                                                                      | Responsibility                                                                                          |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [Venue.ui.tsx](../examples/react-libraries/src/features/venue/Venue.ui.tsx)               | Import the component, draw it and forward typed values, refs and callbacks.                             |
| [Venue.connector.tsx](../examples/react-libraries/src/features/venue/Venue.connector.tsx) | Connect the view to the hook for this owner.                                                            |
| [useVenue.ts](../examples/react-libraries/src/features/venue/useVenue.ts)                 | Retain the handle, invoke `changeFloor`, respond to readiness and remove the reset listener on unmount. |

For a package accepting a callback ref, the UI can be this small. Use the
package's actual export and prop names. This snippet uses the local example's
`mapRef` prop. A library exposing a normal React `ref` can receive `ref={props.attach}`.

```tsx
import { IndoorMap, type MapHandle } from '@example/venue-map';

interface VenueProps {
  attach: (instance: MapHandle | null) => void;
  onReady: () => void;
}

export function VenueUI(props: VenueProps) {
  return <IndoorMap venue="Gallery" mapRef={props.attach} onReady={props.onReady} />;
}
```

Inside the hook, update a ref in the callback and release the handle when it
receives `null`. Bind events such as `onError={props.onError}`. Move logging,
error conversion, subscriptions and SDK method calls out of JSX. Never put a
private access key in the client bundle. Keep credentials out of preview
fixtures and screenshots.

## Choose a preview policy

Add `libraries` to the existing `srijika.config.json`. Omit it for automatic
discovery. No plugin install or registration is required for the default.

| `externalComponents` | What may appear as external JSX                                                       |
| -------------------- | ------------------------------------------------------------------------------------- |
| `auto`               | Statically identifiable external imports. Optional adapters can change the labels.    |
| `registered`         | Only exact module and export pairs in `adapters`.                                     |
| `restricted`         | Only exact module specifiers in `allowedImports`. Every adapter must also be allowed. |

```json
{
  "libraries": {
    "externalComponents": "restricted",
    "allowedImports": ["@example/venue-map", "lucide-react", "radix-ui/toggle"],
    "adapters": [
      {
        "moduleSpecifier": "@example/venue-map",
        "exportName": "IndoorMap",
        "displayName": "Indoor map",
        "preview": "container"
      }
    ]
  }
}
```

Use `default` for a default export. Renaming an import does not change the
registered export. `radix-ui` and `radix-ui/toggle` are different specifiers.
Registered mode uses the same adapters with `allowedImports` omitted.
An empty restricted or registered list grants no external JSX access.

An adapter describes a preview, without scripts or property forwarding.
`container` displays the label and compiles supported children. `text` shows a
label alone for a leaf and keeps a container if there are children. Labels
are plain text of 1–80 characters. The configuration accepts up to 128
distinct adapters and 128 distinct allowed imports. Duplicate registrations,
wildcards, unknown settings and executable preview fields fail validation.

This policy controls external JSX in the visual check. It does not sandbox
installed dependencies, restrict installation or change runtime permissions.
Use the dependency controls in your package manager for those tasks.

## Validate a change

Run these in a trusted application directory after installing its dependencies.

```sh
srijika check --all
srijika library types --json
srijika library impact --package @example/venue-map --json
srijika library context --package @example/venue-map --tokens 500 --json
```

1. The combined check enforces architecture and visual compatibility. The code
   profile alone checks architecture. The visual profile alone checks the
   source representation and preview policy.
2. `library types` separately asks TypeScript to check application files,
   including required props, ref types, JSX exports and callback signatures.
   It uses the installed declarations and reads `tsconfig.json` with strict
   checking, no emit and no application execution. A nonzero exit means a
   configuration or type problem. Inspect one-based file, line and column
   information. Install missing declarations before deciding an SDK is compatible.
   Explicit `any` and inaccurate declarations can still hide mistakes.
3. The type check follows up to 64 in-root projects and 16 reference levels,
   reading current sources. Run it only on trusted checkouts. TypeScript also
   resolves configuration inheritance, declarations and dependencies.
   When a TypeScript project reads a path excluded by disclosure policy, its
   diagnostics can contain inferred values from that file. Srijika withholds
   message details for that project in both text and JSON. Visible locations,
   codes and the exit status remain usable. Inspect details locally with TypeScript.
4. Use the [library graph](LIBRARY_GRAPH.md) to select files and tests.
   Run the app to verify behavior, accessibility, subscriptions and cleanup.

### Local imports and SDK callbacks

An explicit TypeScript `baseUrl` can make a local import look like a package.
For example, with `baseUrl: "./src"`, importing `features/other/Other.ui`
still resolves to the governed sibling file `src/features/other/Other.ui.tsx`.
Use its public boundary. An adapter cannot turn a private file into a library.
Explicit TypeScript `paths` mappings take precedence. The architecture scan
requires directly declared, bounded paths in the project configuration.

A library callback such as `(index: number, name: string) => boolean` can
pass straight through an attribute like `onSelect={props.onSelect}`. Keep its
implementation in a hook or connector. The placeholder never calls it.
Do not reuse that prop as an intrinsic DOM event handler. Give the DOM
event its own supported signature.

## Troubleshoot the editor

| Diagnostic    | What to do                                                                                                                                     |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `SRIJIKA2001` | Verify the import and spelling. Local custom tags, type-only imports and unsupported intrinsic elements still need a supported representation. |
| `SRIJIKA2006` | Check for ambiguous imports or an exact registration or allowlist mismatch. Review the project policy in VS Code.                              |
| `SRIJIKA2007` | Use explicit props, bounded data literals and typed callbacks. Move computations and inline handlers into the owning behavior layer.           |
| `SRIJIKA4101` | Move runtime helpers, hooks, network access and method calls out of the UI.                                                                    |

Static JSX supports named, default, renamed and single-level namespace tags.
Use a namespace import for `<Toggle.Root>`. Computed names, arbitrary spreads
and runtime factories cannot be projected. Existing intrinsic restrictions
still apply, including leaf content on text and button elements. Use an
appropriate container for nested components. Existing Next.js, server
and private owner boundaries still apply.

Hover the imported tag in VS Code for its source package. An available
policy Quick Fix opens the configuration for review. It never approves a
dependency automatically. Placeholder labels and wrappers are read-only.
Edit the TSX to change library props. Authored children keep their source spans.
A previous `ReactNode` slot continues to work, and it remains useful when a
component needs a render function or other runtime-only composition.
