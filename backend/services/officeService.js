const fs = require('fs/promises');
const path = require('path');
const yauzl = require('yauzl');
const officeParser = require('officeparser');

const officeExtensions = new Set(['.docx', '.pptx', '.xlsx', '.odt', '.odp', '.ods']);
const maxExtractedCharacters = () => {
  const configured = Number(process.env.MAX_EXTRACTED_TEXT_CHARS || 1000000);
  return Number.isFinite(configured) && configured > 0 ? configured : 1000000;
};

function officeError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.expose = true;
  return error;
}

function configuredNumber(name, fallback, minimum = 1) {
  const value = Number(process.env[name] || fallback);
  return Number.isFinite(value) && value >= minimum ? value : fallback;
}

function validateOfficeArchive(filePath) {
  const maxEntries = configuredNumber('OFFICE_MAX_ZIP_ENTRIES', 2000);
  const maxUncompressedBytes = configuredNumber('OFFICE_MAX_UNCOMPRESSED_MB', 100) * 1024 * 1024;

  return new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true, autoClose: true }, (openError, zipFile) => {
      if (openError) return reject(officeError('This Office document is corrupted or is not a valid supported file.'));
      let count = 0;
      let totalBytes = 0;
      let settled = false;
      const fail = message => {
        if (settled) return;
        settled = true;
        zipFile.close();
        reject(officeError(message, 413));
      };
      zipFile.on('error', () => {
        if (settled) return;
        settled = true;
        reject(officeError('This Office document is corrupted or is not a valid supported file.'));
      });
      zipFile.on('entry', entry => {
        if (settled) return;
        count += 1;
        totalBytes += Number(entry.uncompressedSize) || 0;
        if (count > maxEntries) return fail(`Office archive contains too many files (limit: ${maxEntries}).`);
        if (totalBytes > maxUncompressedBytes) return fail(`Office archive expands beyond the ${Math.round(maxUncompressedBytes / 1024 / 1024)} MB safety limit.`);
        zipFile.readEntry();
      });
      zipFile.on('end', () => {
        if (settled) return;
        settled = true;
        resolve();
      });
      zipFile.readEntry();
    });
  });
}

async function extractCsv(filePath) {
  const buffer = await fs.readFile(filePath);
  if (buffer.includes(0)) throw officeError('CSV file must be plain UTF-8 text.');
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!text) throw officeError('This spreadsheet contains no extractable text.');
  return text;
}

async function extractOffice(filePath, filename) {
  const extension = path.extname(filename).toLowerCase();
  if (extension !== '.csv' && !officeExtensions.has(extension)) {
    throw officeError('Unsupported Office format. Use DOCX, XLSX, PPTX, ODT, ODS, ODP, or CSV. Legacy DOC/XLS/PPT and macro-enabled files are not supported.');
  }

  let text;
  if (extension === '.csv') {
    text = await extractCsv(filePath);
  } else {
    await validateOfficeArchive(filePath);
    try {
      text = await officeParser.parseOfficeAsync(filePath, {
        ignoreNotes: false,
        newlineDelimiter: '\n'
      });
    } catch {
      throw officeError('This Office document could not be read. Verify that it is not corrupted, encrypted, or password-protected.');
    }
  }

  const normalized = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) throw officeError('This document contains no extractable text.');
  const limit = maxExtractedCharacters();
  if (normalized.length > limit) {
    throw officeError(`Extracted text exceeds the ${limit.toLocaleString()} character limit. Simplify the document or increase MAX_EXTRACTED_TEXT_CHARS.`, 413);
  }
  return normalized;
}

function categoryForExtension(filename) {
  const extension = path.extname(filename).toLowerCase();
  if (['.jpg', '.jpeg', '.png', '.bmp', '.tif', '.tiff', '.gif'].includes(extension)) return 'image';
  if (extension === '.pdf') return 'pdf';
  if (['.docx', '.odt'].includes(extension)) return 'word';
  if (['.xlsx', '.ods', '.csv'].includes(extension)) return 'spreadsheet';
  if (['.pptx', '.odp'].includes(extension)) return 'presentation';
  return 'document';
}

module.exports = { extractOffice, categoryForExtension, officeExtensions, maxExtractedCharacters };
