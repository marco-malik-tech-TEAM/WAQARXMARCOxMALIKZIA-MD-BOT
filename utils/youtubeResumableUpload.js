"use strict";

const fs = require("fs");

// YouTube's resumable protocol accepts chunks in 256 KiB multiples; 8 MiB
// keeps memory bounded while avoiding one large multipart request.
const CHUNK_SIZE = 8 * 1024 * 1024;
const MAX_RETRIES = 5;
const BASE_URL = "https://www.googleapis.com/upload/youtube/v3/videos";

function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function readJson(response) {
    const text = await response.text();
    if (!text) return {};
    try { return JSON.parse(text); } catch { return { message: text.slice(0, 500) }; }
}

async function makeApiError(response) {
    const data = await readJson(response);
    const detail = data?.error?.message || data?.message || `YouTube upload failed (HTTP ${response.status}).`;
    const error = new Error(String(detail).slice(0, 500));
    error.code = response.status;
    error.response = { status: response.status, data };
    return error;
}

function receivedBytes(range) {
    const match = String(range || "").match(/bytes=0-(\d+)/i);
    return match ? Number(match[1]) + 1 : 0;
}

function retryable(status) {
    return status === 408 || status === 429 || status >= 500;
}

function retryDelay(attempt) {
    return Math.min(15_000, 1000 * (2 ** Math.max(0, attempt - 1)));
}

async function accessToken(auth) {
    const result = await auth.getAccessToken();
    const token = typeof result === "string" ? result : result?.token;
    if (!token) throw new Error("Google OAuth did not return an access token.");
    return token;
}

async function parseFinal(response) {
    const data = await readJson(response);
    if (!data.id) throw new Error("YouTube completed the upload without returning a video ID.");
    return data.id;
}

async function uploadVideo({ auth, file, mimeType, requestBody, fetchImpl = globalThis.fetch }) {
    if (typeof fetchImpl !== "function") throw new Error("This Node runtime does not support fetch.");
    const stat = await fs.promises.stat(file);
    if (!stat.isFile() || stat.size <= 0) throw new Error("The scheduled video file is empty or unavailable.");
    const total = stat.size;
    const endpoint = new URL(BASE_URL);
    endpoint.searchParams.set("uploadType", "resumable");
    endpoint.searchParams.set("part", "snippet,status");

    const startResponse = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${await accessToken(auth)}`,
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Type": mimeType,
            "X-Upload-Content-Length": String(total)
        },
        body: JSON.stringify(requestBody)
    });
    if (startResponse.status !== 200 && startResponse.status !== 201) throw await makeApiError(startResponse);
    const location = startResponse.headers.get("location");
    if (!location) throw new Error("YouTube did not return a resumable upload session URL.");
    const uploadUrl = new URL(location);
    if (uploadUrl.protocol !== "https:" || uploadUrl.hostname !== "www.googleapis.com") throw new Error("YouTube returned an unexpected upload-session host.");

    const queryProgress = async () => {
        const response = await fetchImpl(uploadUrl, {
            method: "PUT",
            headers: {
                Authorization: `Bearer ${await accessToken(auth)}`,
                "Content-Length": "0",
                "Content-Range": `bytes */${total}`
            },
            body: ""
        });
        if (response.status === 200 || response.status === 201) return { complete: true, videoId: await parseFinal(response) };
        if (response.status === 308) return { complete: false, offset: receivedBytes(response.headers.get("range")) };
        throw await makeApiError(response);
    };

    const handle = await fs.promises.open(file, "r");
    let offset = 0;
    try {
        while (offset < total) {
            const size = Math.min(CHUNK_SIZE, total - offset);
            const buffer = Buffer.allocUnsafe(size);
            const { bytesRead } = await handle.read(buffer, 0, size, offset);
            if (bytesRead !== size) throw new Error("The scheduled video changed during upload.");
            const chunk = buffer.subarray(0, bytesRead);
            let attempts = 0;

            while (true) {
                let response;
                const token = await accessToken(auth);
                try {
                    response = await fetchImpl(uploadUrl, {
                        method: "PUT",
                        headers: {
                            Authorization: `Bearer ${token}`,
                            "Content-Type": mimeType,
                            "Content-Length": String(chunk.length),
                            "Content-Range": `bytes ${offset}-${offset + chunk.length - 1}/${total}`
                        },
                        body: chunk
                    });
                } catch (error) {
                    attempts += 1;
                    if (attempts > MAX_RETRIES) throw error;
                    await wait(retryDelay(attempts));
                    try {
                        const progress = await queryProgress();
                        if (progress.complete) return progress.videoId;
                        if (progress.offset > offset) {
                            offset = progress.offset;
                            break;
                        }
                    } catch (progressError) {
                        if (progressError.code && !retryable(Number(progressError.code))) throw progressError;
                    }
                    continue;
                }

                if (response.status === 200 || response.status === 201) return await parseFinal(response);
                if (response.status === 308) {
                    const nextOffset = receivedBytes(response.headers.get("range"));
                    if (nextOffset > offset) {
                        offset = nextOffset;
                        break;
                    }
                    attempts += 1;
                    if (attempts > MAX_RETRIES) throw new Error("YouTube did not acknowledge the uploaded video chunk.");
                    await wait(retryDelay(attempts));
                    continue;
                }
                if (!retryable(response.status)) throw await makeApiError(response);

                attempts += 1;
                if (attempts > MAX_RETRIES) throw await makeApiError(response);
                await wait(retryDelay(attempts));
                try {
                    const progress = await queryProgress();
                    if (progress.complete) return progress.videoId;
                    if (progress.offset > offset) {
                        offset = progress.offset;
                        break;
                    }
                } catch (progressError) {
                    if (progressError.code && !retryable(Number(progressError.code))) throw progressError;
                }
            }
        }
    } finally {
        await handle.close();
    }

    // A rare final-chunk 308 can mean all bytes arrived but processing is still
    // underway. Ask the session for its final response rather than re-uploading.
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        try {
            const progress = await queryProgress();
            if (progress.complete) return progress.videoId;
            if (progress.offset < total) throw new Error("YouTube has not received the complete video yet.");
        } catch (error) {
            if (error.code && !retryable(Number(error.code))) throw error;
            if (attempt === MAX_RETRIES) throw error;
        }
        await wait(retryDelay(attempt));
    }
    throw new Error("YouTube did not finalize the resumable upload.");
}

module.exports = { uploadVideo, CHUNK_SIZE, receivedBytes };
