"use strict";

const fs = require("fs");
const path = require("path");

const config = require("../config/config");
const settingsStore = require("../utils/settingsStore");
const { isOwner } = require("../utils/auth");
const { sendMenuWithButtons, attachMenuButtons, verifiedQuote } = require("../utils/menuButtons");
const { categoryPage, commandPage, sendPicker } = require("../utils/menuPicker");

const {
    formatUptime,
    getRAMUsage,
    getSpeed,
    readImage
} = require("../utils/helpers");

const FOOTER = "> Powered by ⚜️3X LEGENDS⚜️";

// Invisible padding that makes WhatsApp fold the command list under "Read more".
// If the fold appears too early or too late on your phone, set MENU_PAD on Render
// to a bigger or smaller number (default 1400).
const READ_MORE = "\u200B".repeat(Number(process.env.MENU_PAD) || 1400);

const DEFAULT_STYLE = "1";
const VALID_STYLES = ["1", "2", "3", "4"];

// Plain letters on purpose: fancy symbols make that line taller and leave gaps.
// Change the name here, or set OWNER_DISPLAY_NAME in your Heroku config vars.
const DISPLAY_OWNER = process.env.OWNER_DISPLAY_NAME || "Marco Malik";

const HIDDEN = new Set([
    "hneko",
    "hwaifu",
    "milf",
    "loli",
    "shota"
]);

// SPX (proxy, baileys, bancheck) comes first, then the original categories.
const SECTIONS = [
    ["SPX", "🐙", "🐙SPX🐙"],
    ["MAIN", "🏠", "MAIN"],
    ["DOWNLOADER", "📥", "DOWNLOADER"],
    ["AI", "🤖", "AI"],
    ["GROUP", "👥", "GROUP"],
    ["PROTECTION", "🛡️", "PROTECTION"],
    ["OWNER", "👑", "OWNER"],
    ["TOOLS", "🛠️", "TOOLS"],
    ["CONVERT", "🔄", "CONVERTER"],
    ["TEXTMAKER", "🎨", "LOGO & TEXT"],
    ["ANIME", "🌸", "ANIME"],
    ["REACTIONS", "💞", "REACTIONS"],
    ["FUN", "🎭", "FUN"],
    ["MOVIES", "🎬", "MOVIES"],
    ["SPORTS", "⚽", "SPORTS"],
    ["RELIGION", "📖", "RELIGION"],
    ["OTHER", "📦", "OTHER"]
];

const SECTION_ICON = Object.fromEntries(
    SECTIONS.map(section => [section[0], section[1]])
);

const SECTION_TITLE = Object.fromEntries(
    SECTIONS.map(section => [section[0], section[2]])
);

const ROOT_FILE_SECTION = {
    admin: "OWNER",
    ai: "AI",
    anime: "REACTIONS",
    baileys: "SPX",
    bancheck: "SPX",
    converter: "CONVERT",
    core: "MAIN",
    fun: "FUN",
    general: "TOOLS",
    group: "GROUP",
    media: "DOWNLOADER",
    menu: "MAIN",
    mode: "OWNER",
    repo: "MAIN",
    tools: "TOOLS",
    ytsetup: "OWNER",
    vv: "OWNER"
};

const EXTRA_DIR_SECTION = {
    admin: "GROUP",
    ai: "AI",
    anime: "ANIME",
    convert: "CONVERT",
    ephoto360: "TEXTMAKER",
    fun: "FUN",
    general: "TOOLS",
    media: "DOWNLOADER",
    movies: "MOVIES",
    owner: "OWNER",
    reaction: "REACTIONS",
    religeon: "RELIGION",
    religion: "RELIGION",
    sports: "SPORTS",
    textmaker: "TEXTMAKER",
    tools: "TOOLS",
    utility: "TOOLS"
};

const NAME_SECTION = {
    // SPX category
    proxy: "SPX",

    baileys: "SPX",
    baileysinfo: "SPX",
    libraryinfo: "SPX",

    bancheck: "SPX",
    checkban: "SPX",
    whatsappban: "SPX",

    // Main
    owner: "MAIN",
    alive: "MAIN",
    ping: "MAIN",
    uptime: "MAIN",
    time: "MAIN",
    botinfo: "MAIN",
    botstatus: "MAIN",
    list: "MAIN",
    pair: "MAIN",

    // Group
    groupstats: "GROUP",
    myactivity: "GROUP",
    groupinfo: "GROUP",

    // Owner
    getsettings: "OWNER",
    delpp: "OWNER",
    setprofile: "OWNER",
    antibug: "OWNER",

    // Downloader
    lyrics: "DOWNLOADER",
    mediafire: "DOWNLOADER",
    gitclone: "DOWNLOADER",

    // AI
    chatbot: "AI",
    llama: "AI",

    // Anime
    waifu: "ANIME",
    neko: "ANIME",
    shinobu: "ANIME",
    megumin: "ANIME",
    awoo: "ANIME",

    // Group administration
    promote: "GROUP",
    demote: "GROUP",
    kick: "GROUP",

    // Tools
    getpp: "TOOLS"
};

