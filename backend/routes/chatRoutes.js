const express = require('express');
const controller = require('../controllers/chatController');
const { requireSessionContext } = require('../middleware/sessionContext');
const router = express.Router();
router.use(requireSessionContext);
router.post('/', controller.chat);
router.get('/:conversationId', controller.history);
module.exports = router;
