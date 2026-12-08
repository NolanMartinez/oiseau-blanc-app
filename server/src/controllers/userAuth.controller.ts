import { Request, Response } from 'express';
import { z } from 'zod';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { prisma } from '../utils/prisma';
import { logger } from '../utils/logger';
import type { SubscriberRequest } from '../middleware/userAuth';
import { ensureLoyaltyCode } from '../services/loyalty.service';
import { getLoyaltyConfig } from '../services/settings.service';
import { sendOtpEmail, sendWelcomeEmail } from '../services/email.service';
import { checkEmailDomain, normalizeEmail } from '../services/emailValidation.service';

const SUBSCRIBER_SELECT = {
  id: true, email: true, phone: true, favoriId: true, consentEmail: true, consentPush: true, createdAt: true,
} as const;

function makeToken(subscriberId: string) {
  return jwt.sign({ subscriberId, type: 'subscriber' }, process.env.JWT_SECRET!, { expiresIn: '30d' });
}

// POST /public/user/auth/register
const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6, 'Le mot de passe doit contenir au moins 6 caractères'),
});

// Étape 1/2 de l'inscription : on NE crée PAS encore le compte. On vérifie que le
// domaine existe, puis on envoie un code de confirmation à l'email. Le compte n'est
// créé qu'après saisie du bon code (confirmRegister) — ce qui prouve que la boîte
// mail existe réellement et appartient bien à la personne.
export async function register(req: Request, res: Response): Promise<void> {
  const result = registerSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.errors[0]?.message ?? 'Données invalides' });
    return;
  }
  const email = normalizeEmail(result.data.email);

  // Un compte avec mot de passe existe-t-il déjà ?
  const existing = await prisma.subscriber.findUnique({ where: { email } });
  if (existing?.passwordHash) {
    res.status(409).json({ error: 'Un compte existe déjà avec cet email' });
    return;
  }

  // Le domaine peut-il recevoir des emails ? (rejette les domaines inexistants)
  const domain = await checkEmailDomain(email);
  if (!domain.ok) {
    res.status(400).json({ error: domain.reason ?? 'Adresse email invalide.', suggestion: domain.suggestion });
    return;
  }

  // Envoie un code de confirmation (invalide d'abord les anciens codes de cet email).
  await prisma.otpCode.updateMany({ where: { contact: email, used: false }, data: { used: true } });
  const code = generateOtp();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 min
  await prisma.otpCode.create({ data: { contact: email, code, expiresAt } });
  const emailSent = await sendOtpEmail(email, code);
  logger.info({ email, emailSent }, 'Code de confirmation d\'inscription envoyé');

  const response: Record<string, unknown> = {
    pending: true,
    message: 'Un code de confirmation a été envoyé à votre email.',
  };
  // En dev (ou si l'email n'a pas pu partir), on renvoie le code pour ne pas bloquer les tests.
  if (process.env.NODE_ENV !== 'production' || !emailSent) response._devCode = code;
  res.json(response);
}

// POST /public/user/auth/register/confirm — Étape 2/2 : vérifie le code et crée le compte.
const confirmRegisterSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6, 'Le mot de passe doit contenir au moins 6 caractères'),
  code: z.string().length(6, 'Le code doit contenir 6 chiffres'),
});

export async function confirmRegister(req: Request, res: Response): Promise<void> {
  const result = confirmRegisterSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.errors[0]?.message ?? 'Données invalides' });
    return;
  }
  const email = normalizeEmail(result.data.email);
  const { password, code } = result.data;

  // Vérifie le code de confirmation.
  const otp = await prisma.otpCode.findFirst({
    where: { contact: email, code, used: false, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
  });
  if (!otp) {
    res.status(401).json({ error: 'Code invalide ou expiré' });
    return;
  }
  await prisma.otpCode.update({ where: { id: otp.id }, data: { used: true } });

  const existing = await prisma.subscriber.findUnique({ where: { email } });
  if (existing?.passwordHash) {
    res.status(409).json({ error: 'Un compte existe déjà avec cet email' });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 10);
  let subscriber;
  if (existing) {
    // Email déjà en base (ex. laissé sur un avis) mais sans compte → on le revendique.
    subscriber = await prisma.subscriber.update({
      where: { id: existing.id },
      data: { passwordHash, consentEmail: true },
      select: SUBSCRIBER_SELECT,
    });
  } else {
    // Consentement email activé par défaut (l'utilisateur peut le couper dans son profil).
    subscriber = await prisma.subscriber.create({
      data: { email, passwordHash, consentEmail: true },
      select: SUBSCRIBER_SELECT,
    });
  }

  // Attribue immédiatement un code fidélité unique.
  const loyaltyCode = await ensureLoyaltyCode(subscriber.id).catch(() => null);
  // Email de bienvenue réel (best-effort, ne bloque pas l'inscription).
  void sendWelcomeEmail(email, loyaltyCode);
  logger.info({ email }, 'Nouveau compte créé (email confirmé)');
  res.status(201).json({ token: makeToken(subscriber.id), subscriber });
}

