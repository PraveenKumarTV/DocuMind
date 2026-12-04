const { createHash } = require('crypto');
const { getQdrantClient } = require('../config/qdrant');

function collectionName() {
  return process.env.QDRANT_COLLECTION || 'documind_documents';
}

function qdrantError(operation, error) {
  if (error?.statusCode) return error;
  const wrapped = new Error(`Qdrant Cloud ${operation} failed`);
  wrapped.statusCode = 502;
  wrapped.code = `QDRANT_${operation.toUpperCase().replace(/ /g, '_')}_FAILED`;
  wrapped.cause = error;
  return wrapped;
}

async function initializeCollection(expectedDimension) {
  if (!Number.isInteger(expectedDimension) || expectedDimension < 1) {
    throw new Error('A valid positive embedding dimension is required for Qdrant collection initialization');
  }
  const client = getQdrantClient();
  const name = collectionName();
  try {
    const existence = await client.collectionExists(name);
    const exists = typeof existence === 'boolean' ? existence : Boolean(existence?.exists);
    if (!exists) {
      await client.createCollection(name, {
        vectors: { size: expectedDimension, distance: 'Cosine' }
      });
      await client.createPayloadIndex(name, {
        field_name: 'documentId',
        field_schema: 'keyword',
        wait: true
      });
      return { exists: false, dimension: expectedDimension, name };
    }

    const info = await client.getCollection(name);
    const configured = info?.config?.params?.vectors;
    const existingDimension = configured && typeof configured === 'object' && !Array.isArray(configured)
      ? configured.size
      : undefined;

    const payloadSchema = info?.payload_schema || {};
    if (!payloadSchema.documentId) {
      await client.createPayloadIndex(name, {
        field_name: 'documentId',
        field_schema: 'keyword',
        wait: true
      });
    }

    if (existingDimension && existingDimension !== expectedDimension) {
      const error = new Error(`Qdrant collection dimension mismatch: collection has ${existingDimension}, but Gemini embeddings have ${expectedDimension}. No collection was deleted or recreated.`);
      error.statusCode = 409;
      error.code = 'QDRANT_DIMENSION_MISMATCH';
      throw error;
    }
    return { exists: true, dimension: existingDimension || expectedDimension, name };
  } catch (error) {
    if (error?.statusCode) throw error;
    throw qdrantError('collection initialization', error);
  }
}

function stableUuid(documentId, chunkIndex) {
  const hex = createHash('sha256').update(`${documentId}:${chunkIndex}`).digest('hex').slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function insertChunks(chunks, embeddings) {
  if (chunks.length !== embeddings.length) throw new Error('Chunk and embedding counts do not match');
  if (!chunks.length) return;

  const dimensions = new Set(embeddings.map(vector => vector.length));
  if (dimensions.size !== 1) throw new Error('Embedding dimension mismatch in document chunks');
  const dimension = dimensions.values().next().value;
  await initializeCollection(dimension);

  const points = chunks.map((chunk, index) => ({
    id: stableUuid(chunk.documentId, chunk.chunkIndex),
    vector: embeddings[index],
    payload: {
      documentId: chunk.documentId,
      filename: chunk.filename,
      text: chunk.text,
      sectionTitle: chunk.sectionTitle || null,
      chunkIndex: chunk.chunkIndex,
      pageNumber: chunk.pageNumber == null ? -1 : chunk.pageNumber,
      uploadTimestamp: chunk.uploadedAt || new Date().toISOString()
    }
  }));

  try {
    await getQdrantClient().upsert(collectionName(), { wait: true, points });
  } catch (error) { throw qdrantError('vector insertion', error); }
}

async function searchSimilarChunks(queryEmbedding, topK = Number(process.env.TOP_K || 5), documentIds = null) {
  if (!Array.isArray(queryEmbedding) || !queryEmbedding.length) {
    throw new Error('A non-empty question embedding is required');
  }
  await initializeCollection(queryEmbedding.length);

  if (Array.isArray(documentIds) && documentIds.length === 0) return [];

  let filter;
  if (documentIds?.length) {
    filter = documentIds.length === 1
      ? { must: [{ key: 'documentId', match: { value: documentIds[0] } }] }
      : { must: [{ key: 'documentId', match: { any: documentIds } }] };
  }

  try {
    const results = await getQdrantClient().search(collectionName(), {
      vector: queryEmbedding,
      limit: Number(topK),
      with_payload: true,
      ...(filter ? { filter } : {})
    });
    return results.filter(result => !Array.isArray(documentIds) || documentIds.includes(result.payload?.documentId)).map(result => ({
      id: String(result.id),
      text: result.payload?.text || '',
      metadata: {
        documentId: result.payload?.documentId,
        filename: result.payload?.filename,
        sectionTitle: result.payload?.sectionTitle || null,
        chunkIndex: result.payload?.chunkIndex,
        pageNumber: result.payload?.pageNumber > 0 ? result.payload.pageNumber : null,
        uploadTimestamp: result.payload?.uploadTimestamp
      },
      score: result.score
    }));
  } catch (error) { throw qdrantError('similarity search', error); }
}

function tokenize(text) {
  return String(text || '').toLowerCase().match(/[\p{L}\p{N}]+(?:[._/-][\p{L}\p{N}]+)*/gu) || [];
}

function keywordFilter(documentIds) {
  if (!Array.isArray(documentIds)) return undefined;
  if (!documentIds.length) return null;
  return { must: [{ key: 'documentId', match: documentIds.length === 1
    ? { value: documentIds[0] }
    : { any: documentIds } }] };
}

async function keywordSearch(queryText, limit, documentIds) {
  const filter = keywordFilter(documentIds);
  if (filter === null) return [];
  const client = getQdrantClient();
  const documents = [];
  let offset;
  const configuredLimit = Number(process.env.KEYWORD_SCAN_LIMIT || 10000);
  const scanLimit = Number.isFinite(configuredLimit) && configuredLimit > 0 ? Math.floor(configuredLimit) : 10000;
  do {
    const page = await client.scroll(collectionName(), {
      ...(filter ? { filter } : {}), limit: Math.min(256, scanLimit - documents.length), offset,
      with_payload: true, with_vector: false
    });
    documents.push(...(page.points || []).filter(point => !Array.isArray(documentIds) || documentIds.includes(point.payload?.documentId)));
    offset = page.next_page_offset;
  } while (offset && documents.length < scanLimit);

  const queryTerms = tokenize(queryText);
  if (!queryTerms.length || !documents.length) return [];
  const tokenized = documents.map(point => ({ point, terms: tokenize(point.payload?.text) }));
  const averageLength = tokenized.reduce((total, item) => total + item.terms.length, 0) / tokenized.length || 1;
  const frequencies = new Map();
  for (const term of new Set(queryTerms)) {
    frequencies.set(term, tokenized.reduce((total, item) => total + Number(item.terms.includes(term)), 0));
  }
  const k1 = 1.2;
  const b = 0.75;
  return tokenized.map(({ point, terms }) => {
    const counts = new Map();
    for (const term of terms) counts.set(term, (counts.get(term) || 0) + 1);
    const score = queryTerms.reduce((sum, term) => {
      const tf = counts.get(term) || 0;
      if (!tf) return sum;
      const df = frequencies.get(term) || 0;
      const idf = Math.log(1 + (tokenized.length - df + 0.5) / (df + 0.5));
      return sum + idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * terms.length / averageLength));
    }, 0);
    return { point, score };
  }).filter(item => item.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, limit)
    .map(({ point, score }) => ({
      id: String(point.id), text: point.payload?.text || '',
      metadata: {
        documentId: point.payload?.documentId, filename: point.payload?.filename,
        sectionTitle: point.payload?.sectionTitle || null, chunkIndex: point.payload?.chunkIndex,
        pageNumber: point.payload?.pageNumber > 0 ? point.payload.pageNumber : null,
        uploadTimestamp: point.payload?.uploadTimestamp
      }, keywordScore: score
    }));
}

