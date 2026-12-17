"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { DATA_DIR } = require("../panel/paths");

const ROOT = path.join(DATA_DIR, "youtube");
const LINKS_FILE = path.join(ROOT, "setup-links.json");
const STATES_FILE = path.join(ROOT, "oauth-states.json");
const JOBS_FILE = path.join(ROOT, "jobs.json");
const TOKEN_DIR = path.join(ROOT, "tokens");
const LINK_TTL_MS = 15 * 60 * 1000;
const STATE_TTL_MS = 10 * 60 * 1000;

function readJson(file) {
    try {
        const value = JSON.parse(fs.readFileSync(file, "utf8"));
        return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch {
        return {};
    }
}

function writeJson(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = `${file}.${process.pid}.${crypto.randomBytes(5).toString("hex")}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
    fs.renameSync(temp, file);
    try { fs.chmodSync(file, 0o600); } catch { /* host filesystem may not support chmod */ }
}

function digest(value) {
    return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function encryptionKey() {
    const raw = String(process.env.YOUTUBE_ENCRYPTION_KEY || "").trim();
    if (/^[a-f0-9]{64}$/i.test(raw)) return Buffer.from(raw, "hex");
    const decoded = Buffer.from(raw, "base64");
    return decoded.length === 32 ? decoded : null;
}

function missingConfig() {
    const missing = [];
    if (String(process.env.YOUTUBE_UPLOAD_ENABLED || "").toLowerCase() !== "true") missing.push("YOUTUBE_UPLOAD_ENABLED=true");
    for (const name of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI"]) {
        if (!String(process.env[name] || "").trim()) missing.push(name);
    }
    if (!encryptionKey()) missing.push("YOUTUBE_ENCRYPTION_KEY (32 bytes, base64 or 64 hex characters)");
    return missing;
}

function isConfigured() {
    return missingConfig().length === 0;
}

function validPhone(phone) {
    const id = String(phone || "").replace(/\D/g, "");
    if (!/^\d{8,15}$/.test(id)) throw new Error("Could not identify the connected bot owner number.");
    return id;
}

function issueSetupLink(phone, ttlMs = LINK_TTL_MS) {
    const id = validPhone(phone);
    const now = Date.now();
    const links = Object.fromEntries(Object.entries(readJson(LINKS_FILE)).filter(([, item]) => Number(item.expiresAt) > now));
    const token = crypto.randomBytes(32).toString("base64url");
    links[digest(token)] = { phone: id, expiresAt: now + ttlMs };
    writeJson(LINKS_FILE, links);
    return token;
}

function consumeSetupLink(token) {
    if (!token || String(token).length > 128) return null;
    const links = readJson(LINKS_FILE);
    const key = digest(token);
    const entry = links[key];
    delete links[key];
    writeJson(LINKS_FILE, links);
    if (!entry || Number(entry.expiresAt) <= Date.now()) return null;
    return String(entry.phone || "").replace(/\D/g, "") || null;
}

function saveOAuthState(state, phone) {
    if (!state || String(state).length > 128) throw new Error("Invalid OAuth state.");
    const id = validPhone(phone);
    const now = Date.now();
    const states = Object.fromEntries(Object.entries(readJson(STATES_FILE)).filter(([, item]) => Number(item.expiresAt) > now));
    states[digest(state)] = { phone: id, expiresAt: now + STATE_TTL_MS };
    writeJson(STATES_FILE, states);
}

function consumeOAuthState(state) {
    if (!state || String(state).length > 128) return null;
    const states = readJson(STATES_FILE);
    const key = digest(state);
    const entry = states[key];
    delete states[key];
    writeJson(STATES_FILE, states);
    if (!entry || Number(entry.expiresAt) <= Date.now()) return null;
    return String(entry.phone || "").replace(/\D/g, "") || null;
}

function tokenFile(phone) {
    return path.join(TOKEN_DIR, `${validPhone(phone)}.json`);
}

function getRefreshToken(phone) {
    const file = tokenFile(phone);
    if (!fs.existsSync(file)) return null;
    const key = encryptionKey();
    if (!key) throw new Error("YOUTUBE_ENCRYPTION_KEY is missing or invalid.");
    const record = JSON.parse(fs.readFileSync(file, "utf8"));
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(record.iv, "base64"));
    decipher.setAuthTag(Buffer.from(record.tag, "base64"));
    const clear = Buffer.concat([
        decipher.update(Buffer.from(record.data, "base64")),
        decipher.final()
    ]).toString("utf8");
    return JSON.parse(clear).refreshToken || null;
}

function saveRefreshToken(phone, refreshToken) {
    const key = encryptionKey();
    if (!key) throw new Error("YOUTUBE_ENCRYPTION_KEY is missing or invalid.");
    const token = String(refreshToken || "").trim();
    if (!token) throw new Error("Google did not return an offline refresh token. Reconnect and approve access again.");
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const data = Buffer.concat([cipher.update(JSON.stringify({ refreshToken: token }), "utf8"), cipher.final()]);
    writeJson(tokenFile(phone), {
        version: 1,
        iv: iv.toString("base64"),
        tag: cipher.getAuthTag().toString("base64"),
        data: data.toString("base64"),
        updatedAt: new Date().toISOString()
    });
}

function disconnect(phone) {
    fs.rmSync(tokenFile(phone), { force: true });
}

function listJobs(phone) {
    const id = String(phone || "").replace(/\D/g, "");
    return Object.values(readJson(JOBS_FILE))
        .filter(job => job.phone === id)
        .sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt)));
}

function listAllJobs() {
    return Object.values(readJson(JOBS_FILE))
        .sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt)));
}

function getJob(jobId) {
    return readJson(JOBS_FILE)[String(jobId)] || null;
}

function createJob(job) {
    const jobs = readJson(JOBS_FILE);
    const id = crypto.randomUUID();
    jobs[id] = { ...job, id, createdAt: new Date().toISOString(), status: "scheduled", attempts: 0 };
    writeJson(JOBS_FILE, jobs);
    return jobs[id];
}

function updateJob(jobId, updates) {
    const jobs = readJson(JOBS_FILE);
    if (!jobs[String(jobId)]) return null;
    jobs[String(jobId)] = { ...jobs[String(jobId)], ...updates, updatedAt: new Date().toISOString() };
    writeJson(JOBS_FILE, jobs);
    return jobs[String(jobId)];
}

function cancelJob(jobId, phone) {
    const jobs = readJson(JOBS_FILE);
    const job = jobs[String(jobId)];
    const owner = String(phone || "").replace(/\D/g, "");
    if (!job || job.phone !== owner || job.status !== "scheduled") return null;
    job.status = "cancelled";
    job.updatedAt = new Date().toISOString();
    writeJson(JOBS_FILE, jobs);
    return job;
}

module.exports = {
    LINK_TTL_MS,
    STATE_TTL_MS,
    missingConfig,
    isConfigured,
    issueSetupLink,
    consumeSetupLink,
    saveOAuthState,
    consumeOAuthState,
    getRefreshToken,
    saveRefreshToken,
    disconnect,
    listJobs,
    listAllJobs,
    getJob,
    createJob,
    updateJob,
    cancelJob
};
