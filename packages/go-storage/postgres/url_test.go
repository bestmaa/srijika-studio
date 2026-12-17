package postgres

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestConnectionOptions(t *testing.T) {
	const base = "postgresql://app:test@db.test/app"
	for _, bad := range []string{
		"", "postgres://db.test/db", "postgres://app@db.test/db",
		base + "?sslmode=disable", base + "?sslmode=prefer", base + "?sslmode=verify-ca",
		base + "?sslmode=verify-full&sslmode=disable", base + "?host=127.0.0.1", base + "?sslrootcert=local",
		base + "?options=untrusted", base + "?pool_max_conns=500", base + "#fragment",
		"postgres://app:test@127.0.0.1,example.org/db?sslmode=disable",
		"postgres://app:test@127.0.0.1/db?sslmode=disable&sslrootcert=/cert",
	} {
		if _, err := configure(bad, Settings{}); err != storage.ErrConfiguration {
			t.Fatal("expected a redacted configuration failure")
		}
	}
	t.Setenv("DATABASE_URL", "")
	t.Setenv("MIGRATION_DATABASE_URL", base)
	if _, err := FromEnv(t.Context(), Settings{}); err != storage.ErrConfiguration {
		t.Fatal("used a migration credential")
	}
}
