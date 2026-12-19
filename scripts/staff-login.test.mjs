import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { trustedOpsLoginUrl } from "../src/lib/staffPortal.ts";

test("configured HTTPS subdomain redirects to the actual Ops login, not public site", () => {
  assert.equal(
    trustedOpsLoginUrl("https://ops.lavivantegroups.com"),
    "https://ops.lavivantegroups.com/login",
  );
  assert.equal(
    trustedOpsLoginUrl("  https://ops.lavivantegroups.com/  "),
    "https://ops.lavivantegroups.com/login",
  );
});

test("no Ops hostname configured means fail closed without sending credentials", () => {
  assert.equal(trustedOpsLoginUrl(undefined), null);
  assert.equal(trustedOpsLoginUrl(""), null);
});

test("rejects redirect injection, localhost, cleartext, arbitrary ports and credentials", () => {
  for (const input of [
    "http://ops.lavivantegroups.com",
    "https://localhost:8443",
    "https://127.0.0.1:8443",
    "https://ops.lavivantegroups.com:8443",
    "https://ops.lavivantegroups.com.evil.example",
    "https://ops.lavivantegroups.com@evil.example",
    "https://user:pass@ops.lavivantegroups.com",
    "https://ops.lavivantegroups.com/login",
    "https://ops.lavivantegroups.com/?redirect=evil",
    "https://ops.lavivantegroups.com/#external",
    "javascript:alert(1)",
    "//ops.lavivantegroups.com",
  ]) {
    assert.equal(trustedOpsLoginUrl(input), null, input);
  }
});

test("public site never proxies Ops database, credentials or booking API", () => {
  const loginPage = readFileSync("src/app/staff-login/page.tsx", "utf8");
  const header = readFileSync("src/app/Header.tsx", "utf8");
  const alias = readFileSync("src/app/login/page.tsx", "utf8");
  assert.match(header, /href="\\/login"/);
  assert.match(alias, /export \\{ default, metadata, instant \\} from "\\.\\.\\/staff-login\\/page"/);
  assert.doesNotMatch(alias, /fetch\\(|<form|password/i);
  assert.match(loginPage, /redirect\(destination\)/);
  assert.match(loginPage, /robots: \{ index: false/);
  assert.doesNotMatch(loginPage, /fetch\(|api\/auth|api\/reservations|api\/finance|password\s*:/i);
});
