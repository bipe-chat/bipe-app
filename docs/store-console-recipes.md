# Store console recipes

Steps that Play Console and App Store Connect have no API for (bipe-chat/bipe#1704). Everything with an API goes through `tools/play.mjs` and `tools/asc.mjs`. Answers come from bipe-shared `product/appstore.md`. Do not invent a second copy of an answer here.

Browser technique (T3 Code preview, 2026-12-15): same-origin pages take `preview_act` type with a selector. Read page text with `preview_evaluate`, not with snapshots (they are large). A radio or checkbox that does not react to `.click()` needs a real click at its coordinates. Click "Save" and read "Change saved" before you move on. Never print a secret: read it from the Keychain or an env var into the form.

## Play Console (developer account Centaur Labs, app `chat.bipe.app`)

| Declaration | Answer | Source |
|---|---|---|
| Create app | Name "Bipe Chat", default language pt-BR, app, free, both policy declarations ticked (needs mz's yes) | ADR 0313, issue #875 |
| Privacy policy | https://bipe.chat/privacidade/ | appstore.md `privacy_url` |
| Ads | None | ADR 0008 |
| Sign in details | Yes. Name "Sign up with an invite code". Password field holds the reviewer invite code (Keychain item `bipe-review-invite-code`, same value as secret `REVIEW_INVITE_CODE`). Text: invite code, then a name and a PIN | `SignupFlowModel` steps |
| Content rating | Social or Communication, Communication type. Location shared yes, digital goods no, block yes, report yes, moderation no, limited to invited friends no. Contact email: a Bipe support address | appstore.md "## Age rating" |
| Target audience | 16-17 and 18 and over | rating 13+ or 16+ |
| Data safety | API: `node tools/play.mjs datasafety` | appstore.md "## App Privacy" |
| Advertising ID | Not used | no ads, no SDK |
| Government apps | No | |
| Financial features | None | |
| Health apps | None | |
| Trader status | Yes (inherited from the account). Terms URL https://bipe.chat/termos/ | |
| Countries | Brazil only (Production, Countries / regions) | ADR 0313 |
| Users | Invite `bipe-play-release@bipe-release.iam.gserviceaccount.com` with release to production, release to testing tracks, manage testing tracks and manage store presence | bipe-chat/bipe#1685 |

The API takes the first bundle of a draft app on the internal track. A Play app that was never published takes only a draft release on production, and the first send for review is by hand (Test and release, Production, Create new release, add the bundle from the library, Save, then Publishing overview, Send for review). Opt in to Play App Signing. The `store-release.yml` run keeps the signed bundle as the artifact `store-aab`.

## App Store Connect

| Step | Answer | Source |
|---|---|---|
| App record | Made by hand once: "Bipe Chat", bundle `chat.bipe.app` | the ASC API cannot create an app |
| App Privacy | `node tools/asc.mjs privacy` prints the answers. Enter them in App Store Connect, App Privacy | appstore.md "## App Privacy" |

Everything else on the App Store page (text, images, age rating, price, availability, review details, submission) is `node tools/asc.mjs appstore`.

## When a route appears

Re-read the App Store Connect OpenAPI spec (developer.apple.com, App Store Connect API, "Download OpenAPI specification") and the Play Developer API reference at each major version. Move a step from this file into a tool the day a route exists, with a unit test.
