import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';

export function mountFrontend(app, frontendOrigin) {
  const dist = fileURLToPath(new URL('../../frontend/dist/', import.meta.url));
  const index = fileURLToPath(new URL('../../frontend/dist/index.html', import.meta.url));
  if (!existsSync(index)) throw new Error('Build the frontend before enabling SERVE_FRONTEND');

  const websocketOrigin = frontendOrigin.replace(/^http/, 'ws');
  const googleEnabled = Boolean(process.env.GOOGLE_CLIENT_ID?.trim().endsWith('.apps.googleusercontent.com'));
  const google = (path) => googleEnabled ? [`https://accounts.google.com/gsi/${path}`] : [];
  const uiPolicy = helmet.contentSecurityPolicy({ directives: {
    scriptSrc: ["'self'", ...google('client')],
    connectSrc: ["'self'", websocketOrigin, ...google('')],
    frameSrc: googleEnabled ? google('') : ["'none'"],
    styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', ...google('style')],
    fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
    imgSrc: ["'self'", 'data:', 'blob:', 'https://api.dicebear.com', 'https://res.cloudinary.com', 'https://lh3.googleusercontent.com']
  } });
  const openerPolicy = helmet.crossOriginOpenerPolicy({ policy: googleEnabled ? 'same-origin-allow-popups' : 'same-origin' });

  app.use(express.static(dist, { index: false, redirect: false }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/assets/') || req.path.startsWith('/socket.io') || !req.accepts('html')) return next();
    uiPolicy(req, res, () => openerPolicy(req, res, () => {
      res.set('Cache-Control', 'no-cache').sendFile(index);
    }));
  });
}
