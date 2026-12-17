package storage

// Fault carries a stable category, with no SQL, driver or connection details.
type Fault string

func (f Fault) Error() string { return string(f) }

const (
	ErrInvalid       Fault = "invalid input"
	ErrUnique        Fault = "unique constraint"
	ErrForeignKey    Fault = "foreign key constraint"
	ErrCheck         Fault = "check constraint"
	ErrMissing       Fault = "record not found"
	ErrDenied        Fault = "access denied"
	ErrTimeout       Fault = "database timeout"
	ErrCancelled     Fault = "operation cancelled"
	ErrBusy          Fault = "database busy"
	ErrClosed        Fault = "connection closed"
	ErrDatabase      Fault = "database error"
	ErrUnavailable   Fault = "database unavailable"
	ErrDrift         Fault = "migration history differs"
	ErrConfiguration Fault = "invalid database configuration"
)
