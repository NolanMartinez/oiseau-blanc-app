import { Router } from 'express';
import {
  listSubscribers,
  deleteSubscriber,
  exportSubscribers,
  subscribersByFridge,
  deleteSubscribersByFridge,
} from '../controllers/subscriber.controller';
import { requireAuth } from '../middleware/auth';

const router = Router();

router.use(requireAuth);

router.get('/export', exportSubscribers);
router.get('/by-fridge', subscribersByFridge);
router.delete('/by-fridge/:frigoId', deleteSubscribersByFridge);
router.get('/', listSubscribers);
router.delete('/:id', deleteSubscriber);

export default router;
