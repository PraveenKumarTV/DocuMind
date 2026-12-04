const fixture = require('./fixtures/rag-evaluation.json');

const mockEmbedText = jest.fn(async () => [0.2, 0.4]);
const mockSearchChunks = jest.fn();
const mockGenerateText = jest.fn(async () => 'Fog computing places services near users, reducing latency.');
jest.mock('../backend/services/embeddingService', () => ({ embedText: (...args) => mockEmbedText(...args) }));
jest.mock('../backend/services/vectorService', () => ({ searchChunks: (...args) => mockSearchChunks(...args) }));
jest.mock('../backend/config/gemini', () => ({ generateText: (...args) => mockGenerateText(...args) }));

const { answerQuestion } = require('../backend/services/ragService');

function retrievalMetrics(cases, k) {
  const hits = cases.map(testCase => {
    const index = testCase.ranked.findIndex(source => source.documentId === testCase.expectedDocument && source.pageNumber === testCase.expectedPage);
    return { hit: index >= 0 && index < k, reciprocalRank: index >= 0 && index < k ? 1 / (index + 1) : 0 };
  });
  return {
    recallAtK: hits.filter(item => item.hit).length / Math.max(1, hits.length),
    mrr: hits.reduce((sum, item) => sum + item.reciprocalRank, 0) / Math.max(1, hits.length)
  };
}

function answerTermCoverage(answer, terms) {
  if (!terms.length) return null;
  const normalized = answer.toLowerCase();
  return terms.filter(term => normalized.includes(term.toLowerCase())).length / terms.length;
}

describe('offline RAG evaluation', () => {
  beforeAll(() => {
    process.env.ENABLE_RERANK = 'false';
    process.env.ENABLE_QUERY_EXPANSION = 'false';
  });

  beforeEach(() => {
    mockEmbedText.mockClear();
    mockSearchChunks.mockReset();
    mockGenerateText.mockReset();
    mockGenerateText.mockResolvedValue('Fog computing places services near users, reducing latency.');
  });

  test('fixture covers the requested question categories and computes Recall@K/MRR', () => {
    expect(fixture).toHaveLength(12);
    for (const type of ['factual', 'exact-keyword', 'exam-label', 'comparison', 'unanswerable']) {
      expect(fixture.some(item => item.type === type)).toBe(true);
    }
    const scored = fixture.filter(item => item.expectedDocument).map((item, index) => {
      const expectedRank = index % 4;
      const distractors = Array.from({ length: expectedRank }, (_, rank) => ({ documentId: `distractor-${rank}`, pageNumber: 99 }));
      return { ...item, ranked: [...distractors, { documentId: item.expectedDocument, pageNumber: item.expectedPage }] };
    });
    const metrics = retrievalMetrics(scored, 3);
    expect(metrics.recallAtK).toBeCloseTo(9 / 11);
    expect(metrics.mrr).toBeCloseTo(0.5);
    console.log(`RAG evaluation fixture: ${scored.length} answerable queries; Recall@3=${metrics.recallAtK.toFixed(3)}, MRR=${metrics.mrr.toFixed(3)} (deterministic offline ranking)`);
  });

  test('reports answer relevance separately from retrieval metrics', () => {
    const answer = 'MQTT telemetry uses a lightweight publish-subscribe protocol.';
    expect(answerTermCoverage(answer, ['mqtt', 'telemetry'])).toBe(1);
    expect(answerTermCoverage(answer, ['mqtt', 'consistency'])).toBe(0.5);
  });

  test('strict selected-only mode refuses without evidence and returns no fabricated citations', async () => {
    mockSearchChunks.mockResolvedValue([]);
    const result = await answerQuestion(fixture.find(item => item.id === 'out-of-scope').question, ['session-doc']);
    expect(result.answer).toMatch(/selected PDFs do not provide enough relevant information/i);
    expect(result.sources).toEqual([]);
    expect(mockGenerateText).not.toHaveBeenCalled();
  });

  test('answers supported factual cases and returns only retrieved source citations', async () => {
    const sample = fixture[0];
    mockSearchChunks.mockResolvedValue([{
      id: 'fixture-chunk', text: 'Fog computing places services near users, reducing latency.',
      metadata: { documentId: sample.expectedDocument, filename: 'fog-notes.pdf', pageNumber: sample.expectedPage }, score: 0.9
    }]);
    const result = await answerQuestion(sample.question, [sample.expectedDocument]);
    expect(answerTermCoverage(result.answer, sample.answerTerms)).toBeGreaterThan(0.5);
    expect(result.sources).toEqual([expect.objectContaining({ documentId: sample.expectedDocument, pageNumber: sample.expectedPage })]);
    expect(result.sources.every(source => source.documentId === sample.expectedDocument)).toBe(true);
  });
});
