"use strict";
// Files edited/uploaded from the Admin panel are mirrored into DATA_DIR/overrides.
// On every boot they are copied back over the project, so a redeploy never loses
// your edits (as long as DATA_DIR is on a persistent volume).
const fs = require("fs");
const path = require("path");
const { ROOT, DATA_DIR } = require("./paths");

const OVER = path.join(DATA_DIR, "overrides");
const TOMB = path.join(DATA_DIR, "overrides.deleted.json");

function readTombs() { try { return JSON.parse(fs.readFileSync(TOMB, "utf8")); } catch { return []; } }
function writeTombs(list) { try { fs.writeFileSync(TOMB, JSON.stringify([...new Set(list)], null, 2)); } catch { /* ignore */ } }

function walk(dir, base = dir, out = []) {
    if (!fs.existsSync(dir)) return out;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p, base, out);
        else out.push(path.relative(base, p));
    }
    return out;
}

function apply() {
    let n = 0;
    try {
        for (const rel of walk(OVER)) {
            const dest = path.join(ROOT, rel);
            if (!dest.startsWith(ROOT)) continue;
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.copyFileSync(path.join(OVER, rel), dest);
            n++;
        }
        for (const rel of readTombs()) {
            const dest = path.join(ROOT, rel);
            if (dest.startsWith(ROOT) && fs.existsSync(dest)) { fs.rmSync(dest, { force: true }); n++; }
        }
        if (n) console.log(`[3X] Applied ${n} admin-panel file override(s)`);
    } catch (e) {
        console.error("[3X] Override apply failed:", e.message);
    }
}

function remember(rel, buf) {
    const dest = path.join(OVER, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
    writeTombs(readTombs().filter(x => x !== rel));
}

function forget(rel) {
    try { fs.rmSync(path.join(OVER, rel), { force: true }); } catch { /* ignore */ }
    writeTombs([...readTombs(), rel]);
}

module.exports = { apply, remember, forget };
