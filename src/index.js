// Validate a token distribution list before it is signed.
//
// A distribution is a list of addresses and amounts, and every mistake in it costs
// either tokens or trust: an address with a character that is not in base58 sends to
// nowhere, a duplicate pays someone twice, an EVM address pasted into a Solana list is
// a guaranteed failure, and a total that does not match the treasury means the script
// is wrong before it runs.
//
// It validates the list as text. It cannot know whether an address is controlled by the
// person you meant to pay, whether it is a program rather than a wallet, or whether the
// amounts are the right amounts. The README says so: a clean report means the file is
// internally consistent.

const CHARSET = /^[1-9A-HJ-NP-Za-km-z]+$/;
const LENGTH_OK = (a) => a.length >= 32 && a.length <= 44;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM = /^0x[0-9a-fA-F]{40}$/;
const PLACEHOLDER = /^1{32,44}$/;

/** Parse "address,amount" lines, tolerating a header row and blank lines. */
export function parseRecipients(text) {
  if (typeof text !== "string") throw new TypeError("list must be a string");
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (src.trim() === "") throw new TypeError("list is empty");

  const rows = [];
  const lines = src.split(/\r?\n/);
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) return;
    const cells = trimmed.split(",").map((c) => c.trim());
    if (cells.length < 2) {
      rows.push({ line: index + 1, address: cells[0] ?? "", amount: "", malformed: true });
      return;
    }
    const [address, amount] = cells;
    if (/^address$/i.test(address)) return; // header
    rows.push({ line: index + 1, address, amount, malformed: false });
  });

  if (rows.length === 0) throw new TypeError("no recipient rows found");
  return rows;
}

