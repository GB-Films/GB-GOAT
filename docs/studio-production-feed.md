# GOAT Production Feed for GB Studio

## Contract

`studioProductionFeed` is an IAM-protected second-generation HTTP function in
`gb-goat/us-central1`. It reads the existing `(default)` database. It never
writes projects, commercial records, receipts, BANI records or Studio records.

Request: `GET /?pageSize=100&pageToken=...`. Page size defaults to 100 and accepts
1 through 100. Omit pageToken on the first page. No other query parameter is
accepted; callers cannot select a workspace, collection, field list or filter.

Response:

```json
{
  "schemaVersion": 1,
  "spaceId": "gb-films",
  "items": [
    {
      "sourceProjectId": "stable-goat-document-id",
      "sourceCode": "G XX 0001",
      "sourceOwnerUnit": "GB",
      "name": "Example production",
      "clientName": "Example client",
      "sourceStatus": "Presupuesto",
      "sourceVersion": {
        "project": { "seconds": 100, "nanoseconds": 25 },
        "commercial": { "seconds": 101, "nanoseconds": 50 }
      }
    }
  ],
  "nextPageToken": null
}
```

Only valid complete G codes qualify. A supplied owner unit must be GB; BANI,
malformed units and contradictions between legacy and commercial metadata are
excluded. Original Control Total codes, when supplied, must agree with the
current complete code. Missing unit metadata on an otherwise valid legacy G
record is represented as null, never fabricated. Name matching is not identity.

The reader orders by Firestore document ID and scans at most pageSize source
records, with one lookahead for pagination. Filtering can produce an empty items
array with a non-null nextPageToken. Continue until the token is null. Tokens are
opaque cursors, not credentials. Run full reconciliation passes: pages are not a
cross-request snapshot, and updates to earlier IDs can appear on the next pass.
Source versions include both document update timestamps; a commercial-only
client change must not be ignored. Renames and code corrections retain the same
sourceProjectId.

The feed preserves source status, including historical statuses. The Studio
consumer must review its initial historical/backfill policy; it must not infer
deletion from page absence, BANI's dashboard count or BANI's postproduction
phase. BANI exclusions and manual BANI projects are not imported by this feed.

Client identity comes from the field-masked projectCommercial record. Legacy
projects without that record may use the field-masked project client. A project
declaring commercialDataVersion 1 without its commercial record makes the page
fail with 503 and no partial items. No finance, amounts, invoices, team, email,
attachments or credentials are projected. Responses are no-store.

Errors: 400 invalid pagination, 403 browser Origin rejected, 405 non-GET method,
503 source unavailable. Errors and application logs contain no project details.
No CORS or Firebase browser authentication is provided. Public requests are
rejected by Google Cloud IAM before the handler.

## Identities and Access

- Source runtime: `studio-project-feed@gb-goat.iam.gserviceaccount.com`.
  Requires only `roles/datastore.viewer`, conditioned on
  `resource.name == 'projects/gb-goat/databases/(default)'`.
- Sole declared service invoker:
  `studio-project-sync@gb-studio-260bc.iam.gserviceaccount.com`.
  This is the dedicated Studio synchronization job, not the generic pres-web
  runtime. It requires no GOAT Firestore role.
- The consumer uses its attached service identity to obtain a short-lived Google
  ID token. Audience is the exact deployed Cloud Run service URI returned by
  function metadata. Send it as `Authorization: Bearer <ID_TOKEN>`.
  That URI is also the canonical request base URL; add only pagination parameters.

Keep the invoker declarative in the SDK manifest: deploying with invoker private
and then adding a caller manually can remove the caller on the next release.
Never grant allUsers/allAuthenticatedUsers, share database credentials or create
service-account keys. IAM Firestore permissions apply at database scope, not
field scope; the read-only source runtime and its explicit field projections
form the data boundary. The destination caller never receives database access.

Studio alone owns consumption, durable source-ID-to-Studio-UUID mapping and
writes in spaceId gb-films. It must use native Studio membership authorization,
preserve existing project content and never select another tenant from a request.
No BANI-side change or reuse of the shared BANI browser session is required.

## Delivery

Test `node --test functions/studioProductionFeed*.test.js` and the existing
function suite. The manifest test checks the sole invoker and source identity;
the worker bootstrap test ensures unrelated endpoints/secrets are not initialized.

Provision the source reader with its conditioned read-only role and have Studio
provision the dedicated invoker before deployment. Deploy only
`functions:studioProductionFeed` with an authorized GOAT deployment session,
from the reviewed integrated source. Do not deploy rules, Hosting, importCrmProject,
the BANI mirror or unrelated functions.

Verify the deployed identity, declarative invoker binding, anonymous denial,
authenticated multi-page read and the absence of financial fields. Do not log
response bodies. A failed IAM or authenticated-read check is a delivery blocker,
not permission to make the feed public.
