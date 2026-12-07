function slugName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "signer";
}

// Shared by the signed-copy email attachment and the admin PDF download.
// Output is ASCII-only with no quotes, so it is header-safe.
export function documentPdfFilename(signerName: string, sessionDate: string): string {
  return `model-release-${slugName(signerName)}-${sessionDate}.pdf`;
}
