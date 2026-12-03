import type { DatabaseSync } from 'node:sqlite'
import type { PromptCatalog, PromptEntry } from '../../../shared/ipc'

export function promptLibrary(db: DatabaseSync) {
  function purge() {
    db.exec(`DELETE FROM prompt_history WHERE created <= unixepoch() -
      (SELECT days FROM prompt_preferences WHERE id=1) * 86400`)
  }
  purge()
  return {
    catalog(): PromptCatalog {
      const row = db.prepare('SELECT enabled, days FROM prompt_preferences WHERE id=1').get()!
      return {
        enabled: Boolean(row.enabled), days: Number(row.days),
        templates: db.prepare('SELECT * FROM prompt_templates ORDER BY id').all() as PromptCatalog['templates'],
        replies: db.prepare('SELECT * FROM prompt_replies ORDER BY id').all() as PromptEntry[],
      }
    },
    configure(enabled: boolean, days: number) {
      db.prepare('UPDATE prompt_preferences SET enabled=?, days=? WHERE id=1').run(Number(enabled), days)
      purge()
    },
    remember(body: string) {
      purge()
      db.prepare(`INSERT INTO prompt_history(body, created)
        SELECT ?, unixepoch() FROM prompt_preferences WHERE enabled=1`).run(body)
    },
    search(query: string) {
      purge()
      return db.prepare(`SELECT id, body FROM prompt_history WHERE instr(lower(body), lower(?)) > 0
        ORDER BY id DESC LIMIT 100`).all(query) as PromptEntry[]
    },
    remove(id: number) { db.prepare('DELETE FROM prompt_history WHERE id=?').run(id) },
    reply(id: number, body: string) { db.prepare('UPDATE prompt_replies SET body=? WHERE id=?').run(body, id) },
  }
}
