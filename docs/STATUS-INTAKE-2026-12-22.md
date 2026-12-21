# Status intake follow-up

Owner-provided diagnostics after the successful hosted update showed an active, connected account with startup AUTO_STATUS_VIEW=no-dl and ordinary message events, but received=0, viewed=0, failed=0 in status-viewer-health.json. This does not establish a receipt-format failure: no status reached the validated viewer path. It also does not prove whether the sender's audience, upstream delivery, socket filter, or validation was responsible. A second registry entry for this number was failed and had no release/health data; it was not changed or started.

The connection policy now overrides an existing shouldIgnoreJid decision only for status@broadcast while startup auto-view is explicitly enabled. All other addresses retain the original filter function's result, arguments and receiver. Off/false/unset retains the original filter unchanged. This fixes the case of a legacy broadcast filter suppressing enabled statuses before messages.upsert; it does not force WhatsApp to deliver an audience-excluded post. Existing viewer policies still decide whether to emit a read receipt.

An anonymous raw_statuses counter now records status entries at the event listener, before validation and downstream dispatch. The diagnostic helper reports it without contents or sender identities. No sessions, credentials or message contents are collected.

38 local Node tests passed:

```text
node --test lib/test/status-viewer.test.js lib/test/connection-policy.test.js lib/test/variable-command.test.js lib/test/receive-activation.test.js lib/test/hosted-update.test.js lib/test/repository-update.test.js
```

Live verification remains outstanding. After updating/restarting the target bot, have a consenting second account post a NEW status visible to the linked account. Confirm status visibility on the linked phone and that read receipts are enabled on both accounts. Compare received/viewed/failed/raw_statuses before and after. raw_statuses=0 indicates no status event reached the listener; raw_statuses>0 and received=0 points to validation/dispatch; received>0 and failed>0 points to sending receipts. A local sendReceipt resolution alone does not prove the publisher sees the viewer entry. Do not manually open the test post on the linked account while testing automatic viewing.

Rollback: restore this release's changed connection policy and viewer from the target instance's broker backup and restart only that instance. Preserve auth, database and configuration. No live repair success is claimed here.
