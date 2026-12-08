# 3X LEGENDS MINI BOT
Premium WhatsApp mini bot by **Marco Malik, Malik Zia, Waqar Writes**.

## Deploy on Railway
1. Push this folder to GitHub, then Railway -> New Project -> Deploy from repo (Dockerfile is used).
2. Add a **Volume** mounted at `/app/data` (keeps sessions, settings, panel edits after redeploys).
3. Variables: copy from `.env.example` (set `PAIR_SITE_URL`, `ADMIN_PASSWORD`, `PANEL_SECRET`).
4. Generate a domain. Open `/` (pair), `/settings` (user settings), `/admin` (owner panel).

## Admin (`/admin`)
Edit / upload / delete any file, new commands, **Reload** (all users keep running, new commands join the menu automatically), Restart, live recording of every command/error, APK upload.

## User Settings (`/settings`)
Each person who connects gets a personal login code on WhatsApp (`.settingscode` for a new one) to change bot name, menu picture, prefix, mode and ON/OFF switches.

## APK
The site is an installable PWA (Install button). For a real APK build the site URL at pwabuilder.com, then upload the APK in Admin -> APK.

## Official channel
https://whatsapp.com/channel/0029VbE1PSOGzzKS8DCvLM32
