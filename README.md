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

## WhatsApp menu
Owners can select menu style with `.menustyle 1` through `.menustyle 4`. Style 2 shows the image menu and an interactive category picker; tapping a category opens paginated command rows, and tapping a command runs it. Commands that need a query, link, or other argument will show their normal usage instructions. If a WhatsApp client does not render interactive lists, use `.menu list`, then `.menu <category>` or type the command directly.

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
