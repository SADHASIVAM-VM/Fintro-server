"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.processReceiptOCR = exports.deleteExpense = exports.updateExpense = exports.createExpense = exports.getExpenses = void 0;
const Expense_1 = require("../models/Expense");
const defaultCategories_1 = require("../config/defaultCategories");
const upload_service_1 = require("../services/upload.service");
const ocr_service_1 = require("../services/ocr.service");
const reminderNotification_service_1 = require("../services/reminderNotification.service");
// GET PAGINATED EXPENSES
const getExpenses = async (req, res) => {
    if (!req.user) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
    }
    try {
        const page = Number(req.query.page) || 1;
        const limit = Number(req.query.limit) || 10;
        const search = req.query.search ? String(req.query.search) : '';
        const category = req.query.category ? String(req.query.category) : '';
        const paymentMode = req.query.paymentMode ? String(req.query.paymentMode) : '';
        const startDate = req.query.startDate ? String(req.query.startDate) : '';
        const endDate = req.query.endDate ? String(req.query.endDate) : '';
        const sortBy = req.query.sortBy ? String(req.query.sortBy) : 'date';
        const sortOrder = req.query.sortOrder === 'asc' ? 1 : -1;
        const query = {};
        // Role check: users can only view their own expenses; admins can view everything
        if (req.user.role !== 'admin') {
            query.createdBy = req.user.id;
        }
        if (search) {
            query.$or = [
                { title: { $regex: search, $options: 'i' } },
                { notes: { $regex: search, $options: 'i' } },
                { tags: { $regex: search, $options: 'i' } },
            ];
        }
        if (category) {
            query.category = category;
        }
        if (paymentMode) {
            query.paymentMode = paymentMode;
        }
        if (startDate || endDate) {
            query.date = {};
            if (startDate)
                query.date.$gte = startDate;
            if (endDate)
                query.date.$lte = endDate;
        }
        const sortOption = {};
        sortOption[sortBy] = sortOrder;
        if (sortBy === 'date') {
            sortOption.createdAt = sortOrder;
        }
        const total = await Expense_1.Expense.countDocuments(query);
        const totalPages = Math.ceil(total / limit);
        // Calculate total amount of all matching expenses (ignoring page pagination)
        const matchingExpensesForSum = await Expense_1.Expense.find(query).select('amount').lean();
        const totalAmount = matchingExpensesForSum.reduce((sum, item) => sum + (item.amount || 0), 0);
        const expenses = await Expense_1.Expense.find(query)
            .populate('category', 'name color icon')
            .populate('createdBy', 'name')
            .sort(sortOption)
            .skip((page - 1) * limit)
            .limit(limit)
            .lean();
        res.status(200).json({
            data: expenses,
            total,
            page,
            limit,
            totalPages,
            totalAmount,
        });
    }
    catch (error) {
        res.status(500).json({ message: error.message || 'Error loading expenses' });
    }
};
exports.getExpenses = getExpenses;
// CREATE EXPENSE
const createExpense = async (req, res) => {
    if (!req.user) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
    }
    const { title, amount, category, paymentMode, date, time, notes, tags } = req.body;
    try {
        let resolvedCategoryId = category;
        if (resolvedCategoryId) {
            const { category: cat, forbidden, inactive } = await (0, defaultCategories_1.findAccessibleCategory)(String(resolvedCategoryId), req.user.id);
            if (forbidden) {
                res.status(403).json({ message: 'Forbidden. You do not have access to this category.' });
                return;
            }
            if (inactive) {
                res.status(400).json({ message: 'This category is inactive. Activate it before selecting it.' });
                return;
            }
            if (!cat) {
                res.status(400).json({ message: 'Invalid category' });
                return;
            }
        }
        else {
            const fallbackId = await (0, defaultCategories_1.getFallbackOthersCategoryId)();
            if (!fallbackId) {
                res.status(400).json({ message: 'Category is required' });
                return;
            }
            resolvedCategoryId = fallbackId;
        }
        let receiptImage = undefined;
        let finalTitle = title;
        let finalAmount = Number(amount);
        if (req.file) {
            const uploadResult = await (0, upload_service_1.cloudnairyUpload)(req.file);
            if (uploadResult?.success && uploadResult.Url?.secure_url) {
                receiptImage = uploadResult.Url.secure_url;
            }
            else if (req.file.filename) {
                receiptImage = `/uploads/${req.file.filename}`;
            }
            // Auto-extract OCR data if title or amount is missing
            if (!finalTitle || isNaN(finalAmount) || finalAmount <= 0) {
                try {
                    const { extractedData } = await ocr_service_1.ocrProvider.processReceipt(req.file.path, req.file.originalname);
                    console.log(extractedData, " extracted data ", "♨️♨️♨️♨️♨️📈");
                    if (!finalTitle && extractedData.merchant) {
                        finalTitle = extractedData.merchant;
                    }
                    if ((isNaN(finalAmount) || finalAmount <= 0) && extractedData.amount) {
                        finalAmount = extractedData.amount;
                    }
                }
                catch (ocrErr) {
                    console.error('OCR auto-extract fallback error in createExpense:', ocrErr);
                }
            }
        }
        const parsedTags = tags ? (typeof tags === 'string' ? JSON.parse(tags) : tags) : [];
        const expense = new Expense_1.Expense({
            title: finalTitle || 'Receipt Expense',
            amount: finalAmount || 0,
            category: resolvedCategoryId,
            paymentMode,
            date,
            time,
            notes,
            tags: parsedTags,
            receiptImage,
            createdBy: req.user.id,
        });
        await expense.save();
        const expenseMonth = typeof date === 'string' && /^\d{4}-\d{2}/.test(date) ? date.slice(0, 7) : undefined;
        await (0, reminderNotification_service_1.evaluateBudgetAlertsForUser)(req.user.id, expenseMonth).catch((pushErr) => {
            console.error('Budget alert check failed after createExpense:', pushErr);
        });
        const populated = await expense.populate([
            { path: 'category', select: 'name color icon' },
            { path: 'createdBy', select: 'name' }
        ]);
        res.status(201).json(populated);
    }
    catch (error) {
        res.status(500).json({ message: error.message || 'Error creating expense' });
    }
};
exports.createExpense = createExpense;
// UPDATE EXPENSE
const updateExpense = async (req, res) => {
    if (!req.user) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
    }
    const { id } = req.params;
    const { title, amount, category, paymentMode, date, time, notes, tags } = req.body;
    try {
        const expense = await Expense_1.Expense.findById(id);
        if (!expense) {
            res.status(404).json({ message: 'Expense not found' });
            return;
        }
        // Role check: Only author or admins can edit
        if (expense.createdBy.toString() !== req.user.id && req.user.role !== 'admin') {
            res.status(403).json({ message: 'Forbidden. You can only edit your own expenses.' });
            return;
        }
        if (category) {
            const { category: cat, forbidden, inactive } = await (0, defaultCategories_1.findAccessibleCategory)(String(category), req.user.id);
            if (forbidden) {
                res.status(403).json({ message: 'Forbidden. You do not have access to this category.' });
                return;
            }
            if (inactive) {
                res.status(400).json({ message: 'This category is inactive. Activate it before selecting it.' });
                return;
            }
            if (!cat) {
                res.status(400).json({ message: 'Invalid category' });
                return;
            }
            expense.category = category;
        }
        if (title)
            expense.title = title;
        if (amount)
            expense.amount = Number(amount);
        if (paymentMode)
            expense.paymentMode = paymentMode;
        if (date)
            expense.date = date;
        if (time)
            expense.time = time;
        if (notes)
            expense.notes = notes;
        if (tags) {
            expense.tags = typeof tags === 'string' ? JSON.parse(tags) : tags;
        }
        if (req.file) {
            const uploadResult = await (0, upload_service_1.cloudnairyUpload)(req.file);
            if (uploadResult?.success && uploadResult.Url?.secure_url) {
                expense.receiptImage = uploadResult.Url.secure_url;
            }
            else if (req.file.filename) {
                expense.receiptImage = `/uploads/${req.file.filename}`;
            }
        }
        await expense.save();
        const updatedMonth = typeof expense.date === 'string' && /^\d{4}-\d{2}/.test(expense.date)
            ? expense.date.slice(0, 7)
            : undefined;
        await (0, reminderNotification_service_1.evaluateBudgetAlertsForUser)(expense.createdBy, updatedMonth).catch((pushErr) => {
            console.error('Budget alert check failed after updateExpense:', pushErr);
        });
        const populated = await expense.populate([
            { path: 'category', select: 'name color icon' },
            { path: 'createdBy', select: 'name' }
        ]);
        res.status(200).json(populated);
    }
    catch (error) {
        res.status(500).json({ message: error.message || 'Error updating expense' });
    }
};
exports.updateExpense = updateExpense;
// DELETE EXPENSE
const deleteExpense = async (req, res) => {
    if (!req.user) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
    }
    const { id } = req.params;
    try {
        const expense = await Expense_1.Expense.findById(id);
        if (!expense) {
            res.status(404).json({ message: 'Expense not found' });
            return;
        }
        // Role check: Only creator or admins can delete
        if (expense.createdBy.toString() !== req.user.id && req.user.role !== 'admin') {
            res.status(403).json({ message: 'Forbidden. You can only delete your own records.' });
            return;
        }
        await Expense_1.Expense.findByIdAndDelete(id);
        res.status(200).json({ success: true, id });
    }
    catch (error) {
        res.status(500).json({ message: error.message || 'Error deleting expense' });
    }
};
exports.deleteExpense = deleteExpense;
// PROCESS RECEIPT OCR DIRECTLY
const processReceiptOCR = async (req, res) => {
    if (!req.user) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
    }
    try {
        const file = req.file;
        if (!file) {
            res.status(400).json({ message: 'No file uploaded' });
            return;
        }
        const { ocrText, extractedData } = await ocr_service_1.ocrProvider.processReceipt(file.path, file.originalname);
        res.status(200).json({
            success: true,
            ocrText,
            extractedData,
            data: {
                ocrText,
                extractedData,
            },
        });
    }
    catch (error) {
        res.status(500).json({ message: error.message || 'OCR processing failed' });
    }
};
exports.processReceiptOCR = processReceiptOCR;