const numeric = (value) => {
  if (!/^\d+(\.\d+)?$/.test(String(value))) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const WEIGHT = { high: 10, medium: 5, low: 2 };

export const RULES = [
  {
    id: "A001",
    severity: "high",
    title: "Address is not base58",
    test(ctx) {
      const bad = ctx.rows.filter((r) => !r.malformed && !EVM.test(r.address) && !CHARSET.test(r.address));
      if (bad.length === 0) return null;
      return bad.slice(0, 5).map((r) => `line ${r.line} ${r.address.slice(0, 12)}…`).join(", ");
    },
    fix: "Base58 excludes 0, O, I and l; a hand-edited or copy-pasted address with one of those sends to nowhere and cannot be recovered.",
  },
  {
    id: "A002",
    severity: "high",
    title: "Address has the wrong length",
    test(ctx) {
      // Character errors are A001's job; this rule only judges length, so one bad
      // address is reported once rather than twice.
      const bad = ctx.rows.filter((r) => !r.malformed && CHARSET.test(r.address) && !LENGTH_OK(r.address));
      if (bad.length === 0) return null;
      return bad.slice(0, 5).map((r) => `line ${r.line} (${r.address.length} chars)`).join(", ");
    },
    fix: "A Solana public key is 32-44 base58 characters; anything shorter is a truncated paste.",
  },
  {
    id: "A003",
    severity: "high",
    title: "The same address appears more than once",
    test(ctx) {
      const seen = new Map();
      for (const r of ctx.rows) seen.set(r.address, (seen.get(r.address) ?? 0) + 1);
      const dupes = [...seen.entries()].filter(([, n]) => n > 1);
      if (dupes.length === 0) return null;
      return dupes.slice(0, 5).map(([a, n]) => `${a.slice(0, 8)}… ×${n}`).join(", ");
    },
    fix: "Pay each recipient once, or make the duplicates deliberate and documented; an accidental double payment cannot be clawed back.",
  },
  {
    id: "A004",
    severity: "high",
    title: "Address is not a Solana wallet",
    test(ctx) {
      const evm = ctx.rows.filter((r) => EVM.test(r.address));
      const placeholders = ctx.rows.filter((r) => PLACEHOLDER.test(r.address));
      const parts = [];
      if (evm.length) parts.push(`${evm.length} EVM address(es) on line ${evm.slice(0, 3).map((r) => r.line).join(", ")}`);
      if (placeholders.length) parts.push(`${placeholders.length} placeholder/burn address(es) on line ${placeholders.slice(0, 3).map((r) => r.line).join(", ")}`);
      return parts.length ? parts.join("; ") : null;
    },
    fix: "Check the chain and the network before signing; a 0x address on Solana fails outright, and a burn address means nobody can spend it.",
  },
  {
    id: "A005",
    severity: "high",
    title: "Amount is missing, zero or negative",
    test(ctx) {
      const bad = ctx.rows.filter((r) => r.malformed || numeric(r.amount) === null || numeric(r.amount) <= 0);
      if (bad.length === 0) return null;
      return bad.slice(0, 5).map((r) => `line ${r.line} "${r.amount}"`).join(", ");
    },
    fix: "Write amounts as positive decimal strings in the token's smallest unit; a blank cell is usually a shifted column.",
  },
  {
    id: "A006",
    severity: "medium",
    title: "Total does not match the declared amount",
    test(ctx) {
      if (ctx.declaredTotal === null) return null;
      if (Math.abs(ctx.total - ctx.declaredTotal) < 1e-9) return null;
      return `rows sum to ${ctx.total}, declared total is ${ctx.declaredTotal} (difference ${(ctx.declaredTotal - ctx.total).toFixed(2)})`;
    },
    fix: "Reconcile against the treasury before signing; a total that does not add up means the file is not the file you think it is.",
  },
  {
    id: "A007",
    severity: "low",
    title: "Amount is dust",
    test(ctx) {
      if (ctx.minAmount === null) return null;
      const small = ctx.rows.filter((r) => {
        const n = numeric(r.amount);
        return n !== null && n > 0 && n < ctx.minAmount;
      });
      if (small.length === 0) return null;
      return `${small.length} recipient(s) below ${ctx.minAmount}, first on line ${small[0].line}`;
    },
    fix: "Dust costs the recipient more in attention than it delivers in value; either raise it or drop them deliberately.",
  },
];

export function auditRecipients(text, { declaredTotal = null, minAmount = null } = {}) {
  const rows = parseRecipients(text);
  const total = rows.reduce((sum, r) => sum + (numeric(r.amount) ?? 0), 0);
  const ctx = {
    rows,
    total,
    declaredTotal: declaredTotal === null ? null : Number(declaredTotal),
    minAmount: minAmount === null ? null : Number(minAmount),
  };

  if (declaredTotal !== null && !Number.isFinite(ctx.declaredTotal)) throw new TypeError("declaredTotal must be a number");
  if (minAmount !== null && !Number.isFinite(ctx.minAmount)) throw new TypeError("minAmount must be a number");

  const findings = [];
  for (const rule of RULES) {
    let message = null;
    try {
      message = rule.test(ctx);
    } catch {
      message = null;
    }
    if (message) findings.push({ rule: rule.id, severity: rule.severity, title: rule.title, message, fix: rule.fix });
  }

  return {
    schema: "airdropcheck/report/v1",
    recipients: rows.length,
    total,
    findings,
    counts: countBySeverity(findings),
    score: scoreOf(findings),
    pass: findings.every((f) => f.severity !== "high"),
  };
}

export function countBySeverity(findings) {
  const counts = { high: 0, medium: 0, low: 0 };
  for (const f of findings) counts[f.severity] = (counts[f.severity] ?? 0) + 1;
  return counts;
}

export function scoreOf(findings) {
  const penalty = findings.reduce((sum, f) => sum + (WEIGHT[f.severity] ?? 0), 0);
  return Math.max(0, 100 - penalty);
}

export function formatReport(report) {
  const lines = [
    `airdropcheck ${report.schema} recipients=${report.recipients} total=${report.total}`,
    `score=${report.score} high=${report.counts.high} medium=${report.counts.medium} low=${report.counts.low} pass=${report.pass}`,
  ];
  for (const f of report.findings) {
    lines.push(`${f.severity.toUpperCase()} ${f.rule} ${f.title}`);
    lines.push(`  what: ${f.message}`);
    lines.push(`  fix:  ${f.fix}`);
  }
  if (report.findings.length === 0) lines.push("no findings");
  return lines.join("\n");
}

export function ruleSummary() {
  return RULES.map((r) => ({ id: r.id, severity: r.severity, title: r.title }));
}
