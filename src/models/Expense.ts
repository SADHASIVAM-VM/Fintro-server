import mongoose, { Schema, Document } from 'mongoose';

export type ReceiptDocumentType =
  | 'upi_screenshot'
  | 'printed_bill'
  | 'handwritten_bill'
  | 'unknown';

export type ReceiptPaymentStatus = 'success' | 'pending' | 'failed' | 'unknown';

export interface IExpenseLineItem {
  name: string;
  qty?: number | null;
  price?: number | null;
  total?: number | null;
}

export interface IExpense extends Document {
  title: string;
  amount: number;
  category: mongoose.Types.ObjectId;
  paymentMode: 'cash' | 'upi' | 'credit_card' | 'debit_card' | 'net_banking';
  date: string; // YYYY-MM-DD
  time?: string; // HH:MM
  notes?: string;
  receiptImage?: string;
  tags?: string[];
  // Extracted / receipt metadata (all optional/nullable for backwards compatibility)
  transactionId?: string | null;
  billNumber?: string | null;
  merchantName?: string | null;
  paymentApp?: string | null;
  upiId?: string | null;
  paymentStatus?: ReceiptPaymentStatus;
  documentType?: ReceiptDocumentType;
  currency?: string;
  subtotal?: number | null;
  taxAmount?: number | null;
  discount?: number | null;
  lineItems?: IExpenseLineItem[];
  ocrConfidence?: number | null;
  ocrSource?: 'manual' | 'ocr';
  rawOcrText?: string | null;
  createdBy: mongoose.Types.ObjectId;
}

const LineItemSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    qty: { type: Number, default: null },
    price: { type: Number, default: null },
    total: { type: Number, default: null },
  },
  { _id: false }
);

const ExpenseSchema: Schema = new Schema(
  {
    title: { type: String, required: true },
    amount: { type: Number, required: true },
    category: { type: Schema.Types.ObjectId, ref: 'Category', required: true },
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
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

// Indexes for performance optimization
ExpenseSchema.index({ createdBy: 1 });
ExpenseSchema.index({ date: -1 });
ExpenseSchema.index({ category: 1 });
ExpenseSchema.index(
  { createdBy: 1, transactionId: 1 },
  { partialFilterExpression: { transactionId: { $type: 'string' } } }
);

export const Expense = mongoose.model<IExpense>('Expense', ExpenseSchema);
export default Expense;