const PROTECTION_NAMES = new Set([
    "antilink",
    "antispam",
    "antitag",
    "antiviewonce",
    "antisticker",
    "antigif",
    "antiimage",
    "antiaudio",
    "anticontact",
    "antibadword"
]);

let sourceMap = null;

function walk(dir) {
    if (!fs.existsSync(dir)) return [];

    let files = [];

    for (const item of fs.readdirSync(dir, {
        withFileTypes: true
    }).sort((a, b) => a.name.localeCompare(b.name))) {
        const full = path.join(dir, item.name);

        if (item.isDirectory()) {
            files = files.concat(walk(full));
        } else if (
            item.isFile() &&
            item.name.endsWith(".js") &&
            !item.name.startsWith("_")
        ) {
            files.push(full);
        }
    }

    return files;
}

function readModule(file) {
    try {
        const exported = require(file);
        return Array.isArray(exported) ? exported : [exported];
    } catch {
        return [];
    }
}

function buildSourceMap() {
    const map = new Map();
    const extraDir = path.join(__dirname, "..", "extra-commands");

    for (const file of walk(__dirname)) {
        const base = path.basename(file, ".js");

        for (const command of readModule(file)) {
            const name = String(command?.name || "").toLowerCase();

            if (name && !map.has(name)) {
                map.set(name, {
                    type: "root",
                    place: base
                });
            }
        }
    }

    for (const file of walk(extraDir)) {
        const folder = path.relative(extraDir, file).split(path.sep)[0];

        for (const command of readModule(file)) {
            const name = String(command?.name || "").toLowerCase();

            if (name && !map.has(name)) {
                map.set(name, {
                    type: "extra",
                    place: folder
                });
            }
        }
    }

    return map;
}

function sectionOf(command) {
    const name = String(command.name || "").toLowerCase();

    if (
        PROTECTION_NAMES.has(name) ||
        (name.startsWith("anti") && !NAME_SECTION[name])
    ) {
        return "PROTECTION";
    }

    if (NAME_SECTION[name]) return NAME_SECTION[name];

    if (!sourceMap) sourceMap = buildSourceMap();

    const source = sourceMap.get(name);

    if (source) {
        const table = source.type === "root"
            ? ROOT_FILE_SECTION
            : EXTRA_DIR_SECTION;

        if (table[source.place]) {
            return table[source.place];
        }
    }

    return "OTHER";
}

function groupCommands(registry) {
    const groups = new Map();
    const seen = new Set();

    const commands = registry?.values
        ? [...new Set(registry.values())]
        : [];

    for (const command of commands) {
        const name = String(command?.name || "").toLowerCase();

        if (
            !name ||
            command.hidden ||
            HIDDEN.has(name) ||
            seen.has(name)
        ) {
            continue;
        }

        seen.add(name);

        const section = sectionOf(command);

        if (!groups.has(section)) {
            groups.set(section, []);
        }

        groups.get(section).push(name);
    }

    for (const names of groups.values()) {
        names.sort();
    }

    return {
        groups,
        order: SECTIONS
            .map(section => section[0])
            .filter(key => groups.has(key))
    };
}

function sectionBlock(section, names) {
    const title = SECTION_TITLE[section] || section;

    return [
        `┌──❒◈ ${title} ◈`,
        ...names.map(name => `│◈${name}`),
        "└❒"
    ].join("\n");
}

function platformName() {
    if (process.env.DYNO) return "☁️ Heroku";
    if (process.env.RENDER) return "⚡ Render";
    if (process.env.RAILWAY_ENVIRONMENT) return "🚆 Railway";
    if (process.env.KOYEB_APP_NAME) return "🌐 Koyeb";

    return process.platform === "linux"
        ? "🐧 Linux"
        : process.platform;
}

