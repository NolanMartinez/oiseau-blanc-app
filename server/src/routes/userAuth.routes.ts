import { Router } from 'express';
import { requestOtp, verifyOtp, register, confirmRegister, loginWithPassword, getMe, updateMe, setFavori, deleteMe, exportMyData } from '../controllers/userAuth.controller';
import { requireSubscriber } from '../middleware/userAuth';
import { loginLimiter, otpRequestLimiter, otpVerifyLimiter } from '../middleware/rateLimit';

const router = Router();

router.post('/register', otpRequestLimiter, register);
router.post('/register/confirm', otpVerifyLimiter, confirmRegister);
router.post('/login', loginLimiter, loginWithPassword);
router.post('/request-otp', otpRequestLimiter, requestOtp);
router.post('/verify-otp', otpVerifyLimiter, verifyOtp);
router.get('/me', requireSubscriber, getMe);
router.patch('/me', requireSubscriber, updateMe);
router.patch('/frigo-favori', requireSubscriber, setFavori);
router.get('/my-data', requireSubscriber, exportMyData);
router.delete('/me', requireSubscriber, deleteMe);

export default router;
