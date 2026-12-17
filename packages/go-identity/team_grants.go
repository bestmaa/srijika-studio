package identity

import "encoding/json"

func (l *Local) grantCodes(value any) (json.RawMessage, error) {
	codes := l.roleCodes()
	grants, err := distinctNames(value, len(codes))
	if err != nil {
		return nil, err
	}
	allowed := make(map[string]bool, len(codes))
	for _, code := range codes {
		allowed[code] = true
	}
	for _, grant := range grants {
		if !allowed[grant] {
			return nil, invalidTeamInput()
		}
	}
	return json.Marshal(grants)
}
