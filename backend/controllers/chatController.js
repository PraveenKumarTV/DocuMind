const { randomUUID } = require('crypto');
const { validateQuestion } = require('../utils/validators');
const { answerQuestion } = require('../services/ragService');
const { documents } = require('./documentController');

const conversations = new Map();
const conversationKey = (sessionId, conversationId) => `${sessionId}:${conversationId}`;

async function chat(req, res, next) {
  try {
    const question = validateQuestion(req.body);
    const conversationId = req.body.conversationId || randomUUID();
    const key = conversationKey(req.sessionId, conversationId);
    if (!conversations.has(key)) conversations.set(key, []);

    const sessionDocumentIds = [...documents.values()]
      .filter(document => document.sessionId === req.sessionId && document.status === 'completed')
      .map(document => document.id);
    const requestedIds = req.body.documentIds;
    const allowedIds = requestedIds?.length
      ? sessionDocumentIds.filter(id => requestedIds.includes(id))
      : sessionDocumentIds;
    const result = await answerQuestion(question, allowedIds);
    const windowSize = Number(process.env.CHAT_HISTORY_WINDOW || 12);
    const messages = conversations.get(key);
    messages.push({ role: 'user', content: question, timestamp: new Date().toISOString() });
    messages.push({ role: 'assistant', content: result.answer, sources: result.sources, timestamp: new Date().toISOString() });
    while (messages.length > windowSize) messages.shift();

    res.json({ success: true, conversationId, answer: result.answer, sources: result.sources });
  } catch (error) { next(error); }
}

function history(req, res) {
  const messages = conversations.get(conversationKey(req.sessionId, req.params.conversationId));
  if (!messages) return res.status(404).json({ success: false, error: 'Conversation not found' });
  res.json({ success: true, conversationId: req.params.conversationId, messages });
}

module.exports = { chat, history, conversations };
