-- The log stays append-only, with one exception: erasing the contents of a record when a customer is
-- removed. Who did what and when cannot be changed by anyone.
DROP TRIGGER audit_events_no_update;
--> statement-breakpoint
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
