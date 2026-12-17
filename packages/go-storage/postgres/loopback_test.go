package postgres

import "testing"

func TestLoopback(t *testing.T) {
	for _, host := range []string{"127.0.0.1", "[::1]"} {
		c, err := configure("postgres://app:secret@"+host+"/db?sslmode=disable", Settings{MaxSize: 1})
		if err != nil || c.ConnConfig.TLSConfig != nil {
			t.Fatal("explicit loopback connection failed")
		}
	}
}
