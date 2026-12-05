jest.mock('../backend/services/officeService', () => ({
  extractOffice: jest.fn(async (_filePath, filename) => `Extracted text for ${filename}.\nA row with content.`),
  categoryForExtension: filename => {
    const extension = filename.split('.').pop().toLowerCase();
    if (['docx', 'odt'].includes(extension)) return 'word';
    if (['xlsx', 'ods', 'csv'].includes(extension)) return 'spreadsheet';
    if (['pptx', 'odp'].includes(extension)) return 'presentation';
    return 'document';
  }
}));
jest.mock('../backend/services/documentAnalysisService', () => ({
  analyzeExtractedText: jest.fn(async () => ({ title: 'Extracted document', documentType: 'Report' }))
}));
jest.mock('../backend/services/embeddingService', () => ({ embedText: jest.fn(async () => [0.1, 0.2]) }));
jest.mock('../backend/services/vectorService', () => ({
  insertChunks: jest.fn(async () => {}),
  getIndexedChunkIndexes: jest.fn(async () => new Set()),
  deleteDocumentVectors: jest.fn(async () => {})
}));

process.env.GEMINI_API_KEY = 'test';
const request = require('supertest');
const app = require('../backend/server');
const { extractOffice } = require('../backend/services/officeService');
const { documents } = require('../backend/controllers/documentController');
const sessionId = '6ba7b810-9dad-41d1-80b4-00c04fd430c8';

const samples = [
  ['report.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'word'],
  ['budget.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'spreadsheet'],
  ['data.csv', 'text/csv', 'spreadsheet'],
  ['slides.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'presentation'],
  ['notes.odt', 'application/vnd.oasis.opendocument.text', 'word'],
  ['deck.odp', 'application/vnd.oasis.opendocument.presentation', 'presentation']
];

describe('Office document upload and indexing', () => {
  afterEach(async () => {
    for (const [id, document] of documents) {
      if (!['word', 'spreadsheet', 'presentation'].includes(document.fileType)) continue;
      await request(app).delete(`/api/documents/${id}`).set('X-Documind-Session', sessionId);
    }
    extractOffice.mockClear();
  });

  test.each(samples)('accepts and indexes %s', async (filename, contentType, fileType) => {
    const response = await request(app)
      .post('/api/documents/upload')
      .set('X-Documind-Session', sessionId)
      .attach('pdf', Buffer.from('mock Office file'), { filename, contentType });

    expect(response.status).toBe(201);
    expect(response.body.document).toMatchObject({ filename, fileType, status: 'completed', chunkCount: expect.any(Number) });
    expect(extractOffice).toHaveBeenCalledWith(expect.any(String), filename);
  });

  test('rejects legacy Word format with supported-format guidance', async () => {
    const response = await request(app)
      .post('/api/documents/upload')
      .set('X-Documind-Session', sessionId)
      .attach('pdf', Buffer.from('legacy file'), { filename: 'legacy.doc', contentType: 'application/msword' });

    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/DOCX\/ODT.*XLSX\/ODS\/CSV.*PPTX\/ODP/i);
    expect(extractOffice).not.toHaveBeenCalled();
  });
});
