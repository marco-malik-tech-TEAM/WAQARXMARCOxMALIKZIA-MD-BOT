'use strict';

const axios = require('axios');
const yts = require('yt-search');
const fs = require('fs');
const path = require('path');
const os = require('os');
const config = require('../../config');

const MAX_BYTES = 48 * 1024 * 1024;
const TIMEOUT = 30000;

function cleanTitle(value) {
  return String(value || 'audio').replace(/[<>:"/\\|?*\x00-\x1F]/g, '').trim().slice(0, 80) || 'audio';
}

async function findVideo(query) {
  const result = await yts(query);
  const video = result?.videos?.find(item => item?.url && item?.title);
  if (!video) throw new Error('No song was found on YouTube.');
  return video;
}

async function bufferFromStream(response) {
  const chunks = [];
  let total = 0;
  for await (const chunk of response.data) {
    total += chunk.length;
    if (total > MAX_BYTES) throw new Error('The audio file is larger than 48 MB.');
    chunks.push(chunk);
  }
  if (total < 5000) throw new Error('The downloaded audio is empty.');
  return Buffer.concat(chunks, total);
}

async function getAudioUrl(videoUrl) {
  const endpoints = [
    `https://yt-dl.officialhectormanuel.workers.dev/?url=${encodeURIComponent(videoUrl)}`,
    `https://apiskeith2-production-ec66.up.railway.app/download/audio?url=${encodeURIComponent(videoUrl)}`,
    `https://api.cod3uchiha.com/downloaders/ytmp3?url=${encodeURIComponent(videoUrl)}&format=mp3`
  ];
  let lastError;
  for (const endpoint of endpoints) {
    try {
      const response = await axios.get(endpoint, {
        timeout: TIMEOUT,
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }
      });
      const data = response.data || {};
      const url = data.audio || data.downloadUrl || data.result?.download || data.data?.downloadUrl || data.result?.url;
      if (typeof url === 'string' && /^https?:\/\//i.test(url)) return url;
      throw new Error('No audio URL returned by source.');
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('All audio sources are unavailable.');
}

async function downloadAudio(videoUrl) {
  const audioUrl = await getAudioUrl(videoUrl);
  const response = await axios.get(audioUrl, {
    responseType: 'stream', timeout: 120000,
    maxContentLength: MAX_BYTES, maxBodyLength: MAX_BYTES,
    headers: { 'User-Agent': 'Mozilla/5.0' }
  });
  return bufferFromStream(response);
}

module.exports = {
  name: 'play3',
  aliases: ['song3', 'yt3', 'mp3doc'],
  category: 'media',
  description: 'Download a YouTube audio and send it as an MP3 document',
  usage: '.play3 <song name>',
  ownerOnly: false,
  async execute(sock, msg, args, extra = {}) {
    const chatId = extra.from || msg?.key?.remoteJid;
    const query = (args || []).join(' ').trim();
    const prefix = extra.prefix || config.prefix || '.';
    if (!chatId) return;
    if (!query) return extra.reply?.(`Usage: ${prefix}play3 <song name>`);

    let filePath;
    try {
      await sock.sendMessage(chatId, { react: { text: '⏳', key: msg.key } });
      const video = await findVideo(query);
      const audio = await downloadAudio(video.url);
      filePath = path.join(os.tmpdir(), `play3-${Date.now()}.mp3`);
      fs.writeFileSync(filePath, audio);
      await sock.sendMessage(chatId, {
        document: audio,
        mimetype: 'audio/mpeg',
        fileName: `${cleanTitle(video.title)}.mp3`
      }, { quoted: msg });
      await sock.sendMessage(chatId, { react: { text: '✅', key: msg.key } });
    } catch (error) {
      console.error('[PLAY3] All download methods failed:', error?.message || error);
      try { await sock.sendMessage(chatId, { react: { text: '❌', key: msg.key } }); } catch (_) {}
      await extra.reply?.('❌ یہ song اس وقت download نہیں ہو سکا۔ براہِ کرم کچھ دیر بعد دوبارہ کوشش کریں یا دوسرا نام try کریں۔');
    } finally {
      if (filePath) { try { fs.rmSync(filePath, { force: true }); } catch (_) {} }
    }
  }
};
