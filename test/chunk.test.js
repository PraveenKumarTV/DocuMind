process.env.CHUNK_SIZE='100'; process.env.CHUNK_OVERLAP='20';
const { splitText, chunkDocument } = require('../backend/services/chunkService');

describe('text chunking', () => {
  test('creates overlapping chunks and avoids empties', () => {
    const chunks = splitText('A'.repeat(220), 100, 20);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every(chunk => chunk.length > 0)).toBe(true);
  });
  test('rejects documents with no extractable text', () => {
    expect(() => chunkDocument('doc-1', 'scan.pdf', '   ', 2)).toThrow(/no extractable text/);
  });
  test('preserves headings and exam labels with contextual embedding text', () => {
    const chunks = chunkDocument('doc-2', 'exam.pdf', 'Chapter 1: Fog Computing\n\nFog computing places services near users.\n\nA1. Define a fog node and state its purpose.', 1);
    expect(chunks[0].sectionTitle).toMatch(/Chapter 1/);
    expect(chunks.some(chunk => chunk.text.includes('A1.'))).toBe(true);
    expect(chunks.every(chunk => chunk.embeddingText.includes('Document: exam.pdf'))).toBe(true);
    expect(chunks.every(chunk => chunk.embeddingText.includes('Page: 1'))).toBe(true);
    expect(chunks.every(chunk => chunk.embeddingText.includes('Section:'))).toBe(true);
    expect(chunks.every(chunk => chunk.text === chunk.embeddingText.split('\n').slice(1).join('\n'))).toBe(true);
  });
  test('uses character windows only for oversized unstructured text', () => {
    const chunks = splitText('x'.repeat(260), 100, 20);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every(chunk => chunk.length <= 100)).toBe(true);
  });
  test('keeps extracted table rows intact when packing chunks', () => {
    const rows = [
      '| ID | Name | Explanation |',
      '| 101 | Alpha | A complete first row about latency. |',
      '| 102 | Beta | A complete second row about throughput. |'
    ];
    const chunks = splitText(rows.join('\n'), 100, 20);
    expect(chunks.join('\n')).toContain(rows[1]);
    expect(chunks.join('\n')).toContain(rows[2]);
    expect(chunks.every(chunk => chunk.split('\n').every(line => line.length <= 100))).toBe(true);
  });
});
