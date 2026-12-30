import { Router } from 'express';
import { requestOtp, verifyOtp, register, confirmRegister, loginWithPassword, getMe, updateMe, setFavori, deleteMe, exportMyData } from '../controllers/userAuth.controller';
import { requireSubscriber } from '../middleware/userAuth';
import { loginLimiter, otpRequestLimiter, otpVerifyLimiter } from '../middleware/rateLimit';
import { logLoginOutcome } from '../middleware/loginLog';

const router = Router();

router.post('/register', otpRequestLimiter, register);
router.post('/register/confirm', otpVerifyLimiter, confirmRegister);
// logLoginOutcome AVANT le limiteur → trace aussi les 429 (diagnostic connexion).
router.post('/login', logLoginOutcome('user'), loginLimiter, loginWithPassword);
router.post('/request-otp', otpRequestLimiter, requestOtp);
router.post('/verify-otp', otpVerifyLimiter, verifyOtp);
router.get('/me', requireSubscriber, getMe);
router.patch('/me', requireSubscriber, updateMe);
router.patch('/frigo-favori', requireSubscriber, setFavori);
router.get('/my-data', requireSubscriber, exportMyData);
router.delete('/me', requireSubscriber, deleteMe);

export default router;
