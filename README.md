# 3X LEGENDS MINI BOT
Premium WhatsApp mini bot by **Marco Malik** (with Malik Zia and Waqar Writes).

## Deploy on Railway
1. Push this folder to GitHub, then Railway -> New Project -> Deploy from repo (Dockerfile is used).
2. Add a **Volume** mounted at `/app/data` (keeps sessions, settings, panel edits, uploaded pictures and songs after redeploys).
3. Variables: copy from `.env.example` (set `PAIR_SITE_URL`, `ADMIN_PASSWORD`, `PANEL_SECRET`).
4. Generate a domain. Open `/` (pair), `/settings` (user settings), `/admin` (owner panel).

## Admin (`/admin`)
Edit / upload / delete files, add commands, **Reload** (all users keep running, new commands join the menu automatically), Restart, and view live command/error logs.
The admin page also has four fixed visual presets saved in that browser and a WhatsApp share action for the public site URL. The theme selection is local to the admin browser; it does not change every visitor's site theme.

## User Settings (`/settings`)
Each person who connects gets a personal login code on WhatsApp (`.settingscode` for a new one) to change bot name, menu picture, prefix, mode and ON/OFF switches.

## Chat and group access
The default mode is `PUBLIC`. The bot owner can enable it explicitly with `.mode all` (same as `.mode public`); this lets users run available commands in direct chats with the connected bot number and in groups where that number is a member. A separate bot number cannot read or respond in a private conversation that it is not part of. Add the bot number to each group where it should work; group-management commands may also require the bot to be a group admin. `.mode private` restricts commands to the owner, while `.mode group` allows everyone in groups and keeps private chats owner-only. Mode is saved per connected bot session.

If a sent message remains on one check mark, it has not been delivered to the bot's WhatsApp account; check that the session is connected and the service is running. A code push updates GitHub but does not itself deploy or reconnect Railway.

## WhatsApp menu
Owners can select menu style with `.menustyle 1` through `.menustyle 4`. Style 2 shows the image menu and an interactive category picker; tapping a category opens paginated command rows, and tapping a command runs it. Commands that need a query, link, or other argument will show their normal usage instructions. If a WhatsApp client does not render interactive lists, use `.menu list`, then `.menu <category>` or type the command directly.

## YouTube Setup (optional)
The uploader is disabled by default. To enable it, create a Google Cloud project, enable **YouTube Data API v3**, configure the OAuth consent screen, and create an OAuth client of type **Web application**. Add this exact authorized redirect URI: `https://YOUR-PUBLIC-DOMAIN/api/youtube/oauth/callback`. Use the same public HTTPS origin for `PAIR_SITE_URL`, then add `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` to Railway Variables. Generate a unique encryption key with `openssl rand -base64 32`, save it as `YOUTUBE_ENCRYPTION_KEY`, and set `YOUTUBE_UPLOAD_ENABLED=true` only after all values and the persistent Railway Volume are ready. Never commit these secrets; changing or losing the encryption key makes existing encrypted YouTube connections unreadable and requires channel reconnection.

After deploying the configuration, an owner runs `.ytsetup` in a **private WhatsApp chat** with the bot and opens the one-time link within 15 minutes. The browser redirects to Google for authorization using only the `youtube.upload` scope. The connected user can upload an MP4, MOV, WebM, MKV, or AVI file up to 250 MB, choose category, visibility and local schedule time, and see/cancel pending jobs (at most five pending jobs and 500 MB total). Only media the user owns or is explicitly licensed to upload should be submitted; the feature does not fetch videos from social-media URLs. Video files and job records remain on the persistent `DATA_DIR` until upload completes. The bot service must be running at the scheduled time; restart recovery retries an interrupted upload, but keeping one active app replica and a mounted volume is recommended. For uploads, Google Cloud API quota and YouTube channel eligibility still apply. See Google's [OAuth web-server flow](https://developers.google.com/identity/protocols/oauth2/web-server), [YouTube upload guide](https://developers.google.com/youtube/data/guides/uploading_a_video), and [`videos.insert` reference](https://developers.google.com/youtube/v3/docs/videos/insert).

## Railway availability
The app exposes `/health` for the Railway health check and requests automatic restarts, but no application can guarantee uninterrupted uptime. Mount a persistent Volume at `/app/data`, keep one active replica per WhatsApp session, and check Railway Deploy logs and the service health endpoint when WhatsApp messages remain on one check mark. A code push updates GitHub; the Railway service must also deploy the new commit.

## Install the web app
Open the site over HTTPS in Chrome and tap **Install App**. The site installs as a Progressive Web App (PWA) and opens from the phone's home screen; it is not an APK. If Chrome does not show an install prompt, use Chrome's menu (⋮) → **Install app** or **Add to Home screen**.

## Official channel
https://whatsapp.com/channel/0029VbE1PSOGzzKS8DCvLM32

## Security notes

- Never commit `.env`, real passwords, WhatsApp session files, or GitHub tokens.
- Set `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `PANEL_SECRET` as host secrets.
- The settings panel stores all settings, uploaded images, and menu songs under `DATA_DIR`; use a persistent volume in production.
- Keep Google OAuth credentials and `YOUTUBE_ENCRYPTION_KEY` private. The YouTube refresh token is encrypted on disk; users can disconnect the channel from the YouTube Setup page.
