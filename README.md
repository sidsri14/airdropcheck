# airdropcheck

Validate a token distribution list before it is signed.

A distribution is a list of addresses and amounts, and every mistake in it costs either
tokens or trust: a base58 character that cannot exist sends to nowhere, a duplicate pays
someone twice, an EVM address pasted into a Solana list fails outright, a blank amount
means the columns shifted, and a total that does not reconcile means the file is not the
file you think it is.

## Run

Node 20+, no dependencies:

```sh
node bin/airdropcheck.js check recipients.csv --total 1000000 --min 10
node bin/airdropcheck.js check recipients.csv --json --fail-on-high
node bin/airdropcheck.js rules
```

Input is `address,amount` per line, with an optional header row, `#` comments, and blank
lines ignored.

## Rules

| id | severity | fires when |
|---|---|---|
| A001 | high | the address contains a character outside base58 (`0`, `O`, `I`, `l`) |
| A002 | high | a base58 address is not 32–44 characters |
| A003 | high | the same address appears more than once |
| A004 | high | the address is an EVM `0x…` address or an all-`1` burn address |
| A005 | high | the amount is missing, zero, negative or not numeric |
| A006 | medium | the rows do not sum to `--total` |
| A007 | low | an amount is below `--min` |

A001 and A002 are deliberately split: the first judges characters, the second judges
length. My first version had one regex doing both, so a truncated address was reported
twice for one problem — the test written before the fix asserted exactly one finding, and
the rule now says so in a comment.

Scoring: 100 minus 10 per high, 5 per medium, 2 per low, floored at 0.

## Example

```sh
$ node bin/airdropcheck.js check examples/clean.csv --total 400 --min 1
airdropcheck airdropcheck/report/v1 recipients=3 total=400
score=100 high=0 medium=0 low=0 pass=true
no findings

$ node bin/airdropcheck.js check examples/messy.csv --total 1000 --min 1
score=45 high=5 medium=1 low=0 pass=false
HIGH   A001 line 5 — 7xKXtg2CW87d… contains "0"
HIGH   A002 line 6 — 6 characters
HIGH   A003 EPjFWdd5… ×2
HIGH   A004 1 EVM address(es) on line 4
HIGH   A005 line 7 — blank amount
MEDIUM A006 rows sum to 285, declared total is 1000 (difference 715.00)
```

## Tests

```sh
npm test
```

17 tests cover parsing (header, comments, blanks, line numbers, malformed rows), each
rule's firing and non-firing case, the A001/A002 split above, decimal amounts, option
validation, and a careless list that trips five rules at once.

## Limits

- Checks structure, not custody. An address that is syntactically perfect may be a
  program, an exchange deposit address, or someone else's wallet.
- Base58 and length only: no checksum exists for Solana public keys, so a single
  transposed character that stays inside the alphabet is undetectable here.
- No on-chain lookup: account existence, token ownership, or whether the mint matches
  are all out of scope.
- Amounts are compared as JSON numbers, so very large integers lose precision above
  2^53 — for raw lamports in the billions, reconcile with `--total` in the same unit.
- A clean report means the file is internally consistent, not that the distribution is
  correct.

## License

MIT
