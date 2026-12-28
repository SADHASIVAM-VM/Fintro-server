"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.Expense = void 0;
const mongoose_1 = __importStar(require("mongoose"));
const LineItemSchema = new mongoose_1.Schema({
    name: { type: String, required: true, trim: true },
    qty: { type: Number, default: null },
    price: { type: Number, default: null },
    total: { type: Number, default: null },
}, { _id: false });
const ExpenseSchema = new mongoose_1.Schema({
    title: { type: String, required: true },
    amount: { type: Number, required: true },
    category: { type: mongoose_1.Schema.Types.ObjectId, ref: 'Category', required: true },
    paymentMode: {
        type: String,
        enum: ['cash', 'upi', 'credit_card', 'debit_card', 'net_banking'],
        required: true,
    },
    date: { type: String, required: true },
    time: { type: String },
    notes: { type: String },
    receiptImage: { type: String },
    tags: [{ type: String }],
    transactionId: { type: String, default: null, trim: true },
    billNumber: { type: String, default: null, trim: true },
    merchantName: { type: String, default: null, trim: true },
    paymentApp: { type: String, default: null, trim: true },
    upiId: { type: String, default: null, trim: true },
    paymentStatus: {
        type: String,
        enum: ['success', 'pending', 'failed', 'unknown'],
        default: 'unknown',
    },
    documentType: {
        type: String,
        enum: ['upi_screenshot', 'printed_bill', 'handwritten_bill', 'unknown'],
        default: 'unknown',
    },
    currency: { type: String, default: 'INR' },
    subtotal: { type: Number, default: null },
    taxAmount: { type: Number, default: null },
    discount: { type: Number, default: null },
    lineItems: { type: [LineItemSchema], default: [] },
    ocrConfidence: { type: Number, default: null },
    ocrSource: {
        type: String,
        enum: ['manual', 'ocr'],
        default: 'manual',
    },
    rawOcrText: { type: String, default: null },
    createdBy: { type: mongoose_1.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });
// Indexes for performance optimization
ExpenseSchema.index({ createdBy: 1 });
ExpenseSchema.index({ date: -1 });
ExpenseSchema.index({ category: 1 });
ExpenseSchema.index({ createdBy: 1, transactionId: 1 }, { partialFilterExpression: { transactionId: { $type: 'string' } } });
exports.Expense = mongoose_1.default.model('Expense', ExpenseSchema);
exports.default = exports.Expense;
