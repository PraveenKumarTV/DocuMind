const { generateEmbedding } = require('../config/gemini');

const requestTimestamps = [];

function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 3.5);
}

async function waitForTokenBudget(tokens) {
  const windowMs = 60000;
  const hardLimit = Number(process.env.EMBEDDING_TPM_LIMIT || 30000);
  const budget = Math.min(Number(process.env.EMBEDDING_TOKEN_BUDGET || 24000), hardLimit);
  const margin = Number(process.env.EMBEDDING_REQUEST_DELAY_MS || 250);

  while (true) {
    const now = Date.now();
    while (requestTimestamps.length && now - requestTimestamps[0].at >= windowMs) requestTimestamps.shift();
    const used = requestTimestamps.reduce((sum, item) => sum + item.tokens, 0);
    if (used + tokens <= budget) {
      await new Promise(resolve => setTimeout(resolve, margin));
      requestTimestamps.push({ at: Date.now(), tokens });
      return;
    }
    const waitMs = windowMs - (now - requestTimestamps[0].at) + 1000;
    console.log(`Embedding TPM budget reached (${used}/${budget}); waiting ${Math.ceil(waitMs / 1000)}s`);
    await new Promise(resolve => setTimeout(resolve, Math.max(waitMs, 1000)));
  }
}

async function embedTexts(texts, onChunk = null) {
  const vectors = [];
  for (let index = 0; index < texts.length; index += 1) {
    const text = texts[index];
    const tokens = estimateTokens(text);
    await waitForTokenBudget(tokens);
    const vector = await generateEmbedding(text);
    vectors.push(vector);
    if (onChunk) await onChunk({ index, text, vector, processed: index + 1, total: texts.length });
    console.log(`Embedded chunk ${index + 1}/${texts.length} (estimated ${tokens} tokens, remaining ${texts.length - index - 1})`);
  }
  const dimension = vectors[0]?.length;
  if (dimension && vectors.some(vector => vector.length !== dimension)) {
    throw new Error('Embedding vectors have incompatible dimensions');
  }
  return vectors;
}

async function embedText(text) {
  await waitForTokenBudget(estimateTokens(text));
  return generateEmbedding(text);
}

module.exports = { embedTexts, embedText, estimateTokens };
