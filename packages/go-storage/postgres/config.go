package postgres

import (
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func configure(raw string, settings Settings) (*pgxpool.Config, error) {
	url, err := endpoint(raw)
	if err != nil {
		return nil, err
	}
	c, err := pgxpool.ParseConfig(url)
	if err != nil || len(c.ConnConfig.Fallbacks) > 0 {
		return nil, storage.ErrConfiguration
	}
	conn := c.ConnConfig
	conn.ConnectTimeout = settings.Wait
	conn.RuntimeParams = map[string]string{"application_name": "srijika-go", "timezone": "UTC"}
	conn.DefaultQueryExecMode = pgx.QueryExecModeDescribeExec
	conn.BuildContextWatcherHandler = watcher
	c.MaxConns = int32(settings.MaxSize)
	c.AfterConnect = restricted
	return c, nil
}