// POST /public/user/auth/login
const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function loginWithPassword(req: Request, res: Response): Promise<void> {
  const result = loginSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: 'Données invalides' });
    return;
  }
  const email = normalizeEmail(result.data.email);
  const { password } = result.data;

  // Compte de démonstration (revue Play Store / App Store) : email + code FIXES,
  // sans vrai mot de passe. Le relecteur peut se connecter directement.
  const demoEmail = (process.env['DEMO_EMAIL'] || 'demo@friggo.fr').toLowerCase();
  const demoCode = process.env['DEMO_CODE'] || '123456';
  if (email.trim().toLowerCase() === demoEmail && password === demoCode) {
    let sub = await prisma.subscriber.findUnique({ where: { email: demoEmail }, select: SUBSCRIBER_SELECT });
    if (!sub) {
      const created = await prisma.subscriber.create({ data: { email: demoEmail, consentEmail: false } });
      sub = await prisma.subscriber.findUnique({ where: { id: created.id }, select: SUBSCRIBER_SELECT });
    }
    res.json({ token: makeToken(sub!.id), subscriber: sub });
    return;
  }

  const subscriber = await prisma.subscriber.findUnique({
    where: { email },
    select: { ...SUBSCRIBER_SELECT, passwordHash: true },
  });
  if (!subscriber || !subscriber.passwordHash) {
    res.status(401).json({ error: 'Email ou mot de passe incorrect' });
    return;
  }
  const valid = await bcrypt.compare(password, subscriber.passwordHash);
  if (!valid) {
    res.status(401).json({ error: 'Email ou mot de passe incorrect' });
    return;
  }
  const { passwordHash: _, ...sub } = subscriber;
  res.json({ token: makeToken(subscriber.id), subscriber: sub });
}

function generateOtp(): string {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

const requestOtpSchema = z.object({
  contact: z.string().min(3),
});

// POST /public/user/auth/request-otp
export async function requestOtp(req: Request, res: Response): Promise<void> {
  const result = requestOtpSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: 'Contact invalide' });
    return;
  }

  const rawContact = result.data.contact;
  const isEmail = rawContact.includes('@');
  const contact = isEmail ? normalizeEmail(rawContact) : rawContact.trim();

  // Si c'est un email, vérifie que le domaine existe réellement (rejette les typos).
  if (isEmail) {
    const domain = await checkEmailDomain(contact);
    if (!domain.ok) {
      res.status(400).json({ error: domain.reason ?? 'Adresse email invalide.', suggestion: domain.suggestion });
      return;
    }
  }

  // Trouve ou crée le subscriber
  let subscriber = isEmail
    ? await prisma.subscriber.findUnique({ where: { email: contact } })
    : await prisma.subscriber.findFirst({ where: { phone: contact } });

  if (!subscriber) {
    subscriber = await prisma.subscriber.create({
      data: isEmail ? { email: contact } : { phone: contact },
    });
  }

  // Invalide les anciens OTPs
  await prisma.otpCode.updateMany({
    where: { contact, used: false },
    data: { used: true },
  });

  const code = generateOtp();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 min

  await prisma.otpCode.create({ data: { contact, code, expiresAt } });

  // Envoi réel du code par email (si le contact est une adresse email).
  let emailSent = false;
  if (isEmail) {
    emailSent = await sendOtpEmail(contact, code);
  }
  logger.info({ contact, emailSent }, 'OTP généré');

  const response: Record<string, unknown> = { message: 'Code envoyé' };
  // En dev (ou si l'email n'a pas pu partir), on renvoie le code pour ne pas bloquer les tests.
  if (process.env.NODE_ENV !== 'production' || !emailSent) {
    response._devCode = code;
  }

  res.json(response);
}

const verifyOtpSchema = z.object({
  contact: z.string().min(3),
  code: z.string().length(6),
});

