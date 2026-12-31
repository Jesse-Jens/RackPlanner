-- Rules that cannot be expressed as a CHECK or foreign key. `openDatabase` drops all triggers before the
-- migrations and creates these again after them, because SQLite loses triggers when it rebuilds a table.

CREATE TRIGGER ports_id_is_permanent BEFORE UPDATE OF id ON ports
WHEN NEW.id <> OLD.id
BEGIN
  SELECT RAISE(ABORT, 'port ids are permanent');
END;

-- A passive port is two records that point at each other and belong to the same device or endpoint.
CREATE TRIGGER ports_pair_insert AFTER INSERT ON ports
WHEN NEW.paired_port_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'paired ports must belong together') WHERE EXISTS (
    SELECT 1 FROM ports p WHERE p.id = NEW.paired_port_id AND (
      p.device_id IS NOT NEW.device_id OR p.endpoint_id IS NOT NEW.endpoint_id
      OR (p.paired_port_id IS NOT NULL AND p.paired_port_id <> NEW.id)));
  UPDATE ports SET paired_port_id = NEW.id WHERE id = NEW.paired_port_id AND paired_port_id IS NULL;
END;

CREATE TRIGGER ports_pair_insert_late AFTER INSERT ON ports
WHEN NEW.paired_port_id IS NULL AND EXISTS (SELECT 1 FROM ports p WHERE p.paired_port_id = NEW.id)
BEGIN
  UPDATE ports SET paired_port_id = (SELECT p.id FROM ports p WHERE p.paired_port_id = NEW.id) WHERE id = NEW.id;
END;

CREATE TRIGGER ports_pair_update AFTER UPDATE OF paired_port_id ON ports
WHEN NEW.paired_port_id IS NOT NULL AND NEW.paired_port_id IS NOT OLD.paired_port_id
BEGIN
  SELECT RAISE(ABORT, 'paired ports must belong together') WHERE EXISTS (
    SELECT 1 FROM ports p WHERE p.id = NEW.paired_port_id AND (
      p.device_id IS NOT NEW.device_id OR p.endpoint_id IS NOT NEW.endpoint_id
      OR (p.paired_port_id IS NOT NULL AND p.paired_port_id <> NEW.id)));
  UPDATE ports SET paired_port_id = NEW.id WHERE id = NEW.paired_port_id AND paired_port_id IS NULL;
END;

CREATE TRIGGER ports_unpair AFTER UPDATE OF paired_port_id ON ports
WHEN OLD.paired_port_id IS NOT NULL AND NEW.paired_port_id IS NOT OLD.paired_port_id
BEGIN
  UPDATE ports SET paired_port_id = NULL WHERE id = OLD.paired_port_id AND paired_port_id = NEW.id;
END;

-- Only breakout cables may have more than one B end.
CREATE TRIGGER cable_ends_breakout_insert BEFORE INSERT ON cable_ends
WHEN NEW.side = 'B' AND NEW.lane > 1
BEGIN
  SELECT RAISE(ABORT, 'only breakout cables have several lanes') WHERE EXISTS (
    SELECT 1 FROM cables c WHERE c.id = NEW.cable_id AND c.kind <> 'dac-breakout');
END;

CREATE TRIGGER cable_ends_breakout_update BEFORE UPDATE OF side, lane, cable_id ON cable_ends
WHEN NEW.side = 'B' AND NEW.lane > 1
BEGIN
  SELECT RAISE(ABORT, 'only breakout cables have several lanes') WHERE EXISTS (
    SELECT 1 FROM cables c WHERE c.id = NEW.cable_id AND c.kind <> 'dac-breakout');
END;

CREATE TRIGGER cables_keep_breakout BEFORE UPDATE OF kind ON cables
WHEN NEW.kind <> 'dac-breakout'
BEGIN
  SELECT RAISE(ABORT, 'only breakout cables have several lanes') WHERE EXISTS (
    SELECT 1 FROM cable_ends e WHERE e.cable_id = NEW.id AND e.lane > 1);
END;

-- The log stays append-only, with one exception: erasing the contents of a record when a customer is
-- removed. Who did what and when cannot be changed by anyone.
CREATE TRIGGER audit_events_no_update BEFORE UPDATE ON audit_events
WHEN NOT (
  NEW.before IS NULL AND NEW.after IS NULL
  AND NEW.id IS OLD.id AND NEW.at IS OLD.at AND NEW.customer_id IS OLD.customer_id
  AND NEW.actor_id IS OLD.actor_id AND NEW.actor_name IS OLD.actor_name AND NEW.action IS OLD.action
  AND NEW.object_type IS OLD.object_type AND NEW.object_id IS OLD.object_id
)
BEGIN
  SELECT RAISE(ABORT, 'the audit log is append-only');
END;

CREATE TRIGGER audit_events_no_delete BEFORE DELETE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'the audit log is append-only');
END;
