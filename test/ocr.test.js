const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseWithOcrSpace } = require('../backend/services/ocrService');

describe('OCR.space integration', () => {
  let filePath;
  const originalFetch = global.fetch;
  const originalApiKey = process.env.OCR_SPACE_API_KEY;

  beforeEach(() => {
    filePath = path.join(os.tmpdir(), `documind-ocr-${Date.now()}-${Math.random()}.png`);
    fs.writeFileSync(filePath, Buffer.from('fake image bytes'));
    process.env.OCR_SPACE_API_KEY = 'test-secret-key';
    process.env.OCR_SPACE_LANGUAGE = 'eng';
  });

  afterEach(() => {
    fs.rmSync(filePath, { force: true });
    global.fetch = originalFetch;
    if (originalApiKey === undefined) delete process.env.OCR_SPACE_API_KEY;
    else process.env.OCR_SPACE_API_KEY = originalApiKey;
  });

  test('sends multipart data securely and joins multi-page parsed text', async () => {
    global.fetch = jest.fn(async (_url, options) => ({
      ok: true,
      status: 200,
      json: async () => ({ OCRExitCode: 1, ParsedResults: [
        { FileParseExitCode: 1, ParsedText: 'First line\r\nSecond line' },
        { FileParseExitCode: 1, ParsedText: 'Another page' }
      ] })
    }));

    const result = await parseWithOcrSpace(filePath, 'scan.png');
    expect(result.text).toBe('First line\nSecond line\n\nAnother page');
    expect(result.pageCount).toBe(2);
    expect(result.status).toBe('completed');
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [, options] = global.fetch.mock.calls[0];
    expect(options.headers.apikey).toBe('test-secret-key');
    expect(options.body.get('language')).toBe('eng');
    expect(options.body.get('isOverlayRequired')).toBe('false');
    expect(options.body.get('detectOrientation')).toBe('true');
    expect(options.body.get('scale')).toBe('true');
    expect(options.body.get('OCREngine')).toBe('2');
  });

  test('maps provider rate limits to a retryable error', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 429, json: async () => ({ ErrorMessage: 'Too many requests' }) }));
    await expect(parseWithOcrSpace(filePath, 'scan.png')).rejects.toMatchObject({ statusCode: 429, code: 'OCR_RATE_LIMIT' });
  });

  test('rejects WEBP with a clear format message', async () => {
    await expect(parseWithOcrSpace(filePath, 'scan.webp')).rejects.toMatchObject({ statusCode: 400, code: 'OCR_UNSUPPORTED_FORMAT' });
  });

  test('requires a server-side API key', async () => {
    delete process.env.OCR_SPACE_API_KEY;
    await expect(parseWithOcrSpace(filePath, 'scan.png')).rejects.toMatchObject({ statusCode: 503, code: 'OCR_NOT_CONFIGURED' });
  });
});