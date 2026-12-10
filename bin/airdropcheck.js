#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { auditRecipients, formatReport, ruleSummary } from "../src/index.js";

function usage() {
  console.log(`airdropcheck - validate a token distribution list

usage:
  airdropcheck check <recipients.csv> [--total <n>] [--min <n>] [--json] [--fail-on-high]
  airdropcheck rules

Input: one "address,amount" per line, with an optional header row.
`);
}

const stripBom = (t) => (typeof t === "string" && t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);

const [, , command, ...rest] = process.argv;

if (command === "rules") {
  for (const r of ruleSummary()) console.log(`${r.id} ${r.severity.padEnd(6)} ${r.title}`);
  process.exit(0);
}

if (command !== "check" || rest.length === 0) {
  usage();
  process.exit(2);
}

const flags = new Set();
const values = new Map();
const positional = [];
for (let i = 0; i < rest.length; i += 1) {
  const a = rest[i];
  if (!a.startsWith("--")) {
    positional.push(a);
    continue;
  }
  flags.add(a);
  if (a === "--total" || a === "--min") {
    values.set(a, rest[i + 1]);
    i += 1;
  }
}

const target = positional[0];
if (!target) {
  usage();
  process.exit(2);
}

let text;
try {
  text = stripBom(readFileSync(target, "utf8"));
} catch (err) {
  console.error(`airdropcheck: cannot read ${target}: ${err.message}`);
  process.exit(2);
}

for (const flag of ["--total", "--min"]) {
  if (values.has(flag) && !Number.isFinite(Number(values.get(flag)))) {
    console.error(`airdropcheck: ${flag} must be a number`);
    process.exit(2);
  }
}

let report;
try {
  report = {
    ...auditRecipients(text, {
      declaredTotal: values.has("--total") ? Number(values.get("--total")) : null,
      minAmount: values.has("--min") ? Number(values.get("--min")) : null,
    }),
    file: target,
  };
} catch (err) {
  console.error(`airdropcheck: ${err.message}`);
  process.exit(2);
}

if (flags.has("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(formatReport(report));
}

process.exit(flags.has("--fail-on-high") && !report.pass ? 1 : 0);
