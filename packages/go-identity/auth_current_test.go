package identity

import (
	"strconv"
	"testing"
	"time"

	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestExpiredSessions(t *testing.T) {
	raw := random(32)
	req := operations.Request{Headers: map[string]string{"cookie": "sj_session=" + raw}}
	fresh := strconv.FormatInt(time.Now().Add(time.Hour).UnixMilli(), 10)
	for _, expiry := range []string{"0", "expired", fresh} {
		row := storage.Row{"expires": expiry, "id": "id", "username": "user", "owner": false}
		tx := &authTrace{results: [][]storage.Row{{row}}}
		user, err := current(tx, req)
		if err != nil || (user != nil) != (expiry == fresh) {
			t.Fatal("unexpected session validity")
		}
		if tx.reads[0].args[0] != digest(raw) {
			t.Fatal("session lookup requires a digest")
		}
	}
}
