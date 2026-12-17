package queue

import "os"

func acquire(path string) (*snapshot, error) {
	root, err := directory(path)
	if err != nil {
		return nil, err
	}
	lock, err := root.Open(".")
	if err != nil {
		root.Close()
		return nil, ErrUnavailable
	}
	disk := &snapshot{root: root, lock: lock}
	if !disk.valid() || !exclusive(lock) {
		disk.close()
		return nil, ErrUnavailable
	}
	return disk, nil
}

func (s *snapshot) valid() bool {
	original, err := s.lock.Stat()
	if err != nil {
		return false
	}
	info, err := os.Lstat(s.root.Name())
	return !s.uncertain && err == nil && info.Mode().Perm() == 0700 && os.SameFile(original, info)
}
