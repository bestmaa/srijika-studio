package queue

func (s *Store[T]) choose(now int64) int {
	free := s.config.Concurrency
	chosen := -1
	for i, e := range s.rows {
		if e.State == Leased {
			free--
		}
		if e.State != Pending || e.ReadyMS > now {
			continue
		}
		if chosen < 0 || e.before(s.rows[chosen]) {
			chosen = i
		}
	}
	if free <= 0 {
		return -1
	}
	return chosen
}

func (e entry) before(other entry) bool {
	return e.ReadyMS < other.ReadyMS || e.ReadyMS == other.ReadyMS && e.ID < other.ID
}
