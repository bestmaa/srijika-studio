package identity

import (
	"time"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

const activityTime = "2006-01-02T15:04:05.000Z"

func record(tx storage.Transaction, actor, event, subject string) error {
	const sql = "INSERT INTO srijika_data.activity(actor,event,subject,created,correlation) " +
		"VALUES($1,$2,$3,$4,gen_random_uuid()::text)"
	_, err := tx.Exec(sql, actor, event, subject, time.Now().UTC().Format(activityTime))
	return err
}

func throttle(tx storage.Transaction, subject string) error {
	const sql = "SELECT id FROM srijika_data.activity WHERE event='auth.denied' AND subject=$1 AND created>$2 LIMIT 8"
	since := time.Now().UTC().Add(-5 * time.Minute).Format(activityTime)
	attempts, err := tx.Query(sql, subject, since)
	if err != nil {
		return err
	}
	if len(attempts) >= 8 {
		return problem(429, "Try again in five minutes.")
	}
	return nil
}
