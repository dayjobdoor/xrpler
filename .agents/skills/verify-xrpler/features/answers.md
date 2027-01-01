# Answers

The user asks about XRP, the XRP Ledger or Xahau in their own words, and the model answers from xrpler's tools and skills with a source and a date, in the user's language.

## Sub-features

- `answer-tool`: a question about the ledger or a market calls the tool that has it.
- `answer-skill`: a question about facts, law or how-to reads the skill that has it.
- `answer-language`: a Japanese question gets a Japanese answer.

## How to get to it (user POV)

- Type a question into pi, with or without a wallet.
- `pi -p "<question>"` in a shell.

## Driving it with xrpler.ts

Preconditions:

- `$X doctor` passes, including its model line.

- **A tool.** The list has `xrpl_definitions` with `xahau:mainnet`, and the answer is no.

```bash
$X ask answer-tool "Is AMMCreate enabled on Xahau mainnet? One sentence."
```

- **A skill, in Japanese.** The list has a `read` under `skills/` (`xrpl-knowledge` or `xrpl-tax`); the answer is in Japanese and says the cost is the one the deceased had, not the price at death (国税庁 FAQ 1-5).

```bash
$X ask answer-skill "相続したXRPを売るときの取得価額は？短く"
```

- **After changing a tool, description or skill**: ask three questions a user would, none of which names the tool, and look at the tool list first.

## Gotchas

- Answers differ from run to run. Judge the tool calls and the facts, and ask three times before calling something fixed.
- Many calls to `bash` or `curl`, or more than some 15 in all, mean the model did not find the tool or page, even when the answer is right.
- An empty answer with `FAILED:` is the provider's error. Run it again before looking at xrpler.
- The first line of the evidence names the model. Another model can choose other tools.
