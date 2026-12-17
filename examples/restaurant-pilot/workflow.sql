-- Apply once to the disposable pilot after the generated migration and role setup.
-- Keep state and money server-owned even for callers with the runtime connection.
REVOKE ALL ON srijika_data.meals, srijika_data.tabs, srijika_data.preparations,
  srijika_data.receipts, srijika_data.movements FROM PUBLIC, orders_runtime;
GRANT SELECT ON srijika_data.meals, srijika_data.tabs, srijika_data.preparations,
  srijika_data.receipts, srijika_data.movements TO orders_runtime;
GRANT INSERT (request_key, meal_id, quantity) ON srijika_data.tabs TO orders_runtime;
GRANT INSERT (tab_id) ON srijika_data.preparations, srijika_data.receipts TO orders_runtime;

ALTER TABLE srijika_data.meals ADD CHECK (price_cents > 0 AND stock >= 0);
ALTER TABLE srijika_data.tabs
  ADD CHECK (octet_length(request_key) BETWEEN 1 AND 128 AND request_key ~ '[^[:space:]]'),
  ADD CHECK (quantity > 0),
  ADD CHECK (state IS NOT NULL AND state IN ('placed', 'ready', 'paid')),
  ADD CHECK (total_cents IS NOT NULL AND total_cents > 0);
ALTER TABLE srijika_data.preparations
  ALTER COLUMN state SET DEFAULT 'ready',
  ADD CHECK (state IS NOT NULL AND state = 'ready');
ALTER TABLE srijika_data.receipts ADD CHECK (total_cents IS NOT NULL AND total_cents > 0);
ALTER TABLE srijika_data.movements ADD CHECK (delta < 0);

-- Snapshot the price when placing a tab. Do not reserve stock.
CREATE FUNCTION srijika_data.price_tab() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  amount bigint;
BEGIN
  SELECT price_cents::bigint * NEW.quantity INTO amount
    FROM srijika_data.meals WHERE id = NEW.meal_id;
  IF NOT FOUND OR amount NOT BETWEEN 1 AND 2147483647 THEN
    RAISE EXCEPTION 'Invalid tab' USING ERRCODE = '23514';
  END IF;
  NEW.total_cents := amount;
  NEW.state := 'placed';
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION srijika_data.price_tab() FROM PUBLIC;
CREATE TRIGGER price_tab BEFORE INSERT ON srijika_data.tabs
  FOR EACH ROW EXECUTE FUNCTION srijika_data.price_tab();

-- Only successful inserts advance a tab. The guarded update serializes rival cooks.
CREATE FUNCTION srijika_data.prepare_tab() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE srijika_data.tabs SET state = 'ready'
    WHERE id = NEW.tab_id AND state = 'placed';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tab is not placed' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION srijika_data.prepare_tab() FROM PUBLIC;
CREATE TRIGGER prepare_tab AFTER INSERT ON srijika_data.preparations
  FOR EACH ROW EXECUTE FUNCTION srijika_data.prepare_tab();

CREATE FUNCTION srijika_data.price_receipt() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT total_cents INTO NEW.total_cents FROM srijika_data.tabs WHERE id = NEW.tab_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown tab' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION srijika_data.price_receipt() FROM PUBLIC;
CREATE TRIGGER price_receipt BEFORE INSERT ON srijika_data.receipts
  FOR EACH ROW EXECUTE FUNCTION srijika_data.price_receipt();

-- A failed debit or movement rolls the receipt and both updates back together.
CREATE FUNCTION srijika_data.settle_tab() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ticket srijika_data.tabs%ROWTYPE;
BEGIN
  UPDATE srijika_data.tabs SET state = 'paid'
    WHERE id = NEW.tab_id AND state = 'ready' AND total_cents = NEW.total_cents
    RETURNING * INTO ticket;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tab is not ready' USING ERRCODE = '23514';
  END IF;
  UPDATE srijika_data.meals SET stock = stock - ticket.quantity
    WHERE id = ticket.meal_id AND stock >= ticket.quantity;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Insufficient stock' USING ERRCODE = '23514';
  END IF;
  INSERT INTO srijika_data.movements (tab_id, meal_id, delta)
    VALUES (ticket.id, ticket.meal_id, -ticket.quantity);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION srijika_data.settle_tab() FROM PUBLIC;
CREATE TRIGGER settle_tab AFTER INSERT ON srijika_data.receipts
  FOR EACH ROW EXECUTE FUNCTION srijika_data.settle_tab();

INSERT INTO srijika_data.meals (title, price_cents, stock) VALUES ('Lemon rice', 1250, 24);
