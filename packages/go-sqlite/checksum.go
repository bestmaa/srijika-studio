package sqlite

import (
	"crypto/sha256"
	"encoding/hex"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func checksum(previous, sql []byte) string {
	hash := sha256.New()
	hash.Write(previous)
	hash.Write([]byte{0})
	hash.Write(sql)
	return hex.EncodeToString(hash.Sum(nil))
}

func reviewed(history []storage.Migration) error {
	if len(history) == 0 {
		return storage.ErrDrift
	}
	return nil
}
