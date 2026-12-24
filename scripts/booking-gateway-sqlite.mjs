/** Node-only in-memory bridge for exercising the D1 SQL contract.
 * It is not the production Cloudflare database implementation.
 */
import { DatabaseSync } from "node:sqlite";

class Statement {
  constructor(raw, sql, args = []) { this.raw=raw; this.sql=sql; this.args=args; }
  bind(...values) { return new Statement(this.raw,this.sql,values); }
  async first() { return this.raw.prepare(this.sql).get(...this.args)??null; }
  async all() { return {results:this.raw.prepare(this.sql).all(...this.args)}; }
  execute() { return this.raw.prepare(this.sql).run(...this.args); }
}

export function openSandboxDb(schemaSql) {
  const raw=new DatabaseSync(":memory:");
  raw.exec(schemaSql);
  const db={
    prepare(sql){return new Statement(raw,sql);},
    async batch(statements){
      raw.exec("BEGIN IMMEDIATE");
      try {const result=statements.map(s=>s.execute());raw.exec("COMMIT");return result;}
      catch(e){raw.exec("ROLLBACK");throw e;}
    },
  };
  return {db,raw,close(){raw.close();}};
}
