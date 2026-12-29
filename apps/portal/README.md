# Verify the documentation portal

Package pins in code examples can resemble email addresses. A proxy that rewrites
them into email links can break copy and paste when scripts are off. The web server
sends `Cache-Control: no-transform` on the HTML under `/docs/` and `/reference/`.
This also limits proxy compression on those pages. The homepage and static files
keep their own caching behavior.

Build the production image from the repository root and run it on a free local
port. Use a second terminal for the checks.

```sh
docker build -f apps/portal/Dockerfile -t srijika-portal-check .
docker run --rm -p 127.0.0.1:8080:80 srijika-portal-check
```

```sh
node --experimental-strip-types tests/e2e/portal-origin.ts 8080
node apps/portal/scripts/check-delivery.mjs 8080
```

The origin check covers directory and explicit HTML requests, response headers,
a fingerprinted stylesheet, the workspace schema, health and a missing guide.
The homepage, favicon and schema must revalidate so existing clients see updates.
Only fingerprinted assets under `/_astro/` should use immutable caching.
The delivery check verifies compression, asset types, cache lifetimes, security
headers and preload targets. Stop the container after both checks.

After deployment, build the matching local pages with
`pnpm --filter @srijika/portal build` and run `pnpm release:guides` with Chromium
installed. This compares public article text and links without running page
scripts. If the results differ, check the public response headers and compare the
affected HTML with the origin before publishing packages. See the
[release checklist](../../docs/BACKEND_RELEASE.md).

## Check first-load delivery

The landing pages include their stylesheet in HTML and use same-origin variable
fonts with a system fallback while each font loads. The unmodified Latin weight
files in `src/assets/fonts/` come from `@fontsource-variable/dm-sans` and
`@fontsource-variable/jetbrains-mono` at 6.0.1. Their SIL Open Font License
notices ship in `public/licenses/`. Keep each notice with its font when updating
the files. Guide screenshots with a public image path receive dimensions and
lazy loading unless the author has chosen a loading strategy.

The production build runs `scripts/delivery.mjs`. It checks the generated HTML
and writes `.astro/portal-hints.map` from the fingerprinted assets it references.
The image installs that file beside the server configuration. Deploy or roll
back the entire image so the hints always match the published files.

Each landing page preloads the body font. Guides preload their shared stylesheet.
The final response carries one same-origin Link header, which a supporting proxy
can also send as an early hint. No proxy setting is required. The origin
compresses text for clients that accept gzip, including guides, and preserves
the no-transform directive for downstream proxies. These changes affect work
after the client establishes a connection.
