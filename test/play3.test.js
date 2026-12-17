'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { downloadAudio } = require('../extra-commands/media/play3');

test('Play3 awaits direct stream conversion and returns the converted audio', async () => {
  const expected = Buffer.alloc(6000, 7);
  let fallbackCalled = false;
  const result = await downloadAudio('https://www.youtube.com/watch?v=abcdefghijk', {
    ytdl: () => Readable.from([Buffer.from('source audio')]),
    transcodeToMp3: async stream => {
      for await (const _chunk of stream) { /* consume source */ }
      await new Promise(resolve => setImmediate(resolve));
      return expected;
    },
    execFileAsync: async () => {
      fallbackCalled = true;
      return { stdout: Buffer.alloc(6000, 9) };
    }
  });

  assert.equal(result, expected);
  assert.equal(fallbackCalled, false);
});

test('Play3 catches asynchronous direct-stream failures and reaches yt-dlp fallback', async () => {
  const expected = Buffer.alloc(6000, 3);
  let fallbackCalled = false;
  const brokenStream = new Readable({
    read() {
      setImmediate(() => this.destroy(new Error('simulated YouTube stream failure')));
    }
  });

  const result = await downloadAudio('https://www.youtube.com/watch?v=abcdefghijk', {
    ytdl: () => brokenStream,
    transcodeToMp3: async stream => {
      for await (const _chunk of stream) { /* rejects on the simulated async error */ }
      return Buffer.alloc(6000, 1);
    },
    execFileAsync: async () => {
      fallbackCalled = true;
      return { stdout: expected };
    }
  });

  assert.deepEqual(result, expected);
  assert.equal(fallbackCalled, true);
});

const { spawnSync } = require('node:child_process');
const ffmpegPath = require('../utils/ffmpegPath');
const { transcodeToMp3 } = require('../extra-commands/media/play3');
const ffmpegAvailable = spawnSync(ffmpegPath, ['-version'], { stdio: 'ignore' }).status === 0;

test('Play3 converts an audio stream into an MP3 payload', { skip: !ffmpegAvailable }, async () => {
  const wav = spawnSync(ffmpegPath, [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
    'sine=frequency=880:duration=2', '-f', 'wav', 'pipe:1'
  ], { maxBuffer: 4 * 1024 * 1024 }).stdout;
  assert.ok(wav && wav.length > 5000, 'test WAV fixture should be generated');

  const mp3 = await transcodeToMp3(Readable.from([wav]));
  const hasId3Header = mp3.subarray(0, 3).toString() === 'ID3';
  const hasMpegFrameHeader = mp3[0] === 0xff && (mp3[1] & 0xe0) === 0xe0;
  assert.ok(hasId3Header || hasMpegFrameHeader, 'output should contain an MP3 header');
});
