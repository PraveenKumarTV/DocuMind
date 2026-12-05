const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const documentController = require('../controllers/documentController');
const { requireSessionContext } = require('../middleware/sessionContext');

const uploadDir = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });
const maxMb = Number(process.env.MAX_UPLOAD_MB || 10);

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
    const isPdf = extension === '.pdf' && file.mimetype === 'application/pdf';
    const isImage = imageTypes[extension]?.includes(file.mimetype);
    if (!isPdf && !isImage) {
      const error = new Error('Upload a PDF or a JPG, JPEG, PNG, BMP, TIFF, or GIF image. WEBP is not supported by OCR.space.'); error.statusCode = 400; return callback(error);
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
