const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { extractPdf, removeFile } = require('../services/pdfService');
const { chunkDocument } = require('../services/chunkService');
const { embedText } = require('../services/embeddingService');
const { insertChunks, getIndexedChunkIndexes, deleteDocumentVectors } = require('../services/vectorService');

const documents = new Map();

async function upload(req, res, next) {
  if (!req.file) return res.status(400).json({ success: false, error: 'A PDF file is required' });
  const documentId = randomUUID();
  const filePath = req.file.path;
  const metadata = {
    id: documentId,
    sessionId: req.sessionId,
    filename: req.file.originalname,
    uploadedAt: new Date().toISOString(),
    pageCount: null,
    chunkCount: 0,
    status: 'processing',
    sizeBytes: req.file.size
  };
  documents.set(documentId, metadata);

  try {
    const extracted = await extractPdf(filePath);
    metadata.pageCount = extracted.pageCount;
    const chunks = chunkDocument(documentId, req.file.originalname, extracted.text, extracted.pageCount);
    chunks.forEach(chunk => { chunk.uploadedAt = metadata.uploadedAt; });

    metadata.chunkCount = chunks.length;
    metadata.processedChunks = 0;
    metadata.remainingChunks = chunks.length;

    let indexedIndexes;
    try {
      indexedIndexes = await getIndexedChunkIndexes(documentId);
    } catch (error) {
      indexedIndexes = new Set();
    }

    for (const chunk of chunks) {
      if (indexedIndexes.has(chunk.chunkIndex)) {
        metadata.processedChunks += 1;
        continue;
      }

      const vector = await embedText(chunk.embeddingText || chunk.text);
      await insertChunks([chunk], [vector]);
      metadata.processedChunks += 1;
      metadata.remainingChunks = chunks.length - metadata.processedChunks;
      console.log(`Ingestion ${metadata.filename}: ${metadata.processedChunks}/${chunks.length} chunks, ${metadata.remainingChunks} remaining`);
    }

    metadata.status = 'completed';
    await removeFile(filePath);
    res.status(201).json({ success: true, document: metadata });
  } catch (error) {
    metadata.status = 'failed';
    metadata.error = error.statusCode ? error.message : 'Document processing failed';
    await removeFile(filePath);
    next(error);
  }
}

function list(req, res) {
  const sessionDocuments = [...documents.values()]
    .filter(document => document.sessionId === req.sessionId)
    .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  res.json({ success: true, documents: sessionDocuments });
}

function getOne(req, res) {
  const document = documents.get(req.params.id);
  if (!document || document.sessionId !== req.sessionId) return res.status(404).json({ success: false, error: 'Document not found' });
  res.json({ success: true, document });
}

async function remove(req, res, next) {
  try {
    const document = documents.get(req.params.id);
    if (!document || document.sessionId !== req.sessionId) return res.status(404).json({ success: false, error: 'Document not found' });
    await deleteDocumentVectors(req.params.id);
    documents.delete(req.params.id);
    res.json({ success: true, message: 'Document deleted' });
  } catch (error) { next(error); }
}

module.exports = { upload, list, getOne, remove, documents };