async function speedMs(msg) {
    const timestamp = msg?.messageTimestamp;

    const seconds =
        timestamp &&
        typeof timestamp === "object" &&
        typeof timestamp.toNumber === "function"
            ? timestamp.toNumber()
            : Number(timestamp);

    const elapsed = Date.now() - seconds * 1000;

    if (
        Number.isFinite(elapsed) &&
        elapsed >= 0 &&
        elapsed < 60000
    ) {
        return Math.round(elapsed);
    }

    return parseInt(await getSpeed(), 10) || 0;
}

function getSessionKey(extra, suffix) {
    const session = String(extra?.sessionOwner || "")
        .replace(/\D/g, "");

    return `${session}_${suffix}`;
}

function getStyle(extra) {
    const saved = String(
        settingsStore.get(
            getSessionKey(extra, "menuStyle"),
            DEFAULT_STYLE
        )
    );

    return VALID_STYLES.includes(saved)
        ? saved
        : DEFAULT_STYLE;
}

function findSection(value, order) {
    const wanted = value.toUpperCase();

    return (
        order.find(key => key === wanted) ||
        order.find(key =>
            (SECTION_TITLE[key] || "")
                .toUpperCase()
                .replace(/[^A-Z]/g, "") ===
            wanted.replace(/[^A-Z]/g, "")
        ) ||
        order.find(key => key.startsWith(wanted)) ||
        null
    );
}

function cleanBotName(phone) {
    phone = phone || CURRENT_PHONE;
    const custom = phone ? settingsStore.get(`${phone}_botName`, "") : "";
    return String(custom || config.BOT_NAME || "3X LEGENDS")
        .replace(/[🔱⚜️]/gu, "")
        .replace(/_/g, " ")
        .replace(/\s+/g, " ")
        .trim() || "3X LEGENDS";
}

const SMALL_CAPS = {
    a: "ᴀ", b: "ʙ", c: "ᴄ", d: "ᴅ", e: "ᴇ", f: "ꜰ", g: "ɢ", h: "ʜ", i: "ɪ",
    j: "ᴊ", k: "ᴋ", l: "ʟ", m: "ᴍ", n: "ɴ", o: "ᴏ", p: "ᴘ", q: "ǫ", r: "ʀ",
    s: "ꜱ", t: "ᴛ", u: "ᴜ", v: "ᴠ", w: "ᴡ", x: "x", y: "ʏ", z: "ᴢ"
};

const sc = word => String(word).toLowerCase().replace(/[a-z]/g, c => SMALL_CAPS[c]);

function modeLabel(mode) {
    return {
        public: "🌐 Public",
        private: "🔒 Private",
        group: "👥 Group Only",
        pm: "🔒 Private"
    }[String(mode || "").toLowerCase()] || "🌐 Public";
}

function styleHelp(prefix, current) {
    return [
        "╭━━〔 🎨 *MENU STYLE* 〕━━⬣",
        `┃ Current style: *${current}*`,
        "┃",
        "┃ *1* — Image + Read more + PAIRING SITE / PING buttons",
        "┃ *2* — Image + tappable category and command lists",
        "┃ *3* — Text only + Read more (no image)",
        "┃ *4* — Plain boxed list, everything visible",
        "┃",
        `┃ Use *${prefix}menustyle 1* … *${prefix}menustyle 4*`,
        "╰━━━━━━━━━━━━━━━━━━⬣"
    ].join("\n");
}

function makeHeader({ prefix, mode, speed, ram, total }) {
    const filled = Math.min(
        10,
        Math.max(0, Math.round((Number(ram.percent) || 0) / 10))
    );

    const bar = "█".repeat(filled) + "░".repeat(10 - filled);

    const row = (label, value) => `│ *${sc(label)}:* ${value}`;

    return [
        `┌──❒◈ ${cleanBotName()} ◈`,
        row("prefix", `[ ${prefix} ]`),
        row("owner", (CURRENT_PHONE && settingsStore.get(`${CURRENT_PHONE}_ownerName`, "")) || DISPLAY_OWNER),
        ...((CURRENT_PHONE && settingsStore.get(`${CURRENT_PHONE}_age`, "")) ? [row("age", settingsStore.get(`${CURRENT_PHONE}_age`, ""))] : []),
        row("mode", modeLabel(mode)),
        row("platform", platformName()),
        row("speed", `${speed} ms`),
        row("uptime", formatUptime()),
        row("version", `v${config.VERSION || "2.1.0"}`),
        row("usage", `${ram.used} MB of ${ram.total} MB`),
        row("ram", `[${bar}] ${ram.percent || 0}%`),
        row("commands", total),
        "└❒"
    ].join("\n");
}

