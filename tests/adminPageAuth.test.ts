import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// app/admin/layout.tsx shows the login gate, but Next still renders each
// page into the RSC payload. Every admin page must check access itself,
// before it loads anything.
function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return pages(p);
    return name === "page.tsx" ? [p] : [];
  });
}

const ADMIN_INDEX = join("app", "admin", "page.tsx"); // redirect only

describe("admin pages check access themselves", () => {
  const files = pages(join("app", "admin")).filter((f) => f !== ADMIN_INDEX);

  it("finds the admin pages", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  for (const file of files) {
    it(file, () => {
      const src = readFileSync(file, "utf8");
      const body = src.slice(src.indexOf("export default"));
      const guard = body.indexOf("if (!(await requireAdmin())) return null;");
      expect(guard).toBeGreaterThan(-1);
      for (const loader of ["getSupabaseClient(", "await params", "await searchParams", "listGallery("]) {
        const at = body.indexOf(loader);
        if (at !== -1) expect(guard).toBeLessThan(at);
      }
    });
  }
});
