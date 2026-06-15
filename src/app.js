'use strict';

require('dotenv').config();

const express    = require('express');
const helmet     = require('helmet');
const cors       = require('cors');
const compression = require('compression');

const { register }      = require('./config/metrics');
const metricsMiddleware = require('./middleware/metricsMiddleware');
const { errorHandler }  = require('./middleware/errorHandler');
const { apiLimiter }    = require('./middleware/rateLimiter');
const logger            = require('./config/logger');

const authRoutes     = require('./routes/auth');
const tenantRoutes   = require('./routes/tenants');
const resourceRoutes = require('./routes/resources');

const app = express();

// ─── Security & Utility Middleware ────────────────────────────────
app.use(helmet());
app.use(cors({
  origin: process.env.ALLOWED_ORIGINS?.split(',') || '*',
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true,
}));
app.use(compression());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Trust proxy (for correct IP behind Docker/Nginx)
app.set('trust proxy', 1);

// ─── Observability ────────────────────────────────────────────────
app.use(metricsMiddleware);

// ─── Health & Metrics Endpoints ───────────────────────────────────
app.get('/health', async (req, res) => {
  const dbOk    = await require('./config/database').healthCheck().catch(() => false);
  const redisOk = await require('./config/redis').healthCheck().catch(() => false);
  const status  = dbOk && redisOk ? 'healthy' : 'degraded';

  return res.status(dbOk && redisOk ? 200 : 503).json({
    status,
    timestamp: new Date().toISOString(),
    services: {
      database: dbOk    ? 'up' : 'down',
      redis:    redisOk ? 'up' : 'down',
    },
    version: process.env.npm_package_version || '1.0.0',
    uptime:  process.uptime(),
  });
});

app.get('/metrics', async (req, res) => {
  try {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  } catch (err) {
    res.status(500).end(err.message);
  }
});

// ─── API Routes ───────────────────────────────────────────────────
app.use('/auth',      authRoutes);
app.use('/tenants/me', tenantRoutes);
app.use('/resources', apiLimiter, resourceRoutes);

// ─── 404 Handler ─────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({
    status:  'error',
    code:    'NOT_FOUND',
    message: `Route ${req.method} ${req.path} not found`,
  });
});

// ─── Global Error Handler ─────────────────────────────────────────
app.use(errorHandler);

logger.info(`Express app configured in ${process.env.NODE_ENV} mode`);

module.exports = app;
