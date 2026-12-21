import { Response } from 'express';
import { AuthenticatedRequest } from '../../../middleware/authenticate';
import { fileChildSafetyReport } from '../services/reportService';
import { apiError } from '../../../utils/apiError';

export const submitReport = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const details = String(req.body?.details ?? '').trim();
    if (details.length < 10)
      return void res.status(400).json({ success: false, error: 'Please tell us what happened' });
    await fileChildSafetyReport({
      reporterId: req.user?.userId,
      targetType: 'general',
      targetId: String(req.body?.about ?? '').trim() || null,
      details,
    });
    res.status(201).json({ success: true, data: {} });
  } catch (error: any) {
    const e = apiError(error);
    res.status(e.status).json({ success: false, error: e.message });
  }
};
