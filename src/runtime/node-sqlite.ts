import { host } from './host'

export class StatementSync {
  constructor(private readonly db: number, private readonly sql: string) {
    host.dbCheck(db, sql)
  }
  run(...values: unknown[]): void { host.dbRun(this.db, this.sql, ...values) }
  all(...values: unknown[]): any[] { return JSON.parse(host.dbAll(this.db, this.sql, ...values)) }
  get(...values: unknown[]): any {
    const row = host.dbGet(this.db, this.sql, ...values)
    return row === undefined ? undefined : JSON.parse(row)
  }
}

export class DatabaseSync {
  private readonly id: number
  constructor(path: string, options?: { readOnly?: boolean }) { this.id = host.dbOpen(path, options?.readOnly === true) }
  exec(sql: string): void { host.dbExec(this.id, sql) }
  prepare(sql: string): StatementSync { return new StatementSync(this.id, sql) }
  close(): void { host.dbClose(this.id) }
}