async function searchHybridChunks(queryEmbedding, queryText, limit = Number(process.env.RERANK_CANDIDATES || 15), documentIds = null) {
  if (Array.isArray(documentIds) && documentIds.length === 0) return [];
  const [semantic, keyword] = await Promise.all([
    searchSimilarChunks(queryEmbedding, limit, documentIds),
    keywordSearch(queryText, limit, documentIds).catch(error => {
      console.warn(`Keyword retrieval unavailable; using dense results: ${error.message}`);
      return [];
    })
  ]);
  const fused = new Map();
  const rrfConstant = 60;
  const addRanked = (items, branch) => items.forEach((item, index) => {
    const key = `${item.metadata.documentId || ''}:${item.id}`;
    const current = fused.get(key) || { ...item, fusionScore: 0 };
    current.fusionScore += 1 / (rrfConstant + index + 1);
    if (branch === 'semantic') current.score = item.score;
    if (!current.keywordScore && item.keywordScore) current.keywordScore = item.keywordScore;
    fused.set(key, current);
  });
  addRanked(semantic, 'semantic');
  addRanked(keyword, 'keyword');
  return [...fused.values()].sort((left, right) => right.fusionScore - left.fusionScore).slice(0, limit);
}

async function getIndexedChunkIndexes(documentId) {
  const client = getQdrantClient();
  const indexes = new Set();
  let offset;
  do {
    const page = await client.scroll(collectionName(), {
      filter: { must: [{ key: 'documentId', match: { value: documentId } }] },
      limit: 256,
      offset,
      with_payload: true,
      with_vector: false
    });
    for (const point of page.points || []) {
      const index = point.payload?.chunkIndex;
      if (Number.isInteger(index)) indexes.add(index);
    }
    offset = page.next_page_offset;
  } while (offset);
  return indexes;
}

async function deleteDocumentVectors(documentId) {
  if (!documentId) throw new Error('documentId is required');
  try {
    await getQdrantClient().delete(collectionName(), {
      wait: true,
      filter: { must: [{ key: 'documentId', match: { value: documentId } }] }
    });
  } catch (error) { throw qdrantError('document deletion', error); }
}

async function checkQdrantConnection() {
  const client = getQdrantClient();
  try {
    await client.getCollections();
    const existence = await client.collectionExists(collectionName());
    const exists = typeof existence === 'boolean' ? existence : Boolean(existence?.exists);
    if (!exists) return { connected: true, collectionExists: false, name: collectionName() };
    const info = await client.getCollection(collectionName());
    const vectors = info?.config?.params?.vectors;
    return {
      connected: true,
      collectionExists: true,
      name: collectionName(),
      dimension: typeof vectors === 'object' && vectors ? vectors.size : undefined,
      distance: typeof vectors === 'object' && vectors ? vectors.distance : undefined
    };
  } catch (error) { throw qdrantError('connection check', error); }
}

module.exports = {
  initializeCollection,
  insertChunks,
  searchSimilarChunks,
  searchHybridChunks,
  deleteDocumentVectors,
  checkQdrantConnection,
  getIndexedChunkIndexes,
  // Existing controller/RAG imports remain valid after the database migration.
  addChunks: insertChunks,
  searchChunks: searchSimilarChunks
};
