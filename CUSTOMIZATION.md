# Kentech Bot Custom Source

This folder is the permanent source project for the Kentech WhatsApp bot.
It is based on KENTECH AI commit `8237001098f72ec9b9bfa82a4780283c5426995b`.

All bot edits must be made here first and then deployed to the VPS. Never
treat a VPS bot folder as the only copy of a customization.

## Safe files

- Commit bot code, local plugins, documentation, and deployment scripts.
- Never commit `config.env`, session IDs, credentials, databases, logs, or `node_modules`.
- Use `config.env.example` as the configuration template for a new server.

## Development

```bash
yarn install
yarn test
```

Put permanent custom commands in `plugins/`. Files copied from the live
KENBOY5 deployment are preserved in `eplugins/` for reference and reuse.
The runtime files that must survive every redeployment are recorded in
`deploy/custom-files.txt`.

Current permanent features include:

- Kentech sales assistant and manual offer flow
- YouTube Shorts/links and `.video` use the existing YT1D-backed provider's
  merged-video route through `lib/youtube-download.js`. Direct Google media
  downloads were rejected by the VPS network. Default quality is 480p with
  audio, capped at 60 MB, with bounded lookup, conversion and transfer times.
  `ffprobe` checks audio/video streams; `ffmpeg` converts incompatible video
  codecs to H.264/AAC for WhatsApp. Both programs must be installed on the VPS.
- custom `.alive`, `.gid`, `.groupids`, `.mystatus`, `.gstatus`, and `.vcf` commands
- group-restricted social and YouTube automatic downloads
- `.autodownload on`, `.autodownload off`, and status controls
- persistent `AUTO_STATUS_VIEW=no-dl` deployment defaults
- Status viewing preserves the author's phone/LID address for receipts and
  accepts fresh status notifications delivered as `append`. Chat history is
  never replayed as commands. Own, expired and duplicate statuses are ignored.
  `status-viewer-health.json` contains only receive/view/error counts, with no
  status text, phone numbers or session credentials. Existing `.status off`,
  contact filters and hide-view settings remain controlled by the client.
  Regression checks: `node --test lib/test/status-viewer.test.js`.
- disabled upstream auto-update and replaced the startup message with KENTECH AI branding
- Download-group bot filtering is installed before the Baileys client starts.
  It deletes new messages from detected or manually silenced bot accounts,
  while allowing this account and ordinary members' download requests.
  Detection uses known bot message IDs and downloader captions; it is heuristic.
  Group admin permission is required. Owner commands: `.botguard on`,
  `.botguard status`, `.releasebots` (disable for the group), and reply with
  `.silencebot` / `.releasebot` for an individual sender. Settings persist in
  `download-group-guard.json`; runtime permission/errors are recorded in
  `download-group-guard-status.json`. Neither runtime file belongs in git.
- TikTok command and group downloads use `lib/tiktok-download.js`, with
  verified MP4 bytes, alternate media links, and a 60 MB limit. Regression
  checks: `node --test lib/test/tiktok-download.test.js`.

## Deploy on a new VPS

Owner commands use the original WhatsApp key (`message.message.key` in KENTECH AI
6.1.7), with compatibility for older `data.key` messages. `.gid` shows the current
group ID; `.groupids` lists groups where the connected account is an admin or
owner; reply with `.mystatus` to post personal status to saved status contacts.
These commands also accept bare text. `.gstatus` posts to the current group, and
`.gstatus/<alias>` uses an alias from `.groupids`. Duplicate command/event dispatch
is suppressed. Personal-status renewals use in-process timers and do not survive
a restart.

In groups protected by `.botguard on`, native `groupStatusMessage` and
`groupStatusMessageV2` posts from known non-admin members are deleted. Admin and
owner posts are allowed; personal statuses and unprotected groups are untouched.
`.botguard off` disables this protection along with bot-message filtering.
Deletion still requires WhatsApp to grant this account group-admin permission.

Regression checks: `node --test lib/test/gstatus.test.js lib/test/download-group-guard.test.js`.

Clone this project on a VPS or Windows PC, create `config.env` from the example,
add a newly generated session ID, and run the matching deployment script:

```bash
bash deploy/deploy.sh "$(pwd)"
```

On Windows PowerShell, run:

```powershell
.\deploy\deploy.ps1
```

