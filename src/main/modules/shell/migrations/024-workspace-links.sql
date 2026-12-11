-- Liens d'un workspace (worktree) vers des PR ou des issues GitHub (#703). L'URL est la clé de recherche,
-- sans distinction de casse comme sur GitHub.
CREATE TABLE workspace_links (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  worktree_path TEXT NOT NULL,
  url TEXT NOT NULL COLLATE NOCASE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (worktree_path, url)
);
