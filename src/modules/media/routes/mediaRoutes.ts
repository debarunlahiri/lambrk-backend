import { httpError } from '../../../utils/apiError';
import { Router } from 'express';
import { uploadImage } from '../controllers/mediaController';
import { authenticate } from '../../../middleware/authenticate';
import multer from 'multer';

const router = Router();

// Configure multer for file uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024, // 15MB max file size
  },
  fileFilter: (req, file, cb) => {
    // Accept only image files
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(httpError(400, 'Only image files are allowed'));
    }
  },
});

router.post('/upload', authenticate, upload.single('image'), uploadImage);

export default router;