The script installs production dependencies, starts or restarts the PM2 app,
and saves the PM2 process list for reboot recovery.

Before deploying, preserve the live `config.env`, session/authentication data,
and databases. These contain server-specific secrets and must not be copied
into this source folder.

### Media command reliability — 29 November 2026

- Shared Facebook/YouTube quality choices now use original WhatsApp sender keys, device-normalized JIDs, stable phone/LID aliases, nested menu IDs and original numeric message text. Cross-chat/cross-user isolation, expiry, concurrent-send protection and retries remain enforced. A processing reply is sent before downloads; an explicit failed send keeps the menu retryable.
- `.trt en Bonjour le monde` supports inline translation. Quoted text/captions and original quoted-message text are supported, alongside the existing `.trt en fr` quoted syntax. A live public-text Google translation check returned `Hello world` for `Bonjour le monde`.
- YouTube tries up to three validated qualities within a 90-second provider-download budget, retains the separate yt-dlp fallback and 60 MB/MP4 validation, and accepts combined audio/video metadata outside the previously known-blocked direct 360p stream. The existing deployment setup installs `yt-dlp[default]`; YouTube extraction requires a supported JS runtime and EJS dependencies as described in [official yt-dlp documentation](https://github.com/yt-dlp/yt-dlp/wiki/EJS).
- Validation: 68 focused tests, 62 passed, 6 codec integration tests skipped because local FFmpeg/FFprobe are unavailable, zero failures. Covers numeric replies, raw keys, other senders/chats, nested menu quotes, false send results, translation forms/fallback, alternate YouTube quality, file limits, cleanup, command prefix and Message Yourself routing.
- Deployment pending: confirmed VPS `108.181.153.16` refuses TCP connections on saved SSH port 10094 and standard port 22. No live bot restart, WhatsApp media-send verification or runtime dependency inspection was possible. Source-level fixes do not establish that the production failures have been resolved.
- After SSH recovery: inspect the affected bot's health/version and sanitized errors; verify FFmpeg, FFprobe, Node and yt-dlp/EJS; back up changed files and configuration privately; hash-check actual runtime files before installing; update template and affected runtime copies without touching session credentials; restart only an idle affected bot and verify reconnection; test one public YouTube clip, a Facebook quality reply and translation in the authorized admin test chat. Roll back code if connection/command checks fail; never restore older customer financial records or WhatsApp sessions.

- Clarified affected bot: 237650942463, automatic YouTube links in an enabled download group. Fixed a concrete source-deletion bug: the automatic handler previously deleted links and claimed success even when `sendMessage` returned no send confirmation. Video delivery now requires a WhatsApp message ID before deletion/success. Provider errors or missing send confirmation keep the original link. Existing private delivery remains in place and is explained in the processing message. Matching YouTube music/nocookie hosts are recognized consistently by downloader and group guard. Explicit sender blocks and administrator moderation policies remain intact; production anti-link settings still require inspection.


### Production media deployment - 30 November 2026


- Deployed ten files to bot 237650942463 and both existing source/template roots (30 installed files). Restarted only the affected idle bot through the hosting manager. Fresh health confirmed connected, commands enabled and no queued/running commands; other bots stayed running. Configuration/session hashes were preserved. No financial data changed.
- Installed isolated Node 22.23.5 and yt-dlp 2026.11.23 with EJS under `/opt/kentech-media`. The application remains on its existing Node 20 runtime. The fallback selects these shared, read-only tools so the restricted service account can execute them without traversing private environment shebang paths; local tools and environment overrides remain supported.
- Validation: 39 server tests passed, zero failed/skipped; 21 local focused tests passed. Inside the actual service mount namespace as its service user, public YouTube clip `jNQXAC9IVRw` downloaded successfully (560,115 bytes), passed MP4 preparation, and translation of `Bonjour le monde` returned `Hello world`. This verifies download/translation engines, not an incoming WhatsApp group message or a real Facebook quality reply; those chat-level checks remain outstanding.
- Final code rollback backup: `/root/backups/bot-media-release-20261130T172742Z`, including private result metadata and original code. Restore only the affected code files if necessary, restart through the hosting manager and verify fresh connected/command health; preserve current sessions, configuration and financial records. Earlier failed startup attempts restored code before retrying. A dependency installer initially followed a Python symlink during ownership normalization; the system Python owner/group was immediately restored to root and the installer corrected to avoid following symlinks.
