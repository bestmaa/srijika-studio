package identity

import (
	"testing"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestRecoveryRequiresActiveOwnerAndCurrentVerifier(t *testing.T) {
	tx := &authTrace{}
	a := &account{User{ID: "id", Owner: true}, true, random(32)}
	key, err := a.issueRecovery(tx)
	if err != nil || len(key) != 64 {
		t.Fatal("recovery key issuance failed")
	}
	row := storage.Row{"digest": tx.writes[0].args[1]}
	if row["digest"] != digest(key+":"+a.verifier) {
		t.Fatal("missing verifier binding")
	}
	tx.results = [][]storage.Row{{row}, {row}}
	if err := a.checkRecovery(tx, key); err != nil {
		t.Fatal("valid recovery key rejected")
	}
	a.verifier = random(32)
	denied := problem(403, "Invalid recovery details.")
	for _, candidate := range []*account{a, nil, {active: true}, {user: User{Owner: true}}} {
		if candidate.checkRecovery(tx, key) != denied {
			t.Fatal("invalid recovery accepted")
		}
	}
}