// Uses the picture set with .setmenuimage if there is one, else assets/menu.jpg.
let CURRENT_PHONE = "";
function getMenuImage(phone) {
    try {
        if (phone) {
            const up = require("path").join(require("../panel/paths").DATA_DIR, "userimg", `${phone}.jpg`);
            if (require("fs").existsSync(up)) return require("fs").readFileSync(up);
        }
    } catch { /* default image */ }
    try {
        const db = require("../database");

        if (db.getBotSetting("menuImageCustom")) {
            const data = db.getBotSetting("menuImageData");

            if (data) return Buffer.from(String(data), "base64");
        }
    } catch {
        // fall back to the default picture
    }

    return readImage(config.MENU_IMAGE);
}

const menuCommand = {
    name: "menu",

    aliases: [
        "help",
        "cmds",
        "commands",
        "allmenu"
    ],

    async execute(sock, from, args, msg, extra = {}) {
        const prefix = extra.prefix || config.PREFIX || ".";
        const { groups, order } = groupCommands(extra.commands);

        // Makes the PING button on the menu work.
        attachMenuButtons(sock);

        const total = [...groups.values()].reduce(
            (count, names) => count + names.length,
            0
        );

        const first = String(args[0] || "")
            .trim()
            .toLowerCase();

        // .menu list
        if (first === "list") {
            if (getStyle(extra) === "2") {
                return sendPicker(sock, from, categoryPage({
                    order,
                    groups,
                    prefix,
                    icons: SECTION_ICON
                }), msg);
            }

            const lines = order.map(section =>
                `┃ ${SECTION_ICON[section]} ${prefix}menu ${section.toLowerCase()} ➜ ${groups.get(section).length}`
            );

            return sock.sendMessage(from, {
                text: [
                    "╭━━〔 📚 *MENU SECTIONS* 〕━━⬣",
                    ...lines,
                    "╰━━━━━━━━━━━━━━⬣",
                    "",
                    FOOTER
                ].join("\n")
            }, { quoted: msg });
        }

        // .menu <section>
        if (first) {
            const section = findSection(first, order);

            if (!section) {
                return sock.sendMessage(from, {
                    text: [
                        `❌ No section called *${first}*.`,
                        `Type *${prefix}menu list* to see available sections.`,
                        "",
                        FOOTER
                    ].join("\n")
                }, { quoted: msg });
            }

            if (getStyle(extra) === "2") {
                const items = (groups.get(section) || [])
                    .map(name => extra.commands?.get(name))
                    .filter(Boolean);
                return sendPicker(sock, from, commandPage({
                    section,
                    commands: items,
                    prefix
                }), msg);
            }

            return sock.sendMessage(from, {
                text: [
                    sectionBlock(section, groups.get(section)),
                    "",
                    FOOTER
                ].join("\n")
            }, { quoted: msg });
        }

        // Full menu.
        const sessionOwner = String(extra.sessionOwner || "")
            .replace(/\D/g, "");

        const mode = String(
            settingsStore.get(
                `${sessionOwner}_mode`,
                config.MODE || "PUBLIC"
            )
        ).toLowerCase();

        const header = makeHeader({
            prefix,
            mode,
            speed: await speedMs(msg),
            ram: getRAMUsage(),
            total
        });

        const list = order
            .map(section => sectionBlock(section, groups.get(section)))
            .join("\n\n");

        const style = getStyle(extra);

        // The "WhatsApp Business ✓ / Contact" bubble shown above styles 1-3.
        const phone = String(sock.user?.id || "").split(":")[0].split("@")[0];
        const card = verifiedQuote(cleanBotName(), phone);

        // STYLE 4: plain boxed list, everything visible, no image.
        if (style === "4") {
            return sock.sendMessage(from, {
                text: [header, "", list, "", FOOTER].join("\n")
            }, { quoted: msg });
        }

        // Styles 1-3: stats box first, commands folded under "Read more".
        const body = [header, READ_MORE, list].join("\n");
        const caption = `${body}\n\n${FOOTER}`;

        // STYLE 3: same, without the image.
        if (style === "3") {
            return sock.sendMessage(from, { text: caption }, { quoted: card });
        }

        CURRENT_PHONE = String(extra.sessionOwner || "").replace(/\D/g, "");
        const image = getMenuImage(CURRENT_PHONE);

        if (!image) {
            const sent = await sock.sendMessage(from, { text: caption }, { quoted: card });
            if (style === "2") {
                await sendPicker(sock, from, categoryPage({
                    order,
                    groups,
                    prefix,
                    icons: SECTION_ICON
                }), msg).catch(error => {
                    console.error("[3X] Interactive menu list failed:", error.message);
                });
            }
            return sent;
        }

        // STYLE 1: image + Read more + PAIRING SITE and PING buttons.
        if (style === "1") {
            try {
                await sendMenuWithButtons(sock, from, card, {
                    image,
                    body,
                    footer: "Powered by ⚜️3X LEGENDS⚜️",
                    pairUrl: config.SITE_URL
                });

                return;
            } catch (error) {
                console.error(
                    "[3X] Menu buttons failed, sending style 2 instead:",
                    error.message
                );
            }
        }

        // STYLE 2 (and the fallback for style 1): image plus paginated,
        // tappable category/command lists. List selection is normalized by
        // the main message handler and dispatched like a typed command.
        try {
            const sent = await sock.sendMessage(from, {
                image,
                caption
            }, { quoted: card });

            if (style === "2") {
                try {
                    await sendPicker(sock, from, categoryPage({
                        order,
                        groups,
                        prefix,
                        icons: SECTION_ICON
                    }), msg);
                } catch (pickerError) {
                    console.error("[3X] Interactive menu list failed:", pickerError.message);
                    await sock.sendMessage(from, {
                        text: `Interactive lists are unavailable in this WhatsApp client. Use ${prefix}menu list, then ${prefix}menu <category>.`
                    }, { quoted: msg }).catch(() => { });
                }
            }

            return sent;
        } catch (error) {
            console.error(
                "[3X] Menu image send failed:",
                error.message
            );

            return sock.sendMessage(from, { text: caption }, { quoted: card });
        }
    }
};

