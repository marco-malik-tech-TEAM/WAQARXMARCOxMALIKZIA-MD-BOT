"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const multer = require("multer");
const { google } = require("googleapis");
const config = require("../config/config");
const sessions = require("./store");
const { DATA_DIR } = require("./paths");
const youtubeStore = require("../utils/youtubeUpload");

const COOKIE = "ytsetup";
const SCOPE = "https://www.googleapis.com/auth/youtube.upload";
const MAX_VIDEO_BYTES = 250 * 1024 * 1024;
const MAX_PENDING_JOBS = 5;
const MAX_PENDING_BYTES = 500 * 1024 * 1024;
const CATEGORIES = new Set(["1", "2", "10", "15", "17", "19", "20", "22", "23", "24", "25", "26", "27", "28", "29"]);
const EXTENSIONS = new Set([".mp4", ".mov", ".webm", ".mkv", ".avi"]);
const UPLOAD_DIR = path.join(DATA_DIR, "youtube", "uploads");

const diskStorage = multer.diskStorage({
    destination: (_req, _file, callback) => fs.mkdir(UPLOAD_DIR, { recursive: true, mode: 0o700 }, error => callback(error, UPLOAD_DIR)),
    filename: (_req, file, callback) => callback(null, `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`)
});
const parseVideo = multer({
    storage: diskStorage,
    limits: { fileSize: MAX_VIDEO_BYTES, files: 1, fields: 12, fieldSize: 6000 },
    fileFilter: (_req, file, callback) => {
        const extension = path.extname(file.originalname).toLowerCase();
        if (!EXTENSIONS.has(extension)) return callback(new Error("Choose an MP4, MOV, WebM, MKV, or AVI video."));
        callback(null, true);
    }
}).single("video");

function oauthClient() {
    return new google.auth.OAuth2(
        process.env.GOOGLE_CLIENT_ID,
        process.env.GOOGLE_CLIENT_SECRET,
        process.env.GOOGLE_REDIRECT_URI
    );
}

function callbackMatchesSite() {
    try {
        const site = new URL(config.SITE_URL);
        const callback = new URL(process.env.GOOGLE_REDIRECT_URI);
        return callback.href.replace(/\/$/, "") === new URL("/api/youtube/oauth/callback", site).href.replace(/\/$/, "") &&
            (process.env.NODE_ENV !== "production" || callback.protocol === "https:");
    } catch {
        return false;
    }
}

function cookieValue(req, name) {
    for (const item of String(req.headers.cookie || "").split(/;\s*/)) {
        const i = item.indexOf("=");
        if (i > 0 && item.slice(0, i) === name) {
            try { return decodeURIComponent(item.slice(i + 1)); } catch { return ""; }
        }
    }
    return "";
}

