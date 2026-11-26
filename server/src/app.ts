import express, { type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { errorHandler, notFound } from './lib/errors.js';
import { csrfGuard, loadSession, requireAuth } from './auth/session.js';
import { sseHandler } from './notify/notify.js';
import { authRouter } from './routes/auth.js';
import { orgRouter, staffRouter } from './routes/orgs.js';
import { pledgeRouter, patientRouter } from './routes/citizen.js';
import { recipientRouter } from './routes/recipients.js';
import { caseRouter } from './routes/cases.js';
import { allocationRouter, offerRouter, compatRouter, policyRouter } from './routes/allocation.js';
import { livingRouter, exchangeRouter } from './routes/living.js';
import { logisticsRouter, custodyRouter } from './routes/logistics.js';
import { documentRouter } from './routes/documents.js';
import { governanceRouter } from './routes/governance.js';
import { publicRouter, analyticsRouter } from './routes/analytics.js';
import { updatesRouter } from './routes/updates.js';
import { aiRouter } from './routes/ai.js';
import { bloodRouter } from './routes/blood.js';
import { bloodOpsRouter } from './routes/blood-ops.js';
import { aiAssistRouter } from './routes/ai-assist.js';
import { profileAdminRouter, profileRouter } from './routes/profile.js';
import { esignRouter } from './routes/esign.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy === 'false' ? false : /^\d+$/.test(config.trustProxy) ? Number(config.trustProxy) : config.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"],
          objectSrc: ["'none'"],
          upgradeInsecureRequests: config.isProd ? [] : null,
        },
      },
      crossOriginEmbedderPolicy: false,
      hsts: config.isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
    }),
  );

  // CORS: only the configured web origins (needed for the Vite dev server).
  const allowed = new Set([config.publicOrigin, ...config.extraOrigins]);
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowed.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') return void res.sendStatus(origin && allowed.has(origin) ? 204 : 403);
    next();
  });

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use('/api', rateLimit({ windowMs: 60_000, limit: config.isTest ? 100000 : Number(process.env.API_RATE_LIMIT ?? 600), standardHeaders: 'draft-7', legacyHeaders: false }));
  app.use('/api', loadSession, csrfGuard);
  app.use((req, res, next) => {
    res.setHeader('Cache-Control', req.path.startsWith('/api') ? 'no-store' : res.getHeader('Cache-Control') ?? 'no-cache');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'peer-organ-india', state: config.stateName, time: new Date().toISOString() });
  });

  app.use('/api/public', publicRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/blood', bloodRouter); // public availability/camps are open; other endpoints check auth
  app.use('/api/blood', bloodOpsRouter);
  app.use('/api/ai', aiAssistRouter);
  app.use('/api/ai', aiRouter); // assistant is public; other endpoints check auth themselves
  app.use('/api/orgs', orgRouter);
  app.use('/api/custody', custodyRouter); // includes device-key telemetry endpoint (own auth)
  app.get('/api/events', requireAuth, sseHandler);
  app.use('/api/staff', requireAuth, staffRouter);
  app.use('/api/esign', esignRouter); // family signing links are public; staff endpoints check auth
  app.use('/api/profile', profileRouter);
  app.use('/api/profile-requests', profileAdminRouter);
  app.use('/api/pledges', requireAuth, pledgeRouter);
  app.use('/api/patient', requireAuth, patientRouter);
  app.use('/api/recipients', requireAuth, recipientRouter);
  app.use('/api/cases', requireAuth, caseRouter);
  app.use('/api/allocation', requireAuth, allocationRouter);
  app.use('/api/offers', requireAuth, offerRouter);
  app.use('/api/compat', requireAuth, compatRouter);
  app.use('/api/policy', requireAuth, policyRouter);
  app.use('/api/living', requireAuth, livingRouter);
  app.use('/api/exchange', requireAuth, exchangeRouter);
  app.use('/api/logistics', requireAuth, logisticsRouter);
  app.use('/api/documents', requireAuth, documentRouter);
  app.use('/api/analytics', requireAuth, analyticsRouter);
  app.use('/api/updates', requireAuth, updatesRouter);
  app.use('/api', requireAuth, governanceRouter);
  app.use('/api', (_req, _res, next) => next(notFound('Endpoint')));

  // Serve the built web app (single deployable unit).
  if (fs.existsSync(path.join(config.webDist, 'index.html'))) {
    app.use(express.static(config.webDist, { index: false, maxAge: '1h' }));
    app.get(/^(?!\/api).*/, (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(config.webDist, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.type('text').send('Peer Organ India API is running. Build the web app with "npm run build -w web" to serve the UI from this server, or run "npm run dev:web".');
    });
  }

  app.use(errorHandler);
  return app;
}
