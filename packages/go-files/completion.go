package files

import "io"

func completion(size int64, err error) (Metadata, error) {
	if err != io.EOF {
		return Metadata{}, err
	}
	if size == 0 {
		return Metadata{}, ErrSize
	}
	return Metadata{Size: size}, nil
}
