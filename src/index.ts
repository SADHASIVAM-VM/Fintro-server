import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { connectDB } from './config/db';
import { errorHandler } from './middleware/error';
import authRoutes from './routes/authRoutes';
import userRoutes from './routes/userRoutes';
import dashboardRoutes from './routes/dashboardRoutes';
import expenseRoutes from './routes/expenseRoutes';
import categoryRoutes from './routes/categoryRoutes';
import borrowRoutes from './routes/borrowRoutes';
import emiRoutes from './routes/emiRoutes';
import roomRoutes from './routes/roomRoutes';
import savingsRoutes from './routes/savingsRoutes';
import reportsRoutes from './routes/reportsRoutes';
import settingsRoutes from './routes/settingsRoutes';
import incomeRoutes from './routes/incomeRoutes';
import accountRoutes from './routes/accountRoutes';
import transactionRoutes from './routes/transactionRoutes';
import recurringRoutes from './routes/recurringRoutes';
import subscriptionRoutes from './routes/subscriptionRoutes';
import planningRoutes from './routes/planningRoutes';
import insightsRoutes from './routes/insightsRoutes';
import { getUploadDir } from './services/imageUpload';
import { User } from './models/User';
import { initWeeklyReviewCron } from './jobs/weeklyReviewCron';
import { ensureDefaultCategories } from './config/defaultCategories';
import fs from "fs"

// Initialize configuration
dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

// Connect to Database & Seed Initial Data
const initApp = async () => {
  await connectDB();

  // Initialize background schedulers
  initWeeklyReviewCron();

  // Seed standard default categories
  try {
    await ensureDefaultCategories();
    console.log('Verified default category list.');
  } catch (err) {
    console.error('Failed to seed default category list:', err);
  }

  // Start Listener
  const port = process.env.PORT || 4000

  app.listen(port, () => {
    console.log(`Fintro server successfully running on port ${PORT}`);
  });
};

// Express Middlewares

const corsOrigins = process.env.ALLOWED_CORS?.split(',') || '*';
console.log(corsOrigins)

app.use(cors({
  origin:corsOrigins
}));
// app.use(cors())
app.use(express.json({ limit: '10mb' }));

// Serve static uploaded receipts safely across local and serverless environments
const uploadDir = getUploadDir();
app.use('/uploads', express.static(uploadDir));

// Routes Bindings (Both Plural & Singular Aliases for full client/API compatibility)
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/expense', expenseRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/category', categoryRoutes);
app.use('/api/borrow', borrowRoutes);
app.use('/api/emi', emiRoutes);
app.use('/api/room', roomRoutes);
app.use('/api/savings', savingsRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/income', incomeRoutes);
app.use('/api/accounts', accountRoutes);
app.use('/api/account', accountRoutes);
app.use('/api/transactions', transactionRoutes);
app.use('/api/transaction', transactionRoutes);
app.use('/api/recurring', recurringRoutes);
app.use('/api/subscriptions', subscriptionRoutes);
app.use('/api/subscription', subscriptionRoutes);
app.use('/api/planning', planningRoutes);
app.use('/api/insights', insightsRoutes);

// Base Health Check Route
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'healthy', timestamp: new Date().toISOString() });
});

// Central Error Interceptor Middleware
app.use(errorHandler);

// Boot server
initApp().catch((err) => {
  console.error('Critical server startup failure:', err);
  process.exit(1);
});
