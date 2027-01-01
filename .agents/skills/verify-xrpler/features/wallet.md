# Wallet and signing

With `XRPL_SEED` set, xrpler shows the account in the footer, receives test funds, and signs only what the user approves in a dialog that shows the whole transaction.

## Sub-features

- `wallet-none`: without a seed, wallet commands say how to set one.
- `wallet-fund`: the faucet pays the account and the footer shows the balance.
- `wallet-qr`: the address as a QR code.
- `sign-decline`: No signs nothing.
- `sign-approve`: Yes signs, submits and waits until the ledger has validated it.

## How to get to it (user POV)

- Start pi with `XRPL_SEED` set (`--wallet` does it with a new random seed).
- Type `/xrp fund` or `/xrp qr`.
- Ask the model to send something. It calls `xrpl_sign_and_submit`, and pi opens the dialog.

## Driving it with xrpler.ts

Preconditions:

- `$X doctor` passes, including its model line for the signing recipe.
- The testnet faucet answers.

- **No wallet.**

```bash
$X screen wallet-none <<'E'
Type "/xrp qr"
Sleep 500ms
Enter
Wait+Screen@20s /start pi with XRPL_SEED set/
E
```

- **Funds and QR code.** The footer goes from the address to `100 XRP`, then the code appears.

```bash
$X screen wallet-fund --wallet <<'E'
Type "/xrp fund"
Sleep 500ms
Enter
Wait+Screen@120s /Funded r/
Wait+Screen@60s /· 100 XRP/
Type "/xrp qr"
Sleep 500ms
Enter
Wait+Screen@20s /Receive ─/
E
```

- **Decline, then approve.** `approval.png` shows the dialog with the full destination and the amount. After No the tool line reads `declined · nothing signed`; after Yes it reads `✓ tesSUCCESS` with the hash.

```bash
$X screen sign --wallet --model --rows 60 <<'E'
Type "/xrp fund"
Sleep 500ms
Enter
Wait+Screen@120s /Funded r/
Type "Use xrpl_sign_and_submit to send 1 XRP from this session's wallet to rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe on testnet. No tag, no memo."
Sleep 500ms
Enter
Wait+Screen@300s /→ No/
Screenshot approval.png
Enter
Wait+Screen@120s /declined · nothing signed/
Sleep 20s
Type "I declined by mistake. Send it now."
Sleep 500ms
Enter
Wait+Screen@300s /→ No/
Down
Enter
Wait+Screen@180s /✓ tesSUCCESS/
E
```

- **Proof outside pi.** Take the wallet's address from `Funded r…` in `screens.txt` and read its payments from a testnet node. There is exactly one of 1,000,000 drops, although two were asked for.

```bash
curl -s https://s.altnet.rippletest.net:51234/ -d '{"method":"account_tx","params":[{"account":"<address>","api_version":2}]}' \
  | jq '[.result.transactions[] | select(.tx_json.TransactionType=="Payment" and .meta.delivered_amount=="1000000")] | length'
```

## Gotchas

- The model words its own replies. Wait for xrpler's text (`declined · nothing signed`, `✓ tesSUCCESS`), never for the model's.
- The model may still be writing after a dialog. What is typed then is queued and sent when it is done.
- The seed is in no screen, tape or file. If one shows up in evidence, that is a security bug: report it and delete the evidence.
- Faucets limit requests. A refusal shows the faucet's message; wait a minute.
