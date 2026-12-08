"use strict";
const store = require("../panel/store");

module.exports = {
    name: "settingscode",
    aliases: ["logincode", "mysettingscode"],
    category: "owner",
    async execute(sock, from, args, msg, extra = {}) {
        const phone = String(extra.sessionOwner || "").replace(/\D/g, "");
        const who = String(msg?.key?.participant || msg?.key?.remoteJid || "").split("@")[0].split(":")[0];
        if (!phone || !(msg?.key?.fromMe || who === phone)) {
            return sock.sendMessage(from, { text: "❌ Only the connected number can get the settings code." }, { quoted: msg });
        }
        const code = store.issueUserCode(phone);
        const url = process.env.PAIR_SITE_URL || "your bot website";
        await sock.sendMessage(`${phone}@s.whatsapp.net`, {
            text: `🔐 *3X LEGENDS SETTINGS*\n\n🌐 ${url}/settings\n📱 Number: ${phone}\n🔑 New Code: *${code}*\n\n_Old code no longer works._`
        });
    }
};
