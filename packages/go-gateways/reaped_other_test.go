//go:build !unix

package gateways

import "testing"

func reaped(t *testing.T, pid int) {}
