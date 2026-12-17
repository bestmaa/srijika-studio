package identity

type Access struct {
	User
	grants map[string]bool
}

func (a *Access) Allows(code string) bool {
	return a != nil && (a.Owner || code != "owner" && a.grants[code])
}
