const fs = require('fs/promises');
const os = require('os');
const path = require('path');
jest.mock('pdf-parse', () => jest.fn(async (_buffer, options) => {
  const page = { getTextContent: async () => ({ items: [
    { str: 'Native PDF text', transform: [1, 0, 0, 1, 0, 720] },
    { str: 'continues', transform: [1, 0, 0, 1, 0, 720] },
    { str: 'Next line', transform: [1, 0, 0, 1, 0, 700] }
  ] }) };
  const text = await options.pagerender(page);
  return { text, numpages: 1 };
}));
const { extractPdf } = require('../backend/services/pdfService');

describe('PDF extraction', () => {
  test('preserves native extraction and returns individual page text', async () => {
    const filePath = path.join(os.tmpdir(), `documind-pdf-${Date.now()}.pdf`);
    await fs.writeFile(filePath, Buffer.from('mock PDF contents'));
    try {
      const result = await extractPdf(filePath);
      expect(result.text).toContain('Native PDF text');
      expect(result.pageCount).toBe(1);
      expect(result.pageTexts).toHaveLength(1);
      expect(result.pageTexts[0]).toContain('Native PDF text');
    } finally { await fs.rm(filePath, { force: true }); }
  });
});