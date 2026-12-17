package main

import "testing"

func TestNormalize(t *testing.T) {
	for _, tc := range []struct {
		kind        string
		value, want any
	}{
		{"integer", float64(-2147483648), int32(-2147483648)},
		{"integer", float64(2147483647), int32(2147483647)},
		{"integer", 1.5, nil},
		{"boolean", false, false},
		{"timestamp", "2025-02-29T12:00:00Z", nil},
		{"timestamp", "2024-02-29T12:00:00+24:00", nil},
		{"timestamp", "2024-02-29T12:00:00.012345+02:00", "2024-02-29T10:00:00.012Z"},
		{"timestamp", "2024-02-29T12:00:00", nil},
		{"uuid", "1234567890abcdef1234567890abcdef", nil},
		{"uuid", "12345678-1234-ABCD-1234-1234567890AB", "12345678-1234-abcd-1234-1234567890ab"},
	} {
		got, ok := normalize(field{Type: tc.kind}, tc.value)
		if ok != (tc.want != nil) || ok && got != tc.want {
			t.Errorf("%v yielded %v, accepted=%v", tc.value, got, ok)
		}
	}
}
