# Cellar HTTP API

This document describes the HTTP API under `/api`, for people who write scripts against their own
Cellar. The pages of the app load their data on the server, then their forms and dialogs read and
change data through this API; the wine and bottle forms post to the form actions of `/wines`
instead, which are not part of this API. Some routes serve no page: they are here for scripts.

[openapi.json](openapi.json) describes the same routes in OpenAPI 3.1, for tools that generate a
client, test an API or show it: each route and method, its session rule, its parameters and the
schema of its request body, made from the schemas that the server checks the body with, and the
error format. The fields of the answers are only described here. A test,
`src/lib/server/openapi.test.ts`, fails when the file no longer matches the code. Cellar also serves
it, for the version that runs: see [`GET /api/openapi.json`](#get-apiopenapijson).

A change that requires your scripts to change is described in the release notes of its version; some
are also shown as an upgrade action in the Admin page.

The examples use `CELLAR=http://192.168.1.20:3005`: replace it with the URL you open Cellar at,
which is also the value of `ORIGIN` (see
[Application URL](../README-Docker.md#application-url-origin)).

## Conventions

- Request bodies are JSON, sent with `Content-Type: application/json`, except the uploads, which are
  `multipart/form-data` forms, or a raw zip for a restore or an import. Answers are JSON, except the
  downloads (CSV, PDF, ZIP).
- Ids are strings. Send them as the API returned them.
- In answers, dates and timestamps are ISO 8601 strings in UTC (`2026-10-17T15:06:10.000Z`). In
  request bodies, a date field takes a date string (`2026-10-17` or a full ISO timestamp) or a
  number of milliseconds since 1970; an empty string or `null` clears it.
- In request bodies, names and optional texts are trimmed, and an optional text or id that is empty
  is stored as `null`.
- The length of a name, a producer, a description, a note, a grape variety or a case suffix is
  counted in UTF-16 units, like JavaScript's `.length`, once trimmed: an emoji counts two (or more,
  for a flag or a family). The forms and the imports count the same way, so 250 emoji fill the 500
  characters of a name. Versions before 1.1.0 counted an emoji as one character in a name, a
  producer, a label preset description, a grape variety or a case suffix: a text they stored can be
  too long now, and a `PUT` that keeps it answers `422 invalid_body` until it is shortened.
- A `GET` route also answers `HEAD`.
- Every answer of the app, static files and error pages included, carries
  `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`: no web page can show
  Cellar in a frame.
- The JSON examples may leave fields out: the text of each section lists them.

## Authentication

Reading is public: every `GET` outside `/api/admin` works without logging in. Every other method,
and every route under `/api/admin`, `GET` included, needs a session. A request that needs one and
has none gets `401 unauthenticated`. The [route index](#route-index) gives the rule for each route.

A script gets a session the way the login dialog does: it posts the access code to
`POST /api/access-code`, and keeps the `cellar_session` cookie of the answer.

```bash
# Log in: the answer is {"valid":true}, and the cookie goes into cookies.txt.
curl -fsS -c cookies.txt -H 'Content-Type: application/json' \
  -d '{"code":"your access code"}' "$CELLAR/api/access-code"

# Use the session.
curl -fsS -b cookies.txt -H 'Content-Type: application/json' \
  -X PATCH -d '{"notes":"Open with the cheese"}' "$CELLAR/api/bottles/<bottle id>"

# Log out.
curl -fsS -b cookies.txt -H "Origin: $CELLAR" -X DELETE "$CELLAR/api/session"
```

- A wrong code answers `200` with `{"valid":false}` and no cookie. Wrong codes are limited per
  client address: past the limit, the answer is `429 too_many_attempts`, with a `Retry-After` header
  (see [Access code](../README-Docker.md#access-code)).
- A session lasts the session timeout set in Admin › Settings (24 hours by default, 1 to 168),
  counted from the login: a new timeout applies from the next login. The cookie is `HttpOnly` and
  `SameSite=Lax`, and `Secure` when Cellar is reached over HTTPS.
- Changing the access code ends every other session, and so does restoring a backup.
- The cron job of the automatic backups does not log in: it sends the token generated in Admin ›
  Backups as `Authorization: Bearer <token>`. That token opens
  [`POST /api/admin/auto-backup`](#post-apiadminauto-backup) only.
- An AI assistant does not log in either: it reaches the MCP server at `/mcp`, outside this API,
  with a token of its own (see [MCP access](#mcp-access)). Such a token opens `/mcp` only, and a
  session does not open `/mcp`.

## Origin check

Cellar refuses write requests (`POST`, `PUT`, `PATCH`, `DELETE`) that another web site could have
sent, with two checks:

- A write whose `Origin` header differs from Cellar's URL (`ORIGIN`, or the URL that the proxy
  headers give when `ORIGIN` is not set) gets `403 cross_site_request`. A request without an
  `Origin` header passes this check.
- A write without a `Content-Type` header, or with a form one (`multipart/form-data`,
  `application/x-www-form-urlencoded` or `text/plain`), must carry an `Origin` header equal to
  Cellar's URL. Otherwise SvelteKit answers `403` with the text
  `Cross-site <METHOD> form submissions are forbidden` (as `{"message": …}` when the request sends
  `Accept: application/json`), not the error format below.

So a request sent with `Content-Type: application/json` needs no `Origin` header, even without a
body, but a form upload (`multipart/form-data`) does, and so does a `DELETE` sent without a
`Content-Type`. The simplest rule for a script: send `Origin: $CELLAR` with every write.

## Errors

Every error that a route answers has this body:

```json
{
  "error": {
    "code": "case_full",
    "message": "Case A1 would hold 13 bottles in the cellar, for a capacity of 12",
    "details": { "caseId": "5da8a7f8-…", "caseName": "A1", "capacity": 12, "bottles": 13 }
  }
}
```

- `code` is stable and meant for scripts. Each route below lists the codes it may answer besides the
  common ones.
- `message` is in English, for logs and people; it may change.
- `details` is there only for some codes, which describe it.

The common errors, which any route may answer:

| Status | Code                 | When                                                                                                                                                                |
| ------ | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `malformed_body`     | The body is not valid JSON, not a valid form for an upload, or could not be read to its end; or its `Content-Type` is not one the route takes.                      |
| 401    | `unauthenticated`    | The route needs a session and the request has none, or it has expired.                                                                                              |
| 403    | `cross_site_request` | The `Origin` header is not Cellar's URL (see [Origin check](#origin-check)).                                                                                        |
| 404    | `not_found`          | The id in the path, or an id the body names, does not exist; or the path matches no route.                                                                          |
| 405    | `method_not_allowed` | The route does not have this method; the `Allow` header lists those it has.                                                                                         |
| 409    | `missing_reference`  | A write refers to a missing row. For a wine, bottle or wish, `details` lists each unknown id of the first rejected row as `{ "field", "id" }`.                      |
| 409    | `in_use`             | A delete is refused because other rows still use the row.                                                                                                           |
| 413    | `body_too_large`     | The body is over the limit of the route (see [Size limits](#size-limits)).                                                                                          |
| 422    | `invalid_body`       | The body breaks a rule. `details` lists each problem as `{ "path", "message" }`, where `path` is the field as a dotted path (`cases.2`), empty for the body itself. |
| 500    | `internal_error`     | An unexpected error; the server log has the details.                                                                                                                |
| 503    | `writes_held`        | A restore, a JSON import or a wipe is running. Writes are refused until it ends: retry after the `Retry-After` header (10 seconds). Reads still work.               |

A path under `/api` that matches no route answers `404 not_found`, and a method that a route does
not have answers `405 method_not_allowed`, with an `Allow` header that lists the methods it has. A
write is checked for a session first, so without one both answer `401`.

Only the `403` of SvelteKit's origin check, described above, does not use this format: it comes from
the server before Cellar's code runs.

## Size limits

| What                                                                                                                                       | Limit                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A JSON body                                                                                                                                | 1 MB                                                                                                                                                                                                                                                 |
| A wine image, `POST /api/upload/image`                                                                                                     | 20 MB for the image file; the form around it gets 64 KB more                                                                                                                                                                                         |
| A CSV import, `POST /api/admin/import-csv` (all files of the request)                                                                      | 50 MB                                                                                                                                                                                                                                                |
| A ZIP or a batch of images: `POST /api/admin/restore`, `/api/admin/import-json`, `/api/admin/import-images-zip`, `/api/admin/upload-image` | 500 MB per request; a ZIP may hold 2 GB once uncompressed; 20 MB per image for `upload-image`. A backup that restore or import-json read by its file name is not uploaded, and has only the limits of a ZIP (2 GB once uncompressed, 10,000 entries) |
| Any request (`BODY_SIZE_LIMIT`, set by the Docker image)                                                                                   | 512 MB                                                                                                                                                                                                                                               |

A body over a limit gets `413 body_too_large`, before the server reads it when the request sends a
`Content-Length` header; `upload-image` reports an image over 20 MB in its `failed` list instead.
The limit of a multipart form is that of its files and fields: the request may hold 64 KB more, for
the boundaries and headers of its parts.
Some routes also limit how many rows one request handles: their sections say so.

## Removed routes

- `PUT /api/bottles/{id}` answers `405`: it replaced every field of the bottle, so a field left
  out of the body was cleared. Use [`PATCH /api/bottles/{id}`](#patch-apibottlesid), which changes
  only the fields it is given.
- `POST /api/wines` and `GET` or `PUT /api/wines/{id}` (use `/api/definitions`),
  `GET /api/admin/auto-backup` (use `GET /api/admin/backup-settings`),
  `POST /api/admin/restore-label-presets`, `seed-manufacturer-presets` and `cleanup-csv`, and the
  reference tables under `/api/admin/<table>` (use [`/api/{table}`](#reference-tables)) are gone.

## Deprecated routes

They still work as before, and will be removed in Cellar 2.0. `docs/openapi.json` marks them
`deprecated`.

- `POST`, `PUT` and `DELETE /api/admin/mcp-token`, which manage a single MCP token: use
  [`/api/admin/mcp-tokens`](#get-apiadminmcp-tokens), which manages them all (since 1.15.0).

## Route index

Every route and method of the API. A test, `src/routes/api/api-doc.test.ts`, checks this table
against the routes of the code and the session rule of the server. "Session" says whether the
request needs one.

| Method | Path                                     | Session                  |
| ------ | ---------------------------------------- | ------------------------ |
| GET    | `/api/access-code`                       | no                       |
| POST   | `/api/access-code`                       | no                       |
| PUT    | `/api/access-code`                       | yes                      |
| POST   | `/api/admin/auto-backup`                 | yes, or the backup token |
| GET    | `/api/admin/backup-settings`             | yes                      |
| PUT    | `/api/admin/backup-settings`             | yes                      |
| POST   | `/api/admin/backup-token`                | yes                      |
| GET    | `/api/admin/barcode-settings`            | yes                      |
| PUT    | `/api/admin/barcode-settings`            | yes                      |
| POST   | `/api/admin/clean-images`                | yes                      |
| POST   | `/api/admin/create-backup`               | yes                      |
| POST   | `/api/admin/create-export`               | yes                      |
| DELETE | `/api/admin/delete-backup`               | yes                      |
| GET    | `/api/admin/download-backup`             | yes                      |
| POST   | `/api/admin/download-images`             | yes                      |
| POST   | `/api/admin/export-csv`                  | yes                      |
| DELETE | `/api/admin/images`                      | yes                      |
| GET    | `/api/admin/images`                      | yes                      |
| PUT    | `/api/admin/images`                      | yes                      |
| POST   | `/api/admin/import-csv`                  | yes                      |
| POST   | `/api/admin/import-images-zip`           | yes                      |
| POST   | `/api/admin/import-json`                 | yes                      |
| GET    | `/api/admin/label-presets`               | yes                      |
| POST   | `/api/admin/label-presets`               | yes                      |
| DELETE | `/api/admin/label-presets/{id}`          | yes                      |
| GET    | `/api/admin/label-presets/{id}`          | yes                      |
| PUT    | `/api/admin/label-presets/{id}`          | yes                      |
| GET    | `/api/admin/list-backups`                | yes                      |
| POST   | `/api/admin/merge-producers`             | yes                      |
| DELETE | `/api/admin/mcp-token`                   | yes                      |
| POST   | `/api/admin/mcp-token`                   | yes                      |
| PUT    | `/api/admin/mcp-token`                   | yes                      |
| GET    | `/api/admin/mcp-tokens`                  | yes                      |
| POST   | `/api/admin/mcp-tokens`                  | yes                      |
| DELETE | `/api/admin/mcp-tokens/{id}`             | yes                      |
| PATCH  | `/api/admin/mcp-tokens/{id}`             | yes                      |
| GET    | `/api/admin/next-barcode`                | yes                      |
| POST   | `/api/admin/restore`                     | yes                      |
| PUT    | `/api/admin/upgrade-actions`             | yes                      |
| POST   | `/api/admin/upload-image`                | yes                      |
| GET    | `/api/admin/wine-bottles`                | yes                      |
| DELETE | `/api/admin/wine-bottles/{id}`           | yes                      |
| GET    | `/api/admin/wine-definitions`            | yes                      |
| DELETE | `/api/admin/wine-definitions/{id}`       | yes                      |
| POST   | `/api/admin/wipe-database`               | yes                      |
| GET    | `/api/appellations`                      | no                       |
| POST   | `/api/appellations`                      | yes                      |
| DELETE | `/api/appellations/{id}`                 | yes                      |
| PUT    | `/api/appellations/{id}`                 | yes                      |
| POST   | `/api/barcode/csv`                       | yes                      |
| GET    | `/api/barcode/export-all`                | no                       |
| GET    | `/api/barcode/export-manual`             | no                       |
| POST   | `/api/barcode/pdf-labels`                | yes                      |
| GET    | `/api/barcode/stats`                     | no                       |
| GET    | `/api/barcode/stats-manual`              | no                       |
| GET    | `/api/bottles`                           | no                       |
| PATCH  | `/api/bottles`                           | yes                      |
| POST   | `/api/bottles`                           | yes                      |
| DELETE | `/api/bottles/{id}`                      | yes                      |
| PATCH  | `/api/bottles/{id}`                      | yes                      |
| GET    | `/api/bottles/non-consumed`              | no                       |
| GET    | `/api/bottles/to-drink`                  | no                       |
| GET    | `/api/countries`                         | no                       |
| POST   | `/api/countries`                         | yes                      |
| DELETE | `/api/countries/{id}`                    | yes                      |
| PUT    | `/api/countries/{id}`                    | yes                      |
| GET    | `/api/definition-names`                  | no                       |
| GET    | `/api/definitions`                       | no                       |
| POST   | `/api/definitions`                       | yes                      |
| DELETE | `/api/definitions/{id}`                  | yes                      |
| GET    | `/api/definitions/{id}`                  | no                       |
| PUT    | `/api/definitions/{id}`                  | yes                      |
| PUT    | `/api/definitions/{id}/main-photo`       | yes                      |
| GET    | `/api/definitions/{id}/photos`           | no                       |
| POST   | `/api/definitions/{id}/photos`           | yes                      |
| DELETE | `/api/definitions/{id}/photos/{imageId}` | yes                      |
| GET    | `/api/images`                            | no                       |
| GET    | `/api/openapi.json`                      | no                       |
| GET    | `/api/origins`                           | no                       |
| POST   | `/api/origins`                           | yes                      |
| DELETE | `/api/origins/{id}`                      | yes                      |
| PUT    | `/api/origins/{id}`                      | yes                      |
| GET    | `/api/producers`                         | no                       |
| POST   | `/api/producers`                         | yes                      |
| DELETE | `/api/producers/{id}`                    | yes                      |
| GET    | `/api/producers/{id}`                    | no                       |
| PUT    | `/api/producers/{id}`                    | yes                      |
| GET    | `/api/regions`                           | no                       |
| POST   | `/api/regions`                           | yes                      |
| DELETE | `/api/regions/{id}`                      | yes                      |
| PUT    | `/api/regions/{id}`                      | yes                      |
| DELETE | `/api/session`                           | yes                      |
| GET    | `/api/session`                           | no                       |
| GET    | `/api/settings`                          | no                       |
| PUT    | `/api/settings`                          | yes                      |
| GET    | `/api/statistics`                        | no                       |
| GET    | `/api/storage-cases`                     | no                       |
| DELETE | `/api/storage-cases/{id}`                | yes                      |
| GET    | `/api/storage-cases/{id}/bottles`        | no                       |
| GET    | `/api/storage-cases/{id}/capacity`       | no                       |
| GET    | `/api/storage-cases/{id}/inventory`      | no                       |
| GET    | `/api/storage-containers`                | no                       |
| POST   | `/api/storage-containers`                | yes                      |
| DELETE | `/api/storage-containers/{id}`           | yes                      |
| PUT    | `/api/storage-containers/{id}`           | yes                      |
| GET    | `/api/storage-occupancy`                 | no                       |
| POST   | `/api/upload/image`                      | yes                      |
| GET    | `/api/wine-classifications`              | no                       |
| POST   | `/api/wine-classifications`              | yes                      |
| DELETE | `/api/wine-classifications/{id}`         | yes                      |
| PUT    | `/api/wine-classifications/{id}`         | yes                      |
| GET    | `/api/wine-colors`                       | no                       |
| POST   | `/api/wine-colors`                       | yes                      |
| DELETE | `/api/wine-colors/{id}`                  | yes                      |
| PUT    | `/api/wine-colors/{id}`                  | yes                      |
| GET    | `/api/wine-formats`                      | no                       |
| POST   | `/api/wine-formats`                      | yes                      |
| DELETE | `/api/wine-formats/{id}`                 | yes                      |
| PUT    | `/api/wine-formats/{id}`                 | yes                      |
| GET    | `/api/wine-shortage`                     | no                       |
| GET    | `/api/wine-types`                        | no                       |
| POST   | `/api/wine-types`                        | yes                      |
| DELETE | `/api/wine-types/{id}`                   | yes                      |
| PUT    | `/api/wine-types/{id}`                   | yes                      |
| GET    | `/api/wines`                             | no                       |
| GET    | `/api/wines/{id}/locations`              | no                       |
| GET    | `/api/wishes`                            | no                       |
| POST   | `/api/wishes`                            | yes                      |
| DELETE | `/api/wishes/{id}`                       | yes                      |
| PATCH  | `/api/wishes/{id}`                       | yes                      |
| PUT    | `/api/wishes/{id}`                       | yes                      |

## Session and access code

The access code protects every write. Until one is set, the first person who chooses it must also
give the setup token, which only the server logs show. Attempts at a secret (a login code, a setup
token, the current code of a code change) are limited per client address, IPv6 addresses by their
`/64`: at most 5 in any 60 seconds, and about 4 an hour after a long run of mistakes. Past the
limit, the request gets `429 too_many_attempts`, with a `Retry-After` header and `details`
`{ "retryAfter": <seconds> }`, even when the secret is right. A right code clears the client's
earlier mistakes. The counts live in memory, and a restart resets them.

### `GET /api/access-code`

Tells whether an access code is set, so that a client knows whether to log in or to choose the first
code.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with `{ "exists": true }` or `{ "exists": false }`. While no code is set, the
  server also writes the setup token to its logs (at most once a minute).
- **Errors:** none besides the common ones.

### `POST /api/access-code`

Logs in with the access code, or, on a fresh install, chooses the first access code and logs in.

- **Session:** not needed.
- **Body:** a JSON object, in one of two forms. A body with a `newCode` key is read as the second
  form.
  - Login: `code`: string, required, 1-256 characters.
  - First code: `newCode`: string, required, 4-256 characters; `setupToken`: string, required, 1-64
    characters, as the server logs print it (`7KQ4-MZ2X-H9TD`). The token is compared without case,
    spaces or dashes.
- **Response:** `200` with `{ "valid": true }` and a `Set-Cookie` header for the `cellar_session`
  cookie (`HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` when Cellar is reached over HTTPS, expiring
  after the session timeout of [`GET /api/settings`](#get-apisettings)). A wrong login code answers
  `200` with `{ "valid": false }` and no cookie; so does any login while no code is set. Choosing
  the first code also ends every other session.
- **Errors:**
  - `403 wrong_setup_token` when the setup token is wrong (first code only).
  - `409 access_code_already_set` when a first code is sent but a code is already set. This is
    checked before the attempt limit, and the attempt is not counted.
  - `429 too_many_attempts` when the client is past the attempt limit (see above), with
    `Retry-After`.
  - `422 invalid_body` also when the body is not a JSON object.

```json
{ "code": "your access code" }
```

```json
{ "newCode": "your new code", "setupToken": "7KQ4-MZ2X-H9TD" }
```

### `PUT /api/access-code`

Changes the access code. Every other session ends; the caller's session stays open.

- **Session:** required.
- **Body:** JSON:
  - `currentCode`: string, required, 1-256 characters.
  - `newCode`: string, required, 4-256 characters.
- **Response:** `204`, without a body. It is the one settings `PUT` that does not return what it
  saved: the stored value is a secret, which the API never gives back.
- **Errors:**
  - `403 wrong_access_code` when `currentCode` is wrong (403, not 401: the session is still valid).
  - `429 too_many_attempts` when the client is past the attempt limit, with `Retry-After`. Each try
    of `currentCode` counts as an attempt, as a login does.

```json
{ "currentCode": "old code", "newCode": "new code" }
```

### `GET /api/session`

Tells whether the request carries a valid session.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with `{ "authenticated": true }` or `{ "authenticated": false }`. An expired
  session counts as none.
- **Errors:** none besides the common ones.

### `DELETE /api/session`

Logs out: ends the session on the server and clears the cookie.

- **Session:** required.
- **Body:** none. As for any write without a body, send the `Origin` header.
- **Response:** `204` with no body, and a `Set-Cookie` header that clears `cellar_session`.
- **Errors:** none besides the common ones.

## Settings

### `GET /api/settings`

Reads the application settings.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with `{ "sessionTimeoutHours": 24 }`: how long a session lasts, in hours, from
  its login. It reads `24` when the setting was never saved, or holds an invalid value.
- **Errors:** none besides the common ones.

### `PUT /api/settings`

Saves the application settings.

- **Session:** required.
- **Body:** JSON:
  - `sessionTimeoutHours`: integer 1-168, required. It applies from the next login: open sessions
    keep their expiry.
- **Response:** `200` with the settings as saved, as
  [`GET /api/settings`](#get-apisettings) gives them.
- **Errors:** none besides the common ones.

```json
{ "sessionTimeoutHours": 72 }
```

## Wines

A wine (a "definition" in the API) is a wine as a label names it: its name, producer, appellation,
type and color. The bottles of the cellar each belong to one wine.

#### Wine fields

The body of `POST /api/definitions` and `PUT /api/definitions/{id}`. Fields the API does not know,
such as `id` or `createdAt`, are ignored.

- `name`: string, required, 1-500 characters.
- `producerId`: id of a [producer](#producers), optional.
- `producer`: string, optional, at most 500 characters: the producer by its name, as before 1.8.0,
  when producers were a text on each wine. It is the producer whose name is the same but for case,
  accents, blanks and the apostrophe (’ or '), or a new producer of that name. Given with
  `producerId`, both must name the same producer, else `422 invalid_body`. An empty `producer`
  names no producer, so `producerId` alone decides; a `producerId` that is `null` or `""` gives
  none, so a `producer` name alone decides. Leave both out, or send them `null`, for a wine without
  a producer.
- `appellationId`: id of an appellation, required.
- `typeId`: id of a wine type, required.
- `colorId`: id of a wine color, required.
- `classificationId`: id of a classification, optional.
- `rating`: number 1-5, optional; half points and other fractions are accepted.
- `website`: an `http://` or `https://` URL, optional, at most 2000 characters.
- `description`: string, optional, at most 5,000 characters, counted as UTF-16 units like
  JavaScript's `.length` (an emoji counts two); line breaks are stored as LF, so a CRLF counts as
  one character.
- `imageId`: id of an image (see [`POST /api/upload/image`](#post-apiuploadimage)), optional: the
  wine's main photo, which the wine list shows. A wine may have other photos, which
  [its photo routes](#wine-photos) handle.
- `grapeVarieties`: array of strings, optional (leave it out or send `[]`; `null` answers `422`), at
  most 50 items of 1-100 characters each.
- `targetQuantity`: integer 0-10,000, optional: the number of bottles to keep in the cellar (see
  [`GET /api/wine-shortage`](#get-apiwine-shortage)).

An id that points at no row answers `409 missing_reference`, whose `details` name its field and the
id given. Every answer that gives a wine gives its `producer` as the producer's name (`null` for
none), and the wine's `producerId`.

### `GET /api/wines`

Lists every wine with its bottles, consumed ones included. The wine list of the app loads the same
entries with only the bottles still owned.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with an array, one entry per wine, in no particular order. Each entry has two
  fields:
  - `definition`: the wine, with its [wine fields](#wine-fields), `id`, `createdAt`, `updatedAt`,
    the names `type` and `color`, `colorHex` (the colour value of its color, see
    [reference tables](#reference-tables)), the nested `appellation` (with its `region`, and the
    region's `country`), and the flat names `appellationName`, `region` and `country`.
    `classification`, `website` and `description` are left out when empty.
  - `bottles`: every bottle of the wine, whatever its availability, each as
    [`GET /api/bottles`](#get-apibottles) lists it but without its wine (`definition`), which the
    entry already gives. A wine without bottles has `bottles: []`.

  In older versions, each entry also spread the fields of the wine's first bottle at its top level
  (a wine without bottles had the virtual id `def-<wine id>`), and each bottle repeated the wine in
  `definition`.

- **Errors:** none besides the common ones.

```json
[
  {
    "definition": {
      "id": "margaux",
      "name": "Château Margaux",
      "type": "Still",
      "color": "Red",
      "colorHex": "#7b1e2b",
      "appellationName": "Margaux",
      "region": "Bordeaux",
      "country": "France"
    },
    "bottles": [
      { "id": "1b2a0a28-…", "vintage": 2015, "format": "Bottle", "availability": "available" },
      { "id": "6932f22d-…", "vintage": 2015, "format": "Bottle", "availability": "consumed" }
    ]
  },
  {
    "definition": { "id": "f170064d-…", "name": "Pavie" },
    "bottles": []
  }
]
```

### `GET /api/wines/{id}/locations`

Tells where the bottles of a wine are: the cases that hold its available bottles.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with `{ "definitionId", "locations", "totalBottles" }`. `locations` has one
  entry per case that holds an available bottle of the wine, in the order of the storage page:
  `container` (its name), `case` (its name), `caseId`, `count` (bottles of this wine in the case),
  `capacity`, and `totalBottlesInCase` (available bottles of any wine in the case). `totalBottles`
  is the sum of the counts. Bottles in no case, and bottles that are not `available`, are left out.
- **Errors:** `404 not_found` when the wine does not exist.

```json
{
  "definitionId": "margaux",
  "locations": [
    {
      "container": "A",
      "case": "A1",
      "caseId": "5da8a7f8-…",
      "count": 2,
      "capacity": 6,
      "totalBottlesInCase": 2
    },
    {
      "container": "A",
      "case": "A2",
      "caseId": "0c41e2b9-…",
      "count": 1,
      "capacity": 4,
      "totalBottlesInCase": 1
    }
  ],
  "totalBottles": 3
}
```

### `GET /api/definitions`

Lists every wine, without its bottles.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with an array of wines, in no particular order. Each has its
  [wine fields](#wine-fields) (empty ones as `null`, `grapeVarieties` as `[]`), `id`, `createdAt`,
  `updatedAt`, the names `type`, `color` and `classification` (`null` when none), `colorHex` (the
  colour value of its color), the nested `appellation` (with its `region`, and the region's
  `country`), and the flat names `appellationName`, `region` and `country`.
- **Errors:** none besides the common ones.

```json
[
  {
    "id": "margaux",
    "name": "Château Margaux",
    "producerId": null,
    "producer": null,
    "appellationId": "mgx",
    "typeId": "still",
    "colorId": "red",
    "classificationId": null,
    "rating": null,
    "grapeVarieties": [],
    "targetQuantity": 6,
    "type": "Still",
    "color": "Red",
    "colorHex": "#7b1e2b",
    "classification": null,
    "appellation": {
      "id": "mgx",
      "name": "Margaux",
      "regionId": "bdx",
      "region": {
        "id": "bdx",
        "name": "Bordeaux",
        "countryId": "fr",
        "country": { "id": "fr", "name": "France" }
      }
    },
    "appellationName": "Margaux",
    "region": "Bordeaux",
    "country": "France",
    "createdAt": "2026-10-17T15:07:30.000Z",
    "updatedAt": "2026-10-17T15:07:30.000Z"
  }
]
```

### `GET /api/definition-names`

Lists every wine with only what names it, a much shorter answer than
[`GET /api/definitions`](#get-apidefinitions). The wine selector of the bottle form reads it.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with an array of wines, in no particular order. Each has its `id`, `name`,
  `producer` (the name of its producer, `null` when none), `color` and `appellationName`.
- **Errors:** none besides the common ones.

```json
[
  {
    "id": "margaux",
    "name": "Château Margaux",
    "producer": null,
    "color": "Red",
    "appellationName": "Margaux"
  }
]
```

### `POST /api/definitions`

Creates a wine.

- **Session:** required.
- **Body:** JSON, the [wine fields](#wine-fields).
- **Response:** `201` with the wine as saved: its [wine fields](#wine-fields) (empty ones as
  `null`), `id`, `createdAt` and `updatedAt`, without the names of its references.
- **Errors:** none besides the common ones.

```json
{
  "name": "Château Pavie",
  "producer": "Perse",
  "appellationId": "mgx",
  "typeId": "still",
  "colorId": "red",
  "rating": 4.5,
  "grapeVarieties": ["Merlot", "Cabernet Franc"]
}
```

### `GET /api/definitions/{id}`

Reads one wine, with the names of its references and its location.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with the wine as [`GET /api/definitions`](#get-apidefinitions) lists it,
  without the flat `appellationName`, `region` and `country`. Older versions also gave the rows of
  its location flat, as `appellations`, `regions` and `countries`: read them in `appellation`.
- **Errors:** `404 not_found` when the wine does not exist.

### `PUT /api/definitions/{id}`

Replaces every field of a wine.

- **Session:** required.
- **Body:** JSON, the [wine fields](#wine-fields). An optional field left out is cleared, as `null`
  (or `[]` for `grapeVarieties`): send the whole wine.
- **Response:** `200` with the wine as saved, as [`POST /api/definitions`](#post-apidefinitions)
  answers it.
- **Errors:** `404 not_found` when the wine does not exist.
- **Photos:** a new `imageId` becomes the main photo, and the main photo before it stays among the
  other photos of the wine, as with
  [`PUT /api/definitions/{id}/main-photo`](#put-apidefinitionsidmain-photo). A `null` (or missing)
  `imageId` removes the main photo from the wine; when the wine has other photos, the oldest of
  them becomes the main photo, so the answer gives its id. The image of a photo removed stays among
  the images (see [`GET /api/admin/images`](#get-apiadminimages)).

### `DELETE /api/definitions/{id}`

Deletes a wine that has no bottles.

- **Session:** required.
- **Body:** none. Send the `Origin` header.
- **Response:** `204` with no body.
- **Errors:** `404 not_found` when the wine does not exist; `409 in_use` while bottles of the wine
  exist, consumed ones included, with `details.bottleCount`, their number.
  [`DELETE /api/admin/wine-definitions/{id}`](#delete-apiadminwine-definitionsid) deletes a wine
  with its bottles when given `?cascade=true`.

#### Wine photos

A wine has a main photo, its `imageId`, and may have others, shown only on its page. A wine that has
photos always has a main one, and an image may be a photo of several wines. The app shrinks a photo
before sending it (about 1,600 pixels on its longest side, as JPEG, without its metadata); a script
may send any image these routes take, which is stored in its size and format, without its metadata
(see [`POST /api/upload/image`](#post-apiuploadimage)).

### `GET /api/definitions/{id}/photos`

Lists the photos of a wine.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with `{ "photos": [{ "imageId", "url", "main" }] }`: the main photo first
  (`main: true`), then the others from the oldest. `url` is as in
  [`GET /api/images`](#get-apiimages). A wine without photos has `photos: []`.
- **Errors:** `404 not_found` when the wine does not exist.

```json
{
  "photos": [
    { "imageId": "8d0e6f0a-…", "url": "/uploads/wines/wine-2b7c41d2-….jpg", "main": true },
    { "imageId": "f3a91c55-…", "url": "/uploads/wines/wine-90d1e4a7-….jpg", "main": false }
  ]
}
```

### `POST /api/definitions/{id}/photos`

Uploads a photo of a wine. It becomes the main photo when the wine has none, and comes after the
others otherwise.

- **Session:** required.
- **Body:** a `multipart/form-data` form with the field `image`, as
  [`POST /api/upload/image`](#post-apiuploadimage) takes it, with the same limits.
- **Response:** `201` with the photos of the wine, as
  [`GET /api/definitions/{id}/photos`](#get-apidefinitionsidphotos) lists them.
- **Errors:** `404 not_found` when the wine does not exist, before the file is stored; the errors
  of [`POST /api/upload/image`](#post-apiuploadimage).

```bash
curl -fsS -b cookies.txt -H "Origin: $CELLAR" -F image=@back-label.jpg \
  "$CELLAR/api/definitions/margaux/photos"
```

### `PUT /api/definitions/{id}/main-photo`

Makes one of the photos of a wine its main photo. The main photo before it stays among the others.

- **Session:** required.
- **Body:** JSON `{ "imageId" }`: the id of one of the wine's photos.
- **Response:** `200` with the photos of the wine, as
  [`GET /api/definitions/{id}/photos`](#get-apidefinitionsidphotos) lists them.
- **Errors:** `404 not_found` when the wine does not exist, or when the image is not one of its
  photos; `422 invalid_body` without an `imageId`.

### `DELETE /api/definitions/{id}/photos/{imageId}`

Removes a photo from a wine, and deletes the image, row and file, when no other wine and no wish
uses it. When it was the main photo, the oldest of the others becomes the main one.

- **Session:** required.
- **Body:** none. Send the `Origin` header.
- **Response:** `204` with no body.
- **Errors:** `404 not_found` when the wine does not exist, or when the image is not one of its
  photos.

## Producers

The estates and houses that make the wines, since 1.8.0: before, a producer was a text on each
wine. The upgrade made one producer of each name typed on wines, the names that differ only in case,
accents, blanks or the apostrophe (’ or ') becoming one; it kept the spelling of the most wines,
then that of the wine changed last, with one space between words. A wine names its producer by
`producerId` (see [wine fields](#wine-fields)).

#### Producer fields

The body of `POST /api/producers` and `PUT /api/producers/{id}`. Only `name` is required.

- `name`: string, 1-500 characters, stored trimmed with one space between words. Two producers
  cannot have names that differ only in case, accents, blanks or the apostrophe.
- `countryId`, `regionId`: ids of a country and of a region, optional. A region gives its country:
  a `countryId` given with it must be the region's, else `422 invalid_body`. A body that gives one
  of them without the other gives the whole place: `countryId` alone clears the region. Deleting the
  country or the region clears it on the producer.
- `website`: an `http://` or `https://` URL, optional, at most 2000 characters.
- `contact`: string, optional, at most 5,000 characters: its address, phone, e-mail…
- `description`: string, optional, at most 5,000 characters.
- `imageId`: id of an image (see [`POST /api/upload/image`](#post-apiuploadimage)), optional: its
  photo.

A field sent as `null` or `""` is cleared; `PUT` keeps a field left out.

### `GET /api/producers`

- **Session:** not needed.
- **Response:** `200` with every producer, by name (compared byte by byte, as the other reference
  lists): its [fields](#producer-fields), `id`, `createdAt`, `updatedAt`, the names `countryName`
  and `regionName` (`null` without), and what it counts: `wineCount` (its wines), `bottleCount`
  (their bottles in the cellar) and `consumedCount` (those drunk).

```json
[
  {
    "id": "2c99…",
    "name": "Château Margaux",
    "countryId": "fr",
    "countryName": "France",
    "regionId": "bdx",
    "regionName": "Bordeaux",
    "website": "https://www.chateau-margaux.example",
    "contact": "33460 Margaux",
    "description": null,
    "imageId": null,
    "wineCount": 4,
    "bottleCount": 8,
    "consumedCount": 3,
    "createdAt": "2026-10-12T18:22:05.000Z",
    "updatedAt": "2026-11-11T09:12:44.000Z"
  }
]
```

### `POST /api/producers`

- **Session:** required.
- **Body:** the [producer fields](#producer-fields).
- **Response:** `201` with the producer as `GET /api/producers` lists it; `200` with the existing
  producer, unchanged, when one has the same name but for case, accents, blanks and the
  apostrophe, as the [reference tables](#reference-tables) do.
- **Errors:** `422 invalid_body`; `409 missing_reference` for a country, region or image that does
  not exist.

### `GET /api/producers/{id}`

- **Session:** not needed.
- **Response:** `200` with the producer as `GET /api/producers` lists it, and `wines`: its wines by
  name, each with `id`, `name`, `imageId`, `type`, `color`, `colorHex`, `classification`,
  `appellationName`, `regionName`, `countryName`, `bottleCount` (in the cellar) and
  `consumedCount` (drunk).
- **Errors:** `404 not_found` for an unknown producer.

### `PUT /api/producers/{id}`

- **Session:** required.
- **Body:** the [producer fields](#producer-fields), `name` included: a field left out keeps its
  value.
- **Response:** `200` with the producer as `GET /api/producers` lists it.
- **Errors:** `404 not_found`; `409 duplicate_name` for the name of another producer, in any
  spelling; `422 invalid_body`; `409 missing_reference`.

### `DELETE /api/producers/{id}`

- **Session:** required.
- **Response:** `204` with no body.
- **Errors:** `404 not_found`; `409 in_use` while wines use it, with
  `details: { "count", "usedBy": "wine_definitions" }`: give them another producer, or none, first.

### `POST /api/admin/merge-producers`

Merges a producer into another, which the admin page offers for the duplicates that the upgrade did
not join, such as « E. Guigal » and « Guigal ».

- **Session:** required.
- **Body:** JSON:
  - `keptId`: id of the producer kept, required.
  - `mergedId`: id of the producer merged into it, then deleted, required; not `keptId`.
  - `choices`: object, optional: for each field that both producers fill differently, `"kept"` or
    `"merged"`, the producer whose value to keep. The fields are `place` (the country and the
    region together), `website`, `contact`, `description` and `imageId`.
- **Response:** `200` with the kept producer as `GET /api/producers` lists it. Its name stays; the
  wines of the merged producer move to it; it takes each field that only the merged one fills, and
  those `choices` says to take. The merged producer is deleted; its photo, when not taken, stays
  among the images (see [`GET /api/admin/images`](#get-apiadminimages)).
- **Errors:** `404 not_found` for an unknown producer; `422 invalid_body` for a producer merged into
  itself; `409 merge_choice_needed` when a field that both fill differently has no choice, with
  `details: { "fields": [...] }`: nothing changes.

```json
{ "keptId": "2c99…", "mergedId": "ecd4…", "choices": { "website": "merged" } }
```

## Bottles

#### Bottle fields

The fields of a bottle in the body of `POST /api/bottles`, `PATCH /api/bottles` and
`PATCH /api/bottles/{id}`:

- `definitionId`: id of the wine, required on `POST`.
- `formatId`: id of a format (`GET /api/wine-formats`), required on `POST`.
- `originId`: id of an origin (`GET /api/origins`), optional.
- `vintage`: integer 0-9999, optional; `0` means no vintage and is stored as `null`.
- `optimum`: integer 0-9999, optional: the year the bottle is at its best.
- `drinkFrom`: string, optional: the start of the drinking window, « from », a year (`"2028"`) or a
  month of a year (`"2026-09"`), from the start of which the bottle can be drunk; empty or `null`
  for none. Same format as `drinkBefore`. Bottles from before 1.6.0 have none.
- `drinkBefore`: string, optional: the end of the drinking window, « drink before », a year
  (`"2027"`) or a month of a year (`"2027-03"`), by the end of which to drink the bottle; empty or
  `null` for none. A month without a year, or any other text, answers `422 invalid_body`. Bottles
  from before 1.5.0 have none.
- `purchasePrice`: number, 0 or more, optional; a negative one answers `422 invalid_body`.
- `purchaseDate`: date, optional.
- `currentValue`: number, 0 or more, optional; a negative one answers `422 invalid_body`.
- `currentValueDate`: date, optional.
- `storageCaseId`: id of a storage case, optional.
- `notes`: string, optional, at most 5,000 characters, counted as UTF-16 units like JavaScript's
  `.length` (an emoji counts two); line breaks are stored as LF, so a CRLF counts as one character.
- `barcode`: string of at most 1000 characters, or a number, optional. Stored as trimmed text; a
  blank barcode is stored as `null`. Two bottles cannot have the same barcode.
- `availability`: `available`, `out_of_cellar` or `consumed`; `available` by default on `POST`.
- `consumedDate`: date, optional.

Only a `consumed` bottle keeps a `consumedDate` (it becomes `null` otherwise). A bottle
`out_of_cellar` or `consumed` keeps its `storageCaseId`, the case it left, without taking a place
there: made `available` again without a new `storageCaseId`, it goes back to that case. Bottles drunk
before 1.4.0 lost their case, and have none. A write that leaves a case with more `available`
bottles over its capacity than before is refused with `409 case_full`, a bottle put back in the case
it kept included; a case already over its capacity, after an import for example, still takes the
writes that do not add to it. A drinking window whose `drinkBefore` ends before its `drinkFrom`
starts (`"2026"` before `"2027"`, `"2026-08"` before `"2026-09"`) is refused with
`422 window_ends_before_start`, nothing written; a `PATCH` that gives one end only is checked
against the other end the bottle has. `details` is `{ "bottles": [{ "id", "drinkFrom",
"drinkBefore" }] }`, each refused bottle with the window it would have had (no `id` on `POST`). A
window may be a single year or month (`"2026"` to `"2026"`), and a year alone holds its months
(`"2026-09"` to `"2026"`).

A bottle in an answer has every field above, all present (`null` when empty), plus `id`,
`createdAt`, `updatedAt`, and `format`, the name of its format.

### `GET /api/bottles`

Lists every bottle, whatever its availability, with its wine, format, case and origin, or only the
bottles that the query names.

- **Session:** not needed.
- **Query:** `id` and `barcode` (the full code, capitals included), both optional: only the bottles
  that have one of them. Repeat them for several bottles, 50 of each at most:
  `?barcode=CELLAR0001&barcode=CELLAR0002`. One that no bottle has is left out of the answer.
- **Body:** none.
- **Response:** `200` with an array of bottles, in no particular order. Each has its
  [bottle fields](#bottle-fields), and:
  - `storageCase`: the case (`id`, `name`, `capacity`, `containerId`, `position`, `createdAt`,
    `updatedAt`) with its `container` (`id`, `name`, `parentContainerId`, `createdAt`, `updatedAt`),
    or `null`;
  - `definition`: the wine, with its [wine fields](#wine-fields), `id`, `createdAt`, `updatedAt` and
    the names `type`, `color` and `classification`, and `colorHex` (the colour value of its color),
    but not its location;
  - `origin`: `{ "id", "name", "createdAt" }`, or `null`.
- **Errors:** `422 invalid_body` for an empty `id` or `barcode`, one of more than 100 or 1,000
  characters, or more than 50 of either.

```json
[
  {
    "id": "1b2a0a28-1ead-4a9a-897f-20d663868522",
    "definitionId": "margaux",
    "vintage": 2015,
    "optimum": null,
    "drinkFrom": null,
    "drinkBefore": "2027",
    "formatId": "bottle",
    "format": "Bottle",
    "originId": null,
    "barcode": "CELLAR0001",
    "purchasePrice": 45,
    "purchaseDate": "2024-03-01T00:00:00.000Z",
    "storageCaseId": "5da8a7f8-…",
    "availability": "available",
    "consumedDate": null,
    "storageCase": {
      "id": "5da8a7f8-…",
      "name": "A1",
      "capacity": 6,
      "container": { "id": "0e94db48-…", "name": "A" }
    },
    "definition": {
      "id": "margaux",
      "name": "Château Margaux",
      "type": "Still",
      "color": "Red",
      "colorHex": "#7b1e2b",
      "classification": null
    },
    "origin": null
  }
]
```

### `POST /api/bottles`

Creates one or more bottles of a wine with the same characteristics, all or none.

- **Session:** required.
- **Body:** JSON, the [bottle fields](#bottle-fields), and:
  - `quantity`: integer 1-100, default 1: how many bottles to create.
  - `allocations` optionally splits an `available` purchase between cases in place of
    `storageCaseId`. For example, with `quantity` 6, send
    `[{"caseId":"a","quantity":4},{"caseId":"b","quantity":2}]`. Give at least two distinct
    case ids from `GET /api/storage-cases` and positive whole quantities totalling `quantity`.
    The response follows this order. A failure in any case rolls back every bottle and barcode.
    If several cases no longer exist, `409 missing_reference` reports the first missing case in
    allocation order as `{ "field": "storageCaseId", "id": "…" }`.

  Unknown top-level fields are ignored. A `barcode` can only be given with `quantity` 1, and
  the bottle keeps it, whatever the settings. Without one, when automatic barcodes are on (Admin ›
  Settings › Barcode settings), each bottle gets the next barcode if it is `available`; a bottle
  created `out_of_cellar` or `consumed` gets none, and takes no number of the sequence.

- **Response:** `201` with `{ "bottles", "count" }`: the bottles created (see
  [bottle fields](#bottle-fields)) and their number.
- **Errors:**
  - `409 case_full` when any case would hold more available bottles than its capacity; `details` is
    `{ "caseId", "caseName", "capacity", "bottles" }`.
  - `409 duplicate_barcode` when another bottle already has the barcode.
  - `409 barcode_range` when automatic barcodes have no number left under their prefix.
  - `409 barcode_prefix_too_long` when a bottle takes the next barcode and the configured prefix is
    longer than 6 characters (a prefix saved before prefixes were checked).
  - `422 invalid_body` for invalid `allocations`, including a split with a single case id or a
    status other than `available`.
  - `422 barcode_for_one_bottle` when a barcode is given with a `quantity` over 1.
  - `422 window_ends_before_start` when `drinkBefore` ends before `drinkFrom` starts; `details` as
    in [bottle fields](#bottle-fields).

```json
{
  "definitionId": "margaux",
  "formatId": "bottle",
  "vintage": 2015,
  "purchasePrice": 45,
  "purchaseDate": "2024-03-01",
  "storageCaseId": "5da8a7f8-…",
  "quantity": 2
}
```

```json
{
  "bottles": [
    {
      "id": "1b2a0a28-…",
      "definitionId": "margaux",
      "vintage": 2015,
      "barcode": "CELLAR0001",
      "storageCaseId": "5da8a7f8-…",
      "availability": "available",
      "format": "Bottle"
    },
    {
      "id": "6932f22d-…",
      "definitionId": "margaux",
      "vintage": 2015,
      "barcode": "CELLAR0002",
      "storageCaseId": "5da8a7f8-…",
      "availability": "available",
      "format": "Bottle"
    }
  ],
  "count": 2
}
```

### `PATCH /api/bottles`

Applies the same changes to several bottles, all or none.

- **Session:** required.
- **Body:** JSON:
  - `ids`: array of 1-10,000 bottle ids, required. A repeated id counts once.
  - `changes`: object, required: any of the [bottle fields](#bottle-fields), each one given
    replacing the bottle's value; the fields left out keep theirs. `definitionId` and `formatId`
    cannot be `null`. A field the API does not know, in `changes` or beside it, answers `422`.
  - `addedNote`: string, optional, at most 5,000 characters, counted as UTF-16 units like
    JavaScript's `.length` (an emoji counts two), line breaks stored as LF: a note added to the
    notes of each bottle, on a new line after them, or as its notes when it has none; after
    the `notes` of `changes` when both are given. The app sends the note typed when consuming
    bottles this way, so that their own notes stay. A blank note adds nothing.
- **Response:** `200` with `{ "bottles": [...] }`: the bottles changed, each once, in the order of
  `ids` (see [bottle fields](#bottle-fields)).
- **Errors:**
  - `404 not_found` when some bottles do not exist; `details` is `{ "ids": [...] }`, the ids not
    found. No bottle is changed.
  - `409 case_full` when a case would hold more available bottles than its capacity; `details` as
    for `POST /api/bottles`.
  - `409 duplicate_barcode` when another bottle already has the barcode.
  - `422 barcode_for_one_bottle` when `changes` gives a barcode to more than one bottle.
  - `422 notes_too_long` when `addedNote` would make the notes of some bottles longer than 5,000
    characters, rather than cut them. `details` has `ids` (these bottles), `bottles` (their number)
    and `maximum` (5000). No bottle is changed.
  - `422 window_ends_before_start` when the drinking window of some bottles would end before it
    starts, `changes` and what each bottle has together; `details` names them, as in
    [bottle fields](#bottle-fields). No bottle is changed.

```json
{
  "ids": ["1b2a0a28-…", "6932f22d-…"],
  "changes": { "availability": "consumed", "consumedDate": "2026-10-17" },
  "addedNote": "Drunk with Paul"
}
```

### `PATCH /api/bottles/{id}`

Changes some fields of one bottle.

- **Session:** required.
- **Body:** JSON: any of the [bottle fields](#bottle-fields), each one given replacing the bottle's
  value; the fields left out keep theirs. `definitionId` and `formatId` cannot be `null`. A field
  the API does not know answers `422`.
- **Response:** `200` with the bottle as saved (see [bottle fields](#bottle-fields)).
- **Errors:**
  - `404 not_found` when the bottle does not exist; `details` is `{ "ids": ["<id>"] }`.
  - `409 case_full` when its case would hold more available bottles than its capacity; `details` as
    for `POST /api/bottles`.
  - `409 duplicate_barcode` when another bottle already has the barcode.
  - `422 window_ends_before_start` when its drinking window would end before it starts; `details`
    as in [bottle fields](#bottle-fields).

```json
{ "notes": "Open with the cheese", "currentValue": 60, "currentValueDate": "2026-10-01" }
```

### `DELETE /api/bottles/{id}`

Deletes one bottle.

- **Session:** required.
- **Body:** none. Send the `Origin` header.
- **Response:** `204` with no body.
- **Errors:** `404 not_found` when the bottle does not exist.

### `GET /api/bottles/non-consumed`

Lists the bottles still owned (`available` or `out_of_cellar`), with what the bottle lists show of
them.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with an array, in no particular order, of bottles with these fields only:
  `id`, `vintage`, `optimum`, `drinkFrom`, `drinkBefore`, `formatId`, `format` (name),
  `purchasePrice`, `purchaseDate`, `currentValue`, `currentValueDate`, `originId`, `origin`
  (`{ "id", "name" }` or `null`), `barcode`, `notes`, `availability`, `definition`, the wine
  (`{ "id", "name", "producer", "appellation", "color", "colorHex" }`, `appellation` and `color`
  being names and `colorHex` the colour value of its color), and `storageCase`
  (`{ "id", "name" }` or `null`). It has no `storageCaseId` nor `consumedDate`.
- **Errors:** none besides the common ones.

```json
[
  {
    "id": "1b2a0a28-…",
    "vintage": 2015,
    "optimum": null,
    "drinkFrom": null,
    "drinkBefore": null,
    "formatId": "bottle",
    "format": "Bottle",
    "purchasePrice": 45,
    "purchaseDate": "2024-03-01T00:00:00.000Z",
    "currentValue": null,
    "currentValueDate": null,
    "originId": null,
    "origin": null,
    "barcode": "CELLAR0001",
    "notes": null,
    "availability": "available",
    "definition": {
      "id": "margaux",
      "name": "Château Margaux",
      "producer": null,
      "appellation": "Margaux",
      "color": "Red",
      "colorHex": "#7b1e2b"
    },
    "storageCase": { "id": "5da8a7f8-…", "name": "A1" }
  }
]
```

### `GET /api/bottles/to-drink`

Lists the bottles in the cellar (`available`) to drink soon and those ready to drink, the most
urgent first, as the page « To drink » (`/to-drink`) lists them by default; the banner of the wine
list counts those of the first four ranks and shows the first eight of them. A bottle without a
`drinkFrom` is ranked by its `drinkBefore`, else by its `optimum`, as before 1.6.0; one with
neither is left out. A bottle with a `drinkFrom` is ranked by its `drinkBefore` as well once that
falls this year or has passed; otherwise it is ready once its window is open, at its optimum once
its `optimum` year has come too, and not listed before its window opens. Months and years are those
of the server's clock.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with an array of bottles, with the fields of
  [`GET /api/bottles`](#get-apibottles) and `rank`, in this order:
  1. `late`: its `drinkBefore` has passed (a year alone passes once its December is over);
  2. `this_month`: its `drinkBefore` ends this month (a year alone in its December);
  3. `this_year`: its `drinkBefore` is a later month of this year, or this year alone before
     December;
  4. `optimum_reached`: its `optimum` is this year or earlier, and it has neither `drinkBefore` nor
     `drinkFrom`, or its window is open and ends after this year or never;
  5. `ready`: its window is open (`drinkFrom` this month or earlier, a year alone from its January)
     and ends after this year or never, and its `optimum` is after this year or it has none. The
     banner does not count them.

  Within a rank, the earliest deadline first: the `drinkBefore` (a year alone counting as its
  December), else the December of the `optimum` year, always the `optimum` year for
  `optimum_reached`; a ready bottle with neither comes last. Then by wine name, vintage and id.
  Not listed: a bottle without a `drinkFrom` whose date or optimum comes after this year, one whose
  window has not opened yet, and one `out_of_cellar` or `consumed`, which keeps its dates.

- **Errors:** none besides the common ones.

```json
[
  {
    "id": "1b2a0a28-…",
    "definitionId": "margaux",
    "vintage": 2015,
    "optimum": 2030,
    "drinkFrom": null,
    "drinkBefore": "2026-09",
    "rank": "late",
    "format": "Bottle",
    "availability": "available",
    "storageCase": {
      "id": "5da8a7f8-…",
      "name": "A1",
      "container": { "id": "0e94db48-…", "name": "A" }
    },
    "definition": { "id": "margaux", "name": "Château Margaux", "color": "Red" }
  }
]
```

## Reference tables

The lists that wines and bottles pick from. They share one set of routes, with `{table}` one of:

| `{table}`              | Holds                     | Extra body field | `GET` adds                               | Filter of `GET` | A row is used by   |
| ---------------------- | ------------------------- | ---------------- | ---------------------------------------- | --------------- | ------------------ |
| `countries`            | countries                 |                  |                                          |                 | `regions`          |
| `regions`              | regions of a country      | `countryId`      | `countryName`                            | `?countryId=`   | `appellations`     |
| `appellations`         | appellations of a region  | `regionId`       | `regionName`, `countryId`, `countryName` | `?regionId=`    | `wine_definitions` |
| `wine-types`           | types (still, sparkling…) |                  |                                          |                 | `wine_definitions` |
| `wine-colors`          | colors                    | `hex`            |                                          |                 | `wine_definitions` |
| `wine-classifications` | classifications           |                  |                                          |                 | `wine_definitions` |
| `wine-formats`         | bottle formats            |                  |                                          |                 | `bottles`          |
| `origins`              | where bottles come from   |                  |                                          |                 | `bottles`          |

A row has `id`, `name`, `createdAt` and `updatedAt` (origins have no `updatedAt`), plus the extra
body field of its table. Every table calls its name `name` in the API, wine types and colors
included. Names are unique per table, and for regions and appellations per parent: two countries may
each have a region called the same. Names are compared after trimming and without case: `Shop` and
`shop` are the same name. Rows that an earlier version stored in two cases are kept as they are.

A wine color also has `hex`, the colour that the app draws it in (storage places, badges, charts):
`#rrggbb`, which the API takes in either case and stores in lower case. A new color sent without it
gets the one of its name: the colors that Cellar installs (Rouge, Blanc, Rosé, Jaune and N/A, or
their English names Red, White and Yellow, whatever their case and accents) get their own, any other
name a neutral grey (`#9ca3af`). The colors of a cellar made before 1.4.0 got theirs the same way
on the upgrade.

### `GET /api/{table}`

Lists the rows of a reference table.

- **Session:** not needed.
- **Query:** `countryId=<id>` for `regions`, `regionId=<id>` for `appellations`: only the rows of
  that parent. Without it, or empty, every row. The other tables take no filter.
- **Body:** none.
- **Response:** `200` with an array of rows sorted by name (upper case before lower case), with the
  fields that the [table above](#reference-tables) gives: regions with the name of their country,
  appellations with the names of their region and country.
- **Errors:** none besides the common ones.

```json
[
  {
    "id": "mgx",
    "name": "Margaux",
    "regionId": "bdx",
    "regionName": "Bordeaux",
    "countryId": "fr",
    "countryName": "France",
    "createdAt": "2026-10-17T15:07:30.000Z",
    "updatedAt": "2026-10-17T15:07:30.000Z"
  }
]
```

### `POST /api/{table}`

Adds a row to a reference table, or finds the row that already has the name.

- **Session:** required.
- **Body:** JSON:
  - `name`: string, required, 1-500 characters.
  - `countryId` (regions) or `regionId` (appellations): id of the parent, required.
  - `hex` (wine colors): `#rrggbb`, optional: see the [table above](#reference-tables).
- **Response:** `201` with the new row, or `200` with the existing row when one already has this
  name, whatever its case (`france` gives `France`), under this parent for regions and
  appellations, as `GET /api/{table}` lists it.
- **Errors:** none besides the common ones (`409 missing_reference` for a parent that does not
  exist).

```json
{ "name": "Saint-Émilion", "regionId": "bdx" }
```

### `PUT /api/{table}/{id}`

Renames a row of a reference table, for regions and appellations sets its parent, and for wine
colors its colour. Saving a region puts its producers in its country.

- **Session:** required.
- **Body:** JSON, as for [`POST /api/{table}`](#post-apitable): every field required, the parent id
  included, but the `hex` of a wine color, which keeps its colour when left out.
- **Response:** `200` with the row as saved, as `GET /api/{table}` lists it.
- **Errors:** `404 not_found` when the row does not exist; `409 duplicate_name` when another row of
  the table has the name, whatever its case (`FRANCE` when `France` exists; a row can still change
  the case of its own name); for regions `409 duplicate_region`, for appellations
  `409 duplicate_appellation`, when another row of the same parent has it.

### `DELETE /api/{table}/{id}`

Deletes a row of a reference table that nothing uses.

- **Session:** required.
- **Body:** none. Send the `Origin` header.
- **Response:** `204` with no body.
- **Errors:** `404 not_found` when the row does not exist; `409 in_use` while rows use it, with
  `details` `{ "count", "usedBy" }`: how many, and which (the last column of the
  [table above](#reference-tables)). Only the rows that refer to it directly count: deleting a
  country counts its regions, not its wines.

```json
{
  "error": {
    "code": "in_use",
    "message": "Still used by 1 regions",
    "details": { "count": 1, "usedBy": "regions" }
  }
}
```

## Statistics and shortage

### `GET /api/statistics`

Gives the figures of the statistics page.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with an object. Unless said otherwise, a figure covers the `available` bottles
  only, and a `count` is a number of bottles:
  - `valueStats`: `totalPurchaseValue` (sum of the purchase prices), `totalCurrentValue` (sum of the
    current values), `totalHybridValue` (sum of each bottle's current value, else its purchase
    price), `avgPurchasePrice` and `avgCurrentValue` (averages over the bottles that have one,
    `null` when none does). Each available bottle contributes to exactly one count:
    `currentValueCount` when its current value is known, `purchasePriceOnlyCount` when only its
    purchase price is known, or `unpricedCount` when neither is known. Zero is a known value.
  - `bottlesByAvailability`: `[{ "availability", "count" }]`, over every bottle.
  - `winesByType` (`type`), `winesByColor` (`color`, and its colour value `hex`):
    `[{ <name>, "count" }]`; `winesByColor` by name, upper case before lower case.
  - `winesByCountry` (`country`), `winesByRegion` (`id`, `region`, and the name of its `country`),
    `topProducers` (`producerId`, `producer`): at most 10, largest first. Two regions of the same name in two
    countries are two rows, told apart by their `id` and `country`.
  - `winesByVintage` (`vintage`), `winesByDecade` (`decade`, such as `2010`): oldest first; bottles
    without a vintage are left out.
  - `totalStats`: `totalDefinitions` (wines), `totalBottles` (available), `totalConsumed`,
    `totalOutOfCellar`.

  Bottles whose wine has no producer are left out of `topProducers`, before the 10 largest are
  taken.

- **Errors:** none besides the common ones.

```json
{
  "valueStats": {
    "totalPurchaseValue": 50,
    "totalCurrentValue": 50,
    "totalHybridValue": 70,
    "currentValueCount": 1,
    "purchasePriceOnlyCount": 1,
    "unpricedCount": 0,
    "avgPurchasePrice": 25,
    "avgCurrentValue": 50
  },
  "bottlesByAvailability": [
    { "availability": "available", "count": 2 },
    { "availability": "consumed", "count": 1 }
  ],
  "winesByType": [{ "type": "Still", "count": 2 }],
  "winesByColor": [{ "color": "Red", "hex": "#7b1e2b", "count": 2 }],
  "winesByCountry": [{ "country": "France", "count": 2 }],
  "winesByRegion": [{ "id": "bdx", "region": "Bordeaux", "country": "France", "count": 2 }],
  "winesByVintage": [
    { "vintage": 2015, "count": 1 },
    { "vintage": 2018, "count": 1 }
  ],
  "winesByDecade": [{ "decade": 2010, "count": 2 }],
  "topProducers": [{ "producerId": "2c99…", "producer": "Margaux SA", "count": 2 }],
  "totalStats": {
    "totalDefinitions": 1,
    "totalBottles": 2,
    "totalConsumed": 1,
    "totalOutOfCellar": 0
  }
}
```

### `GET /api/wine-shortage`

Lists the wines with fewer `available` bottles than their `targetQuantity`, the largest shortage
first, then by name.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with an array of wines. Wines without a `targetQuantity`, or with enough
  bottles, are left out. Each has:
  - `id`, `name`, `producer`, `targetQuantity`, `imageId`;
  - the names `appellation`, `region`, `country`, `type`, `color` and `classification` (`null` when
    none);
  - `currentCount` (available bottles) and `totalCount` (every bottle, consumed ones included);
  - `minPrice`, `maxPrice`, `avgPrice`: over the purchase prices of the bottles `available` or
    `out_of_cellar`, `null` when none has one;
  - `shortage` (`targetQuantity - currentCount`), `shortagePercentage` and `fulfillmentPercentage`
    (whole percents of the target).
- **Errors:** none besides the common ones.

```json
[
  {
    "id": "short",
    "name": "Château Pavie",
    "producer": null,
    "targetQuantity": 3,
    "imageId": null,
    "appellation": "Margaux",
    "region": "Bordeaux",
    "country": "France",
    "type": "Still",
    "color": "Red",
    "classification": null,
    "currentCount": 1,
    "totalCount": 2,
    "minPrice": 20,
    "maxPrice": 20,
    "avgPrice": 20,
    "shortage": 2,
    "shortagePercentage": 67,
    "fulfillmentPercentage": 33
  }
]
```

## Wishlist

The wishlist of the Purchases page: wines to buy. A wish is either a wine of the cellar, at most
once, or a text, the name of a wine not in the cellar yet, with a photo of its label if wanted.
Both take an optional quantity and note. A text wish whose wine is created becomes a wish for that
wine ([`PATCH /api/wishes/{id}`](#patch-apiwishesid)), with the same quantity and note; the photo of
the wish usually becomes the wine's main photo. Nothing leaves the wishlist by itself, not even
when bottles of the wine are added: the app asks the user. A wish leaves only with
[`DELETE /api/wishes/{id}`](#delete-apiwishesid), or with its wine when the wine is deleted.

#### Wish fields

The body of [`POST /api/wishes`](#post-apiwishes) and [`PUT /api/wishes/{id}`](#put-apiwishesid),
and the fields that [`PATCH /api/wishes/{id}`](#patch-apiwishesid) takes:

- `definitionId`: the id of a wine; or
- `text`: string of 500 characters at most, trimmed: the name of a wine not in the cellar.

  One of the two, not both.

- `imageId`: the id of an image, from [`POST /api/upload/image`](#post-apiuploadimage), for a text
  wish only: a wish for a wine shows that wine's photos.
- `quantity`: integer from 1 to 10000, or `null`: how many bottles to buy.
- `note`: string of 5,000 characters at most, or `null`.

For `definitionId`, `text`, `imageId` and `note`, an empty string counts as `null`.

### `GET /api/wishes`

Lists the wishes, the newest first.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with an array of wishes. Each has `id`, `text`, `imageId` and `imageUrl` (the
  photo of a text wish, where it is served, `null` when none), `quantity`, `note`, `createdAt`,
  `updatedAt`, and `wine`: `null` for a text wish, else
  `{ "id", "name", "producer", "color", "type", "appellation", "region", "country", "imageUrl", "inCellar" }`,
  where `imageUrl` is the wine's main photo (`null` when none) and `inCellar` counts its
  `available` bottles.
- **Errors:** none besides the common ones.

```json
[
  {
    "id": "5c2e…",
    "text": "Clos Rougeard 2017",
    "imageId": "9a0e…",
    "imageUrl": "/uploads/wines/wine-5b1c….jpg",
    "quantity": 2,
    "note": "Seen at the wine fair",
    "wine": null,
    "createdAt": "2026-10-31T18:02:11.000Z",
    "updatedAt": "2026-10-31T18:02:11.000Z"
  },
  {
    "id": "e81d…",
    "text": null,
    "imageId": null,
    "imageUrl": null,
    "quantity": 6,
    "note": null,
    "wine": {
      "id": "c1f4…",
      "name": "Château Margaux",
      "producer": "Château Margaux",
      "color": "Red",
      "type": "Still",
      "appellation": "Margaux",
      "region": "Bordeaux",
      "country": "France",
      "imageUrl": null,
      "inCellar": 1
    },
    "createdAt": "2026-10-30T09:40:00.000Z",
    "updatedAt": "2026-10-30T09:40:00.000Z"
  }
]
```

### `POST /api/wishes`

Adds a wish.

- **Session:** required.
- **Body:** JSON, the [wish fields](#wish-fields).
- **Response:** `201` with the wish, as [`GET /api/wishes`](#get-apiwishes) lists it.
- **Errors:** `409 duplicate_wish`, with `details: { "wishId" }`, when the wine is on the wishlist
  already; `409 missing_reference` when the wine or the image does not exist.

```json
{ "text": "Clos Rougeard 2017", "imageId": "9a0e…", "quantity": 2, "note": "Seen at the wine fair" }
```

### `PUT /api/wishes/{id}`

Replaces every field of a wish. A text wish whose wine was created takes its `definitionId`, in
place of its `text` and `imageId`. The photo that the wish no longer has is deleted, unless a wine
uses it, such as the wine created with it as its main photo, or another wish.

- **Session:** required.
- **Body:** JSON, the [wish fields](#wish-fields).
- **Response:** `200` with the wish, as [`GET /api/wishes`](#get-apiwishes) lists it.
- **Errors:** `404 not_found` for an unknown wish; `409 duplicate_wish` when another wish has the
  wine; `409 missing_reference` when the wine or the image does not exist.

```json
{ "definitionId": "c1f4…", "quantity": 2, "note": "Seen at the wine fair" }
```

### `PATCH /api/wishes/{id}`

Changes some fields of a wish, since 1.15.1: a field left out stays as it is, whoever changed it
last. The app saves a wish this way.

- **Session:** required.
- **Body:** JSON, any of the [wish fields](#wish-fields). `definitionId` makes a text wish a wish for
  that wine: it comes without `text` and `imageId`, which the wish loses, as with `PUT`. On a wish
  that has a wine, it replaces that wine. `text` and `definitionId` cannot be `null` or empty here,
  and a field that the API does not know answers `422`.
- **Response:** `200` with the wish, as [`GET /api/wishes`](#get-apiwishes) lists it.
- **Errors:** those of `PUT`; `409 wish_has_wine`, with `details: { "definitionId" }`, for a `text` or
  an `imageId` when the wish has a wine: only `PUT` makes it a text wish again.

```json
{ "quantity": 3 }
```

### `DELETE /api/wishes/{id}`

Removes a wish from the wishlist, and deletes its photo unless a wine or another wish uses it.

- **Session:** required.
- **Body:** none. Send the `Origin` header.
- **Response:** `204`, without a body.
- **Errors:** `404 not_found` for an unknown wish.

## Images

### `GET /api/images`

Lists the wine images, with the URL of each.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with `{ "images": [{ "id", "url" }] }`, in no particular order. `url` is a
  path on Cellar's server, such as `/uploads/wines/wine-3f1c….jpg`: prefix it with Cellar's URL to
  download the image. The file name in it is percent-encoded, as an image renamed in Admin may have
  spaces, accents, `#` or `?` in its name. Once the image was renamed, or its file replaced by a ZIP
  import, the URL ends with the date of that change, as in `….jpg?v=1767225605`: browsers keep an
  image for a year, and load it again when its URL changes.
  [`GET /api/admin/images`](#get-apiadminimages) also gives the file names, sizes and dates, with a
  session.
- **Errors:** none besides the common ones.

```json
{ "images": [{ "id": "8d0e6f0a-…", "url": "/uploads/wines/wine-2b7c41d2-….jpg" }] }
```

### `POST /api/upload/image`

Uploads a wine image. To show it on a wine, put the `imageId` of the answer in the wine's `imageId`
(see [`PUT /api/definitions/{id}`](#put-apidefinitionsid)).

- **Session:** required.
- **Body:** a `multipart/form-data` form with the field `image`: the file, at most 20 MB. Send the
  `Origin` header. The format is recognised from the file's content, whatever its name or announced
  type: JPEG, PNG, WebP or GIF. The image is stored under a new name, `wine-<uuid>.<extension>`.
  Since 1.14.0, its metadata are left out, such as the position where a photo was taken; the
  picture itself, its colour profile and its orientation do not change. A damaged file, whose parts
  cannot be told apart, is stored as sent.
- **Response:** `201` with `{ "imageId", "url", "filename", "size", "type" }`: the new image's id,
  its URL path, its stored name, its size in bytes once stored and its MIME type (`image/jpeg`,
  `image/png`, `image/webp` or `image/gif`).
- **Errors:**
  - `413 body_too_large` when the file is over 20 MB, or the whole request, as its `Content-Length`
    announces it, over 20 MB plus 64 KB.
  - `422 invalid_body` when the form has no `image` file, or when the file is not a JPEG, PNG, WebP
    or GIF image.
  - `400 malformed_body` when the body is not a valid form.

```bash
curl -fsS -b cookies.txt -H "Origin: $CELLAR" -F image=@label.jpg "$CELLAR/api/upload/image"
```

```json
{
  "imageId": "8d0e6f0a-…",
  "url": "/uploads/wines/wine-2b7c41d2-….jpg",
  "filename": "wine-2b7c41d2-….jpg",
  "size": 184311,
  "type": "image/jpeg"
}
```

## Storage

A storage container (a rack, a shelf) holds cases. Each case is named after its container: the
container's name followed by the case's suffix, so container `A` with suffixes `1` and `2` has cases
`A1` and `A2`, and suffix ` top` (with a space before it) gives `A top`. No two containers have
the same name, and no two cases of a container either: the CSV files tell a case by its container
and its name. Names are compared exactly, capitals included, so `Cellar` and `cellar` are two
containers; the CSV import, which compares names without their case, takes them as one (an accepted
limit). A case holds a number of bottles;
only the bottles whose `availability` is `available` count toward it. A bottle `out_of_cellar` or
`consumed` keeps its case but takes no place in it, and goes back to it when made `available`
again (since 1.4.0 for a `consumed` one).

#### Container fields

The body of `POST /api/storage-containers` and `PUT /api/storage-containers/{id}`:

- `name`: string, required, trimmed, 1-500 characters, that no other container has.
- `cases`: array of strings, required, at most 500 items. The suffix of each case, in the order of
  the cases: its trailing blanks are dropped, the blanks before it are kept, and it has at most 50
  characters. The name of a case is `name` + suffix, with nothing in between. Two suffixes must
  differ; an empty suffix gives a case named like its container.
- `caseCapacities`: array, optional, default `[]`, at most 500 items. The capacity of each case, in
  the order of `cases`: an integer 1-1000, or `null`. A missing or `null` capacity is 5.

### `GET /api/storage-containers`

Lists the storage containers, without their cases.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with an array of containers in the order of the storage page (by name, the
  first `Column ` of a name ignored, without regard to case and accents): `id`, `name`,
  `parentContainerId`
  (`null` in practice: the app does not nest containers), `createdAt`, `updatedAt` (ISO 8601
  strings).
- **Errors:** none besides the common ones.

```json
[
  {
    "id": "4f0c6c51-1d0e-4a63-9b39-0f3f8a1e2b7d",
    "name": "Rack",
    "parentContainerId": null,
    "createdAt": "2026-10-17T15:06:53.000Z",
    "updatedAt": "2026-10-17T15:06:53.000Z"
  }
]
```

### `POST /api/storage-containers`

Creates a container with its cases, all or nothing.

- **Session:** required.
- **Body:** JSON, the [container fields](#container-fields).
- **Response:** `201` with `{ "container", "cases" }`: the container as
  `GET /api/storage-containers` lists it, and its cases in order, each as `GET /api/storage-cases`
  lists it.
- **Errors:** the [name conflicts](#name-conflicts).

```json
{ "name": "Rack", "cases": ["1", "2", "3"], "caseCapacities": [12, null, 6] }
```

```json
{
  "container": {
    "id": "4f0c…",
    "name": "Rack",
    "parentContainerId": null,
    "createdAt": "…",
    "updatedAt": "…"
  },
  "cases": [
    {
      "id": "9a1e…",
      "name": "Rack1",
      "capacity": 12,
      "containerId": "4f0c…",
      "position": 0,
      "createdAt": "…",
      "updatedAt": "…"
    },
    {
      "id": "b27d…",
      "name": "Rack2",
      "capacity": 5,
      "containerId": "4f0c…",
      "position": 1,
      "createdAt": "…",
      "updatedAt": "…"
    },
    {
      "id": "c3f0…",
      "name": "Rack3",
      "capacity": 6,
      "containerId": "4f0c…",
      "position": 2,
      "createdAt": "…",
      "updatedAt": "…"
    }
  ]
}
```

#### Name conflicts

- `409 duplicate_container` when another container has the name; `details` is `{ "name" }`.
- `409 duplicate_case` when two suffixes are the same; `details` is `{ "caseName", "position" }`,
  `position` being the index in `cases` of the second one.

### `PUT /api/storage-containers/{id}`

Renames a container and replaces its list of cases, all or nothing. The body lists every case of the
container, in order: a case it leaves out is deleted, a case without an id is created, and every
kept case is renamed after the container and gets its new position and capacity.

- **Session:** required.
- **Body:** JSON, the [container fields](#container-fields), plus:
  - `caseIds`: array, optional, default `[]`, at most as many items as `cases`. The id of the
    existing case at each position of `cases`, or `null` (or nothing, past the end of the array) for
    a case to create. An id may appear only once.
  - `updatedAt`: string, optional, an ISO 8601 date-time (`Z` or an offset): the `updatedAt` of the
    container as the caller read it. When given, the update is refused if the container changed
    since, so that an old copy does not delete a case that someone added in the meantime. Times are
    kept to the second: two saves within the same second are not told apart. Without it, the update
    applies whatever changed.
- **Response:** `200` with `{ "container", "cases" }`, as `POST /api/storage-containers` answers.
- **Errors:**
  - `404 not_found` when the container does not exist, or when `caseIds` holds an id that is not a
    case of this container.
  - `409 case_full` when a kept case would get a capacity below the number of available bottles it
    holds; `details` is `{ "caseId", "caseName", "capacity", "bottles" }`. A case that was already
    over its capacity (after an import, say) is refused only when the change puts it further over.
  - `409 case_holds_bottles` when a case to delete still holds an available bottle; `details` is
    `{ "caseName", "bottles" }`. Bottles that left the cellar do not prevent the deletion: they lose
    their case.
  - `409 container_changed` when `updatedAt` is not the container's: it changed after the caller
    read it. `details` is `{ "updatedAt" }`, the current one. Read the container again.
  - The [name conflicts](#name-conflicts).
  - `422 invalid_body` when `caseIds` is longer than `cases` or holds an id twice, or `updatedAt` is
    not a date-time.

```json
{
  "name": "Shelf",
  "cases": ["1", "2", "3", "4"],
  "caseCapacities": [12, 5, 6, 6],
  "caseIds": ["9a1e…", "b27d…", "c3f0…", null],
  "updatedAt": "2026-10-17T15:06:53.000Z"
}
```

### `DELETE /api/storage-containers/{id}`

Deletes a container with all its cases, all or nothing.

- **Session:** required.
- **Body:** none.
- **Response:** `204` with no body. The bottles that left the cellar and were in its cases lose
  their case.
- **Errors:** `404 not_found` when the container does not exist; `409 case_holds_bottles` when one
  of its cases still holds an available bottle, with `details` `{ "caseName", "bottles" }`.

### `GET /api/storage-cases`

Lists every case of every container.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with an array of cases, in the order of the storage page: container by
  container, the containers sorted by name (the first `Column ` of a name is ignored, and the
  comparison ignores case and accents), and the cases of each container by `position` (cases with
  the same position, as after an old import, by the number that ends their name). Each case has
  `id`, `name`, `capacity`, `containerId`, `position` (from 0 in its container), `createdAt`,
  `updatedAt`. It does not say how many bottles a case holds: see `GET /api/storage-occupancy`.
- **Errors:** none besides the common ones.

```json
[
  {
    "id": "9a1e…",
    "name": "Rack1",
    "capacity": 12,
    "containerId": "4f0c…",
    "position": 0,
    "createdAt": "2026-10-17T15:06:53.000Z",
    "updatedAt": "2026-10-17T15:06:53.000Z"
  }
]
```

### `DELETE /api/storage-cases/{id}`

Deletes one case.

- **Session:** required.
- **Body:** none.
- **Response:** `204` with no body. The bottles that left the cellar and were in the case lose their
  case.
- **Errors:** `404 not_found` when the case does not exist; `409 case_holds_bottles` when the case
  still holds an available bottle, with `details` `{ "caseName", "bottles" }`.

### `GET /api/storage-cases/{id}/bottles`

Lists the bottles that a case holds: its available bottles, those that `GET
/api/storage-occupancy` counts. A bottle out of the cellar or drunk keeps its case but is not in it,
and is not listed.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with an array of bottles, in no particular order, each as
  [`GET /api/bottles`](#get-apibottles) gives it, with its `definition`, `storageCase` and `origin`.
  An empty case gives `[]`.
- **Errors:** `404 not_found` when the case does not exist.

### `GET /api/storage-cases/{id}/inventory`

Gives what counting the bottles of a case takes, in one answer: the bottles that the case holds, and
the label of every other bottle, whatever its availability, to recognise any code scanned. The app
loads it to count a case.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with:
  - `bottles`: the bottles of the case, as
    [`GET /api/storage-cases/{id}/bottles`](#get-apistorage-casesidbottles) lists them;
  - `labels`: the other bottles that have a barcode, in no particular order. To stay small with
    thousands of bottles, each is an array: `barcode`, the last 4 characters of its
    `id`, `vintage` (or `null`), the position of
    its wine in `wines`, the name of its format, the position of its case in `cases` (or `null`), and
    its `availability`. Positions start at 0. A bottle out of the cellar or drunk gives the case it
    keeps, even when it is the case counted. [`GET /api/bottles?barcode=…`](#get-apibottles) gives
    the bottle in full;
  - `wines`: the wines of these labels, each with its `name`, `producer` (or `null`) and `color`;
  - `cases`: the cases of these labels, each with its `id` and `name`.
- **Errors:** `404 not_found` when the case does not exist.

```json
{
  "bottles": [],
  "labels": [
    ["CELLAR0001", "8522", 2015, 0, "Bottle", 0, "available"],
    ["CELLAR0002", "6f10", null, 0, "Bottle", null, "consumed"]
  ],
  "wines": [{ "name": "Château Margaux", "producer": null, "color": "Red" }],
  "cases": [{ "id": "5da8a7f8-…", "name": "A1" }]
}
```

### `GET /api/storage-cases/{id}/capacity`

Tells how full a case is, counting its available bottles only.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with `storageCase` (`id`, `name`, `capacity`), `currentCount` (available
  bottles in the case), `availableSpots` (capacity minus `currentCount`, never below 0), `isFull`
  (`currentCount` ≥ capacity) and `capacity` (the same as `storageCase.capacity`). A case can hold
  more bottles than its capacity, for example after an import.
- **Errors:** `404 not_found` when the case does not exist.

```json
{
  "storageCase": { "id": "9a1e…", "name": "Rack1", "capacity": 12 },
  "currentCount": 4,
  "availableSpots": 8,
  "isFull": false,
  "capacity": 12
}
```

### `GET /api/storage-occupancy`

Gives the number of available bottles in each case, in one call.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with an object that maps the id of each case holding at least one available
  bottle to that number. A case with no available bottle is absent.
- **Errors:** none besides the common ones.

```json
{ "9a1e…": 4, "c3f0…": 6 }
```

## Barcodes and labels

Cellar can give each new bottle a barcode: a prefix of 0-6 letters, digits or `-`, then a number
padded with zeros, 10 characters in all (`WINE000042`). The settings are under
`/api/admin/barcode-settings`. Bottles may also hold other codes, typed by hand or imported.

A generated code of a prefix starts with the prefix exactly, capitals included (`wine000042` is not
a code of `WINE`), followed by digits only, 10 characters in all, or 13 for the codes generated
before September 2025 (with an empty or digits-only prefix, a 13-character code counts only when its
number fits after the prefix in 10 characters, so that an EAN-13 typed by hand does not). A prefix
therefore shares its numbers with the longer prefixes that add digits to it: `CV10000001` is a
generated code of both `CV1` and `CV`, and `1230000002` of both `123` and the empty prefix.

The CSV files of this group have one header line and one line per code, with these columns:
`barcode,wine_name,producer,appellation,vintage,wine_type,color,location`, where `location` is the
name of the bottle's case: empty for a `consumed` bottle, which keeps the case it was in without
being there. A field that holds a comma, a quote or a line break is quoted. Each line
ends with `\n`. A text that a spreadsheet would run as a formula gets a leading `'` and is quoted:
one that starts with `=`, `@`, a tab or a carriage return, or with `+` or `-` unless only ASCII
letters, digits and dashes follow, and one that already starts with `'` before one of these.

### `GET /api/barcode/stats`

Counts the bottles with a code of the configured prefix, and gives the number the next generated
code will get.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with `totalWithBarcode`, `nextNumber` and `prefix`.
  - With automatic barcodes on: `totalWithBarcode` is the number of bottles, of any availability,
    with a generated code of the prefix; `nextNumber` is the number of the next code, which may be
    past the last number the prefix allows (this route does not refuse it,
    `GET /api/admin/next-barcode` does).
  - With automatic barcodes off: `{ "totalWithBarcode": 0, "nextNumber": null, "prefix": "…" }`.
- **Errors:** none besides the common ones.

```json
{ "totalWithBarcode": 41, "nextNumber": 42, "prefix": "WINE" }
```

### `GET /api/barcode/stats-manual`

Counts every bottle with a barcode, whatever its prefix and whatever the settings.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with `{ "totalWithBarcode": <number> }`; bottles of any availability count.
- **Errors:** none besides the common ones.

```json
{ "totalWithBarcode": 57 }
```

### `GET /api/barcode/export-all`

Downloads a CSV file of the bottles with a generated code of the configured prefix. Despite its URL,
it does not export every bottle with a barcode (that is `GET /api/barcode/export-manual`).

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with the CSV file, `Content-Type: text/csv` and
  `Content-Disposition: attachment` with the file name
  `all_bottles_with_barcodes_<prefix>_<timestamp in ms>.csv`. One line per bottle, of any
  availability, sorted by barcode.
- **Errors:** `409 barcode_generation_off` when automatic barcodes are off; `409 nothing_to_export`
  when no bottle has a code of the prefix.

```csv
barcode,wine_name,producer,appellation,vintage,wine_type,color,location
WINE000001,Château Margaux,Château Margaux,Margaux,2015,Still,Red,Rack1
```

### `GET /api/barcode/export-manual`

Downloads a CSV file of every bottle with a barcode, whatever its prefix, whatever the settings.
Despite its URL, it is not limited to codes typed by hand.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with the CSV file, `Content-Type: text/csv` and
  `Content-Disposition: attachment` with the file name
  `all_bottles_with_manual_barcodes_<timestamp in ms>.csv`. One line per bottle, of any
  availability, sorted by barcode.
- **Errors:** `409 nothing_to_export` when no bottle has a barcode.

### `POST /api/barcode/csv`

Downloads a CSV file of a range of generated codes, for label software. A code that a bottle already
has is filled in with its wine; the other lines hold only the code.

- **Session:** required.
- **Body:** JSON:
  - `startNumber`: integer ≥ 1, required.
  - `count`: integer 1-1000, required.
  - `prefix`: string, at most 100 characters, optional. Read only while automatic barcodes are off;
    otherwise the configured prefix is used and this field is ignored.
- **Response:** `200` with the CSV file, `Content-Type: text/csv` and
  `Content-Disposition: attachment` with the file name
  `barcodes_<prefix>_<startNumber>_<count>_<timestamp in ms>.csv`. One line per code of the range,
  in order.
- **Errors:**
  - `422 barcode_out_of_range` when the range goes past the last number the prefix allows; `details`
    is `{ "min": 1, "max" }`.
  - `422 barcode_prefix_required` when automatic barcodes are off and `prefix` is missing or empty.
  - `422 invalid_barcode_prefix` when automatic barcodes are off and `prefix` is not 0-6 letters,
    digits or `-` (over 100 characters, `422 invalid_body`).
  - `409 barcode_prefix_too_long` when automatic barcodes are on and the configured prefix is longer
    than 6 characters (a prefix saved before prefixes were checked).

```json
{ "startNumber": 1, "count": 3 }
```

```csv
barcode,wine_name,producer,appellation,vintage,wine_type,color,location
WINE000001,Château Margaux,,Margaux,2015,Still,Red,
WINE000002,Château Margaux,,Margaux,2015,Still,Red,
WINE000003,,,,,,,
```

### `POST /api/barcode/pdf-labels`

Downloads a PDF of labels for a range of generated codes, laid out on pages.

- **Session:** required.
- **Body:** JSON, the [label layout fields](#label-layout-fields) and the range of
  `POST /api/barcode/csv` (`startNumber`, `count`, `prefix`), with these differences from a preset:
  - `name` and `description` are not read.
  - `labelPadding`, `horizontalSpacing` and `verticalSpacing` are optional, default 2.
  - `codeType` is optional, default `barcode`; `showCodeValue` is optional, default `true`.
- **Response:** `200` with the PDF, `Content-Type: application/pdf` and
  `Content-Disposition: attachment` with the file name
  `labels_<prefix>_<startNumber>_<count>_<timestamp in ms>.pdf`. Labels fill each page row by row; a
  new page starts when one is full.
- **Errors:**
  - `422 barcode_out_of_range`, `422 barcode_prefix_required`, `422 invalid_barcode_prefix`,
    `409 barcode_prefix_too_long`: as for `POST /api/barcode/csv`.
  - `422 labels_do_not_fit` when not one label fits on the page with these margins; no `details`.
  - `422 label_too_small` when a label is too small for its code to be read; `details.issues` lists
    each blocking issue as `{ "code", "blocking": true, "values": { "actual", "limit" } }` (sizes in
    mm). The codes are `module_width_below_minimum` (bar width under 0.33 mm),
    `height_below_minimum` (barcode height, label height minus twice the padding and the 5 mm of
    the code value when `showCodeValue` is true, under 10 mm) and
    `qr_size_below_minimum` (QR code side under 10 mm).
  - `409 barcode_not_encodable`, with `codeType: barcode`, when the configured prefix holds a
    character that Code 128 cannot encode (a prefix saved before prefixes were checked).
  - The range and prefix are checked before the layout.

```json
{
  "startNumber": 1,
  "count": 24,
  "pageFormat": "A4",
  "labelWidth": 63.5,
  "labelHeight": 33.9,
  "marginTop": 12.9,
  "marginLeft": 7.2,
  "marginBottom": 12.9,
  "marginRight": 7.2,
  "codeType": "barcode"
}
```

With `"labelHeight": 18` instead, the barcode is 9 mm high (18 mm, minus 2 × 2 mm of padding and
5 mm for the code value), and the answer is `422`:

```json
{
  "error": {
    "code": "label_too_small",
    "message": "The labels are too small for their code: height_below_minimum",
    "details": {
      "issues": [
        { "code": "height_below_minimum", "blocking": true, "values": { "actual": 9, "limit": 10 } }
      ]
    }
  }
}
```

## Barcode settings

### `GET /api/admin/barcode-settings`

Reads the barcode settings.

- **Session:** required.
- **Body:** none.
- **Response:** `200` with `autoGeneration` (whether new bottles get a code), `prefix` and
  `startNumber`. A new installation starts with
  `{ "autoGeneration": true, "prefix": "WINE", "startNumber": 1 }`.
- **Errors:** none besides the common ones.

```json
{ "autoGeneration": true, "prefix": "WINE", "startNumber": 1 }
```

### `PUT /api/admin/barcode-settings`

Saves the three barcode settings, all or none, as given. With automatic barcodes on, the answer
tells whether the sequence will go on past the requested start number, because codes from it are
already used.

- **Session:** required.
- **Body:** JSON, every field required:
  - `autoGeneration`: boolean.
  - `prefix`: string of 0-6 letters, digits or `-` (`^[A-Za-z0-9-]{0,6}$`), checked even when
    `autoGeneration` is `false`.
  - `startNumber`: integer from 1 to the last number the prefix allows
    (`10^(10 - prefix length) - 1`: 9999 for a 6-character prefix).
- **Response:** `200` with the settings as saved, as
  [`GET /api/admin/barcode-settings`](#get-apiadminbarcode-settings) gives them, and
  `conflictInfo`. `conflictInfo` is `null` when
  `autoGeneration` is `false`; otherwise it holds `hasConflict` (whether the next code is past
  `startNumber`), `requestedStart`, `actualNext` (the number the next bottle will get) and
  `nextBarcode` (its code). The saved `startNumber` is the requested one, not `actualNext`.
- **Errors:**
  - `422 invalid_barcode_prefix` when the prefix breaks the rule above (over 100 characters,
    `422 invalid_body`).
  - `422 barcode_out_of_range` when `startNumber` is past the last number of the prefix; `details`
    is `{ "min": 1, "max" }`.
  - `409 barcode_range` when automatic barcodes are on and the prefix has no number left after the
    codes already given; nothing is saved.

```json
{ "autoGeneration": true, "prefix": "WINE", "startNumber": 3 }
```

```json
{
  "autoGeneration": true,
  "prefix": "WINE",
  "startNumber": 3,
  "conflictInfo": {
    "hasConflict": true,
    "requestedStart": 3,
    "actualNext": 8,
    "nextBarcode": "WINE000008"
  }
}
```

### `GET /api/admin/next-barcode`

Gives the code that the next new bottle will get, without reserving it.

- **Session:** required.
- **Body:** none.
- **Response:** `200` with `{ "barcode", "nextNumber", "prefix" }`. The next number comes after the
  last number given with this prefix (even to a bottle since deleted), after the highest generated
  code of the prefix in the cellar, and is at least `startNumber`.
- **Errors:**
  - `409 barcode_generation_off` when automatic barcodes are off.
  - `409 barcode_range` when the prefix has no number left.
  - `409 barcode_prefix_too_long` when the configured prefix is longer than 6 characters (a prefix
    saved before prefixes were checked): change it in the settings.

```json
{ "barcode": "WINE000042", "nextNumber": 42, "prefix": "WINE" }
```

## Label presets

A label preset saves a page layout for the labels of `POST /api/barcode/pdf-labels`. A preset must
print as it is saved: `POST` and `PUT` refuse a layout that the PDF route would refuse, with the
same errors.

#### Label layout fields

The body of `POST /api/admin/label-presets` and `PUT /api/admin/label-presets/{id}`; sizes are in
mm:

- `name`: string, required, trimmed, 1-500 characters, unique among presets.
- `description`: string, optional, at most 500 characters; empty or missing is saved as `null`.
- `pageFormat`: required, one of `A4`, `A3`, `Letter`, `Legal`.
- `labelWidth`, `labelHeight`: numbers, required, greater than 0, at most 500.
- `marginTop`, `marginLeft`, `marginBottom`, `marginRight`: numbers, required, 0-500.
- `labelPadding`: number, required, 0-500. The space inside each label.
- `horizontalSpacing`, `verticalSpacing`: numbers, required, 0-500. The gap between two labels.
- `codeType`: required, `barcode` (Code 128) or `qrcode`.
- `showCodeValue`: boolean, required. Prints the code under it.
- `showBorder`: boolean, optional, default `false`. Draws a light gray outline around each label.

Numbers must be JSON numbers: `"2"` is refused.

A preset as the API answers it has these fields, plus `id`, `createdAt`, `updatedAt`, and `padding`,
an older column that always holds the same value as `labelPadding`.

### `GET /api/admin/label-presets`

Lists the label presets.

- **Session:** required.
- **Body:** none.
- **Response:** `200` with an array of presets, ordered by name.
- **Errors:** none besides the common ones.

```json
[
  {
    "id": "7d2b…",
    "name": "Shelf labels",
    "description": null,
    "pageFormat": "A4",
    "labelWidth": 90,
    "labelHeight": 30,
    "marginTop": 10,
    "marginLeft": 10,
    "marginBottom": 10,
    "marginRight": 10,
    "padding": 2,
    "labelPadding": 2,
    "horizontalSpacing": 2,
    "verticalSpacing": 2,
    "codeType": "barcode",
    "showCodeValue": true,
    "showBorder": false,
    "createdAt": "2026-10-17T15:06:53.000Z",
    "updatedAt": "2026-10-17T15:06:53.000Z"
  }
]
```

### `POST /api/admin/label-presets`

Creates a label preset.

- **Session:** required.
- **Body:** JSON, the [label layout fields](#label-layout-fields).
- **Response:** `201` with the preset.
- **Errors:**
  - `409 duplicate_name` when another preset has this name.
  - `422 labels_do_not_fit` when not one label fits on the page with these margins; no `details`.
  - `422 label_too_small` when a label is too small for its code to be read; `details.issues` lists
    each blocking issue, as for [`POST /api/barcode/pdf-labels`](#post-apibarcodepdf-labels)
    (`module_width_below_minimum`, `height_below_minimum`, `qr_size_below_minimum`).
  - Nothing is saved on an error.

```json
{
  "name": "Shelf labels",
  "pageFormat": "A4",
  "labelWidth": 90,
  "labelHeight": 30,
  "marginTop": 10,
  "marginLeft": 10,
  "marginBottom": 10,
  "marginRight": 10,
  "labelPadding": 2,
  "horizontalSpacing": 2,
  "verticalSpacing": 2,
  "codeType": "barcode",
  "showCodeValue": true
}
```

### `GET /api/admin/label-presets/{id}`

Reads one label preset.

- **Session:** required.
- **Body:** none.
- **Response:** `200` with the preset.
- **Errors:** `404 not_found` when the preset does not exist.

### `PUT /api/admin/label-presets/{id}`

Replaces every field of a label preset: a field left out takes its default, so `showBorder` goes
back to `false` and `description` to `null` when they are not sent.

- **Session:** required.
- **Body:** JSON, the [label layout fields](#label-layout-fields).
- **Response:** `200` with the preset.
- **Errors:** `404 not_found` when the preset does not exist; `409 duplicate_name` when another
  preset has this name; `422 labels_do_not_fit` or `422 label_too_small` for a layout the PDF would
  refuse, as for [`POST /api/admin/label-presets`](#post-apiadminlabel-presets). The preset is
  looked up first: a preset that does not exist gets the `404`, whatever the body holds. Nothing is
  saved on an error.

### `DELETE /api/admin/label-presets/{id}`

Deletes a label preset.

- **Session:** required.
- **Body:** none.
- **Response:** `204` with no body.
- **Errors:** `404 not_found` when the preset does not exist.

## OpenAPI description

### `GET /api/openapi.json`

The OpenAPI 3.1 description of this API, as the running version gives it: the same document as
[openapi.json](openapi.json) for that version.

- **Session:** not needed.
- **Body:** none.
- **Response:** `200` with the description, as JSON.

```sh
curl -s "$CELLAR/api/openapi.json" -o openapi.json
```

## Backups

Backups and exports are zip files kept in the data folder of the server (`DATA_DIR`). A backup holds
the database as `cellar.db` and the wine images in `images/`; an export holds the rows of every
table as `cellar-export.json` and the images in `images/`. Their names start with `cellar-backup-`
or `cellar-export-` and end with a timestamp such as `2026-10-17T15-06-10-123` (UTC) and `.zip`.

### `GET /api/admin/list-backups`

Lists the backups and exports in the data folder, newest first.

- **Session:** required.
- **Body:** none.
- **Response:** `200` with `{ "backups": [...] }`. Each file has:
  - `filename`: the name to pass to the download and delete routes.
  - `size`: in bytes.
  - `created`: the date the file was last written.
  - `type`: `manual-backup`, `manual-export`, `automatic-backup-internal`,
    `automatic-export-internal`, `automatic-backup-cron`, `automatic-export-cron`, or for the backup
    that Cellar makes first, `safety-backup-restore` (before a restore), `safety-backup-reset`
    (before a wipe) or `safety-export-import` (before a JSON import). The safety backups are not
    automatic (`isAutomatic: false`), and neither is a manual backup named `auto`, a name that
    older versions accepted.
  - `isDatabase` (a backup), `isExport` (an export), `isAutomatic`, and `isZip`, always `true`.
- **Errors:** none besides the common ones.

```json
{
  "backups": [
    {
      "filename": "cellar-backup-auto-cron-2026-10-17T03-00-00-412.zip",
      "size": 5242880,
      "created": "2026-10-17T03:00:01.000Z",
      "type": "automatic-backup-cron",
      "isDatabase": true,
      "isAutomatic": true,
      "isExport": false,
      "isZip": true
    }
  ]
}
```

### `POST /api/admin/create-backup`

Writes a backup of the database and the images in the data folder.

- **Session:** required.
- **Body:** none, or JSON:
  - `name`: string, optional, at most 150 bytes in UTF-8 (an accented letter takes 2, an emoji 4),
    trimmed. The file is then named `cellar-backup-<name>-<timestamp>.zip`, otherwise
    `cellar-backup-<timestamp>.zip`. A name that is `auto` or starts with `auto-` (reserved for
    automatic backups), that holds `/`, `\` or a control character, or that is longer, is refused.
- **Response:** `201` with `success: true`, an English `message`, the `filename` and `size`
  (bytes) of the new file, and `restorable`: `false` when the backup is larger than a restore
  accepts (2 GiB uncompressed or 10,000 files). Such a backup is written anyway, as it holds the
  data, and can be restored by hand (see README-Docker).
- **Errors:** `422 invalid_file_name` for a name that cannot be used, with
  `details: { "kind": "reserved" }` when it is kept for automatic backups.

```json
{
  "success": true,
  "message": "Database backup with images created successfully",
  "filename": "cellar-backup-before-move-2026-10-17T15-06-10-123.zip",
  "size": 5242880,
  "restorable": true
}
```

### `POST /api/admin/create-export`

Writes an export of every table, as JSON, with the images, in the data folder. The JSON import reads
it back.

- **Session:** required.
- **Body:** none, or JSON `{ "name": … }`, with the same rules as for
  [`POST /api/admin/create-backup`](#post-apiadmincreate-backup). The file is named
  `cellar-export-<name>-<timestamp>.zip`, or `cellar-export-<timestamp>.zip`.
- **Response:** `201` with `success: true`, an English `message`, `files.zip` (the `filename` and
  `size` of the new file), `recordCount`, the number of rows exported, and `restorable`: `false`
  when the export is larger than an import accepts (2 GiB uncompressed or 10,000 files), which
  cannot then import it.
- **Errors:** `422 invalid_file_name` for a name that cannot be used, with
  `details: { "kind": "reserved" }` when it is kept for automatic exports.

```json
{
  "success": true,
  "message": "Full export with JSON and images created successfully",
  "files": { "zip": { "filename": "cellar-export-2026-10-17T15-06-10-123.zip", "size": 4194304 } },
  "recordCount": 1834,
  "restorable": true
}
```

### `GET /api/admin/download-backup`

Downloads a backup or an export.

- **Session:** required.
- **Query:** `filename`: the name of the file, as `GET /api/admin/list-backups` gives it, as the
  other backup routes take it. Older versions took `file`, which now answers `422`.
- **Body:** none.
- **Response:** `200` with the zip, `Content-Type: application/zip`, its `Content-Length`, and
  `Content-Disposition: attachment` with its name (in `filename*` too, for names outside ASCII).
- **Errors:** `422 invalid_body` when `filename` is missing or is not the name of a backup or an
  export (`cellar-backup-…zip` or `cellar-export-…zip`, without a path); `404 not_found` when there
  is no such file.

```bash
curl -fsS -b cookies.txt -OJ "$CELLAR/api/admin/download-backup?filename=cellar-backup-2026-10-17T15-06-10-123.zip"
```

### `DELETE /api/admin/delete-backup`

Deletes a backup or an export from the data folder.

- **Session:** required.
- **Body:** JSON:
  - `filename`: string, required: the name of the file, as `GET /api/admin/list-backups` gives it.
- **Response:** `204` with no body.
- **Errors:** `422 invalid_body` when `filename` is not the name of a backup or an export
  (`cellar-backup-…zip` or `cellar-export-…zip`, without a path); `404 not_found` when there is no
  such file.

```json
{ "filename": "cellar-backup-2026-10-17T15-06-10-123.zip" }
```

#### The zip of a restore or an import

`POST /api/admin/restore` and `POST /api/admin/import-json` take their zip in one of two ways,
chosen by the `Content-Type` of the request:

- **A file of the list**, as JSON (`Content-Type: application/json`):
  `{ "filename": "cellar-backup-2026-10-17T15-06-10-123.zip" }`, the `filename` that
  [`GET /api/admin/list-backups`](#get-apiadminlist-backups) gives, as for
  [`DELETE /api/admin/delete-backup`](#delete-apiadmindelete-backup). The server reads the file
  where it is: nothing is uploaded, the 500 MB limit does not apply, and the file stays in the list.
  Errors:
  - `422 invalid_body` when `filename` is missing, or is not the name of a backup or an export
    (`cellar-backup-…zip` or `cellar-export-…zip`, without a path);
  - `404 not_found` when there is no such file;
  - `400 malformed_body` for a body that is not JSON, `413 body_too_large` for one over 1 MB.
- **An upload**, as the raw body (`Content-Type: application/zip`): the bytes of the zip, at most
  500 MB, which the server writes to disk as they arrive. Errors:
  - `413 body_too_large` before anything is read when `Content-Length` announces more than 500 MB,
    and as soon as the body passes 500 MB when the request sends no `Content-Length`; what was
    written is removed;
  - `400 malformed_body` when the body cannot be read to its end, for example when the client goes
    away;
  - an empty body is not a zip: it gets the `422` of the route (`invalid_backup` with
    `unreadable_zip`, or `invalid_export` with `unreadable`).

Any other `Content-Type`, the `multipart/form-data` form that older versions took included,
gets `400 malformed_body` (or SvelteKit's `403` for a form sent without an `Origin` header). Neither
way needs an `Origin` header (see [Origin check](#origin-check)).

```bash
# A backup of the list
curl -fsS -b cookies.txt -H 'Content-Type: application/json' \
  -d '{"filename":"cellar-backup-2026-10-17T15-06-10-123.zip"}' "$CELLAR/api/admin/restore"

# A zip from this computer
curl -fsS -b cookies.txt -H 'Content-Type: application/zip' \
  --data-binary @cellar-backup-2026-10-17T15-06-10-123.zip "$CELLAR/api/admin/restore"
```

### `POST /api/admin/restore`

Replaces the database with that of a backup zip, copies its images into the image folder over the
files of the same name, and deletes the files of the image folder, hidden ones aside, that no image
of the restored database names, even those that are not images. The current data, images
included, is first saved in a pre-restore backup.

- **Session:** required.
- **Body:** the backup zip, by its file name or as an upload: see
  [The zip of a restore or an import](#the-zip-of-a-restore-or-an-import). It must hold `cellar.db`;
  its images in `images/` are restored too.
- **Response:** `200` with:
  - `success: true` and an English `message`.
  - `restored`: `{ "database": true, "images": <whether at least one image was copied> }`, `images`
    being `false` when the copy failed (see `imagesCopyFailed`). Only the JPEG, PNG, WebP and GIF
    images of `images/` are copied, those of up to 20 MB without their metadata since 1.14.0, as
    [`POST /api/upload/image`](#post-apiuploadimage) stores them: the short video or the HDR data that
    some phones add to a photo goes too.
  - `imagesCopyFailed`: `true` when the database was restored but its images could not be copied;
    the pre-restore backup still holds the former images.
  - `backup`: the name of the pre-restore backup, `cellar-backup-pre-restore-<timestamp>.zip`.
- What stays as it was: the access code, the automatic backup settings and the backup token, the
  MCP tokens with their names and rights, and the upgrade actions. A token that the backup holds and
  that was revoked since does not come back. The upgrade actions of the versions between the
  backup's and this one are added to the list, with `mayBeDone: true`, unless it holds them already.
  Every session but the caller's ends.
- Each barcode prefix keeps the higher of its last numbers given, that of the backup and that of
  the current data, so that no number printed since the backup is given again.
- The database of a backup from an earlier version is upgraded as the server upgrades its own:
  when the backup predates these changes, the line breaks of notes and descriptions become LF, a
  note or a description of more than 5,000 characters is cut to 5,000 characters, and a negative
  purchase price or current value is removed and written into the bottle's notes.
- While the restore runs, other writes get `503 writes_held`.
- **Errors:**
  - `422 invalid_backup` when the file is not a backup this version can restore. `details` has
    `problem` (`unreadable_zip`, `no_database`, `not_sqlite`, `damaged`, `not_cellar`,
    `no_migrations` or `unknown_version`), `reason` (English), and `version` for `unknown_version`.
    A backup of the list that is refused stays in the list.
  - The errors of [the zip](#the-zip-of-a-restore-or-an-import): `400`, `404`, `413` and
    `422 invalid_body`.
  - `409 backup_refused` for a backup from a newer version, or from before a mandatory upgrade stop
    that this version passed. `details` is `{ "kind": "newer", "backupVersion", "currentVersion" }`
    or `{ "kind": "mandatory_stop", "backupVersion", "orOlder", "stopVersion", "currentVersion" }`.
  - `500 pre_restore_backup_failed` when the current data could not be backed up: nothing was
    restored.
  - `503 writes_held` when another restore, a JSON import or a wipe is running.
  - The data is not touched before the checks behind `invalid_backup` and `backup_refused` pass.

```json
{
  "success": true,
  "message": "Database and images restored successfully from ZIP file. Images were restored.",
  "restored": { "database": true, "images": true },
  "imagesCopyFailed": false,
  "backup": "cellar-backup-pre-restore-2026-10-17T15-10-02-871.zip"
}
```

### `POST /api/admin/import-json`

Replaces every row of the cellar with those of an export zip, after saving the current data in a
pre-import export. After a successful import and complete image copy, Cellar removes obsolete
photos that the old image catalogue listed. It leaves unrelated files alone and skips cleanup
if photos are missing from the export, have ambiguous names or could not be copied.
The pre-import export retains the old photos.

- **Session:** required.
- **Body:** the export zip, as [`POST /api/admin/create-export`](#post-apiadmincreate-export) writes
  it, by its file name or as an upload: see
  [The zip of a restore or an import](#the-zip-of-a-restore-or-an-import). Its JSON file must have a
  `data` object with the rows of all 13 tables of an export (`countries`, `regions`, `appellations`,
  `wineClassifications`, `wineTypes`, `wineColors`, `wineFormats`, `origins`, `storageContainers`,
  `storageCases`, `wineImages`, `wineDefinitions`, `wineBottles`), and of `winePhotos`, the other
  photos of the wines, and `wishes`, the wishlist, which exports of versions before 1.3.0 lack, and
  `producers`, which exports of versions before 1.8.0 lack; its images in `images/` are copied too,
  without their metadata as [a restore](#post-apiadminrestore) does.
  A wine of such an export names its producer by its `producer` text: the import makes the
  producers of these names as the upgrade does (see [Producers](#producers)), and gives a wine the
  producer of the export whose name is its own in any spelling.
- **Response:** `200` with:
  - `success: true` and an English `message`.
  - `recordCount`: the number of rows imported.
  - `exportedAt` and `version`: those the export records.
  - `restored`: `{ "database": true, "images": <whether images were copied> }`.
  - `imagesCopyFailed`: `true` when the rows were imported but the images could not be copied.
  - `backup`: the name of the pre-import export, `cellar-export-pre-import-<timestamp>.zip`.
- The import is all or nothing: a refused row leaves the data as it was. Settings, sessions and
  label presets are not part of an export and stay. The line breaks of notes and descriptions become
  LF, and a note or a description of more than 5,000 characters, from an export of an older
  version, is cut to 5,000 characters, as the upgrade cuts those of the database. A name, a wine
  type or colour, or a producer over 500 characters and a grape variety over 100, which versions
  before 1.1.0 took because they counted an emoji as one character, is cut to its limit, never in
  the middle of an emoji. Two names that become the same once cut answer `422 export_refused`, as
  any two rows of the same name do. A case name is never cut, as it ends with the case's suffix: it
  is its container's name followed by its suffix, so it may have 550 characters. A case of a
  container of more than 275 emoji, which 1.0.0 took, refuses the import (`422 invalid_export`,
  `invalid_row`): restore a backup zip instead, which keeps it whole. A negative purchase price or
  current value is removed and written into the bottle's notes, as the upgrade of an older database
  does. A wine color without `hex`, from an export of a version before 1.4.0, gets the colour of
  its name, as the upgrade gives it (see [reference tables](#reference-tables)). A bottle of an
  export made before 1.6.0 has no `drinkFrom`, and gets none. A bottle whose drinking window ends
  before it starts refuses the import (`422 invalid_export`, `invalid_row`, the problem being
  `invalid` in the column `drinkFrom`), as the bottle routes refuse it. While the import runs, other
  writes get `503 writes_held`.
- **Errors:**
  - `422 invalid_export` when the file is not an export this version can import. `details` has
    `problem` (`unreadable`, `incomplete` with `tables`, the missing ones as one comma-separated
    string, or `invalid_row` with `table`, `row`, numbered from 1, and `problems`, as in the
    `errors` of the CSV import) and `reason` (English).
  - `422 export_refused` when the database refuses a row. `details` has `rule` (`duplicate_region`,
    `duplicate_appellation`, `duplicate_barcode`, `duplicate_container`, `duplicate_case`,
    `missing_reference` or `other`) and `reason`. An export made by an older version can hold
    containers, or cases of a container, of the same name: restore a backup zip instead, which the
    upgrade repairs.
  - `500 pre_import_backup_failed` when the current data could not be exported first: nothing was
    imported.
  - `500 internal_error` when the server cannot extract the export, such as on a full disk:
    nothing was imported.
  - The errors of [the zip](#the-zip-of-a-restore-or-an-import): `400`, `404`, `413` and
    `422 invalid_body`. An export of the list that is refused stays in the list.
  - `503 writes_held` when a restore, another import or a wipe is running.

```json
{
  "success": true,
  "message": "JSON import completed successfully. 1834 records imported. Previous data exported as backup. Images were also restored.",
  "recordCount": 1834,
  "exportedAt": "2026-10-17T15:06:10.123Z",
  "version": "1.0",
  "restored": { "database": true, "images": true },
  "imagesCopyFailed": false,
  "backup": "cellar-export-pre-import-2026-10-17T15-12-40-005.zip"
}
```

### `POST /api/admin/wipe-database`

Deletes every wine, bottle, image (row and file), storage container and case, and every reference
list, then inserts the default data again, after a backup. Settings, label presets and sessions
stay.

- **Session:** required.
- **Body:** none.
- While the backup and the wipe run, other writes get `503 writes_held`.
- **Response:** `200` with `{ "backup" }`: the file name of the backup made first,
  `cellar-backup-pre-reset-<timestamp>.zip`, as a restore and a JSON import give theirs.
- **Errors:** `503 writes_held` when a restore, a JSON import or another wipe is running.
  `500 wipe_failed` when the default data cannot be inserted: nothing was changed.
  `details` has `files` (the CSV files at fault, as one comma-separated string), `fixable` (whether
  they are copies in the `csv-imports` folder, which can be fixed or deleted), `folder` and
  `reason`.

```json
{ "backup": "cellar-backup-pre-reset-2026-10-17T15-20-00-000.zip" }
```

## Automatic backups

### `GET /api/admin/backup-settings`

Reads the settings of the automatic backups.

- **Session:** required.
- **Body:** none.
- **Response:** `200` with:
  - `autoBackupEnabled`: boolean.
  - `autoBackupInterval`: hours between two backups, 1 to 168 (default 24).
  - `autoBackupKeepCount`: how many automatic backups, and as many automatic exports, are kept (1 to
    50, default 7).
  - `autoBackupMode`: `internal` (the server plans the backups) or `cron` (an external cron job
    calls [`POST /api/admin/auto-backup`](#post-apiadminauto-backup)).
  - `autoExportIncludeImages`: whether automatic JSON exports also copy images (boolean, default
    `false`; the automatic database backup always includes them).
  - `lastAutoBackup`: the date of the last automatic backup, or `""` before the first.
  - `hasBackupToken`: whether a backup token exists. The token itself is never shown again.
- **Errors:** none besides the common ones.

```json
{
  "autoBackupEnabled": true,
  "autoBackupInterval": 24,
  "autoBackupKeepCount": 7,
  "lastAutoBackup": "2026-10-17T03:00:00.412Z",
  "autoBackupMode": "cron",
  "autoExportIncludeImages": false,
  "hasBackupToken": true
}
```

### `PUT /api/admin/backup-settings`

Saves the settings of the automatic backups. The next backup is planned with them at once.

- **Session:** required.
- **Body:** JSON:
  - `autoBackupEnabled`: boolean, required.
  - `autoBackupInterval`: integer 1-168, required.
  - `autoBackupKeepCount`: integer 1-50, required.
  - `autoBackupMode`: `internal` or `cron`, optional: left out, the stored mode stays.
  - `autoExportIncludeImages`: boolean, optional: left out, the stored choice stays.
- **Response:** `200` with the settings as saved, as
  [`GET /api/admin/backup-settings`](#get-apiadminbackup-settings) gives them.
- **Errors:** none besides the common ones.

```json
{
  "autoBackupEnabled": true,
  "autoBackupInterval": 24,
  "autoBackupKeepCount": 7,
  "autoBackupMode": "cron",
  "autoExportIncludeImages": false
}
```

### `POST /api/admin/backup-token`

Creates the token of the cron job, which replaces the earlier one, and returns it. It is shown this
once: only its hash is stored.

- **Session:** required.
- **Body:** none.
- **Response:** `200` with `{ "token": "<43 characters>" }`.
- **Errors:** none besides the common ones.

```json
{ "token": "q3J0c2V4YW1wbGUtdG9rZW4tbm90LWEtcmVhbC1vbmU" }
```

### `POST /api/admin/auto-backup`

Writes an automatic backup and an automatic export, then deletes the oldest automatic ones beyond
the number to keep. It is the route of the external cron job.

- **Session:** required, or the backup token from
  [`POST /api/admin/backup-token`](#post-apiadminbackup-token) as `Authorization: Bearer <token>`.
  The token opens this route only. The request has no body: send `Content-Type: application/json` or
  an `Origin` header (see [Origin check](#origin-check)).
- **Body:** none.
- **Response:** `200` with `success: true`, an English `message`, `files` (the names of the `backup`
  and the `export` written, `cellar-backup-auto-cron-<timestamp>.zip` and
  `cellar-export-auto-cron-<timestamp>.zip`) and `timestamp`, the date of the request.
- **Errors:** `409 cron_backups_disabled` unless automatic backups are enabled in the `cron` mode;
  nothing is written then. A missing or wrong token gets `401 unauthenticated`.

```bash
curl -fsS -X POST -H 'Authorization: Bearer <token>' -H 'Content-Type: application/json' \
  "$CELLAR/api/admin/auto-backup"
```

```json
{
  "success": true,
  "message": "Automatic backup and export completed successfully",
  "files": {
    "backup": "cellar-backup-auto-cron-2026-10-17T03-00-00-412.zip",
    "export": "cellar-export-auto-cron-2026-10-17T03-00-00-412.zip"
  },
  "timestamp": "2026-10-17T03:00:00.410Z"
}
```

## MCP access

Cellar serves an MCP server at `$CELLAR/mcp`, for the AI assistants of your network: a local model,
a command-line tool, a desktop app. Each one gets its own token, created in Admin › Settings › MCP
access or with the routes below, so that one can be revoked without cutting off the others. Only the
hash of a token and its last 4 characters are stored. The tokens belong to the installation: a
restore, a JSON import and a wipe leave them as they are, and no JSON or CSV export holds them.

- The assistant sends its token as `Authorization: Bearer <token>`, with every request to `/mcp`. A
  missing, wrong or revoked token gets `401 unauthenticated`, with a `WWW-Authenticate: Bearer`
  header. A session cookie does not open `/mcp`.
- A token opens `/mcp` only: sent to a route of this API, it counts for nothing, so a write or a
  route of `/api/admin` answers `401`.
- A token is read-only unless it was created with `write`, or given it since
  (`PATCH /api/admin/mcp-tokens/{id}`); its new rights apply to its next request. A read-only token
  may call the tools that read, and every tool that writes refuses. The admin (backups, restore,
  wipe, imports, access code) stays out of the MCP server.
- A write sent with an `Origin` header other than Cellar's URL gets `403 cross_site_request`, as on
  the API (see [Origin check](#origin-check)).

README-Docker says how to set up an assistant (see
[AI assistants (MCP)](../README-Docker.md#ai-assistants-mcp)).

### The MCP server

- **Transport:** Streamable HTTP, at `$CELLAR/mcp`. Every message is a `POST`; there are no
  sessions, so each request stands alone, and `GET` answers `405`. It serves the 2026-07-28
  revision of the protocol and the earlier ones (2024-10-07, 2024-11-05, 2025-03-26, 2025-06-18,
  2025-11-25): the client picks.
- **Instructions:** the answer to `initialize` gives the assistant `instructions`: what a wine, a
  producer and a bottle are, the units, which tool gives the ids that the others take, which tool
  to use for a bottle drunk or taken away, and how errors read.
- **Answers:** each tool declares the JSON Schema of its answer, its `outputSchema` in
  `tools/list`, and answers an object that follows it in `structuredContent`: every field is there,
  `null` when empty. A client that types the results of the tools, such as a « Code Mode » client
  that has the assistant write a program against them, reads these schemas. The answer also holds
  one text item with the same JSON, for the clients that read only the text, where the fields that
  are empty are left out. A tool that answered a list before 1.10.0 answers an object that holds it:
  `{ "bottles" }`, `{ "wines" }` or `{ "wishes" }`.
  Prices are in the currency of the cellar (the app shows euros), dates are `YYYY-MM-DD`. A
  bottle's `availability` is `available` (in the cellar), `out_of_cellar` or `consumed`, its
  `optimum` is the year it is at its best, and its `drinkFrom` and `drinkBefore` its drinking
  window, either one or both: the year (`YYYY`) or the month (`YYYY-MM`) from the start of which it
  can be drunk, and the one by the end of which to drink it.
- **Where a bottle is:** a bottle `available` gives its case as `location` (read tools) or `caseId`
  (write tools). A bottle `out_of_cellar` or `consumed` keeps the case it left, without taking a
  place there: it gives it as `formerLocation` or `formerCaseId` instead, so that an assistant does
  not read it as where the bottle is. `put_bottles_back` returns it there.
- **Errors:** a tool that cannot answer, for an unknown wine for example, answers `isError: true`,
  without `structuredContent`, with the reason as its text: the `message` that this API would
  answer for the same refusal, then, when the refusal has `details`, a second line `Details: `
  followed by them as JSON. The message names at most 10 unknown bottles; the details name them
  all:

  ```text
  No bottle with the id a, b, c, d, e, f, g, h, i, j and 2 more
  Details: {"ids":["a","b","c","d","e","f","g","h","i","j","k","l"]}
  ```

  `notes_too_long` gives `{ "ids", "bottles", "maximum" }`, `window_ends_before_start`
  `{ "bottles" }`, each bottle with the window refused, `duplicate_wish` the `wishId` already
  on the wishlist, `case_full` `{ "caseId", "caseName", "capacity", "bottles" }`, and
  `missing_reference` each unknown id of the first rejected row as `{ "field", "id" }`. The tool
  reports `wineId` for the API's `definitionId` and `caseId` for `storageCaseId`. If several cases
  in `add_bottles` no longer exist, it reports the first missing case in allocation order.
  Arguments that the tool refuses get `isError: true` with the reason.

- **Restore, import, wipe:** the tools go on reading meanwhile, like the `GET` routes of this API.
  A tool that writes refuses with the message of `503 writes_held` until it ends.
- **Annotations:** each tool tells the client whether it only reads (`readOnlyHint`), and a tool
  that writes whether it only adds (`destructiveHint: false`) and whether calling it twice changes
  nothing more (`idempotentHint`), so that the client can ask before a change.

The tools that read:

<!-- mcp:read -->

- `search_wines`: finds wines.
  - **Parameters:** `query`: string, optional, at most 500 characters: words that the wine must all
    hold, capitals, accents and the kind of apostrophe aside, in its name, producer, color, type, classification,
    appellation, region, country or grapes; `inCellarOnly`: boolean, default `false`; `limit`:
    integer from 1 to 200, default 50; `offset`: integer from 0, default 0, how many wines to skip,
    to read past `limit`.
  - **Answer:** `{ "total", "wines" }`: the wines found, by name then by id, from `offset`, `total` counting
    them all. Each wine has `id`, `name`, `producer` (its name) and `producerId`, `color`, `type`,
    `classification`, `appellation`, `region`, `country`, `rating`, `grapes`, its bottles in the
    cellar (`inCellar`) and out of it (`outOfCellar`), and the `vintages` of those in the cellar.
- `get_wine`: a wine with its bottles.
  - **Parameters:** `wineId`: string, required, as `search_wines` gives it.
  - **Answer:** the fields of a wine of `search_wines` from `id` to `grapes`, with `description`,
    `website` and `targetQuantity`, its bottles still owned in `bottles` and those drunk in
    `consumed`. Each bottle has `id`, `availability`, `vintage`, `optimum`, `drinkFrom`,
    `drinkBefore`, `format`, `location` (`container`, `case`) when it is in the cellar or
    `formerLocation` (the same) when it is not, `barcode`, `origin`, `purchasePrice`,
    `purchaseDate`, `currentValue`, `currentValueDate`, `consumedDate` and `notes`.
- `list_producers`: finds producers, the estates and houses of the wines.
  - **Parameters:** `query`: string, optional, at most 500 characters: words that the producer must
    all hold, capitals, accents and the kind of apostrophe aside, in its name, region or country; `limit` and `offset`, as
    for `search_wines`.
  - **Answer:** `{ "total", "producers" }`: the producers found, by name, from `offset`, `total`
    counting them all. Each producer has `id`, `name`, `region`, `country`, `wineCount`, its
    bottles in the cellar (`inCellar`) and those drunk (`consumed`).
- `get_producer`: a producer with its wines.
  - **Parameters:** `producerId`: string, required, as `list_producers` or the `producerId` of a
    wine gives it.
  - **Answer:** the fields of a producer of `list_producers`, with `countryId`, `regionId`,
    `website`, `contact` and `description` (its photo is left out), and its `wines`, by name, each
    with `id`, `name`, `color`, `type`, `classification`, `appellation`, `region`, `country`,
    `inCellar` and `consumed`.
  - **Refusals:** an unknown producer.
- `find_bottle_by_barcode`: the bottles of a barcode, whatever their availability.
  - **Parameters:** `barcode`: string, required, 1 to 1000 characters.
  - **Answer:** `{ "bottles" }`: bottles as in `get_wine`, each with its `wine` (`id`, `name`,
    `producer`, `color`, `type`): the code as given, then in other capitals, then the codes that
    end with it. `bottles` is empty when none has it.
- `get_statistics` takes no parameters and returns the answer of [`GET /api/statistics`](#get-apistatistics),
  including how many bottles contribute to the cellar value and how many lack a price.
- `list_bottles`: the bottles of the whole cellar, or of one case, by availability, by day and by
  optimum year: what is in case B2, what was drunk this month, what is out of the cellar, what was
  bought last year, what is at its best now.
  - **Parameters:** all optional: `caseId`: string (from `get_free_space`), only the bottles that
    the case holds, those in the cellar, as
    [`GET /api/storage-cases/{id}/bottles`](#get-apistorage-casesidbottles) lists them; an unknown
    id is refused (not found); `availability`: `available`, `out_of_cellar` or `consumed`, every
    bottle when left out; `consumedFrom` and `consumedTo`: `YYYY-MM-DD`, the days a bottle was drunk
    on, both included: a bottle without a `consumedDate`, so any bottle not drunk, is left out when
    either is given; `purchasedFrom` and `purchasedTo`: the same for the `purchaseDate`;
    `optimumFrom` and `optimumTo`: integers 0-9999, the years of the `optimum`, both included: a
    bottle without an optimum is left out when either is given; `limit`:
    integer from 1 to 200, default 50; `offset`: integer from 0, default 0, how many bottles to
    skip, to read past `limit`.
  - **Answer:** `{ "total", "bottles" }`: the bottles found, as `find_bottle_by_barcode` gives them,
    each with its `wine`, the latest drunk first, then the latest bought, then by the name of their
    wine, then by id, from `offset`; `total` counts them all.
- `list_bottles_to_drink`: the bottles in the cellar to drink soon and those ready to drink, as the
  page « To drink » of the app and [`GET /api/bottles/to-drink`](#get-apibottlesto-drink) list them.
  - **Parameters:** all optional: `rank`: `late`, `this_month`, `this_year`, `optimum_reached` or
    `ready`,
    only the bottles of that rank; `colorId`: string (from `list_choices`), only the bottles of
    wines of that color; an unknown id is refused (not found); `order`: `urgency` (default), the
    order of `GET /api/bottles/to-drink`, or `optimum`, the oldest `optimum` first, as the page of
    the bottles to drink sorts them: a tie keeps the order of urgency, and a bottle without an
    optimum comes last; `limit` and `offset`, as for `list_bottles`.
  - **Answer:** `{ "total", "bottles" }`: the bottles found, as `list_bottles` gives them, each
    with its `rank` (`late`, `this_month`, `this_year`, `optimum_reached`, `ready`), in the order
    asked, from `offset`; `total` counts them all.
- `get_wine_shortage`: no parameters; `{ "wines" }`: the wines below their target quantity, the
  largest shortage first, with `id`, `name`, `producer`, `color`, `type`, `appellation`, `region`,
  `country`, `targetQuantity`, `inCellar`, `missing` and `averagePrice`.
- `get_wishlist`: no parameters; `{ "wishes" }`: the [wishlist](#wishlist), the newest first: each
  wish has `id`, `quantity`, `note`, and either `text` (a wine not in the cellar yet) or `wine`
  (`id`, `name`, `producer`, `color`, `type`, `appellation`, `region`, `country`, and `inCellar`,
  its bottles in the cellar). Photos are left out.
- `get_free_space`: no parameters; `{ "capacity", "bottles", "free", "containers" }`: each container
  by the name the storage page shows, with its totals and its `cases` (`id`, `name`, `capacity`,
  `bottles`, `free`). A case holds its capacity in bottles in the cellar; one that holds more has
  no room left. The bottles out of the cellar or drunk that kept the case take no room there. The `id` of a case is what `list_bottles`, `add_bottles`, `move_bottles` and
  `put_bottles_back` take.
- `list_choices`: no parameters;
  `{ "formats", "colors", "types", "classifications", "origins", "countries", "regions" }`: the `id`
  and `name` of each row of these lists, sorted by name, each region with its `country` (its name),
  for the ids that `add_wine`, `update_wine`, `add_bottles` and `update_bottles` take, and the
  `countryId` and `regionId` of `create_producer` and `update_producer`.
- `search_appellations`: finds appellations, for the `appellationId` of `add_wine`.
  - **Parameters:** `query`: string, required, at most 500 characters: words that the appellation,
    its region and its country must all hold between them, capitals, accents and the kind of apostrophe aside.
  - **Answer:** `{ "total", "appellations" }`: at most 50 appellations, by name, each with `id`,
    `name`, `region` and `country`; `total` counts them all. A missing appellation is added in the
    app (Admin › Data).

The tools that write run only when the token may write (see [MCP access](#mcp-access)): a
read-only token gets `isError: true` with the text "This MCP token is read-only: changes can be
allowed in Cellar, under Admin › Settings › MCP access.", and nothing changes. They check their
arguments with the rules of the API and refuse an argument they do not know, so that a misspelt
one is not dropped; each one writes all or nothing.

<!-- mcp:write -->

- `add_wine`: creates a wine, without bottles.
  - **Parameters:** the [wine fields](#wine-fields) but `imageId`: `name`, `appellationId` (from
    `search_appellations`), `typeId` and `colorId` (from `list_choices`) required. Its producer is
    given by `producer`, a name: the producer of that name, capitals, accents and blanks aside, or a
    new one when none has it; or by `producerId` (from `list_producers` or `create_producer`); given
    both, they must name the same producer, or the call is refused.
  - **Answer:** the wine as `get_wine` gives it, with empty `bottles` and `consumed`.
- `create_producer`: adds a producer, without wines.
  - **Parameters:** `name`: string, required, 1-500 characters; and, optional, `countryId` and
    `regionId` (from `list_choices`: a region gives its country), `website` (an `http://` or
    `https://` URL), `contact` and `description` (strings of at most 5,000 characters).
  - **Answer:** the producer as `get_producer` gives it, with `created: true`. A producer that has
    the name already, capitals, accents and blanks aside, is answered instead, unchanged, with
    `created: false`: the other fields given are not applied, and `update_producer` changes them.
    No tool deletes or merges producers: they stay in the app.
  - **Refusals:** an unknown country or region, or a region that is not in the country given.
- `add_bottles`: adds bottles of a wine to the cellar, as
  [`POST /api/bottles`](#post-apibottles) does: `available`, each with the next barcode when
  automatic barcodes are on.
  - **Parameters:** `wineId`: string, required; `formatId`: string, required (from
    `list_choices`); `quantity`: integer 1-100, default 1; `caseId`: string, optional (from
    `get_free_space`), the `storageCaseId` of the bottles. Instead of `caseId`, give `allocations`
    as in `POST /api/bottles` to split the full quantity between cases. Optional fields include the
    [bottle fields](#bottle-fields) `vintage`, `optimum`, `drinkFrom`, `drinkBefore`, `originId`
    (from `list_choices`), `purchasePrice`, `purchaseDate`, `barcode` (with `quantity` 1 only) and
    `notes`.
  - **Answer:** `{ "bottles" }`: the bottles created, each with `id`, `wineId`, `availability`,
    `vintage`, `optimum`, `drinkFrom`, `drinkBefore`, `format`, `caseId` (or `formerCaseId` for a
    bottle not in the cellar, as in the answers of the tools below), `barcode`, `originId`,
    `purchasePrice`, `purchaseDate`, `currentValue`, `currentValueDate`, `consumedDate` and
    `notes`. An origin that `list_choices` lacks is added in the app; the description says to leave
    `originId` out meanwhile.
  - **Refusals:** those of `POST /api/bottles`, such as a case without room for them all, or a
    drinking window that ends before it starts.
  - Its description asks the assistant, when the wine is on the wishlist, to ask the user whether
    to remove it with `remove_wish`, as the app asks after the last bottle saved.
- `add_wish`: adds a wish to the [wishlist](#wishlist), as [`POST /api/wishes`](#post-apiwishes)
  does, without a photo.
  - **Parameters:** `wineId`: string (from `search_wines`), or `text`: string of 500 characters at
    most, one of the two; `quantity`: integer 1-10,000, optional; `note`: string, optional, at most
    5,000 characters.
  - **Answer:** the wish, as `get_wishlist` gives it.
  - **Refusals:** a wine already on the wishlist, or an unknown one.
- `remove_wish`: removes a wish from the wishlist, as
  [`DELETE /api/wishes/{id}`](#delete-apiwishesid) does.
  - **Parameters:** `wishId`: string, required, from `get_wishlist`.
  - **Answer:** `{ "removed": "<wishId>" }`.
  - **Refusals:** an unknown wish.
- `mark_bottles_drunk`: marks bottles `consumed`, as the status dialog of the app does. Each keeps
  the case it was in as its `formerCaseId`, without taking a place there.
  - **Parameters:** `bottleIds`: array of 1-10,000 bottle ids, required; `date`: `YYYY-MM-DD`,
    optional: the day they were drunk, today on the server's clock when left out, which is UTC in
    the Docker image unless `TZ` is set, so an assistant should give the user's day; `note`:
    string, optional, at most 5,000 characters: added after the notes of each bottle, as the
    `addedNote` of [`PATCH /api/bottles`](#patch-apibottles).
  - **Answer:** `{ "bottles" }`: the bottles changed, as `add_bottles` answers them. A bottle
    already drunk takes the new day, and the note too, as with `PATCH /api/bottles`.
  - **Refusals:** those of `PATCH /api/bottles`, such as an unknown bottle or a note that does not
    fit after the notes.
- `move_bottles`: puts bottles in a case. Their availability stays: for a bottle out of the cellar
  or drunk, the case becomes the one that `put_bottles_back` returns it to.
  - **Parameters:** `bottleIds` as above; `caseId`: string, required (from `get_free_space`).
  - **Answer:** `{ "bottles" }`: the bottles, as `add_bottles` answers them.
  - **Refusals:** those of `PATCH /api/bottles`, such as a case without room for them all.
- `update_bottle_notes`: changes the notes of bottles.
  - **Parameters:** `bottleIds` as above; `notes`: string or `null`, optional, at most 5,000
    characters: their new notes, in place of the old ones (empty or `null` removes them);
    `addedNote`: string, optional, at most 5,000 characters: added after their notes, after `notes`
    when both are given. One of the two is required.
  - **Answer:** `{ "bottles" }`: the bottles changed, as `add_bottles` answers them.
- `rate_wine`: gives a wine its rating.
  - **Parameters:** `wineId`: string, required; `rating`: number from 1 to 5, half points
    included, or `null`, required: `null` removes the rating. The other fields of the wine stay.
  - **Answer:** the wine as `search_wines` gives it, without `inCellar`, `outOfCellar` and
    `vintages`.
- `update_wine`: changes the fields given of a wine, as its form in the app does; the others stay.
  - **Parameters:** `wineId`: string, required; and at least one of the
    [wine fields](#wine-fields) `name`, `producer`, `producerId`, `appellationId`, `typeId`,
    `colorId`, `classificationId`, `website`, `description`, `grapeVarieties` (in place of the old
    ones, `[]` removes them) and `targetQuantity`. `producer` and `producerId` give the producer as
    for `add_wine`. `null` removes an optional field; `name`, `appellationId`, `typeId` and
    `colorId` cannot be removed. `rate_wine` changes the rating; the photos are changed in the app.
  - **Answer:** the wine as `get_wine` gives it.
  - **Refusals:** those of [`PUT /api/definitions/{id}`](#put-apidefinitionsid), such as an unknown
    wine or an id that points at no row.
- `update_producer`: changes the fields given of a producer, as its form in the app does; the
  others stay.
  - **Parameters:** `producerId`: string, required, from `list_producers`; and at least one of the
    fields of `create_producer`. `null` removes an optional field. A `regionId` gives its country;
    a `countryId` given without `regionId` removes the region, and `regionId: null` without
    `countryId` removes the country too. The photo is changed in the app.
  - **Answer:** the producer as `get_producer` gives it.
  - **Refusals:** an unknown producer, country or region, a region that is not in the country
    given, or a name that another producer has, capitals, accents and blanks aside (the app merges
    two producers).
- `update_bottles`: gives bottles the same values for the fields given, as
  [`PATCH /api/bottles`](#patch-apibottles) does; their other fields stay.
  - **Parameters:** `bottleIds` as for `mark_bottles_drunk`; and at least one of the
    [bottle fields](#bottle-fields) `purchasePrice`, `purchaseDate`, `currentValue`,
    `currentValueDate`, `vintage`, `optimum`, `drinkFrom`, `drinkBefore`, `formatId`, `originId` and
    `barcode` (one bottle only). `null` removes an optional field. The notes, the case and the
    availability have their own tools.
  - **Answer:** `{ "bottles" }`: the bottles changed, as `add_bottles` answers them.
  - **Refusals:** those of `PATCH /api/bottles`, such as an unknown bottle, a barcode that another
    bottle has, one barcode for several bottles, or a drinking window that would end before it
    starts. The description of `drinkBefore` tells the assistant to send `drinkFrom` null with it
    for « this month » or « this year », as the app does.
- `take_bottles_out`: makes bottles `out_of_cellar`, as the status dialog of the app does. Each
  keeps its case as its `formerCaseId`, which keeps no room for it: `put_bottles_back` can return
  it there. A bottle `consumed` by mistake loses its `consumedDate`.
  - **Parameters:** `bottleIds` as above.
  - **Answer:** `{ "bottles" }`: the bottles changed, as `add_bottles` answers them.
  - **Refusals:** those of `PATCH /api/bottles`, such as an unknown bottle.
- `put_bottles_back`: makes bottles `available` again: taken out, or `consumed` by mistake, which
  lose their `consumedDate`.
  - **Parameters:** `bottleIds` as above; `caseId`: string, optional (from `get_free_space`): the
    case to put them in. Left out, each bottle goes back to the case it kept when it was taken out
    or drunk, its `formerCaseId`, as in the app; a bottle drunk before 1.4.0 has no case left, and
    is back in the cellar without a place unless `caseId` is given.
  - **Answer:** `{ "bottles" }`: the bottles changed, as `add_bottles` answers them.
  - **Refusals:** those of `PATCH /api/bottles`, such as a case without room for them all.
- `update_wish`: changes the quantity or the note of a wish, as
  [`PATCH /api/wishes/{id}`](#patch-apiwishesid) does.
  - **Parameters:** `wishId`: string, required, from `get_wishlist`; `quantity`: integer 1-10,000,
    or `null` to remove it; `note`: string of at most 5,000 characters, or `null` to remove it. One
    of the two is required; the one left out stays.
  - **Answer:** the wish, as `get_wishlist` gives it.
  - **Refusals:** an unknown wish.
- `delete_bottles`: deletes bottles, as [`DELETE /api/bottles/{id}`](#delete-apibottlesid) does for
  one. It cannot be undone, and the bottles leave the history and the statistics: its annotations
  say it destroys (`destructiveHint: true`), and its description tells the assistant that marking
  them drunk or taking them out is usually what the user means, and to ask first.
  - **Parameters:** `bottleIds` as above.
  - **Answer:** `{ "deleted": [<bottleId>, …] }`.
  - **Refusals:** an unknown bottle, which deletes none.

<!-- mcp:end -->

No tool reaches the admin: backups, restore, wipe, imports and the access code stay out of the MCP
server.

A call, as an assistant sends it with the 2025-06-18 revision:

```bash
curl -fsS -X POST "$CELLAR/mcp" \
  -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" -H "MCP-Protocol-Version: 2025-06-18" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_wines","arguments":{"query":"chablis"}}}'
```

### `GET /api/admin/mcp-tokens`

Lists the MCP tokens, never the tokens themselves nor their hashes.

- **Session:** required.
- **Body:** none.
- **Response:** `200` with an array of tokens, the oldest first:
  - `id`, `name` and `write`: whether the token may change the cellar.
  - `sample`: the last 4 characters of the token, to recognise it; `null` for the token of a version
    before 1.15.0, whose characters are unknown.
  - `createdAt`, and `lastUsedAt`: when the token last opened `/mcp`, `null` if never. Cellar notes it
    once an hour at most, so it may be up to an hour late.
- **Errors:** none besides the common ones.

```json
[
  {
    "id": "0c5e…",
    "name": "Claude on my phone",
    "sample": "a1B2",
    "write": false,
    "createdAt": "2026-12-23T15:06:53.000Z",
    "lastUsedAt": null
  }
]
```

### `POST /api/admin/mcp-tokens`

Creates an MCP token and returns it. It is shown this once.

- **Session:** required.
- **Body:** JSON; a field it does not know is refused:
  - `name`: string, required, 1-100 characters once trimmed, that no other token has.
  - `write`: boolean, `false` by default: `true` lets the token change the cellar.
- **Response:** `201` with the fields of the list and `token`, the whole token (43 characters).
- **Errors:**
  - `409 too_many_mcp_tokens` when there are 20 tokens already; `details` is `{ "max": 20 }`.
  - `409 duplicate_name` when another token has exactly this name.

```json
{ "name": "Claude on my phone", "write": false }
```

### `PATCH /api/admin/mcp-tokens/{id}`

Renames an MCP token, or changes its rights, which apply to its next request. The token itself stays
the same.

- **Session:** required.
- **Body:** JSON, `name` and `write` as above, both optional: a field left out stays as it was.
- **Response:** `200` with the fields of the list.
- **Errors:** `404 not_found` when the token does not exist; `409 duplicate_name` when another token
  has exactly this name.

### `DELETE /api/admin/mcp-tokens/{id}`

Revokes an MCP token: `/mcp` refuses its next request. The other tokens keep working.

- **Session:** required.
- **Body:** none. As for any write without a body, send the `Origin` header.
- **Response:** `204` with no body.
- **Errors:** `404 not_found` when the token does not exist.

### `POST /api/admin/mcp-token`

**Deprecated** since 1.15.0, removed in 2.0: use
[`POST /api/admin/mcp-tokens`](#post-apiadminmcp-tokens).

This route and the two below manage one token, whose `id` is `mcp-token` in the list: the token that
was in use before 1.15.0, or the one that this route created. They never touch the others.

Creates that token, which replaces the earlier one, and returns it. It is shown this once. It keeps
the name and the rights of the one it replaces. A first one is named "MCP token", with a number when
another token has that name.

- **Session:** required.
- **Body:** none.
- **Response:** `200` with `{ "token": "<43 characters>" }`.
- **Errors:** `409 too_many_mcp_tokens` when it replaces nothing and there are 20 tokens already.

### `PUT /api/admin/mcp-token`

**Deprecated** since 1.15.0, removed in 2.0: use
[`PATCH /api/admin/mcp-tokens/{id}`](#patch-apiadminmcp-tokensid).

Allows or forbids the changes with the token of this route. It applies to the next request of the
assistant. Without such a token, the choice waits for the next one that this route creates.

- **Session:** required.
- **Body:** JSON:
  - `write`: boolean, required: `true` lets the token write, `false` makes it read-only (the
    default).
- **Response:** `200` with `{ "hasToken", "write" }`: whether this route has a token, never the token
  itself, and the choice as saved.
- **Errors:** none besides the common ones.

```json
{ "write": true }
```

### `DELETE /api/admin/mcp-token`

**Deprecated** since 1.15.0, removed in 2.0: use
[`DELETE /api/admin/mcp-tokens/{id}`](#delete-apiadminmcp-tokensid).

Revokes the token of this route: `/mcp` refuses its next request. The next token that this route
creates has the same rights, unless the token was revoked in the app or with the route above: it is
read-only then.

- **Session:** required.
- **Body:** none. As for any write without a body, send the `Origin` header.
- **Response:** `204` with no body, also when there is no such token.
- **Errors:** none besides the common ones.

## CSV import and export

The CSV files have one file per table, named after it. The table names are `countries`, `regions`,
`appellations`, `wineClassifications`, `wineTypes`, `wineColors`, `wineFormats`, `origins`,
`storageContainers`, `storageCases`, `wineImages`, `producers`, `wineDefinitions` and
`wineBottles`. A wine gives its producer by name in its `producer` column, as before 1.8.0: the
import finds the producer of that name in any spelling (case, accents, blanks, apostrophe), or
creates it; `producers.csv` gives the producers' other fields. The first
line holds the column names. A wine names only its main photo, in `imageName`: its other photos go
only in backups and exports, as does the wishlist. A file gives no ids: a row refers to another by
its name (the `countryName` of a region, the `wineName` of a bottle…).

### `POST /api/admin/export-csv`

Answers the rows of the tables asked for as CSV text, one file per table. Nothing is written on the
server.

- **Session:** required.
- **Body:** JSON:
  - `tables`: array of table names, at least one, required.
  - `customName`: string, optional, at most 150 bytes in UTF-8, trimmed: put in the file names.
  - `delimiter`: string of 1 to 5 characters, default `,`.
- **Response:** `200` with `success: true`, an English `message`, and:
  - `files`: one per table that has rows, in the order asked: `filename`
    (`cellar-export-[<customName>-]<table>-<YYYY-MM-DDTHH-MM>.csv`), `csv` (the content, lines
    separated by `\n`), `recordCount`. A table without rows gives no file.
  - `totalRecords` and `exportedAt`.
- The columns are those of the table, without ids and timestamps, with the names of the rows they
  refer to (`storageContainers` keeps an empty `parentContainerId` column). The bottles give their
  case as `containerName` and `storageCaseName`, since two containers may have cases of the same
  name.
  `POST /api/admin/import-csv` reads them back. A text that a spreadsheet would run as a formula
  gets a leading `'` and is quoted, as in the [barcode CSV files](#barcodes-and-labels); the import
  removes it.
- **Errors:** `422 invalid_body` for an unknown table name; `422 invalid_file_name` for a
  `customName` that holds `/`, `\` or a control character, or that is longer than 150 bytes; `409 nothing_to_export` when none of the
  tables has rows.

```json
{
  "success": true,
  "message": "CSV export completed successfully",
  "files": [
    {
      "filename": "cellar-export-countries-2026-10-17T15-06.csv",
      "csv": "name\nFrance\nItaly",
      "recordCount": 2
    }
  ],
  "totalRecords": 2,
  "exportedAt": "2026-10-17T15:06:10.123Z"
}
```

### `POST /api/admin/import-csv`

Imports the rows of CSV files, table by table. Rows already in the cellar are skipped, and rows that
lack a value or break a rule are reported; the other rows are imported. The line breaks of notes and
descriptions become LF, and a note or a description of more than 5,000 characters, as an export of
an older version may hold, is cut to 5,000 characters. A name, a producer or a grape variety over
its limit, which versions before 1.1.0 took because they counted an emoji as one character, is not
cut: its row is reported, as `invalid`, because a cut name would not match the next import of the
same file. A case name may have 550 characters: its container's name followed by its suffix. A
negative purchase price or current value, which an older version may have stored, is removed and
written into the bottle's notes.

Names are compared without their case. A region is named within its country, an appellation within
its region, and a case within its container: a file that gives the parent next to the name, as the
exports do (`countryName` in the appellations, `regionName` in the wines, `containerName` in the
bottles), finds the row under that parent, and a regions, appellations or cases file adds a row of
the same name under another parent. Container and case names are unique only as typed: two
containers whose names differ only by their capitals, or two such cases of a container, are taken as
the first of them (an accepted limit). A row named under a parent
that does not have it is reported with `unknown_reference`, its `name` followed by the parent's in
parentheses (`Porto (Algarve)`). Without the parent, the first row of the name is taken.

A wine row is already in the cellar when the cellar had a wine of the same name, producer,
appellation, classification, type and colour before the import, whatever its other columns, or when
an earlier row of the import that was imported has the same values, whatever their case. Otherwise,
rows that share these columns but differ in another one, such as the rating, each add a wine; a
bottle row that names such a wine is reported with `several_wines`, in this import or a later one,
since the bottle file cannot tell these wines apart. Since 1.8.0, such a bottle row is skipped
instead (`same_barcode` or `same_bottle`) when one of those wines already has that bottle, as when
the CSV export of the cellar is imported again.

A wine color row without `hex`, from a file of a version before 1.4.0, gets the colour of its name
(see [reference tables](#reference-tables)). A color already in the cellar keeps its own colour,
as any row already there keeps its fields.

A case row without `position`, added to a container that already has cases, goes after them. In a
container that had none, the cases without `position` keep the order of the versions that did not
export it: by the number that ends their name.

A `consumed` bottle row keeps the case it names, without taking a place there, when the cellar has
that case, in the container the row names; when it does not, the case or its container may have
been deleted since, and the bottle is imported in no case rather than refused.

#### The review (`choices`)

The admin page checks the files first, then lets the user settle each row that cannot be imported
as it is, and imports everything at once. A request that sends `choices`, even `{}`, works this way:

- The answer has `review` (see below), which groups the rows that share a problem into issues: an
  unknown, blank or (for a producer) new value of a table, a cell that breaks a rule, the wine of
  bottles that name none or several, or a row that only ignoring settles.
- A producer that the cellar lacks and that is close to one it has (same numbers, and one name
  holds every word of the other, a word matching one it starts, or one or two letters apart) is an
  issue with the code `similar_name`; without `choices`, it is created as before.
- `choices` answers issues by their `key`, each answer applying to every row of the issue:
  - `{ "action": "set", "value": "…", "parent": "…" }`: another text for the cell; for a
    reference, the name of a row that the cellar or the import has, and the name of its parent
    (the region of an appellation, the country of a region, the container of a case);
  - `{ "action": "create", "value": "…", "parent": "…" }`: creates the row named (any table whose
    issue has `creatable: true`), then takes it;
  - `{ "action": "wine", "wine": { "id": "…" } }`, or with `{ "file": "…", "row": 3 }` in place of
    the id: puts the bottles in this wine of the cellar, or in the wine of that row of a wines file
    of the import;
  - `{ "action": "ignore" }`: leaves the rows out; they are listed in `ignored`;
  - `{ "action": "import" }`, under the key `["row","<file>",<row>]` of a bottle row already in
    the cellar: imports it anyway; a barcode that the cellar has is replaced by the next automatic
    one, or none when automatic barcodes are off;
  - the key `*` with `{ "action": "ignore" }`: ignores every issue left without an answer.
- With `dryRun=false`, nothing is written while a row is left unsettled: the answer is
  `409 rows_to_settle`, whose `details` hold the report of the check.
- An import that writes keeps its answers, except `ignore` and `import`, for the next checks, which
  return them as `suggestion` on the same issues; they are never applied without being sent back in
  `choices`. A wipe forgets them.

- **Session:** required.
- **Body:** multipart form, at most 50 MB in all:
  - `files`: one or more files, each named `….csv`. The table of a file is the table name that ends
    last in its name, so `countries.csv` and the files of
    [`POST /api/admin/export-csv`](#post-apiadminexport-csv) both work. Files are imported in an
    order where each table comes after those it refers to.
  - `delimiter`: 1 to 5 characters, default `,`.
  - `overrideAllBarcodes`: `true` or `false` (also `1`/`0`, `yes`/`no`, `on`/`off`), default
    `false`. With automatic barcodes on, `true` gives every imported bottle a new barcode, even
    those the file gives, and adds every bottle row without looking for bottles already in the
    cellar.
  - `dryRun`: same values, default `false`. `true` answers the report without writing anything.
  - `choices`: JSON, optional: the answers of a review (see above).
- **Response:** `200` with:
  - `success: true`, `dryRun`, and an English `message`.
  - `results`: one report per file, with `table` (the table that its name names, or `null`),
    `file` (its name), `columns` (its header), `totalRows`, `successfulImports`, `skippedImports`,
    `failedImports`, `ignoredImports`, `errors`, `skipped` and `ignored`. `errors` and `skipped`
    list the first 1,000 rows of their kind; `failedImports` and `skippedImports` count them all.
    - `errors[]`: `{ "row", "problems": [...] }`, the row numbered from 1 under the header. Each
      problem has a `code`: `missing` or `invalid` with `column` (`invalid` in `drinkFrom` for a
      bottle whose drinking window ends before it starts); `unknown_reference` with `column`
      and `name`; `similar_name` with `column`, `name` and `similar` (the close names), in a review
      only; `unknown_wine` or `several_wines` with `name`; `case_full` with `name` and
      `capacity`; `uneven_row` with `values` and `columns`, for a row with more or fewer values
      than the header has columns. A file left out whole is reported as row 0, with `no_table`
      (its name names no table) or `not_csv` (with `line` when known).
    - `skipped[]`: `{ "row", "reason" }`, where `reason.code` is `same_name` (with `name`),
      `same_barcode` (with `barcode`) or `same_bottle`. A bottle row that a review imported anyway
      is listed with `"imported": true`, and counted in `successfulImports`.
    - `ignored[]`: every row that a review ignored, `{ "row", "key", "values" }`: the key of the
      issue whose answer ignored it, and its values in the order of `columns`.
  - `summary`: `totalImported`, `totalSkipped`, `totalFailed`, `totalIgnored`, `filesProcessed`.
  - `review`, when the request sends `choices`:
    - `open`: whether a row is left to settle.
    - `issues`: the first 1,000, the open ones first, each with `key`, `kind` (`reference`,
      `wine`, `cell` or `row`), `table` (of its rows; `null` for a file whose name names no table),
      `column` and `value` (the text of the file),
      `parentColumn` and `parent`, `target` (the table a reference names), `parentTarget`,
      `required`, `creatable`, `problem` (one of the codes above, as the first row that met it
      unsettled had it; absent when answers settled every row), `open`, `answer` (the answer
      applied), `suggestion` (kept from an earlier import), `close` (close names of `target`),
      `wines` (for a `wine` issue: the wines meant, each with `wine`, the value of a
      `wine` answer, and its names, rating, grape varieties and description), `pending` (the row of
      a wines file of the import that the bottles name, itself to settle), `count`, `rows` (the
      first 20 `{ "file", "row" }`) and `sample` (the values of the first row).
    - `unlisted`: how many issues are not listed.
    - `names`: for each table that the issues name, its rows as `{ "name", "parent" }`.
    - `wines`: every wine, when an issue is about the wine of bottles.
- **Errors:** `422 invalid_body` when there is no file, a file is not named `….csv`, or `choices`
  is not JSON of answers (the key `*` takes only `ignore`);
  `409 import_row_refused` when the database refuses a row: nothing from any file is imported then,
  and `details` has `file` and `row`; `409 rows_to_settle` when a review leaves a row unsettled
  (`details` hold the report, with `success: false`);
  `409 barcode_range` when the automatic barcodes run out;
  `409 barcode_prefix_too_long` when a bottle takes the next barcode and the configured prefix is
  longer than 6 characters (a prefix saved before prefixes were checked).

```bash
curl -fsS -b cookies.txt -H "Origin: $CELLAR" \
  -F 'files=@countries.csv' -F 'files=@wineBottles.csv' -F 'dryRun=true' \
  "$CELLAR/api/admin/import-csv"
```

```json
{
  "success": true,
  "dryRun": true,
  "message": "CSV import checked, nothing written: 2 records imported, 1 already in the cellar, 1 failed.",
  "results": [
    {
      "table": "countries",
      "file": "countries.csv",
      "columns": ["name"],
      "totalRows": 4,
      "successfulImports": 2,
      "skippedImports": 1,
      "failedImports": 1,
      "ignoredImports": 0,
      "errors": [{ "row": 4, "problems": [{ "code": "missing", "column": "name" }] }],
      "skipped": [{ "row": 1, "reason": { "code": "same_name", "name": "France" } }],
      "ignored": []
    }
  ],
  "summary": {
    "totalImported": 2,
    "totalSkipped": 1,
    "totalFailed": 1,
    "totalIgnored": 0,
    "filesProcessed": 1
  }
}
```

## Data

### `GET /api/admin/wine-definitions`

Lists every wine with the names of what it refers to, by producer then name.

- **Session:** required.
- **Body:** none.
- **Response:** `200` with an array of wines. Each has the columns of the wine (`id`, `name`,
  `producer`, `appellationId`, `classificationId`, `typeId`, `colorId`, `rating`, `website`,
  `description`, `imageId`, `grapeVarieties`, `targetQuantity`, `createdAt`, `updatedAt`) and the
  names `appellationName`, `regionId`, `regionName`, `countryId`, `countryName`,
  `classificationName` (`null` without a classification), `typeName` and `colorName`.
- **Errors:** none besides the common ones.

```json
[
  {
    "id": "c1f4…",
    "name": "Château Margaux",
    "producer": "Château Margaux",
    "appellationId": "a7d2…",
    "appellationName": "Margaux",
    "regionId": "r3b9…",
    "regionName": "Bordeaux",
    "countryId": "fr01…",
    "countryName": "France",
    "classificationId": null,
    "classificationName": null,
    "typeId": "t1…",
    "typeName": "Still",
    "colorId": "c2…",
    "colorName": "Red",
    "rating": 5,
    "website": null,
    "description": null,
    "imageId": null,
    "grapeVarieties": ["Cabernet Sauvignon", "Merlot"],
    "targetQuantity": 6,
    "createdAt": "2026-10-01T09:00:00.000Z",
    "updatedAt": "2026-10-01T09:00:00.000Z"
  }
]
```

### `DELETE /api/admin/wine-definitions/{id}`

Deletes a wine, and with `cascade=true` its bottles too.

- **Session:** required.
- **Query:** `cascade=true` deletes the bottles of the wine with it; any other value, or none, does
  not.
- **Body:** none.
- **Response:** `204`, without a body.
- **Errors:** `404 not_found` when the wine does not exist; `409 in_use` without `cascade=true` when
  the wine has bottles, with `details.bottleCount`. Nothing is deleted on an error.

### `GET /api/admin/wine-bottles`

Lists every bottle, consumed ones included, newest first, with the names of what it refers to.

- **Session:** required.
- **Body:** none.
- **Response:** `200` with an array of bottles. Each has `id`, `definitionId`, `wineName`,
  `producer`, `appellationName`, `regionName`, `countryName`, `typeName`, `colorName`, `vintage`,
  `optimum`, `drinkFrom`, `drinkBefore`, `originId`, `originName`, `formatId`, `formatName`,
  `barcode`, `purchasePrice`, `purchaseDate`, `currentValue`, `currentValueDate`, `storageCaseId`,
  `storageCaseName`, `notes`, `availability` (`available`, `out_of_cellar` or `consumed`),
  `consumedDate`, `createdAt` and `updatedAt`.
- **Errors:** none besides the common ones.

```json
[
  {
    "id": "b8e1…",
    "definitionId": "c1f4…",
    "wineName": "Château Margaux",
    "producer": "Château Margaux",
    "appellationName": "Margaux",
    "regionName": "Bordeaux",
    "countryName": "France",
    "typeName": "Still",
    "colorName": "Red",
    "vintage": 2015,
    "optimum": 2030,
    "drinkFrom": null,
    "drinkBefore": null,
    "originId": null,
    "originName": null,
    "formatId": "f75…",
    "formatName": "Bottle",
    "barcode": "CEL-000042",
    "purchasePrice": 450,
    "purchaseDate": "2024-05-02T00:00:00.000Z",
    "currentValue": null,
    "currentValueDate": null,
    "storageCaseId": "k12…",
    "storageCaseName": "A1",
    "notes": null,
    "availability": "available",
    "consumedDate": null,
    "createdAt": "2026-10-01T09:00:00.000Z",
    "updatedAt": "2026-10-01T09:00:00.000Z"
  }
]
```

### `DELETE /api/admin/wine-bottles/{id}`

Deletes a bottle, as [`DELETE /api/bottles/{id}`](#delete-apibottlesid) does, which the admin page
calls.

- **Session:** required.
- **Body:** none.
- **Response:** `204` with no body.
- **Errors:** `404 not_found` when the bottle does not exist.

## Images

### `GET /api/admin/images`

Lists every wine image with the size and date of its file, and the wines, producers and wishes that
use it, newest file first.

- **Session:** required.
- **Body:** none.
- **Response:** `200` with `images` and `count`. Each image has `id`, `filename`, `path` (the URL
  folder, `/uploads/wines/`), `url` (where the image is served), `size` (bytes, `0` when the file is
  missing), `lastModified` (the date of the file, or of the row when the file is missing),
  `createdAt`, `updatedAt`, `wines`, the wines that use it, as their main photo or another, each
  `{ "id", "name", "producer" }`, `producers`, the producers whose photo it is, each
  `{ "id", "name" }`, and `wishes`, the wishes whose photo it is, each `{ "id", "name" }` with the
  text of the wish as its name. All are empty when nothing uses the image.
- **Errors:** none besides the common ones.

```json
{
  "images": [
    {
      "id": "9a0e…",
      "filename": "wine-5b1c….jpg",
      "path": "/uploads/wines/",
      "size": 183422,
      "lastModified": "2026-10-12T18:22:05.000Z",
      "url": "/uploads/wines/wine-5b1c….jpg",
      "createdAt": "2026-10-12T18:22:05.000Z",
      "updatedAt": "2026-10-12T18:22:05.000Z",
      "wines": [{ "id": "c1f4…", "name": "Château Margaux", "producer": "Château Margaux" }],
      "producers": [],
      "wishes": []
    }
  ],
  "count": 1
}
```

### `PUT /api/admin/images`

Renames an image and its file, both or neither. The wines that use it keep it.

- **Session:** required.
- **Body:** JSON:
  - `imageId`: string, required.
  - `newFilename`: string, required: a plain file name of 255 bytes at most in UTF-8, without `/`,
    `\` or a control character, not starting with `.`, ending in `.jpg`, `.jpeg`, `.png`, `.gif` or
    `.webp` (any case). The extension sets the type the image is served with; the content is not
    converted.
- **Response:** `200` with the image as [`GET /api/admin/images`](#get-apiadminimages) lists it,
  under its new name, with the wines, producers and wishes that use it in `wines`, `producers` and
  `wishes`. They need no
  change: they refer to the image by id.
- **Errors:** `422 invalid_file_name`, with `details: { "kind": "image" }`, for a name that breaks
  these rules; `404 not_found` when the image does not exist, or its file is missing;
  `409 duplicate_name` when an image, this one included, or another file in the image folder, has
  that name.

```json
{ "imageId": "9a0e…", "newFilename": "margaux-2015.jpg" }
```

```json
{
  "id": "9a0e…",
  "filename": "margaux-2015.jpg",
  "path": "/uploads/wines/",
  "size": 183422,
  "lastModified": "2026-10-12T18:22:05.000Z",
  "url": "/uploads/wines/margaux-2015.jpg",
  "createdAt": "2026-10-12T18:22:05.000Z",
  "updatedAt": "2026-10-17T15:06:10.000Z",
  "wines": [{ "id": "c1f4…", "name": "Château Margaux", "producer": "Château Margaux" }],
  "producers": [],
  "wishes": []
}
```

### `DELETE /api/admin/images`

Deletes images, rows and files.

- **Session:** required.
- **Body:** JSON:
  - `imageIds`: array of non-empty strings, at least one, required. Ids that match no image are
    ignored.
  - `force`: boolean, default `false`. With `true`, images that wines, producers or wishes use are
    removed from them, then deleted. A wine that loses its main photo takes the oldest of its
    others; a producer or a wish stays, without a photo.
- **Response:** `204`, without a body.
- **Errors:** `409 in_use` without `force` when wines, producers or wishes use some of the images:
  nothing is deleted, and `details.inUse` lists each such image as
  `{ "id", "filename", "wines": [{ "id", "name", "producer" }], "producers": [{ "id", "name" }], "wishes": [{ "id", "name" }] }`.

```json
{ "imageIds": ["9a0e…", "4d7f…"], "force": true }
```

### `POST /api/admin/upload-image`

Saves one or more images, each under a new name and without its metadata, as
[`POST /api/upload/image`](#post-apiuploadimage) does. The format is recognised from the content
(JPEG, PNG, WebP or GIF), whatever the file name or type says.

- **Session:** required.
- **Body:** multipart form with one file in field `image`, or several in field `images` (`image`
  wins when both are sent). At most 500 MB for the request, and 20 MB per image, as for
  [`POST /api/upload/image`](#post-apiuploadimage). The server buffers the form in memory. For large
  selections, send one small batch at a time, as the admin page does (up to 20 files and 20 MiB of
  images per batch). Each batch saves its own images, even if a later request fails.
- **Response:** `201` with `success: true`, an English `message`, and the result of each file:
  - `successful`: `{ "originalFilename", "filename", "imageId" }` for each image saved, named
    `wine-<uuid>.<extension>`.
  - `failed`: `{ "filename", "error" }` for each file refused, `error` being an English text (not an
    image of these formats, or over 20 MB). A refused file does not stop the others.
- **Errors:** `422 invalid_body` when the form has no file in `image` or
  `images`.

```bash
curl -fsS -b cookies.txt -H "Origin: $CELLAR" \
  -F 'images=@margaux.jpg' -F 'images=@notes.txt' "$CELLAR/api/admin/upload-image"
```

```json
{
  "success": true,
  "message": "Processed 2 images",
  "successful": [
    {
      "originalFilename": "margaux.jpg",
      "filename": "wine-5b1c2f0e-8d3a-4c51-9a77-0e4f6b2d9c18.jpg",
      "imageId": "9a0e…"
    }
  ],
  "failed": [{ "filename": "notes.txt", "error": "File must be a JPEG, PNG, WebP or GIF image" }]
}
```

### `POST /api/admin/download-images`

Downloads the files of some images as one zip.

- **Session:** required.
- **Body:** JSON:
  - `imageIds`: array of strings, 1 to 10,000, required.
- **Response:** `200` with the zip, `Content-Type: application/zip` and
  `Content-Disposition: attachment` with the file name `wine-images-<YYYY-MM-DD>.zip`. It holds the
  file of each image, under its name, in the order of `imageIds`; unknown ids and missing files are
  left out. Like a backup, the zip is first written to a temporary file in the data folder, which
  is removed once sent; the answer has a `Content-Length`.
- **Errors:** `404 not_found` when no id matches an image, or none of their files exists;
  `500 image_unreadable` when the file of one of them cannot be read (its permissions, say), with
  `details: { "filename" }`.

```bash
curl -fsS -b cookies.txt -H 'Content-Type: application/json' -o images.zip \
  -d '{"imageIds":["9a0e…","4d7f…"]}' "$CELLAR/api/admin/download-images"
```

### `POST /api/admin/clean-images`

Removes the metadata of images already stored, such as the position where a photo was taken, as
[`POST /api/upload/image`](#post-apiuploadimage) does for a new one. The picture itself, the name, the
URL and the date of an image do not change. What follows the picture in the file goes too: the short
video or the HDR data that some phones add. This cannot be undone, and the backups and exports already
made keep the metadata. A cache in front of Cellar that keeps `/uploads` must be emptied afterwards.

Each request handles up to 20 images: send the `next` of the answer as `after` until it is `null`. It
is safe to start over, as an image already clean is left as it is.

- **Session:** required.
- **Body:** JSON:
  - `after`: string, optional: the file name after which to go on. Without it, starts with the first.
- **Response:** `200` with:
  - `cleaned`: the number of images of this request that had metadata to remove.
  - `left`: one `{ "filename", "reason" }` per image of this request left as it was, where `reason` is
    `too_large` (over 20 MB), `unsupported` (not a JPEG, PNG, WebP or GIF image), `damaged` (its parts
    cannot be told apart), `changing` (changed less than a minute ago, so perhaps still being copied:
    try again later) or `error` (it could not be read or replaced: the log says why).
  - `processed` and `total`: how many images are done, those of the requests before included, and how
    many the folder holds, those without a row included.
  - `next`: the file name to send as `after`, or `null` once every image is done.

```bash
curl -fsS -b cookies.txt -H 'Content-Type: application/json' -d '{}' \
  "$CELLAR/api/admin/clean-images"
```

```json
{ "cleaned": 18, "left": [], "processed": 20, "total": 431, "next": "wine-2b7c41d2-….jpg" }
```

### `POST /api/admin/import-images-zip`

Copies the image files of a zip into the image folder, for the images whose row exists already (the
rows of a CSV import, without their files). A file of the same name in the image folder is replaced.
Since 1.14.0, an image of up to 20 MB is copied without its metadata, as
[`POST /api/upload/image`](#post-apiuploadimage) stores it.

- **Session:** required.
- **Body:** a zip of up to 500 MiB. Send it in either format below.
  - `application/zip` (recommended) sends the raw zip bytes. Cellar streams them to a temporary file
    and removes it even when the transfer fails. No file name is required.
  - `multipart/form-data` still accepts the file in field `zipFile` with a name ending in `.zip` (any
    case). This buffers the whole form in memory. Send an `Origin` header for this format.
- **Contents:** up to 10,000 entries and 2 GiB uncompressed. Cellar matches each file by name
  without folders. It copies only JPEG, PNG, WebP and GIF images, recognised by content whatever
  their extension. Hidden files (`.DS_Store`) and the `__MACOSX/` folder that macOS adds are left out.
- **Response:** `201` with:
  - `success: true` and an English `message`.
  - `successful`, `skipped`, `errors`: counts.
  - `summary`: one `{ "filename", "status", "reason" }` per file of the zip, where `status` is
    `success` (`reason`: `image_imported_successfully`), `skipped` (`filename_not_found_in_database`:
    no image row has that name) or `error`: `invalid_filename`, `not_an_image` (not a JPEG, PNG,
    WebP or GIF image, such as a BMP), `duplicate_filename` (a file of the same name was already
    copied and is kept), or an English text.
  - `totalProcessed`: the number of files in the zip.
- **Errors:**
  - `400 malformed_body` for another content type, a malformed form or an interrupted upload.
  - `413 body_too_large` for a zip over 500 MiB. A raw upload stops as soon as the server sees the
    size in `Content-Length` or reads past the limit.
  - `422 invalid_body` for an unreadable or empty zip, one exceeding the extraction limits, or a
    multipart form missing a `zipFile` named with the `.zip` extension.

```bash
curl -fsS -b cookies.txt -H 'Content-Type: application/zip' \
  --data-binary @images.zip "$CELLAR/api/admin/import-images-zip"
```

```json
{
  "success": true,
  "message": "ZIP import completed. 1 successful, 1 skipped, 0 errors",
  "successful": 1,
  "skipped": 1,
  "errors": 0,
  "summary": [
    { "filename": "wine-5b1c….jpg", "status": "success", "reason": "image_imported_successfully" },
    { "filename": "holiday.png", "status": "skipped", "reason": "filename_not_found_in_database" }
  ],
  "totalProcessed": 2
}
```

## Upgrade actions

### `PUT /api/admin/upgrade-actions`

Ticks or unticks an action of the upgrade notice that the Admin page shows after an upgrade.

- **Session:** required.
- **Body:** JSON:
  - `version`: string, required: the version whose action it is, as in `releases.json`.
  - `index`: integer, required: the position of the action in that version's list, from 0.
  - `done`: boolean, required.
- **Response:** `200` with the action as saved: `{ "version", "index", "mayBeDone", "done" }`, where
  `mayBeDone` tells an action that the upgrade from an unknown version may have done already.
- **Errors:** `404 not_found` when the instance has no such pending action.

```json
{ "version": "1.1.0", "index": 0, "done": true }
```
