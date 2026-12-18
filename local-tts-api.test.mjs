import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_TTS_LANGUAGE_CODE,
  DEFAULT_TTS_MODEL,
  GEMINI_TTS_TEMPERATURE,
  GEMINI_TTS_VOICES,
  handleLocalTtsApi,
  MAX_TTS_TEXT_CHARS,
  parsePcmSampleRate,
  pcm16LeToWavBuffer,
  synthesizeGeminiSpeech,
  validateTtsPayload,
} from './local-tts-api.mjs';

test('pcm16LeToWavBuffer wraps signed 16-bit PCM bytes in a valid 44-byte RIFF/WAVE header', () => {
  const pcm = Buffer.from([0x00, 0x00, 0x10, 0x04, 0xf0, 0xfb, 0x20, 0x08]);
  const wav = pcm16LeToWavBuffer(pcm, 24000, 1, 16);

  assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wav.readUInt32LE(4), 36 + pcm.length);
  assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(wav.subarray(12, 16).toString('ascii'), 'fmt ');
  assert.equal(wav.readUInt16LE(20), 1); // PCM format
  assert.equal(wav.readUInt16LE(22), 1); // mono
  assert.equal(wav.readUInt32LE(24), 24000); // sample rate
  assert.equal(wav.readUInt32LE(28), 48000); // byte rate = 24000 * 2
  assert.equal(wav.subarray(36, 40).toString('ascii'), 'data');
  assert.equal(wav.readUInt32LE(40), pcm.length);
  assert.deepEqual(wav.subarray(44), pcm);
  assert.equal(parsePcmSampleRate('audio/L16;codec=pcm;rate=24000'), 24000);
  assert.equal(parsePcmSampleRate('audio/pcm;rate=16000'), 16000);
});

test('validateTtsPayload checks non-empty text, max length, voice names, and languageCode', () => {
  assert.equal(validateTtsPayload({ text: '   ' }).ok, false);
  assert.equal(validateTtsPayload({ text: 'a'.repeat(MAX_TTS_TEXT_CHARS + 1) }).ok, false);
  assert.equal(validateTtsPayload({ text: '안녕하세요', voiceName: 'UnknownVoice' }).ok, false);
  assert.equal(validateTtsPayload({ text: '안녕하세요', languageCode: 'invalid' }).ok, false);

  const validDefault = validateTtsPayload({ text: '  반갑습니다.\n오늘도 좋은 하루 되세요.  ' });
  assert.equal(validDefault.ok, true);
  assert.equal(validDefault.text, '반갑습니다.\n오늘도 좋은 하루 되세요.');
  assert.equal(validDefault.voiceName, 'Kore');
  assert.equal(validDefault.languageCode, DEFAULT_TTS_LANGUAGE_CODE);

  const validCustom = validateTtsPayload({
    text: 'Hello world',
    voiceName: 'Aoede',
    languageCode: 'en-US',
  });
  assert.equal(validCustom.ok, true);
  assert.equal(validCustom.voiceName, 'Aoede');
  assert.equal(validCustom.languageCode, 'en-US');
});

test('handleLocalTtsApi serves status, validates errors, and converts Gemini PCM audio to WAV', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevModel = process.env.GEMINI_TTS_MODEL;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_TTS_MODEL;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'seojae-tts-http-'));
  const pcmSample = Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05, 0x06]);
  let recordedFetchArgs = null;

  const mockFetch = async (url, init) => {
    recordedFetchArgs = { url, init };
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  inlineData: {
                    mimeType: 'audio/L16;codec=pcm;rate=24000',
                    data: pcmSample.toString('base64'),
                  },
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const server = http.createServer(async (req, res) => {
    const handled = await handleLocalTtsApi(req, res, tmpDir, { fetchImpl: mockFetch });
    if (!handled) {
      res.writeHead(404);
      res.end('not found');
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. No API key configured yet
    const statusMissing = await fetch(`${baseUrl}/api/tts/status`).then((r) => r.json());
    assert.equal(statusMissing.geminiAvailable, false);
    assert.equal(statusMissing.model, DEFAULT_TTS_MODEL);
    assert.equal(statusMissing.voices.length, GEMINI_TTS_VOICES.length);

    const noKeyRes = await fetch(`${baseUrl}/api/tts/synthesize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '테스트 문장', voiceName: 'Kore' }),
    });
    assert.equal(noKeyRes.status, 503);

    // 2. Write .env with GEMINI_API_KEY
    fs.writeFileSync(path.join(tmpDir, '.env'), 'GEMINI_API_KEY="AIzaSyTestKeyForTtsUnitTest12345"\n');

    const statusOk = await fetch(`${baseUrl}/api/tts/status`).then((r) => r.json());
    assert.equal(statusOk.geminiAvailable, true);

    // 3. Invalid payload returns 400
    const badRes = await fetch(`${baseUrl}/api/tts/synthesize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '', voiceName: 'Kore' }),
    });
    assert.equal(badRes.status, 400);

    // 4. Valid synthesis returns WAV converted from PCM
    const synthRes = await fetch(`${baseUrl}/api/tts/synthesize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '드래그한 문장을 읽어줍니다.', voiceName: 'Aoede' }),
    });
    assert.equal(synthRes.status, 200);
    const synthData = await synthRes.json();
    assert.equal(synthData.mimeType, 'audio/wav');
    assert.equal(synthData.voiceName, 'Aoede');
    assert.equal(synthData.model, DEFAULT_TTS_MODEL);

    const wavBytes = Buffer.from(synthData.audioBase64, 'base64');
    assert.equal(wavBytes.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.deepEqual(wavBytes.subarray(44), pcmSample);

    assert.ok(recordedFetchArgs.url.includes(DEFAULT_TTS_MODEL));
    assert.equal(recordedFetchArgs.init.headers['x-goog-api-key'], 'AIzaSyTestKeyForTtsUnitTest12345');

    const sentBody = JSON.parse(recordedFetchArgs.init.body);
    assert.equal(sentBody.generationConfig.temperature, GEMINI_TTS_TEMPERATURE);
    assert.equal(sentBody.generationConfig.speechConfig.languageCode, 'ko-KR');

    // 5. Defensive fallback if model rejects optional languageCode/temperature with 400
    let fallbackCalls = 0;
    const fallbackResult = await synthesizeGeminiSpeech({
      apiKey: 'AIzaSyTestKeyForTtsUnitTest12345',
      text: '폴백 테스트입니다.',
      voiceName: 'Kore',
      languageCode: 'ko-KR',
      fetchImpl: async (_url, init) => {
        fallbackCalls += 1;
        const body = JSON.parse(init.body);
        if (fallbackCalls === 1) {
          assert.equal(body.generationConfig.speechConfig.languageCode, 'ko-KR');
          return new Response('Unknown field languageCode', { status: 400 });
        }
        assert.equal(body.generationConfig.speechConfig.languageCode, undefined);
        assert.equal(body.generationConfig.temperature, undefined);
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'audio/L16;codec=pcm;rate=24000',
                        data: pcmSample.toString('base64'),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });
    assert.equal(fallbackCalls, 2);
    assert.equal(fallbackResult.mimeType, 'audio/wav');
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    if (prevModel !== undefined) process.env.GEMINI_TTS_MODEL = prevModel;
  }
});