// POST /public/user/auth/verify-otp
export async function verifyOtp(req: Request, res: Response): Promise<void> {
  const result = verifyOtpSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: 'Données invalides' });
    return;
  }

  const { code } = result.data;
  const contact = result.data.contact.includes('@')
    ? normalizeEmail(result.data.contact)
    : result.data.contact.trim();

  // Compte de démonstration (pour la revue Play Store / App Store) : code FIXE,
  // sans OTP réel — le relecteur ne peut pas recevoir de code par email.
  // Configurable via DEMO_EMAIL / DEMO_CODE.
  const demoEmail = (process.env['DEMO_EMAIL'] || 'demo@friggo.fr').toLowerCase();
  const demoCode = process.env['DEMO_CODE'] || '123456';
  const isDemo = contact.trim().toLowerCase() === demoEmail && code === demoCode;

  if (!isDemo) {
    const otp = await prisma.otpCode.findFirst({
      where: { contact, code, used: false, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!otp) {
      res.status(401).json({ error: 'Code invalide ou expiré' });
      return;
    }
    await prisma.otpCode.update({ where: { id: otp.id }, data: { used: true } });
  }

  const isEmail = contact.includes('@');
  let subscriber = isEmail
    ? await prisma.subscriber.findUnique({ where: { email: contact } })
    : await prisma.subscriber.findFirst({ where: { phone: contact } });

  // Le compte démo est créé à la volée s'il n'existe pas encore.
  if (!subscriber && isDemo) {
    subscriber = await prisma.subscriber.create({ data: { email: demoEmail, consentEmail: false } });
  }

  if (!subscriber) {
    res.status(404).json({ error: 'Compte introuvable' });
    return;
  }

  const token = jwt.sign(
    { subscriberId: subscriber.id, type: 'subscriber' },
    process.env.JWT_SECRET!,
    { expiresIn: '30d' },
  );

  const fullSub = await prisma.subscriber.findUnique({ where: { id: subscriber.id }, select: SUBSCRIBER_SELECT });
  res.json({ token, subscriber: fullSub });
}

const updateMeSchema = z.object({
  consentEmail: z.boolean().optional(),
  consentPush: z.boolean().optional(),
  phone: z.string().min(6).optional().nullable(),
});

// PATCH /public/user/me
export async function updateMe(req: Request, res: Response): Promise<void> {
  const subscriberId = (req as SubscriberRequest).subscriberId;

  const result = updateMeSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.flatten() });
    return;
  }

  const subscriber = await prisma.subscriber.update({
    where: { id: subscriberId },
    data: result.data,
    select: { id: true, email: true, phone: true, consentEmail: true, consentPush: true },
  });

  res.json({ subscriber });
}

// GET /public/user/me
export async function getMe(req: Request, res: Response): Promise<void> {
  const subscriberId = (req as SubscriberRequest).subscriberId;

  const row = await prisma.subscriber.findUnique({
    where: { id: subscriberId },
    select: {
      ...SUBSCRIBER_SELECT,
      loyaltyPoints: true,
      loyaltyCode: true,
      _count: { select: { reviews: true, preferenceResponses: true } },
    },
  });

  if (!row) {
    res.status(404).json({ error: 'Compte introuvable' });
    return;
  }

  // Attribue (ou régénère si ancien format) un code fidélité à 5 chiffres.
  const loyaltyCode = await ensureLoyaltyCode(subscriberId);
  const config = await getLoyaltyConfig();

  const { _count, loyaltyCode: _lc, ...sub } = row;
  res.json({
    subscriber: {
      ...sub,
      loyaltyCode,
      reviewsCount: _count.reviews,
      surveysCount: _count.preferenceResponses,
      loyalty: {
        points: row.loyaltyPoints,
        pointsReward: config.pointsReward,
        enabled: config.enabled,
      },
    },
  });
}

// DELETE /public/user/auth/me — suppression RGPD (irréversible)
export async function deleteMe(req: Request, res: Response): Promise<void> {
  const subscriberId = (req as SubscriberRequest).subscriberId;

  await prisma.$transaction([
    prisma.review.deleteMany({ where: { subscriberId } }),
    prisma.preferenceResponse.deleteMany({ where: { subscriberId } }),
    prisma.menuVoteResponse.deleteMany({ where: { subscriberId } }),
    prisma.subscriber.delete({ where: { id: subscriberId } }),
  ]);

  res.status(204).send();
}

// GET /public/user/auth/my-data — export RGPD
export async function exportMyData(req: Request, res: Response): Promise<void> {
  const subscriberId = (req as SubscriberRequest).subscriberId;

  const [subscriber, reviews, surveyResponses, voteResponses] = await Promise.all([
    prisma.subscriber.findUnique({
      where: { id: subscriberId },
      select: { id: true, email: true, phone: true, favoriId: true, consentEmail: true, consentPush: true, createdAt: true },
    }),
    prisma.review.findMany({
      where: { subscriberId },
      select: { id: true, dishId: true, rating: true, comment: true, createdAt: true },
    }),
    prisma.preferenceResponse.findMany({
      where: { subscriberId },
      select: { id: true, surveyId: true, answers: true, createdAt: true },
    }),
    prisma.menuVoteResponse.findMany({
      where: { subscriberId },
      select: { id: true, menuVoteId: true, selectedOptions: true, createdAt: true },
    }),
  ]);

  if (!subscriber) {
    res.status(404).json({ error: 'Compte introuvable' });
    return;
  }

  res.setHeader('Content-Disposition', 'attachment; filename="mes-donnees.json"');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.json({ subscriber, reviews, surveyResponses, voteResponses });
}

const setFavoriSchema = z.object({ frigoId: z.string().min(1) });

// PATCH /public/user/auth/frigo-favori
export async function setFavori(req: Request, res: Response): Promise<void> {
  const subscriberId = (req as SubscriberRequest).subscriberId;

  const result = setFavoriSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: 'frigoId invalide' });
    return;
  }

  const subscriber = await prisma.subscriber.update({
    where: { id: subscriberId },
    data: { favoriId: result.data.frigoId },
    select: { id: true, email: true, phone: true, favoriId: true, consentEmail: true, consentPush: true },
  });

  res.json({ subscriber });
}
