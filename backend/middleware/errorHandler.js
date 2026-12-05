function notFound(req, res) {
  res.status(404).json({ success: false, error: 'Endpoint not found' });
}

function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : (error.statusCode || error.status || 500);
  if (error.code === 'LIMIT_FILE_SIZE') error.message = `Upload exceeds the ${process.env.MAX_UPLOAD_MB || 10} MB file-size limit`;
  const publicMessage = status >= 500 && !error.expose ? 'An unexpected server error occurred' : error.message;
  if (status >= 500) console.error(error);
  res.status(status).json({ success: false, error: publicMessage });
}

module.exports = { notFound, errorHandler };
