# Subscription analytics API

Any business can show its subscriptions in **Company → Analytics → Revenue** by answering one read-only request. Nucleas needs no billing keys, and no customer data leaves the business.

Connect it in **Connections → Subscription analytics** with the base address and token. Nucleas reads yesterday once to confirm the business, products and currency before saving.

## Request

```
GET {base}/daily?from=2026-12-01&to=2026-12-31
Authorization: Bearer <read-only token>
```

Dates are inclusive UTC days, at most 90 per request. Serve it over HTTPS on a public address, without redirects, in under 25 seconds and 2 MB. Use a token made only for this. Answer `401` for a bad token and `5xx` when totals cannot be calculated completely. **Never return partial totals.**

## Response

```json
{
  "schema": "nucleas.subscriptions.v1",
  "source": { "id": "playbound", "name": "PlayBound", "environment": "live" },
  "currency": "USD",
  "generatedAt": "2027-01-01T06:00:00Z",
  "coverage": { "from": "2026-12-01", "to": "2026-12-31" },
  "products": [{ "id": "machine_license", "name": "Forge + Orbit", "capacityUnit": "machine" }],
  "plans": [{ "id": "machines_3_year", "product": "machine_license", "name": "3 machines, yearly", "interval": "year", "intervalCount": 1, "capacity": 3 }],
  "rows": [
    { "date": "2026-12-01", "product": null, "plan": null, "accounts": 1, "subscriptions": 1, "annualizedMinor": 7000, "collectedMinor": 7000, "newAccounts": 1 },
    { "date": "2026-12-01", "product": "machine_license", "plan": null, "accounts": 1, "subscriptions": 1, "annualizedMinor": 7000, "collectedMinor": 7000, "newAccounts": 1 },
    { "date": "2026-12-01", "product": "machine_license", "plan": "machines_3_year", "accounts": 1, "subscriptions": 1, "annualizedMinor": 7000, "collectedMinor": 7000 }
  ],
  "current": { "complimentary": [{ "product": "machine_license", "accounts": 2 }], "scheduledCancellations": 0, "scheduledCancellationAnnualizedMinor": 0 },
  "warnings": []
}
```

- **coverage** is the completed days you vouch for, or `null`. A covered day without rows is a real zero. Leave out days you cannot vouch for: Nucleas shows them as missing, not zero.
- **rows** come at three levels: the company (`product: null`), each product, and each plan. Every breakdown needs its total.
- **environment** must be `live`. Test data is refused.
- **warnings** are shown to people as they are. Use them for anything left out.

### Row fields

Numbers you leave out count as 0. Money is in cents, so only currencies with two decimals work, one per connection.

| Field | Meaning |
| --- | --- |
| `accounts` | Different paying customers at the end of the day. Count one person with two products once in the company row. |
| `subscriptions` | Paid subscriptions at the end of the day. |
| `annualizedMinor` | Their recurring value per **year**, after discounts, without tax. Monthly price × 12, yearly price × 1. Nucleas divides by 12 for MRR, so nothing is rounded early. |
| `capacity` | Slots, seats or machines sold. |
| `atRiskAccounts`, `atRiskAnnualizedMinor` | Past-due subscriptions. Leave these out of the fields above. |
| `collectedMinor`, `refundedMinor` | Payments and refunds on the day each happened, without tax, both positive. |
| `taxMinor` | Tax collected less tax refunded. |
| `disputedMinor` | Payments disputed that day and not won back. |
| `newAccounts`, `returnedAccounts`, `lostAccounts` | Customers whose first, renewed or last subscription started or ended. Leave out on plan rows. |
| `valueIncreases`, `valueDecreases`, `failedRenewals` | Subscriptions that moved to a higher or lower price, or missed a renewal. Leave out on plan rows. |

Do not count free trials, gifts, staff access, one-time purchases or unpaid checkouts.

Nucleas refuses a report whose money, subscriptions or recurring value do not add up to their totals, or whose customer counts cannot be right. The exact rules are in `src/lib/metrics/subscriptionContract.ts`.

## How Nucleas uses it

- The first sync reads 180 days. Hourly syncs read the last 3, plus any an outage missed. Once a day it reads the last 90 again and replaces them, so late corrections need nothing special from you.
- A failed read stores nothing and keeps the earlier figures with their dates.
- While connected, these figures take the place of the ones worked out from Stripe. If Stripe is connected too, subscription cash is **not** added to total revenue, because Stripe may already include it.
