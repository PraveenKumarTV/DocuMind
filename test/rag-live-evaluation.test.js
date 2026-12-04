require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const runLive = process.env.RUN_LIVE_EVAL === 'true';
const { answerQuestion } = require('../backend/services/ragService');

(runLive ? describe : describe.skip)('optional live RAG evaluation', () => {
  test('reports retrieval, faithfulness, and answer relevance for configured cases', async () => {
    let cases;
    try { cases = JSON.parse(process.env.RAG_EVAL_LIVE_CASES || '[]'); } catch { cases = []; }
    if (!Array.isArray(cases) || !cases.length) {
      throw new Error('Set RAG_EVAL_LIVE_CASES to a JSON array of {question, documentIds, expectedDocumentId, expectedPageNumber, answerTerms} cases.');
    }

    const results = [];
    for (const item of cases) {
      const output = await answerQuestion(item.question, item.documentIds);
      const sourceIndex = output.sources.findIndex(source => source.documentId === item.expectedDocumentId
        && (item.expectedPageNumber == null || source.pageNumber === item.expectedPageNumber));
      const expectedFound = sourceIndex >= 0;
      const hasTerms = Array.isArray(item.answerTerms) && item.answerTerms.length
        ? item.answerTerms.filter(term => output.answer.toLowerCase().includes(String(term).toLowerCase())).length / item.answerTerms.length
        : null;
      const isRefusal = /do not provide enough relevant information|do not contain enough information|unable to find/i.test(output.answer);
      const faithful = expectedFound ? output.sources.every(source => item.documentIds.includes(source.documentId))
        : output.sources.length === 0 && isRefusal;
      results.push({ hit: expectedFound, reciprocalRank: expectedFound ? 1 / (sourceIndex + 1) : 0, faithful, relevance: hasTerms });
    }

    const count = results.length;
    const recall = results.filter(result => result.hit).length / count;
    const mrr = results.reduce((sum, result) => sum + result.reciprocalRank, 0) / count;
    const faithfulness = results.filter(result => result.faithful).length / count;
    const relevanceCases = results.filter(result => result.relevance != null);
    const relevance = relevanceCases.length
      ? relevanceCases.reduce((sum, result) => sum + result.relevance, 0) / relevanceCases.length : null;
    console.log(`Live RAG evaluation (${count}): Recall@${Number(process.env.TOP_K || 5)}=${recall.toFixed(3)}, MRR=${mrr.toFixed(3)}, Faithfulness=${faithfulness.toFixed(3)}, Answer Relevance=${relevance == null ? 'n/a' : relevance.toFixed(3)}`);
    expect(faithfulness).toBe(1);
  }, 120000);
});
