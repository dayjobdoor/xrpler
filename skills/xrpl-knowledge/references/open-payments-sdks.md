# Open Payments in Go, PHP and Java: one payment, with code that ran

Checked 2026-12-25. What the steps mean, the errors, monthly payments, and the same in TypeScript and Python: [open-payments.md](open-payments.md). **None of it has to do with XRP, and today one live provider exists.**

Each program makes one whole payment: it prints the address to send the payer to, waits for the address they come back to, checks its hash and pays. They ran as printed against a server of our own that checks signatures and hashes; a wrong key and a changed hash were refused in each. **Not run against a real provider or the test wallet.** Set `OP_WALLET`, `OP_RECEIVER` (both `https://…`), `OP_KEY_ID` and `OP_PRIVATE_KEY`.

| | Go | PHP | Java |
|---|---|---|---|
| Install | `go get github.com/interledger/open-payments-go@v0.5.0` | `composer require interledger/open-payments-php:1.2.0` | Maven `org.interledger:open-payments:1.3.1` |
| Released, follows spec | 2026-09-28, 1.4.0 | 2026-10-07, 1.3.2 | 2026-11-04, 1.4.0 |
| Needs | Go 1.22 (this program 1.24) | PHP 8.3, `sodium`, `bcmath` | Java 21 |
| `OP_PRIVATE_KEY` | PEM file's path, its text, or base64 of it | **base64 of the PEM text only** (`base64 < private.pem`) | the PEM text only; the program below reads it from the file that `OP_PRIVATE_KEY` names |
| Checks the returned hash? | No | No | **No, and `finalize` does not say so** |

## Traps

