ALTER TABLE review_comments ADD COLUMN reviewer TEXT CHECK (reviewer IN ('claude-code', 'codex'));
ALTER TABLE review_comments ADD COLUMN blocking INTEGER CHECK (blocking IN (0, 1));
