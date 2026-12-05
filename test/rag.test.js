const mockEmbedText = jest.fn(async () => [0.1, 0.2]);
const mockSearchChunks = jest.fn();
const mockGenerateText = jest.fn(async () => 'Document answer and supplementary explanation.');

jest.mock('../backend/services/embeddingService', () => ({ embedText: (...args) => mockEmbedText(...args) }));
jest.mock('../backend/services/vectorService', () => ({ searchChunks: (...args) => mockSearchChunks(...args) }));
jest.mock('../backend/config/gemini', () => ({ generateText: (...args) => mockGenerateText(...args) }));

const { answerQuestion } = require('../backend/services/ragService');

describe('Educational RAG response', () => {
  beforeEach(() => {
    process.env.TOP_K = '5';
    process.env.ENABLE_RERANK = 'false';
    process.env.ENABLE_QUERY_EXPANSION = 'false';
    mockEmbedText.mockClear();
    mockSearchChunks.mockReset();
    mockGenerateText.mockClear();
  });

  test('answers a direct greeting without searching Qdrant Cloud', async () => {
    const result = await answerQuestion('Hi');
    expect(result.answer).toContain('supplementary');
    expect(result.sources).toEqual([]);
  });

  test('requests structured Markdown and separated sections', () => {
    const { SYSTEM_INSTRUCTION } = require('../backend/services/ragService');
    expect(SYSTEM_INSTRUCTION).toContain('clean Markdown');
    expect(SYSTEM_INSTRUCTION).toContain('Document-Supported Information');
    expect(SYSTEM_INSTRUCTION).toContain('Markdown tables');
  });

  test('uses document content and returns source structure', async () => {
    mockSearchChunks.mockResolvedValue([{ id: 'c1', text: 'Fog nodes extend cloud services closer to users.', metadata: { documentId: 'd1', filename: 'fog.pdf', pageNumber: 4 }, score: 0.82 }]);
    const result = await answerQuestion('What is a fog node?', ['d1']);
    expect(result.answer).toContain('Document answer');
    expect(result.sources[0]).toMatchObject({ documentId: 'd1', filename: 'fog.pdf', pageNumber: 4 });
  });

  test('answers from general knowledge when selected documents have no relevant evidence', async () => {
    mockSearchChunks.mockResolvedValue([]);
    const result = await answerQuestion('What is in this PDF?', ['d1']);
    expect(result.answer).toContain('supplementary');
    expect(result.sources).toEqual([]);
    expect(mockGenerateText).toHaveBeenCalledTimes(1);
    expect(mockGenerateText.mock.calls[0][0]).toContain('No relevant content was retrieved');
    expect(mockGenerateText.mock.calls[0][0]).toContain('general knowledge');
  });

  test('answers general questions when the session has no available PDFs without querying the vector store', async () => {
    const result = await answerQuestion('What does the document say?', []);
    expect(result.answer).toContain('supplementary');
    expect(mockEmbedText).not.toHaveBeenCalled();
    expect(mockSearchChunks).not.toHaveBeenCalled();
    expect(mockGenerateText).toHaveBeenCalledTimes(1);
    expect(result.sources).toEqual([]);
  });

  test('drops any search result outside the authorized document IDs', async () => {
    mockSearchChunks.mockResolvedValue([
      { id: 'allowed', text: 'Allowed session document content.', metadata: { documentId: 'd1', filename: 'session.pdf', pageNumber: 1 }, score: 0.9 },
      { id: 'other', text: 'Private content from another session.', metadata: { documentId: 'd2', filename: 'other.pdf', pageNumber: 1 }, score: 0.99 }
    ]);
    const result = await answerQuestion('What does it say?', ['d1']);
    expect(mockGenerateText.mock.calls[0][0]).toContain('Allowed session document content.');
    expect(mockGenerateText.mock.calls[0][0]).not.toContain('Private content from another session.');
    expect(result.sources.map(source => source.documentId)).toEqual(['d1']);
  });

  test('keeps exact-keyword matches below the dense similarity threshold', async () => {
    process.env.RAG_MIN_SCORE = '0.25';
    mockSearchChunks.mockResolvedValue([{
      id: 'exact-code', text: 'RFC 9110 specifies HTTP semantics.',
      metadata: { documentId: 'd1', filename: 'protocols.pdf', pageNumber: 8 },
      score: 0.1, keywordScore: 4.2
    }]);
    const result = await answerQuestion('What does RFC 9110 specify?', ['d1']);
    expect(mockGenerateText.mock.calls[0][0]).toContain('RFC 9110 specifies HTTP semantics.');
    expect(result.sources[0].pageNumber).toBe(8);
  });

  test('allows general knowledge when PDF contains only A1 question text', async () => {
    mockSearchChunks.mockResolvedValue([{ id: 'c1', text: 'A1. When a node is said to be a fog node?', metadata: { documentId: 'd1', filename: 'fog.pdf', pageNumber: 2 }, score: 0.88 }]);
    const result = await answerQuestion('Give me the answer for A1 in the fog computing PDF');
    const prompt = mockGenerateText.mock.calls[0][0];
    expect(prompt).toContain('A1');
    expect(prompt).toContain('A1. When a node');
    expect(prompt).toContain('Supplementary explanation');
    expect(result.sources.length).toBeGreaterThan(0);
  });

  test('allows general knowledge for incomplete context even when a document subset is selected', async () => {
    mockSearchChunks.mockResolvedValue([{ id: 'c2', text: 'Fog computing reduces latency near edge devices.', metadata: { documentId: 'd1', filename: 'fog.pdf', pageNumber: 5 }, score: 0.50 }]);
    await answerQuestion('Explain the benefits of fog computing', ['d1']);
    const prompt = mockGenerateText.mock.calls[0][0];
    expect(prompt).toContain('Supplementary explanation (general knowledge)');
    expect(prompt).toContain('already been restricted to this user\'s session and selected files');
  });

  test('answers unrelated questions from general knowledge without inventing PDF sources', async () => {
    mockSearchChunks.mockResolvedValue([]);
    const result = await answerQuestion('Explain quantum chemistry', ['d1']);
    expect(mockGenerateText).toHaveBeenCalledTimes(1);
    expect(mockGenerateText.mock.calls[0][0]).toContain('No relevant content was retrieved');
    expect(result.sources).toEqual([]);
  });

  test('retries a refusal-like answer so Gemini supplements question-only PDF context', async () => {
    mockSearchChunks.mockResolvedValue([{ id: 'c1', text: 'A1. When a node is said to be a fog node?', metadata: { documentId: 'd1', filename: 'fog.pdf', pageNumber: 1 }, score: 0.88 }]);
    mockGenerateText
      .mockResolvedValueOnce('The document only contains the question and does not provide the answer.')
      .mockResolvedValueOnce('Direct answer: A fog node is a node that provides fog-computing services near edge devices.\n\nSupplementary explanation (general knowledge): ...');

    const result = await answerQuestion('Explain A1');

    expect(mockGenerateText).toHaveBeenCalledTimes(2);
    expect(mockGenerateText.mock.calls[1][0]).toContain('complete educational answer');
    expect(result.answer).toContain('Supplementary explanation');
  });

  test('uses the single structured Gemini scoring call to rerank a wider candidate pool', async () => {
    process.env.ENABLE_RERANK = 'true';
    process.env.TOP_K = '1';
    mockSearchChunks.mockResolvedValue([
      { id: 'weak', text: 'General cloud computing overview.', metadata: { documentId: 'd1', filename: 'notes.pdf', pageNumber: 1 }, score: 0.9 },
      { id: 'strong', text: 'Fog computing places compute nodes close to users.', metadata: { documentId: 'd1', filename: 'notes.pdf', pageNumber: 2 }, score: 0.7 }
    ]);
    mockGenerateText
      .mockResolvedValueOnce('{"scores":[{"id":"weak","score":2},{"id":"strong","score":9}]}')
      .mockResolvedValueOnce('Fog computing places compute nodes close to users.');

    const result = await answerQuestion('What is a fog node?', ['d1']);
    expect(mockSearchChunks.mock.calls[0][1]).toBe(Number(process.env.RERANK_CANDIDATES || 15));
    expect(mockGenerateText).toHaveBeenCalledTimes(2);
    expect(mockGenerateText.mock.calls[0][0]).toContain('Score each chunk');
    expect(result.sources[0].pageNumber).toBe(2);
  });

  test('expands complex questions with one Gemini query call and embeds the returned subqueries', async () => {
    process.env.ENABLE_QUERY_EXPANSION = 'true';
    mockSearchChunks.mockResolvedValue([]);
    mockGenerateText
      .mockResolvedValueOnce('{"queries":["edge computing latency","cloud computing scalability"]}')
      .mockResolvedValueOnce('The documents contain no relevant context.');

    await answerQuestion('Compare edge and cloud computing. How do latency and scalability differ?');
    expect(mockGenerateText.mock.calls[0][0]).toContain('Create 2 or 3 concise');
    expect(mockGenerateText).toHaveBeenCalledTimes(2);
    expect(mockEmbedText.mock.calls.map(call => call[0])).toEqual(expect.arrayContaining(['edge computing latency', 'cloud computing scalability']));
    expect(mockSearchChunks).toHaveBeenCalledTimes(3);
  });

  test('deterministically expands exam labels without an LLM expansion call', async () => {
    mockSearchChunks.mockResolvedValue([]);
    await answerQuestion('Explain A1');
    const embeddedQueries = mockEmbedText.mock.calls.map(call => call[0]);
    expect(embeddedQueries).toEqual(expect.arrayContaining(['A1', 'Q1', 'Question 1', 'A 1']));
    expect(mockGenerateText.mock.calls[0][0]).toContain('NO RELEVANT DOCUMENT CONTEXT');
  });
});
