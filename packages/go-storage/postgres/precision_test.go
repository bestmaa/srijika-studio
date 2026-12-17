package postgres

import (
	"testing"
	"time"
)

func TestTimeFilterPreservesMicroseconds(t *testing.T) {
	value, err := timeParam("1970-01-01T05:29:59.999999+05:30")
	if err != nil || value != time.UnixMicro(-1).UTC() {
		t.Fatal("Expected an exact match for a promoted timestamp", err)
	}
}
