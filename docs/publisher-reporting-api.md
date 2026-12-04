# Publisher reporting API

Nucleas owns provider connections and metric syncing. Publisher sites consume read-only reports from `GET /api/external/v1/analytics?days=7|28|90`. Authentication is `Authorization: Bearer <credential>` over HTTPS. No browser CORS access is enabled.

## Provision a company

1. Connect GA4 and Search Console to the company in Nucleas, pin the appropriate property/site, and sync history. The production website must be listed on the company profile.
2. As a company Manager or Administrator, open the company's analytics and choose **Website reporting API**. The direct path is `/os/reporting/<companyId>`.
3. Enter the website hostname and create a credential. Copy it immediately; Nucleas stores only its SHA-256 hash. Each credential expires in one year and can be revoked on this page.
4. In the publisher's server environment configure only `NUCLEAS_API_URL` (HTTPS origin shown on the reporting screen, without an API path) and `NUCLEAS_REPORTING_TOKEN`. The credential binds the company and website in Nucleas; the publisher must independently validate the returned website against its existing canonical hostname. Dwight uses its canonical `dwightsgutters.com` domain. Separate `NUCLEAS_COMPANY_ID` and `NUCLEAS_SITE` variables are no longer needed and can be removed. Never put the credential in a public environment variable or client-side request.
5. Deploy the publisher and verify its Owner analytics dashboard. Missing observations indicate a sync or property mapping issue, not zero activity. Rotate by issuing a replacement, updating the publisher, then revoking the old credential.

## Contract v1

The response contains `version: 1`, `companyId`, `site`, `days`, `period` (inclusive start/end and preceding equal period), `updatedAt` (latest stored observation timestamp), and `metrics`. The allowlisted metrics are `sessions`, `page_views`, `search_clicks`, and `search_impressions`. Each has `total`, `previous`, `series: [{date,value}]`, and `coverage` with observed-day counts. A missing current period has `total: null`. Comparisons require complete observations in both periods. Zero is emitted only when observed. Daily unique visitors are deliberately not summed into a period-unique count.

The reporting window ends three UTC days before today to allow provider processing. Dates remain source reporting dates; different providers may use different time zones. Reports use the existing per-site snapshots and never fall back to company-wide totals. Channels, page rankings and search queries are not available in the current snapshot store and are not fabricated. These reports measure website activity, not booked jobs or sales.

Credentials cannot select company or site through query parameters. Revoked/expired credentials return 401; archived companies or removed websites return 403. Only the fixed metric allowlist leaves the API. Financial records, customer data, provider tokens and raw capability receipts are excluded. Responses use `private, no-store`; a publisher may cache validated reports for up to 15 minutes, so already displayed data may persist briefly after revocation. Nucleas's existing global API rate limit applies.

Management endpoints are authenticated session routes at `/api/os/companies/<id>/reporting-access`: GET lists safe metadata, POST `{site}` returns the credential once, DELETE `{id}` revokes it. Mutation requests require a matching Origin header and company-manager authorization in the viewer's organization.
