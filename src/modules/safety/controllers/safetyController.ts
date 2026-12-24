import { Response } from 'express';
import { AuthenticatedRequest } from '../../../middleware/authenticate';
import { discard } from '../middleware/evidenceUpload';
import { fileChildSafetyReport } from '../services/reportService';
import { apiError } from '../../../utils/apiError';

export const submitReport = async (req: AuthenticatedRequest, res: Response) => {
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  try {
    const details = String(req.body?.details ?? '').trim();
    if (details.length < 10) {
      discard(files);
      return void res.status(400).json({ success: false, error: 'Please tell us what happened' });
    }
    await fileChildSafetyReport({
      reporterId: req.user?.userId,
      targetType: 'general',
      targetId: String(req.body?.about ?? '').trim() || null,
      details,
      attachments: files.map((file) => ({
        // multer reads names as latin1.
        originalName: Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 200),
        storedName: file.filename,
        mimeType: file.mimetype,
        size: file.size,
      })),
    });
    res.status(201).json({ success: true, data: {} });
  } catch (error: any) {
    discard(files);
    const e = apiError(error);
    res.status(e.status).json({ success: false, error: e.message });
  }
};
