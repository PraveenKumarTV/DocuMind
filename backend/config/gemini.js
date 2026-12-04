const { GoogleGenAI } = require('@google/genai');

// One reusable client keeps the API key server-side and uses the SDK for embeddings and generation.
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || '' });

function transientError(error) {
  const status = error?.status || error?.statusCode || error?.response?.status;
  return status === 429 || status === 408 || (typeof status === 'number' && status >= 500);
}

function permanentError(error) {
  const status = error?.status || error?.statusCode || error?.response?.status;
  if ([400, 401, 403, 404].includes(Number(status))) return true;
  const message = String(error?.message || '').toLowerCase();
  return message.includes('api key') || message.includes('invalid model') || message.includes('model not found');
}

function retryDelayMs(error) {
  const details = error?.errorDetails || error?.details || error?.response?.data?.error?.details;
  if (Array.isArray(details)) {
    for (const detail of details) {
      const delay = detail?.retryDelay || detail?.retry_delay;
      if (typeof delay === 'string' && /^\d+(\.\d+)?s$/i.test(delay)) return Math.ceil(parseFloat(delay) * 1000);
      if (typeof delay === 'number') return Math.ceil(delay * 1000);
    }
  }
  const header = error?.response?.headers?.['retry-after'] || error?.headers?.['retry-after'];
  if (header && /^\d+$/.test(String(header))) return Number(header) * 1000;
  const message = String(error?.message || error?.response?.data?.error?.message || '');
  const match = message.match(/retry(?: in)?(?:Delay)?[:=]?\s*["']?(\d+(?:\.\d+)?)s/i);
  if (match) return Math.ceil(Number(match[1]) * 1000);
  return null;
}

async function withRetry(operation, attempts = Number(process.env.GEMINI_MAX_RETRIES || 5)) {
  const maxAttempts = Math.max(1, attempts);
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try { return await operation(); } catch (error) {
      lastError = error;
      if (permanentError(error) || !transientError(error) || attempt === maxAttempts) throw error;
      const suggested = retryDelayMs(error);
      const backoff = suggested || (1000 * (2 ** (attempt - 1)));
      const capped = Math.min(backoff, Number(process.env.GEMINI_MAX_RETRY_DELAY_MS || 60000));
      console.warn(`Gemini retry ${attempt}/${maxAttempts - 1} in ${capped}ms: HTTP ${error?.status || error?.statusCode || '429/5xx'}`);
      await new Promise(resolve => setTimeout(resolve, capped));
    }
  }
  throw lastError;
}

async function generateEmbedding(text) {
  if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not configured');
  const model = process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001';
  return withRetry(async () => {
    const response = await ai.models.embedContent({ model, contents: [{ text }] });
    const vector = response.embeddings?.[0]?.values;
    if (!Array.isArray(vector) || !vector.length) throw new Error('Gemini returned an empty embedding');
    return vector;
  });
}

async function generateText(prompt, systemInstruction, options = {}) {
  if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not configured');
  const model = process.env.GEMINI_GENERATION_MODEL || 'gemini-flash-lite-latest';

  try {
    return await withRetry(async () => {
      const response = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: systemInstruction ? { systemInstruction } : undefined
      });
      const text = response.text || response.candidates?.[0]?.content?.parts?.map(p => p.text).join('') || '';
      if (!text.trim()) throw new Error('Gemini returned an empty response');
      return text.trim();
    }, options.fast ? 1 : undefined);
  } catch (sdkError) {
    if (options.fast) throw sdkError;
    // Fallback for SDK transport failures: use the official Gemini REST endpoint with the same key.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
        body: JSON.stringify({
          systemInstruction: systemInstruction ? { parts: [{ text: systemInstruction }] } : undefined,
          contents: [{ role: 'user', parts: [{ text: prompt }] }]
        }),
        signal: controller.signal
      });
      const data = await response.json();
      if (!response.ok) {
        const error = new Error(data?.error?.message || 'Gemini generation request failed');
        error.statusCode = response.status === 429 ? 429 : 502;
        throw error;
      }
      const text = data?.candidates?.[0]?.content?.parts?.map(part => part.text).filter(Boolean).join('') || '';
      if (!text.trim()) throw new Error('Gemini returned an empty response');
      return text.trim();
    } finally { clearTimeout(timeout); }
  }
}

module.exports = { generateEmbedding, generateText, withRetry };
