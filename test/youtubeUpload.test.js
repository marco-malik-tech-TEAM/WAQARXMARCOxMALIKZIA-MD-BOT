"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "3x-youtube-test-"));
process.env.DATA_DIR = tempDir;
process.env.YOUTUBE_UPLOAD_ENABLED = "false";
process.env.YOUTUBE_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
delete require.cache[require.resolve("../panel/paths")];
const youtube = require("../utils/youtubeUpload");
const ownerPhone = "923377857866";

test.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

test("YouTube upload stays disabled until explicitly enabled and fully configured", () => {
    assert.ok(youtube.missingConfig().includes("YOUTUBE_UPLOAD_ENABLED=true"));
    process.env.YOUTUBE_UPLOAD_ENABLED = "true";
    process.env.GOOGLE_CLIENT_ID = "test-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
    process.env.GOOGLE_REDIRECT_URI = "https://example.test/api/youtube/oauth/callback";
    assert.equal(youtube.isConfigured(), true);
});

test("setup links are single-use and expire", () => {
    const token = youtube.issueSetupLink(ownerPhone);
    assert.equal(youtube.consumeSetupLink(token), ownerPhone);
    assert.equal(youtube.consumeSetupLink(token), null);

    const expired = youtube.issueSetupLink(ownerPhone, -1);
    assert.equal(youtube.consumeSetupLink(expired), null);
    assert.throws(() => youtube.issueSetupLink("123"), /number/i);
});

test("OAuth state is single-use and cannot be consumed with a changed value", () => {
    const state = crypto.randomBytes(32).toString("base64url");
    youtube.saveOAuthState(state, ownerPhone);
    assert.equal(youtube.consumeOAuthState(`${state}x`), null);
    assert.equal(youtube.consumeOAuthState(state), ownerPhone);
    assert.equal(youtube.consumeOAuthState(state), null);
});

test("refresh tokens are AES-GCM encrypted at rest and can be revoked locally", () => {
    const secret = "test-refresh-token-must-not-be-readable";
    youtube.saveRefreshToken(ownerPhone, secret);
    const file = path.join(tempDir, "youtube", "tokens", `${ownerPhone}.json`);
    const stored = fs.readFileSync(file, "utf8");
    assert.equal(stored.includes(secret), false);
    assert.equal(youtube.getRefreshToken(ownerPhone), secret);
    youtube.disconnect(ownerPhone);
    assert.equal(youtube.getRefreshToken(ownerPhone), null);
});

test("scheduled jobs are isolated by owner and only their owner can cancel", () => {
    const job = youtube.createJob({
        phone: ownerPhone,
        title: "Test video",
        categoryId: "20",
        scheduledAt: new Date(Date.now() + 3600_000).toISOString(),
        filePath: "/tmp/not-a-real-upload.mp4"
    });
    assert.equal(youtube.listJobs(ownerPhone).some(item => item.id === job.id), true);
    assert.equal(youtube.cancelJob(job.id, "923136302967"), null);
    assert.equal(youtube.cancelJob(job.id, ownerPhone).status, "cancelled");
});

test("OAuth client configuration is reported missing when encryption key is invalid", () => {
    const previous = process.env.YOUTUBE_ENCRYPTION_KEY;
    process.env.YOUTUBE_ENCRYPTION_KEY = "not-a-key";
    assert.ok(youtube.missingConfig().some(value => value.startsWith("YOUTUBE_ENCRYPTION_KEY")));
    process.env.YOUTUBE_ENCRYPTION_KEY = previous;
});
