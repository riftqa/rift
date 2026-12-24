# Conduit icon-font accessible-name portability probe (2026-12-22)

On a Mac with the external Ionicons CDN reachable, Conduit's icon
elements expose private-use glyphs in their accessible names:

- `New Article` link → `"\uf12cNew Article"`
- favorite button → `"\uf141( 1 )"`

The earlier accepted validation ran with the icon font unavailable and
recorded clean names (`"New Article"`, `"( 1 )"`), so committed
`exact: true` locators failed on this Mac (`article.open_editor`
LOCATOR_NOT_FOUND; `auth_marker`/`favorites_count` extraction missing).

Runner-web now strips Unicode private-use icon glyphs when matching
snapshot accessible names (`role_name` and the shared web
`scope_semantic` tree) and extracts `role_name` text from the resolved
runtime ref (`get text @ref`) instead of re-querying by raw exact name.
No Conduit recipe or candidate was changed.

## Real verification (CDN reachable, glyphs present)

Local Conduit backend/frontend pinned commits, same fixture-owned
lifecycle; evidence indexes in `evidence/`:

| Run | Result | Evidence fields |
|---|---|---|
| `conduit-cdn-publish-1` | PASSED, llmCalls 0 | `auth_marker="New Article"`, `article_title="RIFT validation article"` |
| `conduit-cdn-favorite-1` | PASSED, llmCalls 0 | `auth_marker="New Article"`, `favorites_count="( 1 )"` |

Evidence files:

- `evidence/conduit-cdn-publish-1.json` sha256
  `e9fd34b3fa557cfd77b082a4d29100d705221a4a4957e6b1e1f9468c09219d37`
- `evidence/conduit-cdn-favorite-1.json` sha256
  `232ddb28f9c3fb3797d0c8cbd11264a04c6540b92eb4fd5aa3684c51b892ef7f`

The final DOM snapshots still show the raw glyphs (e.g. `link
"\uf12cNew Article"`), proving the fix works at match/extract time
rather than by hiding the icon DOM. This is a single local run per
scenario (not a rerun of the full 10x acceptance, which remains the
earlier evidence); the acceptance record's boundaries are unchanged.
