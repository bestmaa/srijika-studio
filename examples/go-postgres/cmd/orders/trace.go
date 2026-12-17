package main

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"
)

func trace(handler http.Handler, output io.Writer) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		var b [16]byte
		rand.Read(b[:])
		b[6] = b[6]&0x0f | 0x40
		b[8] = b[8]&0x3f | 0x80
		id := fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
		w.Header().Set("X-Request-ID", id)
		reply := &observed{ResponseWriter: w}
		defer func() {
			if recover() != nil && reply.status == 0 {
				reply.WriteHeader(500)
			}
			_ = json.NewEncoder(output).Encode(map[string]any{"request_id": id, "status": reply.code(), "duration_ms": time.Since(start).Milliseconds()})
		}()
		handler.ServeHTTP(reply, r)
	})
}
