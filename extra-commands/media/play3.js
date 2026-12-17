'use strict';

const axios = require('axios');
const yts = require('yt-search');
const ytdl = require('@distube/ytdl-core');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');
const { promisify } = require('util');
const config = require('../../config');
const ffmpegPath = require('../../utils/ffmpegPath');

const MAX_BYTES = 48 * 1024 * 1024;
const TIMEOUT = 30000;
const execFileAsync = promisify(execFile);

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

function transcodeToMp3(input) {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn(ffmpegPath, [
      '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
      '-vn', '-codec:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3', 'pipe:1'
    ], { stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks = [];
    let total = 0;
    let stderr = '';
    let settled = false;

    const fail = error => {
      if (settled) return;
      settled = true;
      try { input.unpipe(ffmpeg.stdin); } catch (_) {}
      try { ffmpeg.kill('SIGKILL'); } catch (_) {}
      reject(error);
    };

    ffmpeg.on('error', fail);
    ffmpeg.stderr.on('data', chunk => {
      if (stderr.length < 4096) stderr += chunk.toString().slice(0, 4096 - stderr.length);
    });
    ffmpeg.stdout.on('data', chunk => {
      total += chunk.length;
      if (total > MAX_BYTES) return fail(new Error('The audio file is larger than 48 MB.'));
      chunks.push(chunk);
    });
    ffmpeg.stdout.on('error', fail);
    ffmpeg.stdin.on('error', error => {
      if (error.code !== 'EPIPE') fail(error);
    });
    input.on('error', fail);
    ffmpeg.on('close', code => {
      if (settled) return;
      if (code !== 0) return fail(new Error(`MP3 conversion failed${stderr ? `: ${stderr.trim()}` : '.'}`));
      if (total < 5000) return fail(new Error('The converted audio is empty.'));
      settled = true;
      resolve(Buffer.concat(chunks, total));
    });
    input.pipe(ffmpeg.stdin);
  });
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

async function downloadAudio(videoUrl, dependencies = {}) {
  let lastError;
  const createStream = dependencies.ytdl || ytdl;
  const convert = dependencies.transcodeToMp3 || transcodeToMp3;
  const runYtDlp = dependencies.execFileAsync || execFileAsync;
  const getRemoteAudioUrl = dependencies.getAudioUrl || getAudioUrl;
  const httpGet = dependencies.axiosGet || axios.get;

  try {
    // Try the direct stream first; this avoids depending on third-party APIs
    // that frequently change or become unavailable on Railway.
    const stream = createStream(videoUrl, {
      filter: 'audioonly', quality: 'highestaudio',
      highWaterMark: 1 << 20,
      requestOptions: { timeout: 120000 }
    });
    return await convert(stream);
  } catch (error) {
    lastError = error;
  }

  try {
    // Local fallback bundled into the Docker image. It does not depend on a
    // third-party converter API and returns an MP3 through ffmpeg.
    const { stdout } = await runYtDlp('yt-dlp', [
      '--no-playlist', '--no-warnings', '--quiet',
      '--extract-audio', '--audio-format', 'mp3', '--audio-quality', '128K',
      '--max-filesize', `${MAX_BYTES}`, '--output', '-', videoUrl
    ], { timeout: 120000, maxBuffer: MAX_BYTES + 1024 * 1024, encoding: 'buffer' });
    if (!stdout || stdout.length < 5000) throw new Error('yt-dlp returned an empty audio file.');
    return stdout;
  } catch (error) {
    lastError = error;
  }

  try {
    const audioUrl = await getRemoteAudioUrl(videoUrl);
    const response = await httpGet(audioUrl, {
      responseType: 'stream', timeout: 120000,
      maxContentLength: MAX_BYTES, maxBodyLength: MAX_BYTES,
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    return bufferFromStream(response);
  } catch (error) {
    lastError = error;
  }

  throw lastError || new Error('All audio sources are unavailable.');
}

module.exports = {
  name: 'play3',
  aliases: ['song3', 'yt3', 'mp3doc'],
  category: 'media',
  description: 'Download a YouTube audio and send it as an MP3 document',
  usage: '.play3 <song name>',
  downloadAudio,
  transcodeToMp3,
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
      await extra.reply?.('❌ The song could not be downloaded right now. Please try again later or use another song name.');
    } finally {
      if (filePath) { try { fs.rmSync(filePath, { force: true }); } catch (_) {} }
    }
  }
};
