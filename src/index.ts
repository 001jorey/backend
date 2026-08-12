import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import dotenv from 'dotenv';
import { authRouter } from './routes/auth';
import { routerRoutes } from './routes/routers';
import { customerRoutes } from './routes/customers';
import { packageRoutes } from './routes/packages';
import { userRoutes } from './routes/users';
import { sessionRoutes } from './routes/sessions';
import { dashboardRouter } from './routes/dashboard';
import { settingsRouter } from './routes/settings';
import { logsRouter } from './routes/logs';
import { errorHandler } from './middleware/errorHandler';
import { authenticateToken } from './middleware/auth';
import { initializeDatabase } from './database/init';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;

// Allowed origins
const allowedOrigins = [
  process.env.FRONTEND_URL,
  'https://your-frontend.vercel.app', // Replace with your Vercel URL
  'http://localhost:5173',
  'http://localhost:3000',
].filter(Boolean);

// Middleware
app.use(helmet());
app.use(cors({
  origin: function (origin, callback) {
    // Allow requests with no origin (like mobile apps or curl requests)
    if (!origin) return callback(null, true);
    
    if (allowedOrigins.indexOf(origin) !== -1 || process.env.NODE_ENV === 'development') {
      callback(null, true);
    } else {
      console.log('Blocked origin:', origin);
      callback(null, true); // Temporarily allow all origins for testing
      // callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(morgan('dev'));
app.use(express.json());

// Health check endpoint
app.get('/api/health', async (req, res) => {
  try {
    res.json({ 
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: process.uptime()
    });
  } catch (error) {
    res.status(500).json({ status: 'error' });
  }
});

// Routes
app.use('/api/auth', authRouter);
app.use('/api/routers', authenticateToken, routerRoutes);
app.use('/api/customers', authenticateToken, customerRoutes);
app.use('/api/packages', authenticateToken, packageRoutes);
app.use('/api/users', authenticateToken, userRoutes);
app.use('/api/sessions', authenticateToken, sessionRoutes);
app.use('/api/dashboard', authenticateToken, dashboardRouter);
app.use('/api/settings', authenticateToken, settingsRouter);
app.use('/api/logs', authenticateToken, logsRouter);

// Error handling
app.use(errorHandler);

// Initialize database and start server
initializeDatabase().then(() => {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on port ${PORT}`);
    console.log(`Environment: ${process.env.NODE_ENV}`);
    console.log(`Mock MikroTik: ${process.env.MOCK_MIKROTIK}`);
    console.log(`Frontend URL: ${process.env.FRONTEND_URL}`);
  });
});
