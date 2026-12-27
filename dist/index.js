"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const dotenv_1 = __importDefault(require("dotenv"));
const db_1 = require("./config/db");
const error_1 = require("./middleware/error");
const authRoutes_1 = __importDefault(require("./routes/authRoutes"));
const userRoutes_1 = __importDefault(require("./routes/userRoutes"));
const dashboardRoutes_1 = __importDefault(require("./routes/dashboardRoutes"));
const expenseRoutes_1 = __importDefault(require("./routes/expenseRoutes"));
const categoryRoutes_1 = __importDefault(require("./routes/categoryRoutes"));
const borrowRoutes_1 = __importDefault(require("./routes/borrowRoutes"));
const emiRoutes_1 = __importDefault(require("./routes/emiRoutes"));
const roomRoutes_1 = __importDefault(require("./routes/roomRoutes"));
const savingsRoutes_1 = __importDefault(require("./routes/savingsRoutes"));
const reportsRoutes_1 = __importDefault(require("./routes/reportsRoutes"));
const settingsRoutes_1 = __importDefault(require("./routes/settingsRoutes"));
const incomeRoutes_1 = __importDefault(require("./routes/incomeRoutes"));
const accountRoutes_1 = __importDefault(require("./routes/accountRoutes"));
const transactionRoutes_1 = __importDefault(require("./routes/transactionRoutes"));
const recurringRoutes_1 = __importDefault(require("./routes/recurringRoutes"));
const subscriptionRoutes_1 = __importDefault(require("./routes/subscriptionRoutes"));
const planningRoutes_1 = __importDefault(require("./routes/planningRoutes"));
const insightsRoutes_1 = __importDefault(require("./routes/insightsRoutes"));
const notificationRoutes_1 = __importDefault(require("./routes/notificationRoutes"));
const imageUpload_1 = require("./services/imageUpload");
const weeklyReviewCron_1 = require("./jobs/weeklyReviewCron");
// Initialize configuration
dotenv_1.default.config();
const app = (0, express_1.default)();
const PORT = process.env.PORT || 5000;
// Connect to Database & Seed Initial Data
const initApp = async () => {
    await (0, db_1.connectDB)();
    // Initialize background schedulers
    (0, weeklyReviewCron_1.initWeeklyReviewCron)();
    // Start Listener
    app.listen(PORT, () => {
        console.log(`Fintro server successfully running on port ${PORT}`);
    });
};
// Express Middlewares
const corsOrigins = process.env.ALLOWED_CORS?.split(',') || '*';
console.log(corsOrigins);
app.use((0, cors_1.default)({
    origin: corsOrigins
}));
// app.use(cors())
app.use(express_1.default.json({ limit: '10mb' }));
// Serve static uploaded receipts safely across local and serverless environments
const uploadDir = (0, imageUpload_1.getUploadDir)();
app.use('/uploads', express_1.default.static(uploadDir));
// Routes Bindings (Both Plural & Singular Aliases for full client/API compatibility)
app.use('/api/auth', authRoutes_1.default);
app.use('/api/users', userRoutes_1.default);
app.use('/api/dashboard', dashboardRoutes_1.default);
app.use('/api/expenses', expenseRoutes_1.default);
app.use('/api/expense', expenseRoutes_1.default);
app.use('/api/categories', categoryRoutes_1.default);
app.use('/api/category', categoryRoutes_1.default);
app.use('/api/borrow', borrowRoutes_1.default);
app.use('/api/emi', emiRoutes_1.default);
app.use('/api/room', roomRoutes_1.default);
app.use('/api/savings', savingsRoutes_1.default);
app.use('/api/reports', reportsRoutes_1.default);
app.use('/api/settings', settingsRoutes_1.default);
app.use('/api/income', incomeRoutes_1.default);
app.use('/api/accounts', accountRoutes_1.default);
app.use('/api/account', accountRoutes_1.default);
app.use('/api/transactions', transactionRoutes_1.default);
app.use('/api/transaction', transactionRoutes_1.default);
app.use('/api/recurring', recurringRoutes_1.default);
app.use('/api/subscriptions', subscriptionRoutes_1.default);
app.use('/api/subscription', subscriptionRoutes_1.default);
app.use('/api/planning', planningRoutes_1.default);
app.use('/api/insights', insightsRoutes_1.default);
app.use('/api/notifications', notificationRoutes_1.default);
app.use('/api/notification', notificationRoutes_1.default);
// Base Health Check Route
app.get('/health', (req, res) => {
    res.status(200).json({ status: 'healthy', timestamp: new Date().toISOString() });
});
// Central Error Interceptor Middleware
app.use(error_1.errorHandler);
// Boot server
initApp().catch((err) => {
    console.error('Critical server startup failure:', err);
    process.exit(1);
});
