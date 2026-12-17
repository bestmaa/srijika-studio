# Lemon Table

A synthetic restaurant shift across Hono, Rust and Go. Start with the [setup, screenshots and staging checklist](../../docs/BACKEND_RESTAURANT.md). Run `pnpm test:restaurant` at the repository root after configuring the local PostgreSQL tools.

- [Five resources](src/features) describe the same menu, tabs, kitchen updates, receipts and stock movements on all targets.
- [Business rules](workflow.sql) implement price snapshots and atomic payment. Only the disposable pilot installs this fixture.
- [Staff page](web) uses the generated client served at runtime. The adjacent declarations describe the narrow set of operations the page needs.
- [Reconciliation](checks/ledger.ts) matches receipts with tickets and movements after each switch.
- [Declared connections](srijika.connections.json) link the menu price to staff screens and checks.
- The [pilot test](../../packages/developer-engine/test/restaurant/pilot.contract.ts) builds the services, creates temporary accounts and verifies the two frontends in Chromium.

The expected final state is seven settled tickets, 17,500 cents collected in the simulation and ten portions left.
