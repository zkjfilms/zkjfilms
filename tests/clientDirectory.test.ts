import { describe, expect, it } from "vitest";
import { clientKey, dedupeClients } from "@/lib/clientDirectory";

describe("clientKey", () => {
  it("keys by email, ignoring case and spaces", () => {
    expect(clientKey("Jane", " Jane@Example.com ")).toBe(clientKey("J. Doe", "jane@example.com"));
  });
  it("keys clients with no email by name", () => {
    expect(clientKey(" Jane  Doe ", null)).toBe(clientKey("jane doe", ""));
    expect(clientKey("Jane Doe", null)).not.toBe(clientKey("John Doe", null));
  });
  it("never merges a no-email client into an emailed one", () => {
    expect(clientKey("jane@example.com", null)).not.toBe(clientKey("Jane", "jane@example.com"));
  });
});

describe("dedupeClients", () => {
  it("keeps the newest row per client, including no-email clients", () => {
    const rows = [
      { client_name: "Jane Doe", client_email: null, client_phone: "555-0100" },
      { client_name: "Sam", client_email: "sam@example.com", client_phone: null },
      { client_name: "jane doe", client_email: null, client_phone: "555-0199" },
      { client_name: "Sammy", client_email: "SAM@example.com", client_phone: "1" },
    ];
    expect(dedupeClients(rows)).toEqual([
      { name: "Jane Doe", email: null, phone: "555-0100" },
      { name: "Sam", email: "sam@example.com", phone: null },
    ]);
  });
});
