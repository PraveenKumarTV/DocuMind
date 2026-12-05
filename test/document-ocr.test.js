jest.mock('../backend/services/ocrService', () => ({
  parseWithOcrSpace: jest.fn(async () => ({ text: 'Invoice 1001\nTotal: $42.00', pageCount: 1, status: 'completed', error: null }))
}));
jest.mock('../backend/services/documentAnalysisService', () => ({
  analyzeExtractedText: jest.fn(async () => ({ title: 'Invoice 1001', documentType: 'Invoice', amountsAndCurrencies: ['$42.00'] }))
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
const { parseWithOcrSpace } = require('../backend/services/ocrService');
const { documents, imagePaths } = require('../backend/controllers/documentController');
const sessionId = '6ba7b810-9dad-41d1-80b4-00c04fd430c8';

describe('image document upload', () => {
  afterEach(async () => {
    for (const [id, document] of documents) {
      if (document.fileType !== 'image') continue;
      await request(app).delete(`/api/documents/${id}`).set('X-Documind-Session', sessionId);
    }
    parseWithOcrSpace.mockClear();
  });

  test('runs OCR, analyzes and indexes OCR text, and serves the original image by session', async () => {
    const upload = await request(app)
      .post('/api/documents/upload')
      .set('X-Documind-Session', sessionId)
      .attach('pdf', Buffer.from('fake image data'), { filename: 'invoice.png', contentType: 'image/png' });

    expect(upload.status).toBe(201);
    expect(parseWithOcrSpace).toHaveBeenCalledTimes(1);
    expect(upload.body.document).toMatchObject({
      filename: 'invoice.png', fileType: 'image', status: 'completed',
      ocrText: 'Invoice 1001\nTotal: $42.00',
      structuredInfo: { documentType: 'Invoice' }, chunkCount: expect.any(Number)
    });

    const imageId = upload.body.document.id;
    const preview = await request(app).get(`/api/documents/${imageId}/preview`).set('X-Documind-Session', sessionId);
    expect(preview.status).toBe(200);
    expect(preview.headers['content-type']).toMatch(/image\/png/);
    const unauthorized = await request(app).get(`/api/documents/${imageId}/preview`).set('X-Documind-Session', '6ba7b811-9dad-41d1-80b4-00c04fd430c8');
    expect(unauthorized.status).toBe(404);
    expect(imagePaths.has(imageId)).toBe(true);
  });

  test('rejects unsupported WEBP at the upload boundary', async () => {
    const response = await request(app)
      .post('/api/documents/upload')
      .set('X-Documind-Session', sessionId)
      .attach('pdf', Buffer.from('webp'), { filename: 'scan.webp', contentType: 'image/webp' });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/WEBP.*not supported/i);
    expect(parseWithOcrSpace).not.toHaveBeenCalled();
  });
});