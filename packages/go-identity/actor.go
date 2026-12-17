package identity

func auditActor(user *User) string {
	actor := "setup"
	if user != nil {
		actor = user.ID
	}
	return actor
}
