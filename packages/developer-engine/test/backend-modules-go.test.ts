import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { initializeBackend } from '../src/backend/database.js';
import { parseGo } from '../src/backend/go-syntax.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { catalog } from '../src/backend/modules/catalog.js';
import { resource } from '../src/backend/modules/definition.js';
import { goModules } from '../src/backend/modules/native-go.js';
import { tools } from './go-tools.js';
import { withPostgres } from './rust-postgres.js';

const packages = fileURLToPath(new URL('../../', import.meta.url));
const go = { os: 'linux', arch: 'amd64', tests: true, tags: [] };

it('ships valid standalone Go modules within the source budget', () => {
  expect(Object.keys(goModules).sort()).toEqual([
    'file-upload',
    'inventory',
    'notifications',
    'reporting',
    'settings',
  ]);
  for (const [name, files] of Object.entries(goModules)) {
    for (const [path, source] of Object.entries(files)) {
      const parsed = parseGo({ path, source }, go);
      expect(parsed?.name, path).toBe(name.replace('-', ''));
      expect(parsed?.diagnostics, path).toEqual([]);
      expect(parsed?.meaningfulLines.length, path).toBeLessThanOrEqual(28);
    }
  }
});

async function setup(root: string, migration?: string) {
  await initializeBackend(root, migration ? 'postgres' : 'sqlite');
  await writeFile(join(root, 'go.mod'), 'module example.org/shop\n\ngo 1.25.0\n');
  for (const item of catalog) {
    for (const [id, fields] of Object.entries(item.resources)) {
      const directory = join(root, 'src/features', id);
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, id + '.resource.ts'), resource(id, fields));
    }
  }
  for (const [name, files] of Object.entries(goModules)) {
    const dir = join(root, 'src/shared/modules', name.replace('-', '_'));
    await mkdir(dir, { recursive: true });
    await Promise.all(
      Object.entries(files).map(([path, source]) => writeFile(join(dir, path), source)),
    );
  }
  await planBackendMigration(root);
  await runBackendMigrations(root, 'apply', migration);
}

async function exercise(root: string, url = '') {
  const report = await inspectBackendArchitecture(root, 'go');
  expect(report.diagnostics).toEqual([]);
  const { go: command, format } = tools(root);
  const modules = ['sqlite', 'storage', 'operations', 'identity'].map((name) =>
    join(packages, 'go-' + name),
  );
  await command(['work', 'init', root, ...modules], root, { GOWORK: 'off' });
  await format('src/shared/modules');
  await Promise.all(
    Object.entries(suite).map(([path, source]) => writeFile(join(root, path), source)),
  );
  const env = { CGO_ENABLED: '1', DATABASE_URL: url };
  await command(['vet', '-mod=readonly', './...'], root, env);
  const { stdout } = await command(['test', '-count=1', '-v', '-mod=readonly', './...'], root, env);
  expect(stdout).toContain('PASS: TestOperations');
}

