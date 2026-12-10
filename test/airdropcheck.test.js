import test from "node:test";
import assert from "node:assert/strict";
import { parseRecipients, auditRecipients, countBySeverity, scoreOf, formatReport, ruleSummary } from "../src/index.js";

const A = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const B = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const C = "So11111111111111111111111111111111111111112";

const ids = (text, opts) => auditRecipients(text, opts).findings.map((f) => f.rule).sort();
const hit = (text, opts, id) => ids(text, opts).includes(id);
const msg = (text, opts, id) => auditRecipients(text, opts).findings.find((f) => f.rule === id)?.message ?? "";

const clean = () => `address,amount\n${A},100\n${B},250\n${C},50\n`;

test("a clean list produces no findings", () => {
  const report = auditRecipients(clean(), { declaredTotal: 400 });
  assert.equal(report.findings.length, 0, JSON.stringify(report.findings));
  assert.equal(report.recipients, 3);
  assert.equal(report.total, 400);
  assert.equal(report.pass, true);
});

test("parseRecipients skips header, blanks and comments, and keeps line numbers", () => {
  const rows = parseRecipients(`address,amount\n\n# a note\n${A},1\n${B},2\n`);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].line, 4);
  assert.equal(rows[0].address, A);
  assert.equal(rows[0].amount, "1");
});

test("parseRecipients marks a row without an amount as malformed", () => {
  const rows = parseRecipients(`${A}\n`);
  assert.equal(rows[0].malformed, true);
});

test("parseRecipients rejects empty or non-string input", () => {
  assert.throws(() => parseRecipients(null), /must be a string/);
  assert.throws(() => parseRecipients("   "), /list is empty/);
  assert.throws(() => parseRecipients("# only a comment\n"), /no recipient rows found/);
});

test("A001 flags characters that are not in base58", () => {
  assert.ok(hit(`${A},1\n7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosg0s,1\n`, {}, "A001"));
  assert.match(msg(`${A},1\n7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosg0s,1\n`, {}, "A001"), /line 2/);
  assert.ok(!hit(clean(), {}, "A001"));
});

test("A002 flags a truncated address once, not twice", () => {
  const short = `${A},1\nabc123,5\n`;
  assert.ok(hit(short, {}, "A002"));
  assert.ok(!hit(short, {}, "A001"));
  assert.match(msg(short, {}, "A002"), /line 2 \(6 chars\)/);
});

test("A003 flags a duplicate recipient", () => {
  const dup = `${A},100\n${B},5\n${A},100\n`;
  assert.ok(hit(dup, {}, "A003"));
  assert.match(msg(dup, {}, "A003"), /×2/);
  const report = auditRecipients(dup, {});
  assert.equal(report.total, 205);
});

test("A004 flags an EVM address and a burn address", () => {
  const mixed = `${A},1\n0x000000000000000000000000000000000000dEaD,2\n`;
  assert.ok(hit(mixed, {}, "A004"));
  assert.match(msg(mixed, {}, "A004"), /EVM address/);

  const burn = `${A},1\n11111111111111111111111111111111,2\n`;
  assert.ok(hit(burn, {}, "A004"));
  assert.match(msg(burn, {}, "A004"), /placeholder\/burn/);
});

test("A005 flags missing, zero and negative amounts", () => {
  assert.ok(hit(`${A},\n`, {}, "A005"));
  assert.ok(hit(`${A},0\n`, {}, "A005"));
  assert.ok(hit(`${A},-5\n`, {}, "A005"));
  assert.ok(hit(`${A},abc\n`, {}, "A005"));
  assert.ok(!hit(clean(), {}, "A005"));
});

test("A005 accepts decimal amounts", () => {
  assert.ok(!hit(`${A},1.25\n`, {}, "A005"));
});

test("A006 flags a total that does not reconcile", () => {
  assert.ok(hit(clean(), { declaredTotal: 500 }, "A006"));
  assert.match(msg(clean(), { declaredTotal: 500 }, "A006"), /rows sum to 400/);
  assert.ok(!hit(clean(), { declaredTotal: 400 }, "A006"));
  assert.ok(!hit(clean(), {}, "A006"));
});

test("A007 flags dust below the threshold", () => {
  assert.ok(hit(`${A},0.5\n${B},100\n`, { minAmount: 1 }, "A007"));
  assert.ok(!hit(`${A},1\n${B},100\n`, { minAmount: 1 }, "A007"));
  assert.ok(!hit(`${A},0.5\n`, {}, "A007"));
});

test("a careless list trips several rules at once", () => {
  const bad = `address,amount\n${A},100\n${A},100\n0x000000000000000000000000000000000000dEaD,50\nabc,0\n`;
  const report = auditRecipients(bad, { declaredTotal: 500 });
  assert.deepEqual(report.findings.map((f) => f.rule).sort(), ["A002", "A003", "A004", "A005", "A006"]);
  assert.equal(report.pass, false);
});

test("invalid options are rejected", () => {
  assert.throws(() => auditRecipients(clean(), { declaredTotal: "lots" }), /declaredTotal must be a number/);
  assert.throws(() => auditRecipients(clean(), { minAmount: "tiny" }), /minAmount must be a number/);
});

test("scoring and counts follow severity weights", () => {
  assert.equal(scoreOf([]), 100);
  assert.equal(scoreOf([{ severity: "high" }]), 90);
  assert.equal(scoreOf([{ severity: "medium" }, { severity: "low" }]), 93);
  assert.deepEqual(countBySeverity([{ severity: "high" }, { severity: "low" }]), { high: 1, medium: 0, low: 1 });
});

test("formatReport names the rule, what is wrong and the fix", () => {
  const text = formatReport(auditRecipients(`${A},1\n${A},1\n`, {}));
  assert.match(text, /recipients=2/);
  assert.match(text, /A003/);
  assert.match(text, /fix:/);
});

test("ruleSummary lists seven rules in order", () => {
  assert.deepEqual(ruleSummary().map((r) => r.id), ["A001", "A002", "A003", "A004", "A005", "A006", "A007"]);
});
