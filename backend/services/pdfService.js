const fs = require('fs/promises');
const pdfParse = require('pdf-parse');

async function extractPdf(filePath) {
  const buffer = await fs.readFile(filePath);
  let result;
  const pageTexts = [];
  const renderPage = async pageData => {
    const textContent = await pageData.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
    let lastY;
    let text = '';
    for (const item of textContent.items) {
      const currentY = item.transform?.[5];
      if (lastY === currentY || !lastY || currentY == null) text += item.str || '';
      else text += `\n${item.str || ''}`;
      lastY = currentY;
    }
    pageTexts.push(text);
    return text;
  };
  try { result = await pdfParse(buffer, { pagerender: renderPage }); } catch (error) {
    const e = new Error('The uploaded PDF is corrupted or unreadable'); e.statusCode = 400; throw e;
  }
  const text = (result.text || '').replace(/\r\n/g, '\n').trim();
  if (!text) {
    const e = new Error('This PDF has no extractable text and requires OCR.');
    e.statusCode = 400;
    e.code = 'PDF_NO_TEXT';
    throw e;
  }
  return { text, pageCount: result.numpages || null, pageTexts };
}

async function removeFile(filePath) {
  if (!filePath) return;
  await fs.unlink(filePath).catch(() => {});
}

module.exports = { extractPdf, removeFile };
