const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function requireSessionContext(req, res, next) {
  const sessionId = req.get('x-documind-session');
  if (!sessionId || !SESSION_ID_PATTERN.test(sessionId)) {
    return res.status(400).json({ success: false, error: 'A valid DocuMind session is required' });
  }
  req.sessionId = sessionId;
  next();
}

module.exports = { requireSessionContext };
