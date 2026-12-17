package gateways

import (
	"testing"
	"time"
)

func wait(t *testing.T, result <-chan error) {
	select {
	case err := <-result:
		if Status(err) != 504 {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("call still active")
	}
}

func observed(t *testing.T, done <-chan struct{}, phase string) {
	t.Helper()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Error("no signal for", phase)
	}
}
