'use strict';

const axios = require('axios');
const yts = require('yt-search');
const ytdl = require('@distube/ytdl-core');
const config = require('../../config');

const MAX_AUDIO_BYTES = 48 * 1024 * 1024;
const REQUEST_TIMEOUT = 30000;

function youtubeUrl(value) {
  try {
    const u = new URL(String(value));
    return /(^|\.)youtube\.com$|(^|\.)youtu\.be$/i.test(u.hostname);
  } catch {
    return false;
  }
}

async function findVideo(query) {
  if (youtubeUrl(query)) {
    let title = 'YouTube audio';
    try {
      const info = await ytdl.getInfo(query);
      title = info.videoDetails?.title || title;
    } catch (_) {}
    return { url: query, title };
  }

  const result = await yts(query);
  const video = result?.videos?.find(v => v?.url && v?.title);
  if (!video) throw new Error('No matching song was found on YouTube.');
  return { url: video.url, title: video.title };
}

function safeName(title) {
  return String(title || 'audio')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .trim()
    .slice(0, 70) || 'audio';
}

async function readResponse(response) {
  const chunks = [];
  let total = 0;
  for await (const chunk of response.data) {
    total += chunk.length;
    if (total > MAX_AUDIO_BYTES) throw new Error('Audio is larger than the 48 MB limit.');
    chunks.push(chunk);
  }
  if (total < 5000) throw new Error('The audio response was empty.');
  return Buffer.concat(chunks, total);
}

async function directYouTube(url) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    let done = false;
    const stream = ytdl(url, {
      filter: 'audioonly',
      quality: 'highestaudio',
      highWaterMark: 1 << 20,
      requestOptions: { timeout: REQUEST_TIMEOUT }
    });
    const fail = error => {
      if (done) return;
      done = true;
      try { stream.destroy(); } catch (_) {}
      reject(error);
    };
    stream.on('data', chunk => {
      total += chunk.length;
      if (total > MAX_AUDIO_BYTES) return fail(new Error('Audio is larger than the 48 MB limit.'));
      chunks.push(chunk);
    });
    stream.on('error', fail);
    stream.on('end', () => {
      if (done) return;
      done = true;
      if (total < 5000) return reject(new Error('YouTube returned an empty audio stream.'));
      resolve(Buffer.concat(chunks, total));
    });
  });
}

async function apiAudio(url) {
  const endpoints = [
    `https://yt-dl.officialhectormanuel.workers.dev/?url=${encodeURIComponent(url)}`,
    `https://apiskeith2-production-ec66.up.railway.app/download/audio?url=${encodeURIComponent(url)}`
  ];
  let lastError;
  for (const endpoint of endpoints) {
    try {
      const response = await axios.get(endpoint, {
        timeout: REQUEST_TIMEOUT,
        responseType: 'json',
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }
      });
      const data = response.data || {};
      const audioUrl = data.audio || data.downloadUrl || data.result?.download || data.result?.url;
      if (!audioUrl || typeof audioUrl !== 'string') throw new Error('No audio URL returned.');
      const audio = await axios.get(audioUrl, {
        timeout: REQUEST_TIMEOUT,
        responseType: 'stream',
        maxContentLength: MAX_AUDIO_BYTES,
        maxBodyLength: MAX_AUDIO_BYTES,
        headers: { 'User-Agent': 'Mozilla/5.0' }
      });
      return { audio: await readResponse(audio), title: data.title || data.result?.title || 'YouTube audio' };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('All audio sources are unavailable.');
}

async function execute(sock, msg, args, extra = {}) {
  const chatId = extra.from || msg?.key?.remoteJid;
  if (!chatId) return;
  const query = (args || []).join(' ').trim();
  const prefix = extra.prefix || config.prefix || '.';
  if (!query) {
    return extra.reply?.(`🎵 *SONG USAGE*\n\n${prefix}song <song name or YouTube URL>\n\nExample: ${prefix}song Faded Alan Walker`);
  }

  try { await sock.sendMessage(chatId, { react: { text: '🔎', key: msg.key } }); } catch (_) {}
  try { await sock.sendPresenceUpdate('recording', chatId); } catch (_) {}

  try {
    const video = await findVideo(query);
    let audio;
    let title = video.title;
    try {
      audio = await directYouTube(video.url);
    } catch (directError) {
      console.log('[SONG] Direct YouTube failed; trying API fallbacks:', directError.message);
      const fallback = await apiAudio(video.url);
      audio = fallback.audio;
      title = fallback.title || title;
    }

    await sock.sendMessage(chatId, {
      audio,
      mimetype: 'audio/mpeg',
      fileName: `${safeName(title)}.mp3`,
      ptt: false
    }, { quoted: msg });
    try { await sock.sendMessage(chatId, { react: { text: '✅', key: msg.key } }); } catch (_) {}
  } catch (error) {
    console.error('[SONG] All download methods failed:', error?.message || error);
    try { await sock.sendMessage(chatId, { react: { text: '❌', key: msg.key } }); } catch (_) {}
    if (extra.reply) {
      await extra.reply('❌ یہ song اس وقت download نہیں ہو سکا۔ براہِ کرم کچھ دیر بعد دوبارہ کوشش کریں یا YouTube کا direct link دیں۔');
    }
  }
}

module.exports = {
  name: 'play',
  aliases: ['song', 'music', 'ytmp3', 'yta', 'audio'],
  category: 'media',
  description: 'Find and send audio with fallback download sources',
  usage: '.song <song name or YouTube URL>',
  execute
};
