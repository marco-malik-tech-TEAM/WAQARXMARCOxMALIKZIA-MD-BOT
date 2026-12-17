"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "3x-youtube-routes-"));
process.env.DATA_DIR = tempDir;
process.env.YOUTUBE_UPLOAD_ENABLED = "false";
process.env.NODE_ENV = "test";
delete require.cache[require.resolve("../panel/paths")];
delete require.cache[require.resolve("../config/config")];
const config = require("../config/config");
const express = require("express");
const app = express();
app.use(express.json());
require("../panel/youtube").mount(app, express, { sockets: new Map() });
const youtubeStore = require("../utils/youtubeUpload");
let server;
let baseUrl;

test.before(async () => {
    await new Promise(resolve => {
        server = app.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    baseUrl = `http://127.0.0.1:${address.port}`;
    config.SITE_URL = baseUrl;
});

test.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
});

test("YT Setup page is served with no-store and anti-framing headers", async () => {
    const response = await fetch(`${baseUrl}/youtube/setup`);
    const body = await response.text();
    assert.equal(response.status, 200);
    assert.match(body, /Schedule a video/);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.match(response.headers.get("content-security-policy"), /frame-ancestors 'none'/);
});

test("YouTube OAuth remains disabled until explicitly configured", async () => {
    const response = await fetch(`${baseUrl}/api/youtube/oauth/start`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: baseUrl },
        body: JSON.stringify({ token: "unused" })
    });
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.match(body.error, /disabled/i);
});

test("OAuth initiation consumes a setup link and requests only YouTube upload scope", async () => {
    process.env.YOUTUBE_UPLOAD_ENABLED = "true";
    process.env.GOOGLE_CLIENT_ID = "test-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
    process.env.GOOGLE_REDIRECT_URI = `${baseUrl}/api/youtube/oauth/callback`;
    process.env.YOUTUBE_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    const phone = "923377857866";
    const token = youtubeStore.issueSetupLink(phone);
    const response = await fetch(`${baseUrl}/api/youtube/oauth/start`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: baseUrl },
        body: JSON.stringify({ token })
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    const authorization = new URL(body.url);
    assert.equal(authorization.hostname, "accounts.google.com");
    assert.equal(authorization.searchParams.get("scope"), "https://www.googleapis.com/auth/youtube.upload");
    assert.equal(authorization.searchParams.get("access_type"), "offline");
    assert.equal(authorization.searchParams.get("prompt"), "consent");
    assert.equal(youtubeStore.consumeSetupLink(token), null);
    assert.equal(youtubeStore.consumeOAuthState(authorization.searchParams.get("state")), phone);
});

test("YouTube mutating routes reject missing Origin and unauthenticated requests", async () => {
    const missingOrigin = await fetch(`${baseUrl}/api/youtube/oauth/start`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "unused" })
    });
    assert.equal(missingOrigin.status, 403);

    const noSession = await fetch(`${baseUrl}/api/youtube/me`);
    assert.equal(noSession.status, 401);
});
