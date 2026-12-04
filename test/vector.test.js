const mockSearch = jest.fn();
const mockScroll = jest.fn();
const mockClient = {
  collectionExists: jest.fn(async () => ({ exists: true })),
  getCollection: jest.fn(async () => ({ config: { params: { vectors: { size: 2 } } }, payload_schema: { documentId: {} } })),
  createCollection: jest.fn(),
  upsert: jest.fn(async (name, request) => request),
  search: (...args) => mockSearch(...args),
  scroll: (...args) => mockScroll(...args)
};
jest.mock('../backend/config/qdrant', () => ({ getQdrantClient: () => mockClient }));

const { searchHybridChunks, insertChunks } = require('../backend/services/vectorService');

function point(id, documentId, text, pageNumber) {
  return { id, payload: { documentId, filename: `${documentId}.pdf`, text, pageNumber, chunkIndex: pageNumber } };
}

describe('hybrid Qdrant retrieval', () => {
  beforeEach(() => {
    mockSearch.mockReset();
    mockScroll.mockReset();
    mockSearch.mockResolvedValue([
      { id: 'semantic', score: 0.95, payload: point('semantic', 'd1', 'General introduction to cloud systems.', 1).payload },
      { id: 'exact', score: 0.6, payload: point('exact', 'd1', 'MQTT telemetry uses publish subscribe messaging.', 3).payload }
    ]);
    mockScroll.mockResolvedValue({
      points: [
        point('semantic', 'd1', 'General introduction to cloud systems.', 1),
        point('exact', 'd1', 'MQTT telemetry uses publish subscribe messaging.', 3),
        point('private', 'd2', 'MQTT telemetry private session record.', 4)
      ], next_page_offset: null
    });
  });

  test('fuses dense and BM25 rankings using RRF and applies the same session filter', async () => {
    const results = await searchHybridChunks([0.1, 0.2], 'MQTT telemetry', 5, ['d1']);
    expect(results[0].id).toBe('exact');
    expect(results.find(result => result.id === 'exact').keywordScore).toBeGreaterThan(0);
    expect(mockSearch.mock.calls[0][1].filter).toEqual({ must: [{ key: 'documentId', match: { value: 'd1' } }] });
    expect(mockScroll.mock.calls[0][1].filter).toEqual({ must: [{ key: 'documentId', match: { value: 'd1' } }] });
    expect(results.every(result => result.metadata.documentId === 'd1')).toBe(true);
  });

  test('returns no results for an explicitly empty document allowlist', async () => {
    await expect(searchHybridChunks([0.1, 0.2], 'MQTT', 5, [])).resolves.toEqual([]);
    expect(mockSearch).not.toHaveBeenCalled();
    expect(mockScroll).not.toHaveBeenCalled();
  });

  test('keeps deterministic point IDs and does not recreate an existing collection', async () => {
    const chunk = { documentId: 'stable-doc', filename: 'stable.pdf', text: 'Raw text', sectionTitle: 'Overview', chunkIndex: 0, pageNumber: 1 };
    await insertChunks([chunk], [[0.1, 0.2]]);
    await insertChunks([chunk], [[0.1, 0.2]]);
    const firstId = mockClient.upsert.mock.calls[0][1].points[0].id;
    const secondId = mockClient.upsert.mock.calls[1][1].points[0].id;
    expect(firstId).toBe(secondId);
    expect(mockClient.upsert.mock.calls[0][1].points[0].payload).toMatchObject({ text: 'Raw text', sectionTitle: 'Overview' });
    expect(mockClient.createCollection).not.toHaveBeenCalled();
  });
});
