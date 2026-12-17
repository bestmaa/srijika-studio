package queue

// Open exclusively owns one private snapshot directory until Close.
// The parent directory must already exist.
func Open[T any](directory string, config Config) (*Store[T], error) {
	s, err := New[T](config)
	if err != nil {
		return nil, err
	}
	disk, err := acquire(directory)
	if err != nil {
		return nil, err
	}
	rows, err := load[T](disk)
	if err != nil {
		disk.close()
		return nil, err
	}
	s.rows = rows
	s.disk = disk
	return s, nil
}
