const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const documentController = require('../controllers/documentController');
const { requireSessionContext } = require('../middleware/sessionContext');

const uploadDir = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });
const configuredMaxMb = Number(process.env.MAX_UPLOAD_MB || 10);
const maxMb = Number.isFinite(configuredMaxMb) && configuredMaxMb > 0 ? configuredMaxMb : 10;

const storage = multer.diskStorage({
  destination: uploadDir,
  filename(req, file, callback) {
    callback(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${path.extname(file.originalname).toLowerCase()}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: maxMb * 1024 * 1024 },
  fileFilter(req, file, callback) {
    const extension = path.extname(file.originalname).toLowerCase();
    if (extension === '.webp' || file.mimetype === 'image/webp') {
      const error = new Error('WEBP images are not supported by OCR.space. Please upload JPG, PNG, BMP, TIFF, or GIF instead.'); error.statusCode = 400; return callback(error);
    }
    const imageTypes = {
      '.jpg': ['image/jpeg', 'image/jpg'], '.jpeg': ['image/jpeg', 'image/jpg'],
      '.png': ['image/png'], '.bmp': ['image/bmp', 'image/x-ms-bmp'],
      '.tif': ['image/tiff', 'image/tif'], '.tiff': ['image/tiff', 'image/tif'],
      '.gif': ['image/gif']
    };
    const acceptedTypes = {
      '.pdf': ['application/pdf'],
      '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/zip'],
      '.odt': ['application/vnd.oasis.opendocument.text', 'application/zip'],
      '.xlsx': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/zip'],
      '.ods': ['application/vnd.oasis.opendocument.spreadsheet', 'application/zip'],
      '.csv': ['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel'],
      '.pptx': ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/zip'],
      '.odp': ['application/vnd.oasis.opendocument.presentation', 'application/zip'],
      ...imageTypes
    };
    const allowedMimes = acceptedTypes[extension];
    const mimeMatches = allowedMimes?.includes(file.mimetype) || file.mimetype === 'application/octet-stream';
    if (!allowedMimes || !mimeMatches) {
      const error = new Error('Supported files: PDF; DOCX/ODT; XLSX/ODS/CSV; PPTX/ODP; JPG, PNG, BMP, TIFF, and GIF. Legacy DOC/XLS/PPT and WEBP are not supported.'); error.statusCode = 400; return callback(error);
    }
    callback(null, true);
  }
});

const router = express.Router();
router.use(requireSessionContext);
router.post('/upload', upload.single('pdf'), documentController.upload);
router.get('/', documentController.list);
router.post('/:id/retry-ocr', documentController.retryOcr);
router.get('/:id/preview', documentController.preview);
router.get('/:id', documentController.getOne);
router.delete('/:id', documentController.remove);

module.exports = router;
