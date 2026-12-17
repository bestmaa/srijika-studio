//go:build unix

package identity

func (l *Local) proof(create bool) (string, error) {
	dir, err := l.directory()
	if err != nil {
		return "", err
	}
	defer dir.Close()
	if create {
		if err = createProof(dir); err != nil {
			return "", err
		}
	}
	return readProof(dir)
}
