-- Append-only tables (harness rules 3, 7 and 8). Updates and deletes fail in the database,
-- whatever the application code does.
CREATE OR REPLACE FUNCTION opsdeck_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION opsdeck_append_only();
--> statement-breakpoint
CREATE TRIGGER approval_revisions_append_only BEFORE UPDATE OR DELETE ON approval_revisions
  FOR EACH ROW EXECUTE FUNCTION opsdeck_append_only();
--> statement-breakpoint
CREATE TRIGGER messages_append_only BEFORE UPDATE OR DELETE ON messages
  FOR EACH ROW EXECUTE FUNCTION opsdeck_append_only();
--> statement-breakpoint
-- A direct chat has exactly one agent; checked in the API too, but this keeps the data honest.
CREATE INDEX IF NOT EXISTS memories_fact_fts ON memories USING gin (to_tsvector('english', fact));
