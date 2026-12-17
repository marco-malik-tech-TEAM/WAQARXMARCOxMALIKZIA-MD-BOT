"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { uploadVideo } = require("../utils/youtubeResumableUpload");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "3x-youtube-resumable-"));
const uploadUrl = "https://www.googleapis.com/upload/youtube/v3/videos/session-token";
const auth = { async getAccessToken() { return { token: "test-access-token" }; } };
const metadata = { snippet: { title: "Test" }, status: { privacyStatus: "unlisted" } };

test.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

test("resumable upload starts a session and streams video bytes with Content-Range", async () => {
    const file = path.join(tempDir, "one.mp4");
    fs.writeFileSync(file, Buffer.from("0123456789abcdef"));
    const calls = [];
    const fakeFetch = async (url, options) => {
        calls.push({ url: String(url), options });
        if (options.method === "POST") return new Response("", { status: 200, headers: { location: uploadUrl } });
        return new Response(JSON.stringify({ id: "video123" }), { status: 200, headers: { "content-type": "application/json" } });
    };

    const id = await uploadVideo({ auth, file, mimeType: "video/mp4", requestBody: metadata, fetchImpl: fakeFetch });
    assert.equal(id, "video123");
    assert.equal(calls.length, 2);
    assert.match(calls[0].url, /uploadType=resumable/);
    assert.equal(calls[0].options.headers["X-Upload-Content-Length"], "16");
    assert.equal(calls[0].options.headers.Authorization, "Bearer test-access-token");
    assert.equal(calls[1].options.headers["Content-Range"], "bytes 0-15/16");
    assert.equal(Buffer.from(calls[1].options.body).toString(), "0123456789abcdef");
});

test("resumable upload advances from the server's acknowledged byte range", async () => {
    const file = path.join(tempDir, "partial.webm");
    fs.writeFileSync(file, Buffer.from("0123456789abcdef"));
    const ranges = [];
    let chunkRequests = 0;
    const fakeFetch = async (_url, options) => {
        if (options.method === "POST") return new Response("", { status: 200, headers: { location: uploadUrl } });
        ranges.push(options.headers["Content-Range"]);
        chunkRequests += 1;
        if (chunkRequests === 1) return new Response("", { status: 308, headers: { range: "bytes=0-7" } });
        return new Response(JSON.stringify({ id: "resumed-video" }), { status: 201, headers: { "content-type": "application/json" } });
    };

    const id = await uploadVideo({ auth, file, mimeType: "video/webm", requestBody: metadata, fetchImpl: fakeFetch });
    assert.equal(id, "resumed-video");
    assert.deepEqual(ranges, ["bytes 0-15/16", "bytes 8-15/16"]);
});

test("resumable upload rejects an unexpected upload-session host", async () => {
    const file = path.join(tempDir, "bad.mp4");
    fs.writeFileSync(file, Buffer.from("fake video bytes"));
    const fakeFetch = async () => new Response("", { status: 200, headers: { location: "https://evil.example/upload/session" } });
    await assert.rejects(uploadVideo({ auth, file, mimeType: "video/mp4", requestBody: metadata, fetchImpl: fakeFetch }), /unexpected upload-session host/i);
});
