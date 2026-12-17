package queue

func (e entry) validState() bool {
	if e.Attempts < 0 || e.Attempts > e.MaxAttempts || e.ReadyMS < 0 {
		return false
	}
	if e.State == Leased {
		return e.Token != "" && e.Attempts > 0 && e.UntilMS > e.ReadyMS && e.UntilMS <= e.DeadlineMS
	}
	if e.Token != "" || e.UntilMS != 0 {
		return false
	}
	switch e.State {
	case Pending:
		return e.Attempts < e.MaxAttempts && e.ReadyMS < e.DeadlineMS
	case Done:
		return e.Attempts > 0
	case Expired:
		return true
	case Exhausted:
		return e.Attempts == e.MaxAttempts
	default:
		return false
	}
}
