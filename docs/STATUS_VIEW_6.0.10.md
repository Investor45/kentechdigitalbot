Version 6.0.10 fixes the plain `.status no-dl` receive path. It sends read
receipts in the original status author's phone or LID namespace without
waiting for contact lookup or the shared media queue. Receipt work runs
separately from chat dispatch, retries transient failures up to three times,
and permits redelivery after exhausted retries. Queued views check the live
per-session setting and status expiry before sending.

Filtered and hidden-view modes, and configurations with status reactions or
automatic status replies, continue through the existing policy handler.
Own, expired, future, malformed and duplicate statuses are excluded. Status
contents and author addresses are not written to the health report.

PM2 deployments can install this release with `.update now` from the owner
account. Hosted systemd deployments require their hosting operator to apply
the release. The existing updater preserves ignored session/configuration
files and saves tracked local edits to a Git stash before updating.

Validation: `node --test lib/test/*.test.js`.
