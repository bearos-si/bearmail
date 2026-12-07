# BearOS and BearMail UI tests

Run the suite from the repository root with Node.js 22.12 or newer.

```sh
npm ci --prefix bearos-webui
npm ci --prefix webui
npm ci --prefix tests/ui
(cd tests/ui && npx playwright install chromium firefox webkit)
npm run check --prefix tests/ui
```

On Linux, add `--with-deps` to the Playwright install command if the browser system
libraries are missing. The check runs BearOS type checking and lint, BearMail's
Vitest suite, both production builds, then Playwright. Playwright runs the
desktop suite on Chromium, Firefox, and WebKit, and the `@mobile` workflows
with a narrow touch viewport in Chromium. The test servers bind ports 4380 and
4381 on loopback. Each test gets its own browser session and JMAP fixture, and
BearMail uses a temporary loopback port to capture actual HTTP upload bodies.
Test messages, passwords, API keys, and account changes stay in those fixtures.

```sh
# Run browser tests using the existing builds.
npm test --prefix tests/ui -- --project=chromium

# Run only the Create User regression tests.
npm test --prefix tests/ui -- --project=chromium --grep 'Create User'

# Exercise the ZIP and tarball that the installers use (Python 3.12+).
npm run test:artifacts --prefix tests/ui -- --project=chromium --grep @release

# Inspect a failing run's browser traces and screenshots.
(cd tests/ui && npx playwright show-report)
```

The [UI tests workflow](../../.github/workflows/ui-tests.yml) runs on relevant pull
requests and pushes to `main`. It runs the source checks and the release smoke
tests against the tracked archives, then uploads the Playwright report on failure.

## Create User regression

The two click-interception paths were present in the initial BearOS import,
[27f02358](https://github.com/bearos-si/bearmail/commit/27f02358eeec135e4bc00a18ec7286a82331027b).
The table stretched each account link to fill a relatively positioned table
row. If a browser ignored positioning on the row, the full-list wrapper became
the containing block and a record link could receive clicks intended for the
toolbar. Independently, the list-wide loading overlay blocked the toolbar
while a refresh was in flight.

The regression tests simulate unpositioned rows and independently hold an
account query open during refresh. In both cases they click **Create user** and
verify a blank form on the create route. The row test also checks that clicking
within an existing row still opens its own editor. The tests failed against the
ZIP from the import commit and passed against the bundle rebuilt with
[07c227be](https://github.com/bearos-si/bearmail/commit/07c227be0e39d0b0f9fc9a7d8394275ff128ea69).

## Coverage

| Area | Browser checks |
| --- | --- |
| BearOS navigation and rendering | The engine's bundled schema drives the Management, Settings, and Account sweep across the community screens and their available Create buttons. The test server mounts the build at both `/admin` and `/account`. |
| BearOS directory and forms | Create User pointer regression, account create/edit/delete, required fields and server validation, filters and reload, unsaved-change prompts, read-only access, singleton save, and action confirmation. |
| Authentication | BearOS OAuth registration, PKCE, deep-link return, and logout. BearMail password rejection and login, OAuth with PKCE, session restoration, and sign-out. |
| BearMail mail | Search, pagination, bulk read state, folder creation, load retry, navigation during a refresh, HTML sanitization, attachment ZIP download, junk and Inbox transitions, replies, draft saving, attachment upload, and submission to Sent. |
| BearMail calendar | Day, week, month, and agenda, guest validation, invitation scheduling requests, event creation, editing and deletion, and an RSVP reflected in Calendar. |
| BearMail settings | Theme, password change, signature save, API key creation and revocation, and diagnostics navigation. Existing unit tests cover additional client and data cases. |

A schema smoke test checks that a screen opens and renders its expected controls.
The browser tests exercise the UI against a controlled JMAP peer. Field-by-field
behavior, individual administrative actions, and their effects on the mail engine
need the existing Rust protocol tests and the staging checks below.

## Acceptance on a disposable staging instance

Use the exact engine and UI archives for the intended release. Seed an
administrator, two mail users, a read-only role, and test mail and calendar
data. Use a test mail domain and a capture mailbox or SMTP sink.

| Area | Expected result on staging |
| --- | --- |
| Install and upgrade | Fresh installation, in-place upgrade, and rollback serve the intended bundle, preserve configured settings and seeded data, and pass service readiness checks. |
| Identity and authorization | Real OAuth and app-password sign-in, session expiry and reauthentication, read-only and delegated access, unavailable capabilities, and invalid TLS or CORS show the expected results. |
| BearOS server configuration | Exercise lists and representative creates, edits, and deletes for users, groups, roles, and domains. Compare runtime configuration before and after saving a singleton or running a permitted action. Use disposable resources for queue, directory, and service-changing actions. |
| Mail delivery and sync | Send between both accounts and confirm delivered content, attachments, reply threading, and Sent state from a second session. Check quotas, connection failures, and reload during background sync. |
| Calendar scheduling and sync | Verify invitation delivery and attendee replies across both accounts, tentative and declined display, recurrence and all-day events, organizer updates and cancellations, duplicate UIDs, and concurrent edits from a second session. |

The [web UI specification](../../WEB_UI_SPEC.md#19-testing-strategy) lists more
protocol and product acceptance cases.
