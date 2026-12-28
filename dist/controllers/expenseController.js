"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.processReceiptOCR = exports.deleteExpense = exports.updateExpense = exports.createExpense = exports.getExpenses = void 0;
const fs_1 = __importDefault(require("fs"));
const Expense_1 = require("../models/Expense");
const Category_1 = require("../models/Category");
const defaultCategories_1 = require("../config/defaultCategories");
const upload_service_1 = require("../services/upload.service");
const ocr_service_1 = require("../services/ocr.service");
const reminderNotification_service_1 = require("../services/reminderNotification.service");
function toNullableString(value) {
    if (value === undefined || value === null)
        return null;
    const trimmed = String(value).trim();
    if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'undefined') {
        return null;
    }
    return trimmed;
}
function toNullableNumber(value) {
    if (value === undefined || value === null || value === '')
        return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}
function parseJsonArray(value) {
    if (!value)
        return [];
    if (Array.isArray(value))
        return value;
    if (typeof value === 'string') {
        try {
            const parsed = JSON.parse(value);
            return Array.isArray(parsed) ? parsed : [];
        }
        catch {
            return [];
        }
    }
    return [];
}
function sanitizeLineItems(raw) {
    return parseJsonArray(raw)
        .map((item) => {
        if (!item || typeof item !== 'object')
            return null;
        const name = toNullableString(item.name);
        if (!name)
            return null;
        return {
            name,
            qty: toNullableNumber(item.qty),
            price: toNullableNumber(item.price),
            total: toNullableNumber(item.total),
        };
    })
        .filter((x) => x !== null);
}
function normalizeDocumentType(value) {
    const allowed = ['upi_screenshot', 'printed_bill', 'handwritten_bill', 'unknown'];
    const str = String(value || 'unknown').toLowerCase();
    return allowed.includes(str) ? str : 'unknown';
}
function normalizePaymentStatus(value) {
    const allowed = ['success', 'pending', 'failed', 'unknown'];
    const str = String(value || 'unknown').toLowerCase();
    return allowed.includes(str) ? str : 'unknown';
}
function safeUnlink(filePath) {
    if (!filePath)
        return;
    fs_1.default.unlink(filePath, () => { });
}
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
                { merchantName: { $regex: search, $options: 'i' } },
                { transactionId: { $regex: search, $options: 'i' } },
                { billNumber: { $regex: search, $options: 'i' } },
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
    const { title, amount, category, paymentMode, date, time, notes, tags, transactionId, billNumber, merchantName, paymentApp, upiId, paymentStatus, documentType, currency, subtotal, taxAmount, discount, lineItems, ocrConfidence, ocrSource, rawOcrText, } = req.body;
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
        let finalTitle = toNullableString(title) ?? '';
        let finalAmount = Number(amount);
        let finalMerchantName = toNullableString(merchantName);
        let finalTransactionId = toNullableString(transactionId);
        let finalBillNumber = toNullableString(billNumber);
        let finalPaymentApp = toNullableString(paymentApp);
        let finalUpiId = toNullableString(upiId);
        let finalPaymentStatus = normalizePaymentStatus(paymentStatus);
        let finalDocumentType = normalizeDocumentType(documentType);
        let finalCurrency = toNullableString(currency) ?? 'INR';
        let finalSubtotal = toNullableNumber(subtotal);
        let finalTaxAmount = toNullableNumber(taxAmount);
        let finalDiscount = toNullableNumber(discount);
        let finalLineItems = sanitizeLineItems(lineItems);
        let finalOcrConfidence = toNullableNumber(ocrConfidence);
        let finalOcrSource = ocrSource === 'ocr' ? 'ocr' : 'manual';
        let finalRawOcrText = toNullableString(rawOcrText);
        let finalDate = toNullableString(date) ?? new Date().toISOString().slice(0, 10);
        let finalTime = toNullableString(time) ?? undefined;
        let finalNotes = toNullableString(notes) ?? undefined;
        let finalPaymentMode = toNullableString(paymentMode) ?? 'upi';
        if (req.file) {
            const uploadResult = await (0, upload_service_1.cloudnairyUpload)(req.file);
            if (uploadResult?.success && uploadResult.Url?.secure_url) {
                receiptImage = uploadResult.Url.secure_url;
            }
            else if (req.file.filename) {
                receiptImage = `/uploads/${req.file.filename}`;
            }
            // Auto-extract OCR data only if title or amount is missing on direct upload
            if (!finalTitle || isNaN(finalAmount) || finalAmount <= 0) {
                try {
                    const { ocrText, extractedData } = await ocr_service_1.ocrProvider.processReceipt(req.file.path, {
                        originalName: req.file.originalname,
                    });
                    if (!finalTitle && extractedData.merchantName) {
                        finalTitle = extractedData.merchantName;
                    }
                    if ((isNaN(finalAmount) || finalAmount <= 0) && extractedData.amount) {
                        finalAmount = extractedData.amount;
                    }
                    if (!finalMerchantName)
                        finalMerchantName = extractedData.merchantName;
                    if (!finalTransactionId)
                        finalTransactionId = extractedData.transactionId;
                    if (!finalBillNumber)
                        finalBillNumber = extractedData.billNumber;
                    if (!finalPaymentApp)
                        finalPaymentApp = extractedData.paymentApp;
                    if (!finalUpiId)
                        finalUpiId = extractedData.upiId;
                    if (finalPaymentStatus === 'unknown')
                        finalPaymentStatus = extractedData.paymentStatus;
                    if (finalDocumentType === 'unknown')
                        finalDocumentType = extractedData.documentType;
                    if (finalSubtotal === null)
                        finalSubtotal = extractedData.subtotal;
                    if (finalTaxAmount === null)
                        finalTaxAmount = extractedData.taxAmount;
                    if (finalDiscount === null)
                        finalDiscount = extractedData.discount;
                    if (finalLineItems.length === 0)
                        finalLineItems = extractedData.lineItems;
                    if (finalOcrConfidence === null)
                        finalOcrConfidence = extractedData.confidence;
                    if (!finalRawOcrText && ocrText)
                        finalRawOcrText = ocrText;
                    if (!finalTime && extractedData.time)
                        finalTime = extractedData.time;
                    if (!finalNotes && extractedData.notes)
                        finalNotes = extractedData.notes;
                    if (!paymentMode && extractedData.paymentMode)
                        finalPaymentMode = extractedData.paymentMode;
                    finalOcrSource = 'ocr';
                }
                catch (ocrErr) {
                    console.error('OCR auto-extract fallback error in createExpense:', ocrErr);
                }
            }
            // Clean up local temp file only if uploaded to Cloudinary
            if (uploadResult?.success && uploadResult.Url?.secure_url) {
                safeUnlink(req.file.path);
            }
        }
        const parsedTags = parseJsonArray(tags)
            .map((t) => String(t).trim())
            .filter(Boolean);
        const expense = new Expense_1.Expense({
            title: finalTitle || 'Receipt Expense',
            amount: Number.isFinite(finalAmount) && finalAmount > 0 ? finalAmount : 0,
            category: resolvedCategoryId,
            paymentMode: finalPaymentMode,
            date: finalDate,
            time: finalTime,
            notes: finalNotes,
            tags: parsedTags,
            receiptImage,
            transactionId: finalTransactionId,
            billNumber: finalBillNumber,
            merchantName: finalMerchantName,
            paymentApp: finalPaymentApp,
            upiId: finalUpiId,
            paymentStatus: finalPaymentStatus,
            documentType: finalDocumentType,
            currency: finalCurrency,
            subtotal: finalSubtotal,
            taxAmount: finalTaxAmount,
            discount: finalDiscount,
            lineItems: finalLineItems,
            ocrConfidence: finalOcrConfidence,
            ocrSource: finalOcrSource,
            rawOcrText: finalRawOcrText,
            createdBy: req.user.id,
        });
        await expense.save();
        const expenseMonth = /^\d{4}-\d{2}/.test(finalDate) ? finalDate.slice(0, 7) : undefined;
        await (0, reminderNotification_service_1.evaluateBudgetAlertsForUser)(req.user.id, expenseMonth).catch((pushErr) => {
            console.error('Budget alert check failed after createExpense:', pushErr);
        });
        const populated = await expense.populate([
            { path: 'category', select: 'name color icon' },
            { path: 'createdBy', select: 'name' },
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
    const { title, amount, category, paymentMode, date, time, notes, tags, transactionId, billNumber, merchantName, paymentApp, upiId, paymentStatus, documentType, currency, subtotal, taxAmount, discount, lineItems, } = req.body;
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
        if (amount !== undefined && amount !== '')
            expense.amount = Number(amount);
        if (paymentMode)
            expense.paymentMode = paymentMode;
        if (date)
            expense.date = date;
        if (time !== undefined)
            expense.time = toNullableString(time) ?? undefined;
        if (notes !== undefined)
            expense.notes = toNullableString(notes) ?? undefined;
        if (tags !== undefined) {
            expense.tags = parseJsonArray(tags)
                .map((t) => String(t).trim())
                .filter(Boolean);
        }
        if (transactionId !== undefined)
            expense.transactionId = toNullableString(transactionId);
        if (billNumber !== undefined)
            expense.billNumber = toNullableString(billNumber);
        if (merchantName !== undefined)
            expense.merchantName = toNullableString(merchantName);
        if (paymentApp !== undefined)
            expense.paymentApp = toNullableString(paymentApp);
        if (upiId !== undefined)
            expense.upiId = toNullableString(upiId);
        if (paymentStatus !== undefined) {
            expense.paymentStatus = normalizePaymentStatus(paymentStatus);
        }
        if (documentType !== undefined) {
            expense.documentType = normalizeDocumentType(documentType);
        }
        if (currency !== undefined)
            expense.currency = toNullableString(currency) ?? 'INR';
        if (subtotal !== undefined)
            expense.subtotal = toNullableNumber(subtotal);
        if (taxAmount !== undefined)
            expense.taxAmount = toNullableNumber(taxAmount);
        if (discount !== undefined)
            expense.discount = toNullableNumber(discount);
        if (lineItems !== undefined)
            expense.lineItems = sanitizeLineItems(lineItems);
        if (req.file) {
            const uploadResult = await (0, upload_service_1.cloudnairyUpload)(req.file);
            if (uploadResult?.success && uploadResult.Url?.secure_url) {
                expense.receiptImage = uploadResult.Url.secure_url;
                safeUnlink(req.file.path);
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
            { path: 'createdBy', select: 'name' },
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
    const file = req.file;
    if (!file) {
        res.status(400).json({ message: 'No file uploaded' });
        return;
    }
    try {
        // Load accessible active categories so OCR can suggest a matching categoryId
        const activeCategories = await Category_1.Category.find({
            isActive: { $ne: false },
            $or: [
                { isDefault: true },
                { createdBy: null },
                { createdBy: req.user.id },
            ],
        })
            .select('_id name')
            .lean();
        const categoryNames = activeCategories.map((c) => c.name);
        const { ocrText, extractedData } = await ocr_service_1.ocrProvider.processReceipt(file.path, {
            originalName: file.originalname,
            categoryNames,
        });
        const suggestedCategory = extractedData.suggestedCategoryName
            ? activeCategories.find((c) => c.name.toLowerCase() === extractedData.suggestedCategoryName.toLowerCase())
            : undefined;
        // Duplicate UTR / transactionId check (only when transactionId is non-null)
        let isDuplicate = false;
        let duplicateExpense = null;
        if (extractedData.transactionId) {
            const existing = await Expense_1.Expense.findOne({
                createdBy: req.user.id,
                transactionId: extractedData.transactionId,
            })
                .select('_id title amount date')
                .lean();
            if (existing) {
                isDuplicate = true;
                duplicateExpense = {
                    _id: String(existing._id),
                    title: existing.title,
                    amount: existing.amount,
                    date: existing.date,
                };
            }
        }
        const enrichedExtracted = {
            ...extractedData,
            suggestedCategoryId: suggestedCategory ? String(suggestedCategory._id) : null,
            isDuplicate,
            duplicateExpense,
        };
        res.status(200).json({
            success: true,
            ocrText,
            extractedData: enrichedExtracted,
            isDuplicate,
            duplicateExpense,
            data: {
                ocrText,
                extractedData: enrichedExtracted,
                isDuplicate,
                duplicateExpense,
            },
        });
    }
    catch (error) {
        res.status(500).json({ message: error.message || 'OCR processing failed' });
    }
    finally {
        // Temp file is only needed for OCR; actual receipt is uploaded to Cloudinary on final Save
        safeUnlink(file.path);
    }
};
exports.processReceiptOCR = processReceiptOCR;
