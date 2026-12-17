package postgres

import (
	"testing"
	"time"
)

func TestConnectionPolicy(t *testing.T) {
	t.Setenv("PGSSLMODE", "disable")
	t.Setenv("PGOPTIONS", "-c search_path=other")
	s := Settings{MaxSize: 3, Wait: time.Second}
	for _, mode := range []string{"", "?sslmode=verify-full", "?sslmode=require"} {
		c, err := configure("postgresql://app:a%23b@db.test/app"+mode, s)
		if err != nil {
			t.Fatal(err)
		}
		conn := c.ConnConfig
		if conn.TLSConfig == nil || conn.TLSConfig.InsecureSkipVerify || conn.TLSConfig.ServerName != "db.test" || len(conn.Fallbacks) != 0 {
			t.Fatal("expected verified TLS only")
		}
		if c.MaxConns != 3 || conn.ConnectTimeout != s.Wait || conn.RuntimeParams["options"] != "" || conn.Password != "a#b" {
			t.Fatal("connection settings changed")
		}
	}
}
