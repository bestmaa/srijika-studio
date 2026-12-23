# Srijika Studio logo and installation

The folded S identifies Srijika Studio throughout setup, the editor, the website and the default admin. The source is [icon.svg](https://github.com/bestmaa/srijika-studio/blob/main/apps/studio/src-tauri/icons/icon.svg). It has a square view box, a midnight tile and three solid strokes. Keep the original proportions and transparent corners.

## What to expect when installing

- Windows setup uses the same icon for the application and the NSIS installer and uninstaller. NSIS uses separate header and welcome images. WiX uses the banner and dialog images. Desktop bundles also include the platform icons for macOS and Linux.
- The editor shows the color tile on the extension page and a single-color silhouette in the activity bar. The silhouette follows the current theme, including high contrast.
- In an interactive terminal, project creation, initialization and installation display a compact text version. Native project creation uses it too. Set `NO_COLOR=1` to keep the shape without color. Pipes, narrow terminals, continuous integration and structured CLI output stay clear of decorative text.
- Package managers control their own progress displays. Installing a dependency does not run a logo script. Run the project creation command to see the terminal mark.

## Application branding

New web starters include a local favicon. A default Native starter includes a 1024 × 1024 PNG in `assets/srijika.png` and sets `expo.icon` in `app.json`. Supply `--display-name` to use your own app identity without the default icon. This setting applies to your standalone build. Expo Go keeps its own launcher icon. The default admin and offline usage report carry the mark without an external image request. A custom static admin brand keeps its own name and neutral symbol. Project creation does not retrofit an existing application. Replace the favicon or header in the project you own to use its identity.

## Regenerate and check the artwork

From the repository root, install the locked workspace dependencies. Edit the source SVG, keep it self-contained and run the following commands.

```sh
pnpm brand:generate
pnpm exec vitest run tests/unit/product-mark.unit.test.ts tests/unit/admin-mark.unit.test.ts
pnpm --filter @srijika/portal build
```

The generator writes desktop and mobile icons, Windows setup bitmaps, the editor tile, the embedded project mark, the touch icon and the social preview. Use DejaVu Sans to reproduce the preview typography. The portal build copies the desktop PNG into the documentation and favicon paths. The generator also writes `apps/portal/src/brand.json`. Each image URL includes a digest of that file. Commit this manifest with updated artwork so the homepage and the guides request fresh images after deployment.

Review the editor silhouette in `apps/vscode-srijika/media/srijika-structure.svg` and the terminal rendering in `packages/terminal-mark.ts` separately. These variants are drawn for their display constraints. Inspect the welcome screen, the browser tab at 16 pixels, the narrow mobile header and both editor themes. Open a project and confirm that the title is still readable with images disabled.

Source updates reach the website when the portal is deployed. Installed copies acquire new assets through an updated package or installer. A local build does not change an existing published version.
