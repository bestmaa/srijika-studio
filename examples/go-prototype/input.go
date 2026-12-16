package main

import "encoding/json"

func (a *api) validate(data []byte) row {
	var input row
	if json.Unmarshal(data, &input) != nil || input == nil {
		return nil
	}
	for key := range input {
		if !a.fields[key].Writable {
			return nil
		}
	}
	result := row{}
	for key, f := range a.fields {
		if f.Primary || f.Private {
			continue
		}
		value, ok := normalize(f, input[key])
		if !ok {
			return nil
		}
		result[key] = value
	}
	return result
}
