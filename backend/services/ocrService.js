const fs = require('fs/promises');
const path = require('path');
const { createHash } = require('crypto');

const pendingRequests = new Map();
let activeRequests = 0;
const waitingRequests = [];
const supportedTypes = new Map([
  ['.jpg', 'JPG'], ['.jpeg', 'JPG'], ['.png', 'PNG'], ['.bmp', 'BMP'],
  ['.tif', 'TIF'], ['.tiff', 'TIF'], ['.gif', 'GIF'], ['.pdf', 'PDF']
]);

function ocrError(message, statusCode = 502, code = 'OCR_FAILED') {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  error.expose = true;
  return error;
}

async function withConcurrencyLimit(operation) {
  const configuredLimit = Number(process.env.OCR_SPACE_CONCURRENCY || 1);
  const limit = Number.isFinite(configuredLimit) ? Math.max(1, Math.min(10, configuredLimit)) : 1;
  if (activeRequests >= limit) await new Promise(resolve => waitingRequests.push(resolve));
  activeRequests += 1;
  try { return await operation(); }
  finally {
    activeRequests -= 1;
    waitingRequests.shift()?.();
  }
}

async function parseWithOcrSpace(filePath, filename) {
  const extension = path.extname(filename).toLowerCase();
  const filetype = supportedTypes.get(extension);
  if (!filetype) throw ocrError('This image format is not supported by OCR.space. WEBP is not supported; use JPG, PNG, BMP, TIFF, or GIF.', 400, 'OCR_UNSUPPORTED_FORMAT');
  const apiKey = process.env.OCR_SPACE_API_KEY;
  if (!apiKey) throw ocrError('OCR is not configured. Set OCR_SPACE_API_KEY on the server.', 503, 'OCR_NOT_CONFIGURED');

  const bytes = await fs.readFile(filePath);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const key = `${digest}:${process.env.OCR_SPACE_LANGUAGE || 'eng'}:${filetype}`;
  if (pendingRequests.has(key)) return pendingRequests.get(key);

  const request = withConcurrencyLimit(() => sendOcrRequest(bytes, filename, filetype));
  pendingRequests.set(key, request);
  try { return await request; }
  finally { pendingRequests.delete(key); }
}

async function sendOcrRequest(bytes, filename, filetype) {
  const form = new FormData();
  const mimeType = filetype === 'PDF' ? 'application/pdf' : `image/${filetype.toLowerCase()}`;
  form.append('file', new Blob([bytes], { type: mimeType }), path.basename(filename));
  form.append('language', process.env.OCR_SPACE_LANGUAGE || 'eng');
  form.append('isOverlayRequired', 'false');
  form.append('detectOrientation', 'true');
  form.append('scale', 'true');
  form.append('OCREngine', process.env.OCR_SPACE_ENGINE || '2');

  const controller = new AbortController();
  const configuredTimeout = Number(process.env.OCR_SPACE_TIMEOUT_MS || 60000);
  const timeoutMs = Number.isFinite(configuredTimeout) ? Math.max(1000, configuredTimeout) : 60000;
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(process.env.OCR_SPACE_ENDPOINT || 'https://api.ocr.space/parse/image', {
      method: 'POST',
      headers: { apikey: process.env.OCR_SPACE_API_KEY },
      body: form,
      signal: controller.signal
    });
  } catch (error) {
    if (error.name === 'AbortError') throw ocrError('OCR.space timed out. Please retry the scan.', 504, 'OCR_TIMEOUT');
    throw ocrError('Could not reach OCR.space. Check the server network connection and retry.', 502, 'OCR_NETWORK_ERROR');
  } finally { clearTimeout(timeout); }

  let result;
  try { result = await response.json(); }
  catch { throw ocrError('OCR.space returned an invalid response. Please retry the scan.', 502, 'OCR_INVALID_RESPONSE'); }

  if (response.status === 401 || response.status === 403) throw ocrError('OCR.space rejected the API key. Check OCR_SPACE_API_KEY on the server.', 503, 'OCR_INVALID_KEY');
  if (response.status === 429) throw ocrError('OCR.space rate limit reached. Please wait before scanning more files.', 429, 'OCR_RATE_LIMIT');
  if (!response.ok) throw ocrError('OCR.space is temporarily unavailable. Please retry the scan.', 502, 'OCR_UPSTREAM_ERROR');

  const results = Array.isArray(result.ParsedResults) ? result.ParsedResults : [];
  const texts = results.map(item => typeof item.ParsedText === 'string' ? item.ParsedText.replace(/\r\n/g, '\n').trim() : '');
  const text = texts.filter(Boolean).join('\n\n');
  const pageErrors = results.flatMap((item, index) => {
    const success = Number(item.FileParseExitCode) === 1;
    if (success) return [];
    const detail = item.ErrorMessage || item.ErrorDetails;
    return [detail ? `Page ${index + 1}: ${String(detail)}` : `Page ${index + 1}: OCR could not read this page.`];
  });

  if (!text && (result.IsErroredOnProcessing || Number(result.OCRExitCode) >= 3)) {
    const message = String(result.ErrorMessage || result.ErrorDetails || 'OCR.space could not read this image or document.');
    if (/api.?key|apikey/i.test(message)) throw ocrError('OCR.space rejected the API key. Check OCR_SPACE_API_KEY on the server.', 503, 'OCR_INVALID_KEY');
    if (/limit|quota|too many|rate/i.test(message)) throw ocrError('OCR.space rate limit reached. Please wait before scanning more files.', 429, 'OCR_RATE_LIMIT');
    throw ocrError(message, 422, 'OCR_UNREADABLE');
  }

  return {
    text,
    pageCount: results.length || null,
    status: text ? (pageErrors.length ? 'partial' : 'completed') : 'no-text',
    error: pageErrors.length ? pageErrors.join(' ') : (text ? null : 'No readable text was detected in this image or document.'),
    pages: results.map((item, index) => ({ pageNumber: index + 1, text: texts[index], status: Number(item.FileParseExitCode) === 1 ? 'completed' : 'failed' }))
  };
}

module.exports = { parseWithOcrSpace };