const menuPickCommand = {
    name: "menupick",
    hidden: true,

    async execute(sock, from, args, msg, extra = {}) {
        const prefix = extra.prefix || config.PREFIX || ".";
        const { groups, order } = groupCommands(extra.commands);
        const requested = String(args[0] || "").trim();
        const page = args[1];

        if (requested.toLowerCase() === "_categories") {
            return sendPicker(sock, from, categoryPage({
                order,
                groups,
                page,
                prefix,
                icons: SECTION_ICON
            }), msg);
        }

        const section = findSection(requested, order);
        if (!section) {
            return sock.sendMessage(from, {
                text: `❌ Unknown menu category. Send ${prefix}menu to reopen the menu.`
            }, { quoted: msg });
        }

        const items = (groups.get(section) || [])
            .map(name => extra.commands?.get(name))
            .filter(Boolean);

        return sendPicker(sock, from, commandPage({
            section,
            commands: items,
            page,
            prefix
        }), msg);
    }
};

const menuStyleCommand = {
    name: "menustyle",
    aliases: ["setmenu", "menuset"],

    async execute(sock, from, args, msg, extra = {}) {
        const prefix = extra.prefix || config.PREFIX || ".";
        const requested = String(args[0] || "").trim();

        if (!requested) {
            return sock.sendMessage(from, {
                text: styleHelp(prefix, getStyle(extra))
            }, { quoted: msg });
        }

        if (!VALID_STYLES.includes(requested)) {
            return sock.sendMessage(from, {
                text: "❌ Choose a menu style from 1 to 4."
            }, { quoted: msg });
        }

        const sender =
            extra.sender ||
            msg?.key?.participant ||
            msg?.key?.remoteJid;

        if (!isOwner(sender, extra)) {
            return sock.sendMessage(from, {
                text: "❌ Owner only."
            }, { quoted: msg });
        }

        settingsStore.set(
            getSessionKey(extra, "menuStyle"),
            requested
        );

        return sock.sendMessage(from, {
            text: `✅ Menu style set to *${requested}*. Send *${prefix}menu* to see it.`
        }, { quoted: msg });
    }
};

// Optional personal menu song (uploaded from the user panel) sent right after the menu
const _menuExecute = menuCommand.execute;
menuCommand.execute = async function (sock, from, args, msg, extra = {}) {
    const result = await _menuExecute.call(this, sock, from, args, msg, extra);
    try {
        const phone = String(extra.sessionOwner || "").replace(/\D/g, "");
        if (phone && settingsStore.get(`${phone}_menusong`, true)) {
            const fs = require("fs");
            const song = require("path").join(require("../panel/paths").DATA_DIR, "usersong", `${phone}.mp3`);
            if (fs.existsSync(song)) {
                await sock.sendMessage(from, { audio: fs.readFileSync(song), mimetype: "audio/mpeg", ptt: false }, { quoted: msg });
            }
        }
    } catch (error) {
        console.error("[3X] Menu song failed:", error.message);
    }
    return result;
};

module.exports = [menuCommand, menuStyleCommand, menuPickCommand];
