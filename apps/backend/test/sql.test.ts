import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { migrationRunsOutsideTransaction, splitSqlStatements } from '../src/lib/sql';

describe('migration SQL helpers', () => {
  test('splits statements while respecting comments, strings and dollar quotes', () => {
    const sql = `
      -- migrate:no-transaction
      create index concurrently if not exists a on t (x);
      -- a comment with ; inside
      do $$ begin
        perform 'semi;colon';
      end $$;
      select "a;b" from t where x = 'it''s';
    `;
    const statements = splitSqlStatements(sql);
    expect(statements).toHaveLength(3);
    expect(statements[0]).toContain('create index concurrently');
    expect(statements[1]).toContain('do $$');
    expect(statements[1]).toContain("'semi;colon'");
    expect(statements[2]).toContain('"a;b"');
    expect(statements[2]).toContain("'it''s'");
  });

  test('0018 builds every index concurrently and opts out of transaction', () => {
    const sql = readFileSync(
      join(import.meta.dir, '../migrations/0018_resource_indexes.sql'),
      'utf8',
    );
    expect(migrationRunsOutsideTransaction(sql)).toBe(true);
    const statements = splitSqlStatements(sql);
    expect(statements.length).toBeGreaterThan(8);
    for (const statement of statements) {
      expect(statement).toMatch(/create\s+index\s+concurrently\s+if\s+not\s+exists/i);
    }
    expect(sql).not.toMatch(/create\s+index\s+(?!concurrently)/i);
  });
});
