"use strict";

const config = require("../config/config");
const { isOwner } = require("../utils/auth");
const youtube = require("../utils/youtubeUpload");

module.exports = {
    name: "ytsetup",
    aliases: ["youtube-setup", "ytconnect"],
    category: "owner",
    description: "Connect an authorized YouTube channel and schedule owned videos",
    usage: ".ytsetup",
    ownerOnly: true,

    async execute(sock, from, _args, msg, extra = {}) {
        const sender = extra.sender || msg?.key?.participant || msg?.key?.remoteJid;
        const reply = text => sock.sendMessage(from, { text }, { quoted: msg });

        if (!isOwner(sender, extra)) return reply("❌ Owner only.");
        if (extra.isGroup || String(from || "").endsWith("@g.us")) {
            return reply("🔒 For security, run .ytsetup in a private chat with the bot. The setup link is temporary and should not be shared in a group.");
        }

        const missing = youtube.missingConfig();
        if (missing.length) {
            return reply([
                "⚙️ YouTube upload setup is not enabled yet.",
                "Configure these Railway variables first:",
                ...missing.map(name => `• ${name}`),
                "Then deploy the service and run .ytsetup again."
            ].join("\n"));
        }

        const site = String(config.SITE_URL || "").replace(/\/+$/, "");
        if (!site || (process.env.NODE_ENV === "production" && !site.startsWith("https://"))) {
            return reply("❌ Set PAIR_SITE_URL to the public HTTPS Railway domain before connecting YouTube.");
        }

        try {
            const token = youtube.issueSetupLink(extra.sessionOwner || "");
            const link = `${site}/youtube/setup#token=${encodeURIComponent(token)}`;
            return reply([
                "🔗 *Connect YouTube channel*",
                "Open this private, one-time link within 15 minutes:",
                link,
                "After Google authorization, upload your own or explicitly licensed video, choose its details and schedule."
            ].join("\n"));
        } catch (error) {
            console.error("[YT Setup] Link creation failed:", error.message);
            return reply("❌ Could not create a setup link. Check the persistent `/app/data` volume and server logs.");
        }
    }
};
