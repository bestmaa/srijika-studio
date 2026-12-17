package identity

func signed(user *User) error {
	if user == nil {
		return problem(401, "Sign in first.")
	}
	return nil
}

func owner(user *User) error {
	if err := signed(user); err != nil {
		return err
	}
	if !user.Owner {
		return problem(403, "Owner required.")
	}
	return nil
}

func me(user *User) (Outcome, error) {
	if err := signed(user); err != nil {
		return Outcome{}, err
	}
	return data(*user), nil
}

func strict(user *User) error {
	if user == nil || !user.Owner {
		return problem(403, "Invalid request.")
	}
	return nil
}
