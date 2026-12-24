# Verify the documentation portal

Package pins in code examples can resemble email addresses. A proxy that rewrites
them into email links can break copy and paste when scripts are off. The web server
sends `Cache-Control: no-transform` on the HTML under `/docs/` and `/reference/`.
This also limits proxy compression on those pages. The homepage and static files
keep their own caching behavior.

Build the production image from the repository root and run it on a free local
port. Use a second terminal for the check.

```sh
docker build -f apps/portal/Dockerfile -t srijika-portal-check .
docker run --rm -p 127.0.0.1:8080:80 srijika-portal-check
```

```sh
node --experimental-strip-types tests/e2e/portal-origin.ts 8080
```

The origin check covers directory and explicit HTML requests, response headers,
a fingerprinted stylesheet, the workspace schema, health and a missing guide.
The homepage, favicon and schema must revalidate so existing clients see updates.
Only fingerprinted assets under `/_astro/` should use immutable caching.
Stop the container after the check.

After deployment, build the matching local pages with
`pnpm --filter @srijika/portal build` and run `pnpm release:guides` with Chromium
installed. This compares public article text and links without running page
scripts. If the results differ, check the public response headers and compare the
affected HTML with the origin before publishing packages. See the
[release checklist](../../docs/BACKEND_RELEASE.md).
