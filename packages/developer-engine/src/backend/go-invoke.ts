export const goInvoke = String.raw`package service

import (
	"context"
	"encoding/json"
	"srijika.local/service/model"
)

func invoke[R, I any](ctx context.Context, call model.Call, row Row, action func(context.Context, model.Call, R, I) (R, error)) (Row, error) {
	var value R
	var input I
	data, err := json.Marshal(row)
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(data, &value); err != nil {
		return nil, err
	}
	if err := json.Unmarshal(call.Input, &input); err != nil {
		return nil, model.ErrInvalid
	}
	changed, err := action(ctx, call, value, input)
	if err != nil {
		return nil, err
	}
	data, err = json.Marshal(changed)
	if err != nil {
		return nil, err
	}
	var result Row
	if err = json.Unmarshal(data, &result); err != nil {
		return nil, err
	}
	return result, nil
}
`;
