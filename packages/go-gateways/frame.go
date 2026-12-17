package gateways

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"fmt"
)

const maxFrame = 65536

func frame(name string, input map[string]any) (string, []byte, error) {
	var bits [16]byte
	rand.Read(bits[:])
	bits[6] = bits[6]&15 | 64
	bits[8] = bits[8]&63 | 128
	id := fmt.Sprintf("%x-%x-%x-%x-%x", bits[:4], bits[4:6], bits[6:8], bits[8:10], bits[10:])
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	msg := map[string]any{"version": 1, "id": id, "gateway": name, "input": input}
	if enc.Encode(msg) != nil || buf.Len() > maxFrame+1 {
		return "", nil, invalid
	}
	return id, bytes.TrimSuffix(buf.Bytes(), []byte{'\n'}), nil
}
