package sqlite

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func scalar(kind string, value any) (any, error) {
	if value == nil {
		return nil, nil
	}
	switch v := value.(type) {
	case int64:
		return number(kind, v)
	case string:
		switch kind {
		case "uuid":
			return uuid(v)
		case "timestamp":
			return timestamp(v, "2006-01-02T15:04:05.000Z")
		case "", "text":
			return parameter(v)
		}
	case []byte:
		if kind == "" {
			return v, nil
		}
	}
	return nil, storage.ErrDatabase
}
