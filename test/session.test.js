const { randomUUID } = require('crypto');
const mockAnswerQuestion = jest.fn(async () => ({ answer: 'Scoped answer', sources: [] }));
jest.mock('../backend/services/ragService', () => ({ answerQuestion: (...args) => mockAnswerQuestion(...args) }));

const request = require('supertest');
const app = require('../backend/server');
const { documents } = require('../backend/controllers/documentController');
const { conversations } = require('../backend/controllers/chatController');

const sessionA = randomUUID();
const sessionB = randomUUID();
const documentA = randomUUID();
const documentB = randomUUID();
const processingDocument = randomUUID();

describe('session document isolation', () => {
  beforeEach(() => {
    documents.clear();
    conversations.clear();
    mockAnswerQuestion.mockClear();
    documents.set(documentA, { id: documentA, sessionId: sessionA, filename: 'session-a.pdf', status: 'completed', uploadedAt: '2026-12-01T10:00:00.000Z' });
    documents.set(documentB, { id: documentB, sessionId: sessionB, filename: 'session-b.pdf', status: 'completed', uploadedAt: '2026-12-01T11:00:00.000Z' });
    documents.set(processingDocument, { id: processingDocument, sessionId: sessionA, filename: 'processing.pdf', status: 'processing', uploadedAt: '2026-12-01T12:00:00.000Z' });
  });

  test('lists only documents uploaded by the requesting session', async () => {
    const response = await request(app)
      .get('/api/documents')
      .set('X-Documind-Session', sessionA);

    expect(response.status).toBe(200);
    expect(response.body.documents.map(document => document.id)).toEqual([processingDocument, documentA]);
  });

  test('limits chat to completed documents from the current session, even if other IDs are requested', async () => {
    const response = await request(app)
      .post('/api/chat')
      .set('X-Documind-Session', sessionA)
      .send({ question: 'Answer from my uploads', documentIds: [documentA, documentB, processingDocument] });

    expect(response.status).toBe(200);
    expect(mockAnswerQuestion).toHaveBeenCalledWith('Answer from my uploads', [documentA]);
  });

  test('uses only this session’s completed uploads by default', async () => {
    const response = await request(app)
      .post('/api/chat')
      .set('X-Documind-Session', sessionB)
      .send({ question: 'Answer from my uploads' });

    expect(response.status).toBe(200);
    expect(mockAnswerQuestion).toHaveBeenCalledWith('Answer from my uploads', [documentB]);
  });

  test('does not allow a session to delete another session’s document', async () => {
    const response = await request(app)
      .delete(`/api/documents/${documentB}`)
      .set('X-Documind-Session', sessionA);

    expect(response.status).toBe(404);
    expect(documents.has(documentB)).toBe(true);
  });

  test('keeps conversation history private to its session', async () => {
    const conversationId = randomUUID();
    await request(app)
      .post('/api/chat')
      .set('X-Documind-Session', sessionA)
      .send({ question: 'Session A question', conversationId });

    const ownHistory = await request(app)
      .get(`/api/chat/${conversationId}`)
      .set('X-Documind-Session', sessionA);
    const otherHistory = await request(app)
      .get(`/api/chat/${conversationId}`)
      .set('X-Documind-Session', sessionB);

    expect(ownHistory.status).toBe(200);
    expect(otherHistory.status).toBe(404);
  });
});
