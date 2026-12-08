"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { ROOT, DATA_DIR } = require("./paths");
const overrides = require("./overrides");

const BLOCKED = /^(node_modules|\.git|data|session|\.env)(\/|$)|(^|\/)\.env$/;
const MAX_BYTES = 12 * 1024 * 1024;
// Core files that cannot be hot-reloaded (they hold live state) -> need Restart
const NEEDS_RESTART = /^(index\.js|panel\/|utils\/(vendorEvents|commandLoader|settingsStore|messageStore)\.js|config\/|package\.json)/;

function resolve(rel) {
    rel = String(rel || "").replace(/\\/g, "/").replace(/^\/+/, "");
    if (!rel || rel.includes("\0") || BLOCKED.test(rel)) throw new Error("Path not allowed");
    const full = path.resolve(ROOT, rel);
    if (full !== ROOT && !full.startsWith(ROOT + path.sep)) throw new Error("Path not allowed");
    return { rel, full };
}

function tree(dir = ROOT, depth = 0, out = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const full = path.join(dir, e.name);
        const rel = path.relative(ROOT, full).replace(/\\/g, "/");
        if (BLOCKED.test(rel) || e.name.startsWith(".git")) continue;
        if (e.isDirectory()) { out.push({ path: rel, dir: true }); if (depth < 6) tree(full, depth + 1, out); }
        else out.push({ path: rel, dir: false, size: fs.statSync(full).size });
    }
    return out;
}

function checkSyntax(rel, text) {
    if (!/\.(js|cjs)$/.test(rel)) {
        if (/\.json$/.test(rel)) { try { JSON.parse(text); } catch (e) { return "JSON error: " + e.message; } }
        return null;
    }
    try { new vm.Script(`(function(exports,require,module,__filename,__dirname){${text}\n})`, { filename: rel }); return null; }
    catch (e) { return `${e.name}: ${e.message}`; }
}

function backup(rel, full) {
    try {
        if (!fs.existsSync(full)) return;
        const dest = path.join(DATA_DIR, "backups", `${Date.now()}__${rel.replace(/\//g, "__")}`);
        fs.copyFileSync(full, dest);
    } catch { /* ignore */ }
}

function read(rel) {
    const { full } = resolve(rel);
    const st = fs.statSync(full);
    if (st.isDirectory()) throw new Error("That is a folder");
    if (st.size > 2 * 1024 * 1024) throw new Error("File too large to edit here");
    return fs.readFileSync(full, "utf8");
}

function write(rel, buffer, { force = false } = {}) {
    const { rel: r, full } = resolve(rel);
    if (buffer.length > MAX_BYTES) throw new Error("File too large");
    const err = checkSyntax(r, buffer.toString("utf8"));
    if (err && !force) { const e = new Error(err); e.syntax = true; throw e; }
    backup(r, full);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, buffer);
    overrides.remember(r, buffer);
    return { path: r, needsRestart: NEEDS_RESTART.test(r), syntaxWarning: err };
}

function remove(rel) {
    const { rel: r, full } = resolve(rel);
    backup(r, full);
    fs.rmSync(full, { recursive: true, force: true });
    overrides.forget(r);
}

// Clear require cache for project files so edits go live without disconnecting sessions.
const KEEP = /(^|\/)(node_modules|panel|config)(\/|$)|^index\.js$|utils\/(vendorEvents|commandLoader|settingsStore|groupSettingsStore|messageStore|viewOnceCache|groupstats|botMode|presenceSettings|tempManager)\.js$|^database(\.js|\/)/;
function clearCache() {
    let n = 0;
    for (const key of Object.keys(require.cache)) {
        if (!key.startsWith(ROOT + path.sep)) continue;
        const rel = path.relative(ROOT, key).replace(/\\/g, "/");
        if (KEEP.test(rel)) continue;
        delete require.cache[key]; n++;
    }
    return n;
}

module.exports = { tree, read, write, remove, clearCache, checkSyntax, resolve };
