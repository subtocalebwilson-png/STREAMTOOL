import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generateVideoPlan, PlanError, MIN_MINUTES, MAX_MINUTES } from './lib/plan.js';
import { getPlatformCatalog } from './lib/platforms.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.resolve(__dirname, '..', 'dist');

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, name: 'streamtool', services: { planGenerator: 'local', cost: 0 } });
  });

  app.get('/api/platforms', (_req, res) => {
    res.json({ platforms: getPlatformCatalog() });
  });

  const planHandler = (req, res) => {
    try {
      const plan = generateVideoPlan(req.body || {});
      res.json(plan);
    } catch (err) {
      if (err instanceof PlanError) {
        res.status(400).json({ error: err.message, minMinutes: MIN_MINUTES, maxMinutes: MAX_MINUTES });
        return;
      }
      console.error('plan error', err);
      res.status(500).json({ error: 'Could not build the video plan.' });
    }
  };

  app.post('/api/video/plan', planHandler);
  app.post('/api/plan', planHandler);

  const postOnly = (req, res) => {
    res.set('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed. Use POST.', allow: ['POST'] });
  };
  app.all('/api/video/plan', postOnly);
  app.all('/api/plan', postOnly);

  app.use(
    express.static(distDir, {
      index: false,
      setHeaders(res, filePath) {
        if (filePath.endsWith('manifest.webmanifest')) {
          res.setHeader('Content-Type', 'application/manifest+json');
        }
      },
    }),
  );

  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    const indexPath = path.join(distDir, 'index.html');
    if (fs.existsSync(indexPath)) {
      res.sendFile(indexPath);
      return;
    }
    res.status(503).send('STREAMTOOL is not built yet. Run `npm run build`.');
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  return app;
}
