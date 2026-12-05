const { generateText } = require('../config/gemini');

const emptyAnalysis = () => ({
  title: 'Not found', documentType: 'Not found', names: [], addresses: [], dates: [],
  phoneNumbers: [], emails: [], identificationNumbers: [], invoiceNumbers: [],
  amountsAndCurrencies: [], tablesAndLists: [], importantKeywords: [], descriptions: []
});

function parseJson(text) {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(cleaned); } catch { return null; }
}

async function analyzeExtractedText(text) {
  if (!text.trim()) return emptyAnalysis();
  const prompt = `Extract document information from the OCR text below. Return ONLY a valid JSON object with exactly these keys: title, documentType, names, addresses, dates, phoneNumbers, emails, identificationNumbers, invoiceNumbers, amountsAndCurrencies, tablesAndLists, importantKeywords, descriptions. Use strings for title and documentType; use arrays of strings for every other key. Use "Not found" for title/documentType when absent and [] for absent array values. Do not infer or invent values; preserve values as written. Include recognizable table rows and list items as concise strings.\n\nOCR TEXT:\n${text.slice(0, 30000)}`;
  try {
    const analysis = parseJson(await generateText(prompt, 'You extract only facts explicitly present in source text. Never guess or fill in missing values.'));
    if (!analysis || typeof analysis !== 'object' || Array.isArray(analysis)) return emptyAnalysis();
    const empty = emptyAnalysis();
    return Object.fromEntries(Object.keys(empty).map(key => {
      const value = analysis[key];
      if (key === 'title' || key === 'documentType') return [key, typeof value === 'string' && value.trim() ? value.trim() : 'Not found'];
      return [key, Array.isArray(value) ? value.filter(item => typeof item === 'string').map(item => item.trim()).filter(Boolean) : []];
    }));
  } catch {
    return emptyAnalysis();
  }
}

module.exports = { analyzeExtractedText, emptyAnalysis };