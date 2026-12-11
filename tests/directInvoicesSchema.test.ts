import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// The owner pastes the migration file into Supabase; schema.sql is the
// full record. They must not drift apart.
describe("direct invoices migration", () => {
  const migration = readFileSync("supabase/migrations/2026-12-10-direct-invoices.sql", "utf8").trim();
  const schema = readFileSync("supabase/schema.sql", "utf8");

  it("is appended to schema.sql verbatim", () => {
    expect(schema).toContain(migration);
  });

  it("reloads the PostgREST schema cache", () => {
    expect(migration).toContain("notify pgrst, 'reload schema';");
  });

  it("keeps payment_settings and payments private (RLS on)", () => {
    for (const table of ["invoice_payments", "invoice_reminders", "invoice_payment_reports", "payment_settings"]) {
      expect(migration).toContain(`alter table ${table} enable row level security;`);
    }
  });
});
