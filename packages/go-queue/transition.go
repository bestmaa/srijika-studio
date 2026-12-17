package queue

func (e *entry) release(next State) {
	e.Token = ""
	e.UntilMS = 0
	e.State = next
}

func (e *entry) refresh(now int64) {
	if e.State != Pending && e.State != Leased {
		return
	}
	if e.DeadlineMS <= now || e.ReadyMS >= e.DeadlineMS {
		e.release(Expired)
		return
	}
	if e.State == Leased && now >= e.UntilMS {
		e.ReadyMS = e.UntilMS
		e.release(Pending)
	}
	if e.State == Pending && e.Attempts >= e.MaxAttempts {
		e.release(Exhausted)
	}
}
