"use strict";

const fs = require("fs");
const { google } = require("googleapis");
const youtubeStore = require("./youtubeUpload");
const { uploadVideo } = require("./youtubeResumableUpload");

let active = false;
let interval = null;

function googleClient() {
    return new google.auth.OAuth2(
        process.env.GOOGLE_CLIENT_ID,
        process.env.GOOGLE_CLIENT_SECRET,
        process.env.GOOGLE_REDIRECT_URI
    );
}

async function uploadJob(job) {
    const file = String(job.filePath || "");
    if (!file || !fs.existsSync(file)) throw Object.assign(new Error("The scheduled video file is missing."), { permanent: true });
    let refreshToken;
    try { refreshToken = youtubeStore.getRefreshToken(job.phone); }
    catch (error) { error.permanent = true; throw error; }
    if (!refreshToken) throw Object.assign(new Error("YouTube is disconnected. Reconnect the channel and create a new schedule."), { permanent: true });

    const auth = googleClient();
    auth.setCredentials({ refresh_token: refreshToken });
    return uploadVideo({
        auth,
        file,
        mimeType: job.mimeType || "video/mp4",
        requestBody: {
            snippet: {
                title: job.title,
                description: job.description || "",
                categoryId: String(job.categoryId)
            },
            status: {
                privacyStatus: job.privacy || "unlisted",
                selfDeclaredMadeForKids: Boolean(job.madeForKids)
            }
        }
    });
}

async function notify(ctx, job, text) {
    try {
        const socket = ctx?.sockets?.get(`user_${job.phone}`);
        if (socket?.user) await socket.sendMessage(`${job.phone}@s.whatsapp.net`, { text });
    } catch (error) {
        console.warn("[YT Setup] WhatsApp notification failed:", error.message);
    }
}

async function runDue(ctx) {
    if (active || !youtubeStore.isConfigured()) return;
    active = true;
    try {
        const due = youtubeStore.listAllJobs()
            .filter(job => job.status === "scheduled" && Number.isFinite(Date.parse(job.scheduledAt)) && Date.parse(job.scheduledAt) <= Date.now())
            .slice(0, 2);
        for (const job of due) {
            youtubeStore.updateJob(job.id, { status: "uploading", attempts: Number(job.attempts || 0) + 1, lastAttemptAt: new Date().toISOString() });
            try {
                const videoId = await uploadJob(job);
                try { fs.rmSync(job.filePath, { force: true }); } catch { /* best-effort cleanup */ }
                youtubeStore.updateJob(job.id, {
                    status: "uploaded",
                    videoId,
                    uploadedAt: new Date().toISOString(),
                    filePath: null,
                    lastError: null
                });
                await notify(ctx, job, `✅ Your scheduled YouTube video “${job.title}” uploaded successfully: https://www.youtube.com/watch?v=${videoId}`);
            } catch (error) {
                const attempts = Number(job.attempts || 0) + 1;
                const status = Number(error.code || error.response?.status);
                const reason = error.response?.data?.error?.errors?.[0]?.reason || error.response?.data?.error;
                const nonRetryable = [400, 401].includes(status) || ["invalid_grant", "insufficientPermissions", "invalidVideoMetadata", "invalidCategoryId"].includes(reason);
                const permanent = Boolean(error.permanent) || nonRetryable || attempts >= 5;
                if (permanent) {
                    try { fs.rmSync(job.filePath, { force: true }); } catch { /* best-effort cleanup */ }
                    youtubeStore.updateJob(job.id, { status: "failed", filePath: null, lastError: String(error.message || "Upload failed").slice(0, 500), failedAt: new Date().toISOString() });
                    await notify(ctx, job, `❌ Scheduled YouTube upload failed for “${job.title}”. Please reconnect or check the upload settings and schedule it again.`);
                } else {
                    const retryMs = Math.min(60, 2 ** attempts) * 60 * 1000;
                    youtubeStore.updateJob(job.id, {
                        status: "scheduled",
                        scheduledAt: new Date(Date.now() + retryMs).toISOString(),
                        lastError: String(error.message || "Upload failed").slice(0, 500)
                    });
                    console.error(`[YT Setup] Upload ${job.id} failed; retry ${attempts}/5:`, error.message);
                }
            }
        }
    } finally {
        active = false;
    }
}

function start(ctx) {
    if (interval || !youtubeStore.isConfigured()) return false;
    for (const job of youtubeStore.listAllJobs().filter(item => item.status === "uploading")) {
        if (job.filePath && fs.existsSync(job.filePath)) {
            youtubeStore.updateJob(job.id, { status: "scheduled", lastError: "Recovered after an interrupted upload; upload will retry." });
        } else {
            youtubeStore.updateJob(job.id, { status: "failed", filePath: null, lastError: "The video file was missing after an interrupted upload." });
        }
    }
    interval = setInterval(() => runDue(ctx).catch(error => console.error("[YT Setup] Scheduler error:", error.message)), 10_000);
    interval.unref?.();
    runDue(ctx).catch(error => console.error("[YT Setup] Scheduler error:", error.message));
    console.log("[YT Setup] Persistent YouTube upload scheduler started.");
    return true;
}

module.exports = { start, runDue, uploadJob };
