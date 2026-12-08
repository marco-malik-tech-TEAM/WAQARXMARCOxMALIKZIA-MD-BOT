"use strict";

/** Instagram public-post/reel downloader. */
const { igdl } = require("ruhend-scraper");
const config = require("../../config");

// Protect against duplicate WhatsApp upserts without blocking a retry after failure.
const processedMessages = new Set();

function textOf(value) {
  if (typeof value === "string") return value;
  return value?.conversation ||
    value?.extendedTextMessage?.text ||
    value?.imageMessage?.caption ||
    value?.videoMessage?.caption ||
    value?.documentMessage?.caption || "";
}

function extractInstagramUrl(...sources) {
  const pattern = /https?:\/\/(?:www\.)?(?:instagram\.com|instagr\.am)\/[^\s<>"']+/i;
  for (const source of sources) {
    const match = String(source || "").match(pattern);
    if (!match) continue;
    const cleaned = match[0].replace(/[),.!?]+$/, "");
    try {
      const parsed = new URL(cleaned);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
      if (!["instagram.com", "instagr.am"].includes(host)) continue;
      if (!/(?:^|\/)(?:p|reel|reels|tv|stories|share)(?:\/|$)/i.test(parsed.pathname)) continue;
      return parsed.toString();
    } catch { /* try the next possible source */ }
  }
  return null;
}

function extractUniqueMedia(value) {
  const entries = Array.isArray(value) ? value : value ? [value] : [];
  const result = [];
  const seen = new Set();
  for (const entry of entries) {
    const url = typeof entry === "string"
      ? entry
      : entry?.url || entry?.download_url || entry?.src || entry?.video_url;
    if (typeof url !== "string" || !/^https:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    result.push({ url, type: String(entry?.type || entry?.media_type || "").toLowerCase() });
  }
  return result;
}

module.exports = {
  name: "instagram",
  aliases: ["ig", "insta", "igdl", "reels"],
  category: "media",
  description: "Download public Instagram posts, videos, and reels",
  usage: "<Instagram URL>",
  async execute(sock, msg, args, extra) {
    const messageId = msg?.key?.id;
    if (messageId && processedMessages.has(messageId)) return;
    if (messageId) processedMessages.add(messageId);

    try {
      const quoted = extra.quoted || msg?.message?.extendedTextMessage?.contextInfo?.quotedMessage;
      const url = extractInstagramUrl(
        (args || []).join(" "),
        textOf(quoted),
        textOf(msg?.message)
      );
      if (!url) {
        return extra.reply("Send a public Instagram post or reel URL. Example: .instagram https://www.instagram.com/reel/...");
      }

      await extra.react("📥");
      const response = await igdl(url);
      const data = response?.data ?? response?.result ?? response?.media ?? response;
      const media = extractUniqueMedia(data).slice(0, 10);
      if (!media.length) {
        if (messageId) processedMessages.delete(messageId);
        await extra.react("❌");
        return extra.reply("No downloadable media was returned. The post may be private, restricted, or the link may have expired; try a public post or reel URL.");
      }

      let sent = 0;
      for (const item of media) {
        const video = item.type.includes("video") || /\.(?:mp4|mov|webm)(?:[?#]|$)/i.test(item.url) || /\/(?:reel|reels|tv)\//i.test(url);
        const payload = video
          ? { video: { url: item.url }, mimetype: "video/mp4", caption: `*DOWNLOADED BY ${String(config.botName || "3X LEGENDS").toUpperCase()}*` }
          : { image: { url: item.url }, caption: `*DOWNLOADED BY ${String(config.botName || "3X LEGENDS").toUpperCase()}*` };
        await sock.sendMessage(extra.from, payload, { quoted: msg });
        sent++;
      }
      await extra.react("✅");
      return sent;
    } catch (error) {
      console.error("Instagram downloader failed:", error?.message || error);
      if (messageId) processedMessages.delete(messageId);
      await extra.react("❌");
      return extra.reply("Instagram could not return or send this media. Check that the post is public and try again later.");
    } finally {
      if (messageId) setTimeout(() => processedMessages.delete(messageId), 5 * 60 * 1000).unref?.();
    }
  }
};
