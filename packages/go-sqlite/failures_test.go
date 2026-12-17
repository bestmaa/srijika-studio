package sqlite

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func failures() map[string]error {
	return map[string]error{
		"INSERT INTO srijika_data.items(name) VALUES('private')": storage.ErrUnique,
		"INSERT INTO srijika_data.lines(item) VALUES('unknown')": storage.ErrForeignKey,
		"UPDATE srijika_data.items SET stock=-1":                 storage.ErrCheck,
		"COMMIT":                                                 storage.ErrInvalid,
		"SELECT 1;COMMIT":                                        storage.ErrInvalid,
	}
}
