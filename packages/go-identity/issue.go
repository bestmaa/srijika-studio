package identity

import "strconv"

func cookie(value string, age int, local bool) string {
	s := "sj_session=" + value + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=" + strconv.Itoa(age)
	if !local {
		s += "; Secure"
	}
	return s
}
