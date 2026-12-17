package cache

import (
	"crypto/sha256"
	"encoding/binary"
)

func digest(fields ...string) [32]byte {
	h := sha256.New()
	for _, field := range fields {
		h.Write(binary.BigEndian.AppendUint64(nil, uint64(len(field))))
		h.Write([]byte(field))
	}
	return [32]byte(h.Sum(nil))
}

func (r *Reader) tag(rec Record) [32]byte {
	return digest(string(r.namespace[:]), rec.Tenant, rec.Resource, rec.ID)
}
