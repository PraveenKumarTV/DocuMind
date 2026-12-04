const STRUCTURAL_START = /^\s*(?:(?:chapter|section|unit|module|part)\s+[\w.-]+|(?:A|Q)\s*-?\s*\d+\b|\d+(?:\.\d+)*\s+[A-Z][^.!?]{0,100}|[A-Z][A-Z\s&,:()/-]{3,80})\s*[:.)-]?\s*$/i;

function isHeading(text) {
  const line = text.trim().split('\n')[0].trim();
  if (line.length > 110) return false;
  if (/^(?:(?:chapter|section|unit|module|part)\s+[\w.-]+|(?:A|Q)\s*-?\s*\d+\b)/i.test(line)) return true;
  if (/^\d+(?:\.\d+)*\s+[A-Z][^.!?]{0,100}$/.test(line)) return true;
  return /[A-Z]/.test(line) && line === line.toUpperCase() && STRUCTURAL_START.test(line);
}

function characterWindows(text, chunkSize, overlap) {
  const chunks = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + chunkSize, text.length);
    if (end < text.length) {
      const boundary = text.lastIndexOf(' ', end);
      if (boundary > start + chunkSize * 0.6) end = boundary;
    }
    const chunk = text.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end >= text.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

function splitOversized(text, chunkSize, overlap) {
  const sentences = text.match(/[^.!?]+(?:[.!?]+["')\]]*|$)/g) || [text];
  const parts = [];
  let buffer = '';
  for (const sentence of sentences) {
    const piece = sentence.trim();
    if (!piece) continue;
    if (buffer && `${buffer} ${piece}`.length > chunkSize) {
      parts.push(buffer);
      buffer = '';
    }
    if (piece.length > chunkSize) {
      if (buffer) parts.push(buffer);
      parts.push(...characterWindows(piece, chunkSize, overlap));
      buffer = '';
    } else buffer = buffer ? `${buffer} ${piece}` : piece;
  }
  if (buffer) parts.push(buffer);
  return parts;
}

function splitTableRows(paragraph, chunkSize, overlap) {
  const rows = paragraph.split('\n').map(line => line.trim()).filter(Boolean);
  const tableRows = rows.filter(line => line.includes('|') || line.includes('\t') || line.split(/\s{2,}/).length >= 3);
  if (tableRows.length < 2) return null;
  const chunks = [];
  let current = '';
  for (const row of rows) {
    const pieces = row.length > chunkSize ? characterWindows(row, chunkSize, overlap) : [row];
    for (const piece of pieces) {
      if (current && `${current}\n${piece}`.length > chunkSize) {
        chunks.push(current);
        current = '';
      }
      current = current ? `${current}\n${piece}` : piece;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

// Prefer heading/question/paragraph/sentence boundaries; character windows are
// reserved for a single unusually long sentence or unstructured text.
function splitText(text, chunkSize = Number(process.env.CHUNK_SIZE || 1000), overlap = Number(process.env.CHUNK_OVERLAP || 200)) {
  chunkSize = Math.max(100, Number(chunkSize));
  overlap = Math.min(Math.max(0, Number(overlap)), chunkSize - 1);
  const normalized = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const structural = normalized.replace(/\n\s*(?=(?:Chapter|Section|Unit|Module|Part)\s+[\w.-]+\b|(?:A|Q)\s*-?\s*\d+\b|\d+(?:\.\d+)*\s+[A-Z])/gi, '\n\n');
  const paragraphs = structural.split(/\n\s*\n+/).map(value => value.trim()).filter(Boolean);
  const blocks = paragraphs.flatMap(paragraph => {
    const tableChunks = splitTableRows(paragraph, chunkSize, overlap);
    if (tableChunks) return tableChunks;
    return paragraph.length > chunkSize ? splitOversized(paragraph, chunkSize, overlap) : [paragraph];
  });
  const chunks = [];
  let current = '';
  for (const block of blocks) {
    if (isHeading(block)) {
      if (current) chunks.push(current);
      current = block;
      continue;
    }
    if (current && `${current}\n\n${block}`.length > chunkSize) {
      chunks.push(current);
      current = '';
    }
    if (block.length > chunkSize) chunks.push(...splitText(block, chunkSize, overlap));
    else current = current ? `${current}\n\n${block}` : block;
  }
  if (current) chunks.push(current);
  return chunks;
}

function chunkDocument(documentId, filename, text, pageCount = null) {
  // pdf-parse commonly separates pages with form-feed characters.
  const pages = String(text || '').split(/\f+/);
  const chunks = [];
  let chunkIndex = 0;
  let sectionTitle = null;
  pages.forEach((pageText, pageOffset) => {
    if (!pageText.trim()) return;
    const pageNumber = pageCount ? pageOffset + 1 : null;
    for (const content of splitText(pageText)) {
      const firstLine = content.split('\n')[0].trim();
      if (isHeading(firstLine)) sectionTitle = firstLine.replace(/[:.)-]+$/, '').trim();
      const section = isHeading(firstLine) ? firstLine.replace(/[:.)-]+$/, '').trim() : sectionTitle;
      const pageLabel = pageNumber == null ? 'unknown' : pageNumber;
      const embeddingText = `[Document: ${filename || 'Unknown file'} | Section: ${section || 'Unspecified'} | Page: ${pageLabel}]\n${content}`;
      chunks.push({
        id: `${documentId}_chunk_${chunkIndex}`,
        documentId,
        filename,
        pageNumber,
        chunkIndex,
        text: content,
        sectionTitle: section,
        embeddingText
      });
      chunkIndex += 1;
    }
  });
  if (!chunks.length) {
    const error = new Error('The PDF contains no extractable text. Scanned PDFs require OCR, which is not supported in this version.');
    error.statusCode = 400;
    throw error;
  }
  return chunks;
}

module.exports = { splitText, chunkDocument };