async function temporary(run: (root: string) => Promise<void>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sj-go-modules-')));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const native = process.env['SRIJIKA_TEST_GO'] === '1';
const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
it.runIf(native && (!!bin || process.env['SRIJIKA_TEST_SQLITE'] === '1'))(
  'runs owner-only operations on migrated SQLite with explicit private providers',
  () =>
    temporary(async (root) => {
      await setup(root);
      await exercise(root);
    }),
  210000,
);

it.runIf(native && !!bin)(
  'uses the same modules and provider calls with restricted PostgreSQL credentials',
  () =>
    temporary(async (work) => {
      const root = join(work, 'app');
      await mkdir(root);
      await withPostgres(work, bin!, async ({ admin, url, runtime }) => {
        await setup(root, url);
        await admin.query('GRANT USAGE ON SCHEMA srijika_data, srijika_meta TO orders_runtime');
        await admin.query('GRANT SELECT ON srijika_meta.migrations TO orders_runtime');
        await admin.query(
          'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA srijika_data TO orders_runtime',
        );
        await exercise(root, runtime);
      });
    }),
  210000,
);

const suite = {
  'checks_test.go': String.raw`package shop

func must(err error) {
	if err != nil {
		panic(err)
	}
}
func check(ok bool) {
	if !ok {
		panic("unexpected result")
	}
}
`,
  'main_test.go': String.raw`package shop

import (
	"context"
	"os"
	"testing"

	identity "github.com/bestmaa/srijika-studio/packages/go-identity"
	sqlite "github.com/bestmaa/srijika-studio/packages/go-sqlite"
	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
)

var owner = &identity.User{ID: "25d3d56c-38e1-4c64-ba60-793033aca251", Owner: true}
var ctx = context.Background()

func TestOperations(t *testing.T) {
	root, err := os.Getwd()
	must(err)
	db, err := sqlite.Open(ctx, root, postgres.Settings{})
	must(err)
	defer db.Close()
	must(db.Transaction(ctx, seed))
	must(db.Transaction(ctx, preferences))
	must(db.Transaction(ctx, movements))
	must(db.Transaction(ctx, sales))
	uploads(db)
	messages(db)
	optOut(db)
	must(db.Transaction(ctx, revoked))
}
`,
  'setup_test.go': String.raw`package shop

import (
	"example.org/shop/src/shared/modules/settings"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func seed(tx storage.Transaction) error {
	_, err := tx.Exec("INSERT INTO srijika_data.accounts(id,username,verifier,active,owner) VALUES($1,'sam','none',1,1)", storage.UUID(owner.ID))
	must(err)
	_, err = tx.Exec("INSERT INTO srijika_data.stock_units(name,places) VALUES('grams',0)")
	must(err)
	_, err = tx.Exec("INSERT INTO srijika_data.stock_locations(name) VALUES('lunch'),('supper')")
	must(err)
	_, err = tx.Exec("INSERT INTO srijika_data.stock_items(sku,unit,minimum) VALUES('rice','grams',10)")
	return err
}

func revoked(tx storage.Transaction) error {
	_, err := tx.Exec("UPDATE srijika_data.accounts SET active=0 WHERE id=$1", storage.UUID(owner.ID))
	must(err)
	_, err = settings.Read(tx, owner)
	check(err == storage.ErrDenied)
	return nil
}
`,
  'settings_test.go': String.raw`package shop

import (
	"example.org/shop/src/shared/modules/settings"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func preferences(tx storage.Transaction) error {
	first, err := settings.Read(tx, owner)
	must(err)
	check(first["theme"] == "light")
	check(settings.Save(tx, nil, "name", "owner") == storage.ErrDenied)
	check(settings.Save(tx, owner, "theme", "silent") == storage.ErrInvalid)
	check(settings.Save(tx, owner, "logo", "https://account@host/image") == storage.ErrInvalid)
	check(settings.Save(tx, owner, "logo", "//insecure") == storage.ErrInvalid)
	check(settings.Save(tx, owner, "palette", "#00000000") == storage.ErrInvalid)
	must(settings.Save(tx, owner, "theme", "dark"))
	must(settings.Save(tx, owner, "theme", "system"))
	must(settings.Save(tx, owner, "name", "Chef's table"))
	got, err := settings.Read(tx, owner)
	must(err)
	check(got["theme"] == "system" && got["name"] == "Chef's table")
	return nil
}
`,
  'inventory_test.go': String.raw`package shop

import (
	"example.org/shop/src/shared/modules/inventory"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func movements(tx storage.Transaction) error {
	move := func(ticket string, delta int32) error {
		return inventory.Move(tx, owner, ticket, "rice", "lunch", delta)
	}
	must(move("delivery", 30))
	must(move("delivery", 30))
	check(move("delivery", 1) == storage.ErrUnique)
	check(move("empty", 0) == storage.ErrInvalid)
	check(move("consume", -31) == storage.ErrCheck)
	must(move("consume", -10))
	check(move("overflow", 2147483647) == storage.ErrCheck)
	amount, err := inventory.Balance(tx, owner, "rice", "lunch")
	must(err)
	check(amount == 20)
	_, err = inventory.Balance(tx, owner, "rice", "unknown")
	check(err == storage.ErrMissing)
	return nil
}
`,
  'sales_test.go': String.raw`package shop

import (
	"example.org/shop/src/shared/modules/reporting"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"time"
)

func sales(tx storage.Transaction) error {
	record := func(ticket, code string, amount int32) error {
		sale := reporting.Sale{Ticket: ticket, Department: "lunch", Currency: code, Amount: amount, Category: "Stock", Occurred: time.Now()}
		return reporting.Post(tx, owner, sale)
	}
	must(record("one", "INR", 2147483647))
	must(record("two", "INR", 100))
	must(record("three", "USD", 20))
	check(record("bad", "inr", 1) == storage.ErrInvalid)
	total, err := reporting.Total(tx, owner, "lunch", "INR")
	must(err)
	check(total == 2147483747)
	return nil
}
`,
  'storage_test.go': String.raw`package shop

import (
	"context"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

type objects map[string]string

func (s objects) Create(_ context.Context, key string, value []byte) error {
	if _, seen := s[key]; seen {
		return storage.ErrUnique
	}
	s[key] = string(value)
	return nil
}
func (s objects) Delete(_ context.Context, key string) error {
	delete(s, key)
	return nil
}
`,
  'uploads_test.go': String.raw`package shop

import (
	fileupload "example.org/shop/src/shared/modules/file_upload"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func uploads(db storage.Database) {
	store := objects{}
	var pending fileupload.File
	err := db.Transaction(ctx, func(tx storage.Transaction) error {
		_, e := fileupload.Upload(ctx, tx, owner, store, "image/png", []byte("fake"))
		check(e == storage.ErrInvalid && len(store) == 0)
		pending, e = fileupload.Upload(ctx, tx, owner, store, "text/plain", []byte("ready"))
		must(e)
		return storage.ErrCheck
	})
	check(err == storage.ErrCheck && len(store) == 1)
	must(pending.Rollback(ctx, store))
	check(len(store) == 0)
	must(db.Transaction(ctx, func(tx storage.Transaction) error {
		f, e := fileupload.Upload(ctx, tx, owner, store, "text/plain", []byte("ready"))
		must(e)
		check(f.Size == 5 && f.ID != "" && len(store) == 1)
		rows, e := tx.Query("SELECT id FROM srijika_data.uploads WHERE published=0")
		must(e)
		check(len(rows) == 1 && rows[0]["id"] == f.ID)
		return nil
	}))
}
`,
  'messages_test.go': String.raw`package shop

import (
	"context"
	"example.org/shop/src/shared/modules/notifications"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

type sender int

func (s *sender) Send(_ context.Context, to, message, key string) error {
	check(to == owner.ID && message == "ready" && key != "")
	*s++
	if *s == 1 {
		return storage.ErrUnavailable
	}
	return nil
}

func messages(db storage.Database) {
	var s sender
	id := enqueue(db)
	for _, want := range []string{"queued", "sent", "idle"} {
		got, err := notifications.Deliver(ctx, db, owner, &s, id)
		must(err)
		check(got == want)
	}
	check(s == 2)
}
`,
  'aborted_test.go': String.raw`package shop

import (
	"example.org/shop/src/shared/modules/notifications"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func aborted(db storage.Database) {
	var id string
	err := db.Transaction(ctx, func(tx storage.Transaction) error {
		var err error
		id, err = notifications.Enqueue(tx, owner, owner.ID, "27", "ready")
		must(err)
		return storage.ErrCheck
	})
	check(err == storage.ErrCheck)
	state, err := notifications.Deliver(ctx, db, owner, new(sender), id)
	must(err)
	check(state == "idle")
}
`,
  'enqueue_test.go': String.raw`package shop

import (
	"example.org/shop/src/shared/modules/notifications"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func enqueue(db storage.Database) string {
	aborted(db)
	var id string
	var err error
	must(db.Transaction(ctx, func(tx storage.Transaction) error {
		id, err = notifications.Enqueue(tx, owner, owner.ID, "27", "ready")
		must(err)
		same, err := notifications.Enqueue(tx, owner, owner.ID, "27", "ready")
		must(err)
		check(same == id)
		_, err = notifications.Enqueue(tx, owner, owner.ID, "27", "conflict")
		check(err == storage.ErrUnique)
		return nil
	}))
	return id
}
`,
  'preference_test.go': String.raw`package shop

import (
	"example.org/shop/src/shared/modules/notifications"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func optOut(db storage.Database) {
	var id string
	must(db.Transaction(ctx, func(tx storage.Transaction) error {
		var err error
		id, err = notifications.Enqueue(tx, owner, owner.ID, "28", "ready")
		must(err)
		_, err = tx.Exec("INSERT INTO srijika_data.subscriptions(account,enabled) VALUES($1,0)", storage.UUID(owner.ID))
		must(err)
		empty, err := notifications.Enqueue(tx, owner, owner.ID, "29", "ready")
		check(empty == "")
		return err
	}))
	var s sender
	state, err := notifications.Deliver(ctx, db, owner, &s, id)
	must(err)
	check(state == "skipped" && s == 0)
}
`,
};
