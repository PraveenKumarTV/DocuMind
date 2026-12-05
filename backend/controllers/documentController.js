const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { extractPdf, removeFile } = require('../services/pdfService');
const { chunkDocument } = require('../services/chunkService');
const { embedText } = require('../services/embeddingService');
const { insertChunks, getIndexedChunkIndexes, deleteDocumentVectors } = require('../services/vectorService');
const { parseWithOcrSpace } = require('../services/ocrService');
const { analyzeExtractedText } = require('../services/documentAnalysisService');
const { extractOffice, categoryForExtension } = require('../services/officeService');

const documents = new Map();
const imagePaths = new Map();
const imageExtensions = new Set(['.jpg', '.jpeg', '.png', '.bmp', '.tif', '.tiff', '.gif']);

function isImage(filename) { return imageExtensions.has(path.extname(filename).toLowerCase()); }

async function indexExtractedText(metadata, text, pageCount) {
  const chunks = chunkDocument(metadata.id, metadata.filename, text, pageCount);
  chunks.forEach(chunk => { chunk.uploadedAt = metadata.uploadedAt; });
  metadata.chunkCount = chunks.length;
  metadata.processedChunks = 0;
  metadata.remainingChunks = chunks.length;

  let indexedIndexes;
  try { indexedIndexes = await getIndexedChunkIndexes(metadata.id); }
  catch { indexedIndexes = new Set(); }

  for (const chunk of chunks) {
    if (indexedIndexes.has(chunk.chunkIndex)) {
      metadata.processedChunks += 1;
      continue;
    }
    const vector = await embedText(chunk.embeddingText || chunk.text);
    await insertChunks([chunk], [vector]);
    metadata.processedChunks += 1;
    metadata.remainingChunks = chunks.length - metadata.processedChunks;
  }
}

async function completeOcr(metadata, filePath, fileName, composeText) {
  const configuredMaxMb = Number(process.env.OCR_SPACE_MAX_FILE_MB || 1);
  const maxMb = Number.isFinite(configuredMaxMb) && configuredMaxMb > 0 ? configuredMaxMb : 1;
  const fileSizeLimit = maxMb * 1024 * 1024;
  const stats = await fs.promises.stat(filePath);
  if (stats.size > fileSizeLimit) {
    const error = new Error(`This file exceeds the configured OCR.space limit of ${maxMb} MB. Configure OCR_SPACE_MAX_FILE_MB for your OCR.space plan.`);
    error.statusCode = 413;
    throw error;
  }
  const ocr = await parseWithOcrSpace(filePath, fileName);
  const extractedText = composeText ? composeText(ocr) : ocr.text;
  metadata.ocrText = extractedText;
  if (composeText) metadata.rawOcrText = ocr.text;
  metadata.ocrStatus = ocr.status;
  metadata.ocrError = ocr.error;
  metadata.pageCount = ocr.pageCount || metadata.pageCount;
  metadata.structuredInfo = await analyzeExtractedText(extractedText);
  return { ...ocr, text: extractedText };
}

async function upload(req, res, next) {
  if (!req.file) return res.status(400).json({ success: false, error: 'A supported document or image file is required' });
  const documentId = randomUUID();
  const filePath = req.file.path;
  const image = isImage(req.file.originalname);
  const fileType = categoryForExtension(req.file.originalname);
  const metadata = {
    id: documentId,
    sessionId: req.sessionId,
    filename: req.file.originalname,
    fileType,
    uploadedAt: new Date().toISOString(),
    pageCount: null,
    chunkCount: 0,
    status: 'processing',
    sizeBytes: req.file.size
  };
  documents.set(documentId, metadata);

  try {
    let extractedText;
    if (image) {
      await completeOcr(metadata, filePath, req.file.originalname);
      extractedText = metadata.ocrText;
      imagePaths.set(documentId, filePath);
    } else if (fileType === 'pdf') {
      try {
        const extracted = await extractPdf(filePath);
        metadata.pageCount = extracted.pageCount;
        extractedText = extracted.text;
        const pageTexts = extracted.pageTexts || [];
        if (pageTexts.some(pageText => !pageText.trim())) {
          try {
            const ocr = await completeOcr(metadata, filePath, req.file.originalname, result => pageTexts
              .map((pageText, index) => pageText.trim() || result.pages[index]?.text || '')
              .join('\n\n'));
            extractedText = ocr.text;
          } catch (ocrError) {
            metadata.ocrStatus = 'failed';
            metadata.ocrError = ocrError.message;
            metadata.ocrText = '';
            metadata.structuredInfo = await analyzeExtractedText(extracted.text);
          }
        }
      } catch (error) {
        if (error.code !== 'PDF_NO_TEXT') throw error;
        await completeOcr(metadata, filePath, req.file.originalname);
        extractedText = metadata.ocrText;
      }
    } else {
      extractedText = await extractOffice(filePath, req.file.originalname);
      metadata.pageCount = null;
      metadata.documentAnalysis = await analyzeExtractedText(extractedText);
    }

    if (extractedText.trim()) await indexExtractedText(metadata, extractedText, metadata.pageCount);
    metadata.status = 'completed';
    if (!image) await removeFile(filePath);
    res.status(201).json({ success: true, document: metadata });
  } catch (error) {
    metadata.status = 'failed';
    metadata.error = error.statusCode ? error.message : 'Document processing failed';
    if (image) imagePaths.set(documentId, filePath);
    else await removeFile(filePath);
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

function preview(req, res, next) {
  const document = documents.get(req.params.id);
  const filePath = imagePaths.get(req.params.id);
  if (!document || document.sessionId !== req.sessionId || !filePath) return res.status(404).json({ success: false, error: 'Image preview not found' });
  res.sendFile(filePath, error => { if (error && !res.headersSent) next(error); });
}

async function retryOcr(req, res, next) {
  const metadata = documents.get(req.params.id);
  const filePath = imagePaths.get(req.params.id);
  if (!metadata || metadata.sessionId !== req.sessionId || !filePath || metadata.fileType !== 'image') {
    return res.status(404).json({ success: false, error: 'Scannable image not found' });
  }
  if (metadata.status === 'processing') return res.status(409).json({ success: false, error: 'This image is already being processed' });
  metadata.status = 'processing';
  metadata.error = null;
  try {
    await deleteDocumentVectors(metadata.id);
    await completeOcr(metadata, filePath, metadata.filename);
    if (metadata.ocrText.trim()) await indexExtractedText(metadata, metadata.ocrText, metadata.pageCount);
    metadata.status = 'completed';
    res.json({ success: true, document: metadata });
  } catch (error) {
    metadata.status = 'failed';
    metadata.error = error.statusCode ? error.message : 'Document processing failed';
    next(error);
  }
}

async function remove(req, res, next) {
  try {
    const document = documents.get(req.params.id);
    if (!document || document.sessionId !== req.sessionId) return res.status(404).json({ success: false, error: 'Document not found' });
    await deleteDocumentVectors(req.params.id);
    const filePath = imagePaths.get(req.params.id);
    if (filePath) await removeFile(filePath);
    imagePaths.delete(req.params.id);
    documents.delete(req.params.id);
    res.json({ success: true, message: 'Document deleted' });
  } catch (error) { next(error); }
}

module.exports = { upload, list, getOne, preview, retryOcr, remove, documents, imagePaths };
