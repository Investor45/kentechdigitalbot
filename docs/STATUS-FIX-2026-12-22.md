# WhatsApp auto-status and setvar repair

Local working-tree patch based on commit `5ec6126` (2026-12-22). No bot was restarted or deployed. ChatGlo work is paused.

Changes:

- `plugins/vars.js`: use the existing owner command dispatcher, including its text fallback and deduplication; reject group changes; handle missing/invalid arguments and storage errors; update the same per-bot live environment only after successful persistence. Confirmation does not echo the value.
- `lib/variable-command.js`: support `KEY=value`, `KEY:value`, and `KEY value`, retaining embedded separators. `AUTO_STATUS_VIEW=on` selects `no-dl`; `off` selects `false`.
- `plugins/misc.js`: `.status on` selects the existing no-download viewer rather than the legacy download path.
- `lib/status-viewer.js`: disabled deliveries and protocol updates no longer consume the deduplication ID. A later valid redelivery after enabling viewing can emit its receipt. No historical status fetch or unsolicited replay was added. Existing hidden/filtered/reaction policies remain in their original handler.

Validation: **41 PASS, 0 FAIL** on Node 24.18.0, Windows. See [raw test output](evidence/2026-12-22-status/tests.log). Tests cover actual plugin registration/dispatch with an isolated settings store, owner denial, missing arguments, storage failure, no credential echo, and setvar-to-status receipt integration with an isolated socket. Receipt tests also cover phone/LID addresses, retries, expiry, duplicate delivery, off cancellation and ordinary chat dispatch. Startup, sudo, receive and prefix regression suites pass. These tests do not connect to WhatsApp.

Reproduce:

```sh
node --test lib/test/variable-command.test.js lib/test/status-viewer.test.js lib/test/self-chat-commands.test.js lib/test/command-prefix.test.js lib/test/receive-activation.test.js lib/test/connection-policy.test.js lib/test/startup.test.js lib/test/sudo-access.test.js lib/test/status-command-claim.test.js
```

After deploying the reviewed patch to the authorized bot instance, send `.setvar AUTO_STATUS_VIEW=no-dl` in the owner's private chat using its configured command prefix. Alternatively use `.status on`. Have another consenting account post a new status visible to the linked account and confirm that account's viewer list. Check multiple text/photo/video updates, reconnection, and `.status off`. WhatsApp must actually deliver the post to the bot; local tests cannot prove delivery or server-side visibility. These live checks are **BLOCKED / not run** here. No claim that all bot features work is made.

Rollback: keep the target instance's existing settings/session/database and a backup of these source files before deployment. Restore only the changed source files from that backup and restart only that scoped bot process. Do not reset this dirty repository, delete auth state, or restart unrelated bots. Revert AUTO_STATUS_VIEW to its prior value if changed during live testing.