- **PHP 1.2.0 signs in a form a strict server refuses with 401** (`Signature` without the colons RFC 9421 asks for). Rafiki v2.4.2-beta accepts it. [Fixed](https://github.com/interledger/open-payments-php/pull/15) on the main branch on 2026-11-23, in no release yet.
- **PHP keeps the last access token and sends it with every later request, to any server**, grant requests included. Clear it first, as below.
- **Java rounds amounts to two decimals before it scales them** ([source](https://github.com/interledger/open-payments-java/blob/main/src/main/java/org/interledger/openpayments/model/common/Amount.java)): with scale 6, 0.000005 becomes 0 and 1.234567 becomes 1.23. Right only for currencies with scale 2.
- **Java's incoming payment expires after 10 minutes**, whatever the payer still has to do.
- Go: fields of a wallet address and the `Id`s are pointers. `Grant.Continue` refuses an address without `continue/` in it.

## Go

```go
package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"fmt"
	"net/url"
	"os"
	"strings"

	op "github.com/interledger/open-payments-go"
	as "github.com/interledger/open-payments-go/generated/authserver"
	rs "github.com/interledger/open-payments-go/generated/resourceserver"
)

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}

func token(ctx context.Context, c *op.AuthenticatedClient, authServer string, item as.AccessItem) string {
	var body as.GrantRequest
	must(0, body.FromGrantRequestWithAccessToken(as.GrantRequestWithAccessToken{AccessToken: as.AccessTokenRequest{Access: []as.AccessItem{item}}}))
	g := must(c.Grant.Request(ctx, op.GrantRequestParams{URL: authServer, RequestBody: body}))
	if !g.IsGrantedWithAccessToken() {
		panic("no token")
	}
	return g.AccessToken.Value
}

func main() {
	ctx := context.Background()
	// The https:// form: "$wallet.example/alice" is refused. The key may be a PEM path, PEM text or base64 of the PEM.
	c := must(op.NewAuthenticatedClient(os.Getenv("OP_WALLET"), os.Getenv("OP_PRIVATE_KEY"), os.Getenv("OP_KEY_ID")))
	from := must(c.WalletAddress.Get(ctx, op.WalletAddressGetParams{URL: os.Getenv("OP_WALLET")}))
	to := must(c.WalletAddress.Get(ctx, op.WalletAddressGetParams{URL: os.Getenv("OP_RECEIVER")}))

	// 1. At the receiver's provider: what is to be paid. "100" with scale 2 is 1.00.
	var inItem as.AccessItem
	must(0, inItem.FromAccessIncoming(as.AccessIncoming{Type: as.IncomingPayment, Actions: []as.AccessIncomingActions{as.AccessIncomingActionsCreate, as.AccessIncomingActionsRead}}))
	incoming := must(c.IncomingPayment.Create(ctx, op.IncomingPaymentCreateParams{
		BaseURL: *to.ResourceServer, AccessToken: token(ctx, c, *to.AuthServer, inItem),
		Payload: rs.CreateIncomingPaymentRequest{WalletAddressSchema: *to.Id, IncomingAmount: &rs.Amount{Value: "100", AssetCode: to.AssetCode, AssetScale: to.AssetScale}},
	}))

	// 2. At the payer's provider: what it will cost.
	var qItem as.AccessItem
	must(0, qItem.FromAccessQuote(as.AccessQuote{Type: as.Quote, Actions: []as.AccessQuoteActions{as.Create}}))
	quote := must(c.Quote.Create(ctx, op.QuoteCreateParams{
		BaseURL: *from.ResourceServer, AccessToken: token(ctx, c, *from.AuthServer, qItem),
		Payload: rs.CreateQuoteRequestByReceiver{WalletAddressSchema: *from.Id, Receiver: *incoming.Id, Method: "ilp"},
	}))

	// 3. The payer approves on their provider's page. Keep nonce and pending until they return.
	var limits as.LimitsOutgoing
	must(0, limits.FromLimitsOutgoingDebitAmount(as.LimitsOutgoingDebitAmount{DebitAmount: as.Amount(quote.DebitAmount)}))
	var outItem as.AccessItem
	must(0, outItem.FromAccessOutgoing(as.AccessOutgoing{
		Type: as.OutgoingPayment, Identifier: *from.Id, Limits: &limits,
		Actions: []as.AccessOutgoingActions{as.AccessOutgoingActionsCreate, as.AccessOutgoingActionsRead},
	}))
	nonce := rand.Text()
	interact := &as.InteractRequest{Start: []as.InteractRequestStart{as.InteractRequestStartRedirect}}
	interact.Finish = &struct {
		Method as.InteractRequestFinishMethod `json:"method"`
		Nonce  string                         `json:"nonce"`
		Uri    string                         `json:"uri"`
	}{as.InteractRequestFinishMethodRedirect, nonce, "https://shop.example/done"}
	var body as.GrantRequest
	must(0, body.FromGrantRequestWithAccessToken(as.GrantRequestWithAccessToken{AccessToken: as.AccessTokenRequest{Access: []as.AccessItem{outItem}}, Interact: interact}))
	pending := must(c.Grant.Request(ctx, op.GrantRequestParams{URL: *from.AuthServer, RequestBody: body}))
	if !pending.IsInteractive() {
		panic("approval expected")
	}
	fmt.Println("send the payer to", pending.Interact.Redirect)

	// 4. They come back to /done?hash=...&interact_ref=... In a shop this is that page's request; here, paste its URL.
	var line string
	must(fmt.Scanln(&line))
	back := must(url.Parse(line))
	hash, interactRef := back.Query().Get("hash"), back.Query().Get("interact_ref")
	want := sha256.Sum256([]byte(strings.Join([]string{nonce, pending.Interact.Finish, interactRef, *from.AuthServer}, "\n")))
	// Rafiki sends padded base64, RFC 9635 base64url: accept both, compare bytes.
	got, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(strings.NewReplacer("+", "-", "/", "_").Replace(hash), "="))
	if err != nil || subtle.ConstantTimeCompare(want[:], got) != 1 {
		panic("wrong hash")
	}
	grant := must(c.Grant.Continue(ctx, op.GrantContinueParams{URL: pending.Continue.Uri, AccessToken: pending.Continue.AccessToken.Value, InteractRef: interactRef}))
	if !grant.IsGrantedWithAccessToken() {
		panic("not approved")
	}
	// A fixed debit, not quoteId: the quote may have expired while the payer was away.
	var p rs.CreateOutgoingPaymentRequest
	must(0, p.FromCreateOutgoingPaymentRequestFromIncomingPayment(rs.CreateOutgoingPaymentRequestFromIncomingPayment{
		WalletAddressSchema: *from.Id, IncomingPayment: *incoming.Id, DebitAmount: quote.DebitAmount,
	}))
	out := must(c.OutgoingPayment.Create(ctx, op.OutgoingPaymentCreateParams{BaseURL: *from.ResourceServer, AccessToken: grant.AccessToken.Value, Payload: p}))
	fmt.Println("outgoing payment", *out.Id, "debit", out.DebitAmount.Value, out.DebitAmount.AssetCode)
}
```

## PHP

```php
<?php
require __DIR__.'/vendor/autoload.php';

use OpenPayments\AuthClient;
use OpenPayments\Config\Config;

// OP_PRIVATE_KEY: base64 of the PEM file's text (base64 < private.pem). Not the PEM text, not a path.
$client = new AuthClient(new Config(getenv('OP_WALLET'), getenv('OP_PRIVATE_KEY'), getenv('OP_KEY_ID')));
$from = $client->walletAddress()->get(['url' => getenv('OP_WALLET')]);
$to = $client->walletAddress()->get(['url' => getenv('OP_RECEIVER')]);

// The SDK keeps the last access token on the client and sends it with every later request,
// to any server: clear it before each grant request.
function token(AuthClient $client, string $authServer, array $access): string
{
    $client->setAccessToken('');
    $grant = $client->grant()->request(['url' => $authServer], ['access_token' => ['access' => [$access]]]);
    if (! $grant instanceof \OpenPayments\Models\Grant || $grant->access_token === null) {
        throw new RuntimeException('no token');
    }

    return $grant->access_token->value;
}

// 1. At the receiver's provider: what is to be paid. "100" with scale 2 is 1.00.
$incoming = $client->incomingPayment()->create(
    ['url' => $to->resourceServer, 'access_token' => token($client, $to->authServer, ['type' => 'incoming-payment', 'actions' => ['create', 'read']])],
    ['walletAddress' => $to->id, 'incomingAmount' => ['value' => '100', 'assetCode' => $to->assetCode, 'assetScale' => $to->assetScale]],
);

// 2. At the payer's provider: what it will cost.
$quote = $client->quote()->create(
    ['url' => $from->resourceServer, 'access_token' => token($client, $from->authServer, ['type' => 'quote', 'actions' => ['create']])],
    ['walletAddress' => $from->id, 'receiver' => $incoming->id, 'method' => 'ilp'],
);
$debit = ['value' => $quote->debitAmount->value, 'assetCode' => $quote->debitAmount->assetCode, 'assetScale' => $quote->debitAmount->assetScale];

// 3. The payer approves on their provider's page. Keep nonce and pending until they return.
$nonce = bin2hex(random_bytes(16));
$client->setAccessToken('');
$pending = $client->grant()->request(['url' => $from->authServer], [
    'access_token' => ['access' => [['type' => 'outgoing-payment', 'actions' => ['create', 'read'], 'identifier' => $from->id, 'limits' => ['debitAmount' => $debit]]]],
    'interact' => ['start' => ['redirect'], 'finish' => ['method' => 'redirect', 'uri' => 'https://shop.example/done', 'nonce' => $nonce]],
]);
if (! $pending instanceof \OpenPayments\Models\PendingGrant) {
    throw new RuntimeException('approval expected');
}
echo 'send the payer to ', $pending->interact->redirect, "\n";

// 4. They come back to /done?hash=...&interact_ref=... In a shop this is that page's request; here, paste its URL.
parse_str(parse_url(trim(fgets(STDIN)), PHP_URL_QUERY), $back);
$want = hash('sha256', implode("\n", [$nonce, $pending->interact->finish, $back['interact_ref'], $from->authServer]), true);
// Rafiki sends padded base64, RFC 9635 base64url: accept both, compare bytes.
$got = base64_decode(strtr($back['hash'], '-_', '+/'), true);
if ($got === false || ! hash_equals($want, $got)) {
    throw new RuntimeException('wrong hash');
}
$grant = $client->grant()->continue(
    ['url' => $pending->continue->uri, 'access_token' => $pending->continue->access_token->value],
    ['interact_ref' => $back['interact_ref']],
);
if ($grant->access_token === null) {
    throw new RuntimeException('not approved');
}
// A fixed debit, not quoteId: the quote may have expired while the payer was away.
$out = $client->outgoingPayment()->create(
    ['url' => $from->resourceServer, 'access_token' => $grant->access_token->value],
    ['walletAddress' => $from->id, 'incomingPayment' => $incoming->id, 'debitAmount' => $debit],
);
echo 'outgoing payment ', $out->id, ' debit ', $out->debitAmount->value, ' ', $out->debitAmount->assetCode, "\n";
```

## Java

```java
import java.math.BigDecimal;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.HashMap;
import java.util.Optional;
import java.util.Scanner;
import java.util.UUID;

import org.interledger.openpayments.httpclient.OpenPaymentsHttpClient;
import org.interledger.openpayments.model.grant.AccessAction;
import org.interledger.openpayments.model.grant.Limits;

public class Pay {
    public static void main(String[] args) throws Exception {
        // The SDK takes the PEM text, so the file OP_PRIVATE_KEY names is read here. The https:// form of the wallet address.
        var client = OpenPaymentsHttpClient.defaultClient(System.getenv("OP_WALLET"),
                Files.readString(Path.of(System.getenv("OP_PRIVATE_KEY"))), System.getenv("OP_KEY_ID"));
        var from = client.walletAddress().get(System.getenv("OP_WALLET"));
        var to = client.walletAddress().get(System.getenv("OP_RECEIVER"));

        // 1. At the receiver's provider: what is to be paid. A decimal: 1.00 (the SDK rounds it to 2 places).
        var inGrant = client.auth().grant().incomingPayment(to, AccessAction.create, AccessAction.read);
        var incoming = client.payment().createIncoming(to, inGrant, new BigDecimal("1.00"));

        // 2. At the payer's provider: what it will cost.
        var quoteGrant = client.auth().grant().quote(from, AccessAction.create);
        var quote = client.quote().create(quoteGrant.getAccess().getToken(), from, incoming, Optional.empty(), Optional.empty());

        // 3. The payer approves on their provider's page. Keep nonce and pending until they return.
        var nonce = UUID.randomUUID().toString();
        var pending = client.auth().grant().continuation(from, Limits.debit(quote.getDebitAmount()), URI.create("https://shop.example/done"), nonce);
        System.out.println("send the payer to " + pending.getInteract().getRedirect());

        // 4. They come back to /done?hash=...&interact_ref=... In a shop this is that page's request; here, paste its URL.
        var back = new HashMap<String, String>();
        for (var kv : URI.create(new Scanner(System.in).nextLine()).getRawQuery().split("&")) {
            var p = kv.split("=", 2);
            back.put(p[0], URLDecoder.decode(p[1], StandardCharsets.UTF_8));
        }
        String hash = back.get("hash"), interactRef = back.get("interact_ref");
        // The SDK does not check the hash: do it here.
        var want = MessageDigest.getInstance("SHA-256").digest(String.join("\n", nonce, pending.getInteract().getToken(), interactRef, from.getAuthServer()).getBytes(StandardCharsets.UTF_8));
        // Rafiki sends padded base64, RFC 9635 base64url: accept both, compare bytes.
        var got = Base64.getUrlDecoder().decode(hash.replace('+', '-').replace('/', '_').replace("=", ""));
        if (!MessageDigest.isEqual(want, got)) throw new IllegalStateException("wrong hash");
        var grant = client.auth().grant().finalize(pending, interactRef);
        if (grant.getAccess() == null) throw new IllegalStateException("not approved");
        // A fixed debit, not the quote: it may have expired while the payer was away.
        var out = client.payment().createOutgoing(grant, from, incoming, quote.getDebitAmount());
        System.out.println("outgoing payment " + out.getId() + " debit " + out.getDebitAmount().getValue() + " " + out.getDebitAmount().getAssetCode());
    }
}
```
