package shipping

import operations "github.com/bestmaa/srijika-studio/packages/go-operations"

func Quote(grams int32) (int32, error) {
	if grams < 0 || grams > 100000 {
		return 0, operations.GatewayStopped()
	}
	return 100 + grams/10, nil
}