function setYouTubeCookie(res, phone) {
    const token = sessions.sign("youtube", phone, 7 * 864e5);
    res.setHeader("Set-Cookie", `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 86400}${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
}

function clearYouTubeCookie(res) {
    res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
}

function youtubeUser(req, res, next) {
    const session = sessions.parse(cookieValue(req, COOKIE));
    if (!session || session.role !== "youtube" || !/^\d{8,15}$/.test(session.id)) {
        return res.status(401).json({ error: "Connect your YouTube channel first using the private setup link from WhatsApp." });
    }
    req.youtubePhone = session.id;
    next();
}

function sameOrigin(req, res, next) {
    const origin = req.get("origin");
    if (!origin) return res.status(403).json({ error: "Missing request origin." });
    try {
        if (new URL(origin).origin !== new URL(config.SITE_URL).origin) return res.status(403).json({ error: "Cross-origin request blocked." });
    } catch {
        return res.status(403).json({ error: "Invalid request origin." });
    }
    next();
}

function videoMime(file) {
    const fd = fs.openSync(file, "r");
    const header = Buffer.alloc(16);
    try { fs.readSync(fd, header, 0, header.length, 0); } finally { fs.closeSync(fd); }
    const ext = path.extname(file).toLowerCase();
    if (header.toString("ascii", 4, 8) === "ftyp") return ext === ".mov" ? "video/quicktime" : "video/mp4";
    if (header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3) return ext === ".mkv" ? "video/x-matroska" : "video/webm";
    if (header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8, 12) === "AVI ") return "video/x-msvideo";
    return null;
}

function safeJob(job) {
    return {
        id: job.id,
        title: job.title,
        categoryId: job.categoryId,
        scheduledAt: job.scheduledAt,
        privacy: job.privacy,
        status: job.status,
        videoId: job.videoId || null,
        attempts: Number(job.attempts || 0),
        lastError: job.lastError || null,
        createdAt: job.createdAt,
        uploadedAt: job.uploadedAt || null
    };
}

function sendPage(res, file) {
    res.set({
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Frame-Options": "DENY",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'"
    });
    res.sendFile(path.join(__dirname, file));
}

function mount(app, _express, ctx) {
    app.get("/youtube/setup", (_req, res) => sendPage(res, "youtube-setup.html"));

    app.post("/api/youtube/oauth/start", sameOrigin, (req, res) => {
        if (!youtubeStore.isConfigured()) return res.status(503).json({ error: "YouTube upload is disabled until the Google OAuth settings are configured." });
        if (!callbackMatchesSite()) return res.status(503).json({ error: "GOOGLE_REDIRECT_URI must exactly match PAIR_SITE_URL + /api/youtube/oauth/callback, using HTTPS in production." });
        let phone;
        try { phone = youtubeStore.consumeSetupLink(req.body?.token); }
        catch (error) {
            console.error("[YT Setup] Could not consume setup link:", error.message);
            return res.status(503).json({ error: "YouTube setup storage is unavailable. Check the persistent DATA_DIR volume." });
        }
        if (!phone) return res.status(400).json({ error: "This setup link is invalid, expired, or already used. Run .ytsetup again in WhatsApp." });
        const state = crypto.randomBytes(32).toString("base64url");
        try {
            youtubeStore.saveOAuthState(state, phone);
            const url = oauthClient().generateAuthUrl({
                access_type: "offline",
                prompt: "consent",
                include_granted_scopes: true,
                scope: [SCOPE],
                state
            });
            res.set("Cache-Control", "no-store").json({ url });
        } catch (error) {
            console.error("[YT Setup] OAuth start failed:", error.message);
            res.status(500).json({ error: "Could not start Google authorization. Check the server configuration." });
        }
    });

    app.get("/api/youtube/oauth/callback", async (req, res) => {
        res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
        let phone;
        try { phone = youtubeStore.consumeOAuthState(req.query.state); }
        catch (error) {
            console.error("[YT Setup] Could not consume OAuth state:", error.message);
            return res.status(503).send("YouTube setup storage is unavailable. Return to WhatsApp and try again later.");
        }
        if (!phone) return res.status(400).send("This YouTube authorization link is invalid or expired. Return to WhatsApp and run .ytsetup again.");
        if (req.query.error) return res.redirect(303, "/youtube/setup?result=cancelled");
        if (!req.query.code) return res.status(400).send("Google did not return an authorization code. Return to WhatsApp and run .ytsetup again.");
        try {
            const oauth = oauthClient();
            const { tokens } = await oauth.getToken(String(req.query.code));
            const refreshToken = tokens.refresh_token || youtubeStore.getRefreshToken(phone);
            if (!refreshToken) throw new Error("Google did not provide an offline refresh token. Revoke this app's access in Google Account settings, then reconnect with a fresh .ytsetup link.");
            youtubeStore.saveRefreshToken(phone, refreshToken);
            setYouTubeCookie(res, phone);
            return res.redirect(303, "/youtube/setup?result=connected");
        } catch (error) {
            console.error("[YT Setup] OAuth callback failed:", error.message);
            return res.redirect(303, "/youtube/setup?result=error");
        }
    });

    app.get("/api/youtube/me", youtubeUser, (req, res) => {
        try {
            res.set("Cache-Control", "no-store").json({ connected: Boolean(youtubeStore.getRefreshToken(req.youtubePhone)) });
        } catch {
            res.status(500).json({ error: "Could not read the encrypted YouTube connection. Check YOUTUBE_ENCRYPTION_KEY." });
        }
    });

    app.get("/api/youtube/jobs", youtubeUser, (req, res) => {
        res.set("Cache-Control", "no-store").json({ jobs: youtubeStore.listJobs(req.youtubePhone).map(safeJob) });
    });

    app.post("/api/youtube/jobs", youtubeUser, sameOrigin, (req, res, next) => {
        parseVideo(req, res, error => {
            if (error) {
                if (req.file?.path) fs.rmSync(req.file.path, { force: true });
                const tooLarge = error.code === "LIMIT_FILE_SIZE";
                return res.status(tooLarge ? 413 : 400).json({ error: tooLarge ? "Video must be 250 MB or smaller." : error.message });
            }
            next();
        });
    }, (req, res) => {
        const file = req.file?.path;
        try {
            if (!file) return res.status(400).json({ error: "Choose a video file to upload." });
            const mimeType = videoMime(file);
            if (!mimeType) {
                fs.rmSync(file, { force: true });
                return res.status(400).json({ error: "The selected file does not appear to be a supported video." });
            }
            if (String(req.body.rightsConfirmed) !== "yes") {
                fs.rmSync(file, { force: true });
                return res.status(400).json({ error: "Confirm that you own the video or have permission to upload it." });
            }
            const title = String(req.body.title || "").trim();
            const description = String(req.body.description || "").trim();
            const categoryId = String(req.body.categoryId || "");
            const privacy = String(req.body.privacy || "unlisted");
            const madeForKids = String(req.body.madeForKids || "");
            const scheduledAt = new Date(String(req.body.scheduledAt || "")).toISOString();
            const timestamp = Date.parse(scheduledAt);
            if (!title || title.length > 100) throw new Error("Title is required and must be 100 characters or fewer.");
            if (description.length > 5000) throw new Error("Description must be 5,000 characters or fewer.");
            if (!CATEGORIES.has(categoryId)) throw new Error("Choose a supported YouTube video category.");
            if (!["private", "unlisted", "public"].includes(privacy)) throw new Error("Choose a valid privacy setting.");
            if (!["yes", "no"].includes(madeForKids)) throw new Error("Choose whether the video is made for kids.");
            if (!Number.isFinite(timestamp) || timestamp < Date.now() + 60_000 || timestamp > Date.now() + 365 * 864e5) throw new Error("Choose a schedule at least 1 minute from now and within the next 365 days.");
            if (!youtubeStore.getRefreshToken(req.youtubePhone)) throw new Error("Your YouTube channel is disconnected. Run .ytsetup again.");
            const pending = youtubeStore.listJobs(req.youtubePhone).filter(item => ["scheduled", "uploading"].includes(item.status));
            if (pending.length >= MAX_PENDING_JOBS) throw new Error(`You can have at most ${MAX_PENDING_JOBS} pending scheduled uploads at a time.`);
            const pendingBytes = pending.reduce((total, item) => total + Number(item.fileSize || 0), 0);
            if (pendingBytes + req.file.size > MAX_PENDING_BYTES) throw new Error("Pending uploads are limited to 500 MB total. Cancel or wait for an existing upload first.");

            const job = youtubeStore.createJob({
                phone: req.youtubePhone,
                title,
                description,
                categoryId,
                privacy,
                scheduledAt: new Date(timestamp).toISOString(),
                filePath: file,
                mimeType,
                madeForKids: madeForKids === "yes",
                originalFilename: path.basename(req.file.originalname).slice(0, 180),
                fileSize: req.file.size
            });
            return res.status(201).json({ job: safeJob(job) });
        } catch (error) {
            if (file) fs.rmSync(file, { force: true });
            return res.status(400).json({ error: error.message });
        }
    });

    app.delete("/api/youtube/jobs/:id", youtubeUser, sameOrigin, (req, res) => {
        const job = youtubeStore.cancelJob(req.params.id, req.youtubePhone);
        if (!job) return res.status(404).json({ error: "Scheduled job not found or it has already started." });
        if (job.filePath) fs.rmSync(job.filePath, { force: true });
        res.json({ ok: true });
    });

    app.post("/api/youtube/disconnect", youtubeUser, sameOrigin, async (req, res) => {
        const phone = req.youtubePhone;
        try {
            const refreshToken = youtubeStore.getRefreshToken(phone);
            if (refreshToken) await oauthClient().revokeToken(refreshToken).catch(() => { });
            youtubeStore.disconnect(phone);
            for (const job of youtubeStore.listJobs(phone).filter(item => item.status === "scheduled")) {
                const cancelled = youtubeStore.cancelJob(job.id, phone);
                if (cancelled?.filePath) fs.rmSync(cancelled.filePath, { force: true });
            }
        } catch (error) {
            console.error("[YT Setup] Disconnect failed:", error.message);
            return res.status(500).json({ error: "Could not disconnect YouTube. Check server storage and retry." });
        }
        clearYouTubeCookie(res);
        res.json({ ok: true });
    });
}

module.exports = { mount };
