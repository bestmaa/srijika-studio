package identity

import (
	"context"
	"strconv"
	"time"

	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

type sessionDB struct{ authTrace }

func (db *sessionDB) Close() {}
func (db *sessionDB) Transaction(_ context.Context, fn func(storage.Transaction) error) error {
	return fn(&db.authTrace)
}

func sessionRequest() (*Local, *sessionDB, operations.Request) {
	expires := strconv.FormatInt(time.Now().Add(time.Hour).UnixMilli(), 10)
	db := &sessionDB{}
	db.results = [][]storage.Row{{{"id": "id", "username": "owner", "owner": true, "expires": expires}}}
	headers := map[string]string{"Cookie": "sj_session=" + random(32), "Origin": "https://shop.test"}
	local := &Local{db: db, origin: headers["Origin"]}
	return local, db, operations.Request{Method: "POST", Headers: headers}
}
