import Tesseract from 'tesseract.js';
import path from 'path';
import fs from 'fs';
import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import sharp from 'sharp';
import type {
  IExpenseLineItem,
  ReceiptDocumentType,
  ReceiptPaymentStatus,
} from '../models/Expense';

dayjs.extend(customParseFormat);

export type ExpensePaymentMode =
  | 'cash'
  | 'upi'
  | 'credit_card'
  | 'debit_card'
  | 'net_banking';

export interface OCROptions {
  originalName?: string;
  categoryNames?: string[];
}

export interface ExtractedReceiptData {
  // Canonical structured fields
  merchantName: string | null;
  amount: number | null;
  date: string | null; // YYYY-MM-DD
  time: string | null; // HH:mm (24h)
  transactionId: string | null; // UTR / UPI Ref / Txn ID (null for shop/handwritten bills without one)
  billNumber: string | null; // Invoice / Bill / Receipt / Order number
  paymentApp: string | null; // Google Pay, PhonePe, Paytm, BHIM, Slice, Amazon Pay, Cred, Navi
  upiId: string | null; // VPA e.g. shop@okaxis
  paymentMode: ExpensePaymentMode;
  paymentStatus: ReceiptPaymentStatus;
  documentType: ReceiptDocumentType;
  transactionType: 'paid' | 'received' | 'unknown';
  currency: string;
  subtotal: number | null;
  taxAmount: number | null;
  discount: number | null;
  lineItems: IExpenseLineItem[];
  notes: string | null;
  suggestedCategoryName: string | null;
  confidence: number; // 0..1 honest composite confidence score

  // Backwards-compatible aliases for legacy callers (strictly non-fabricated)
  merchant?: string | null;
  tax?: number | null;
  invoiceNumber?: string | null;
  upiRef?: string | null;
}

export interface IOCRProvider {
  processReceipt(
    filePath: string,
    originalNameOrOptions?: string | OCROptions
  ): Promise<{
    ocrText: string;
    extractedData: ExtractedReceiptData;
  }>;
}

interface TesseractPassResult {
  text: string;
  confidence: number; // 0..1
}

const SUPPORTED_IMAGE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.bmp',
  '.pbm',
  '.avif',
  '.jfif',
  '.tiff',
  '.tif',
  '.gif',
  '.heic',
  '.heif',
]);

const PAYMENT_APP_PATTERNS: Array<{ app: string; pattern: RegExp }> = [
  { app: 'Google Pay', pattern: /\b(?:google\s*pay|gpay|g\s*pay|tez)\b/i },
  { app: 'PhonePe', pattern: /\b(?:phone\s*pe|phonepe)\b/i },
  { app: 'Paytm', pattern: /\b(?:paytm)\b/i },
  { app: 'BHIM', pattern: /\b(?:bhim(?:\s*upi)?)\b/i },
  { app: 'Amazon Pay', pattern: /\b(?:amazon\s*pay)\b/i },
  { app: 'Slice', pattern: /\b(?:slice(?:\s*pay)?)\b/i },
  { app: 'CRED', pattern: /\b(?:cred\s*pay|powered\s*by\s*cred|\bcred\b)\b/i },
  { app: 'Navi', pattern: /\b(?:navi\s*upi|\bnavi\b)\b/i },
  { app: 'FamPay', pattern: /\b(?:fampay|famapp)\b/i },
];

const VPA_APP_HINTS: Array<{ app: string; suffix: RegExp }> = [
  { app: 'Google Pay', suffix: /@(?:okaxis|okhdfcbank|okicici|oksbi)$/i },
  { app: 'PhonePe', suffix: /@(?:ybl|ibl|axl)$/i },
  { app: 'Paytm', suffix: /@(?:paytm|ptsbi|ptaxis|pthdfc|ptyes)$/i },
  { app: 'Amazon Pay', suffix: /@(?:apl|rapl|yapl)$/i },
  { app: 'BHIM', suffix: /@(?:upi)$/i },
];

const EMAIL_DOMAIN_BLOCKLIST =
  /@(?:gmail|yahoo|outlook|hotmail|icloud|proton|protonmail|live|msn|rediffmail|aol)\./i;

const KNOWN_BRANDS: string[] = [
  'swiggy',
  'zomato',
  'zepto',
  'blinkit',
  'instamart',
  'bigbasket',
  'amazon',
  'flipkart',
  'myntra',
  'ajio',
  'nykaa',
  'meesho',
  'uber',
  'ola',
  'rapido',
  'redbus',
  'irctc',
  'makemytrip',
  'dmart',
  'reliance smart',
  'reliance fresh',
  'more supermarket',
  'starbucks',
  'mcdonalds',
  "mcdonald's",
  'kfc',
  'dominos',
  "domino's",
  'burger king',
  'subway',
  'pizza hut',
  'haldirams',
  'apollo pharmacy',
  'medplus',
  '1mg',
  'pharmeasy',
  'hpcl',
  'bpcl',
  'indian oil',
  'iocl',
  'bharat petroleum',
  'airtel',
  'jio',
  'bsnl',
  'act fibernet',
  'netflix',
  'spotify',
  'bookmyshow',
];

const INVALID_TXN_ID_WORDS = new Set([
  'success',
  'successful',
  'completed',
  'pending',
  'failed',
  'cancelled',
  'canceled',
  'details',
  'detail',
  'history',
  'status',
  'receipt',
  'payment',
  'transaction',
  'upi',
  'na',
  'nil',
  'none',
  'null',
  'paid',
  'sent',
  'from',
  'to',
]);

const NOISE_HEADER_PATTERN =
  /^(?:tax\s*invoice|retail\s*invoice|invoice|cash\s*memo|credit\s*memo|bill\s*of\s*supply|estimate|quotation|receipt|original|duplicate|triplicate|customer\s*copy|merchant\s*copy|welcome|thank\s*you|thanks|visit\s*again|powered\s*by|paid|sent|debited|received|transaction|payment|completed|successful|pending|failed|slice|phonepe|paytm|gpay|google\s*pay|bhim|upi|pass|crop|full|result|ph\s*:|tel\s*:|mob\s*:|gstin|gst\s*no|cin\s*:|fssai|date\s*:|time\s*:|bill\s*no|inv\s*no|table\s*no|order\s*no|sr\s*no|sl\s*no)/i;

const LINE_ITEM_EXCLUDE_PATTERN =
  /\b(?:total|sub\s*total|subtotal|grand\s*total|net\s*amount|net\s*payable|amount\s*payable|balance|round\s*off|rounding|gst|cgst|sgst|igst|vat|cess|tax|service\s*charge|delivery\s*charge|packing|discount|coupon|savings|saved|cash|change|tendered|paid|card|upi|net\s*banking|mrp\s*total|you\s*saved|items?\s*qty|total\s*qty|qty\s*[:=]|gstin|fssai|phone|mobile|tel|invoice|bill\s*no|receipt\s*no|order\s*id|txn|transaction|utr|ref\s*no|date|time)\b/i;

const CATEGORY_KEYWORDS: Array<{ categoryHints: string[]; words: RegExp }> = [
  {
    categoryHints: ['food', 'dining', 'meals', 'grocery', 'groceries', 'restaurant'],
    words:
      /\b(?:swiggy|zomato|zepto|blinkit|instamart|bigbasket|dmart|supermarket|grocery|kirana|bakery|cafe|coffee|tea|restaurant|hotel|biryani|pizza|burger|kfc|mcdonald|domino|subway|starbucks|canteen|lunch|dinner|breakfast|snacks|milk|vegetables|fruits|chicken|mutton|fish|juice|mess|tiffin|food)\b/i,
  },
  {
    categoryHints: ['travel', 'transport', 'commute', 'fuel', 'petrol'],
    words:
      /\b(?:uber|ola|rapido|auto|cab|taxi|metro|bus|train|irctc|flight|indigo|air\s*india|redbus|makemytrip|petrol|diesel|fuel|hpcl|bpcl|indian\s*oil|iocl|shell|toll|parking|fastag|ticket|travel|fare|km)\b/i,
  },
  {
    categoryHints: ['healthcare', 'health', 'medical', 'medicine', 'pharmacy'],
    words:
      /\b(?:apollo|medplus|pharmacy|medical|chemist|clinic|hospital|doctor|dr\.|lab|diagnostic|scan|tablet|capsule|syrup|mg|1mg|pharmeasy|health|dental|optical|medicine)\b/i,
  },
  {
    categoryHints: ['housing', 'rent', 'utilities', 'bills', 'electricity', 'internet'],
    words:
      /\b(?:rent|maintenance|electricity|power|eb\s*bill|bescom|tangedco|mseb|water\s*bill|gas\s*cylinder|indane|hp\s*gas|bharat\s*gas|broadband|wifi|internet|act\s*fibernet|airtel|jio|bsnl|recharge|dth|housing|society)\b/i,
  },
  {
    categoryHints: ['shopping', 'retail', 'clothes', 'apparel', 'electronics'],
    words:
      /\b(?:amazon|flipkart|myntra|ajio|nykaa|meesho|decathlon|ikea|croma|reliance\s*digital|zudio|westside|trends|pantaloons|h&m|zara|mall|garments|apparel|shoes|watch|electronics|mobile|shirt|jeans|shopping|store|mart|emporium)\b/i,
  },
  {
    categoryHints: ['entertainment', 'movies', 'subscriptions'],
    words:
      /\b(?:netflix|spotify|prime\s*video|hotstar|youtube|bookmyshow|pvr|inox|cinema|movie|game|steam|playstation|subscription)\b/i,
  },
];

function sanitizeLine(raw: string): string {
  return raw
    .replace(/[©®™~`|^_=<>\\{}\[\]]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function normalizeNumberString(raw: string): number | null {
  let cleaned = raw.trim().replace(/[^0-9.,]/g, '');
  if (!cleaned) return null;

  // Handle European/weird OCR comma decimal like "125,50"
  if (/,\d{2}$/.test(cleaned) && !cleaned.includes('.')) {
    cleaned = cleaned.replace(/,/g, '.');
  } else {
    cleaned = cleaned.replace(/,/g, '');
  }

  // Collapse stray multiple dots e.g. "1.250.00" -> "1250.00"
  const dots = cleaned.split('.');
  if (dots.length > 2) {
    const decimal = dots.pop();
    cleaned = `${dots.join('')}.${decimal}`;
  }

  const val = parseFloat(cleaned);
  if (!Number.isFinite(val) || val <= 0 || val > 10_000_000) return null;
  return Math.round(val * 100) / 100;
}

function isValidTransactionId(candidate: string): boolean {
  const clean = candidate.trim().replace(/^[:\-.\s#]+|[:\-.\s#]+$/g, '');
  if (clean.length < 6 || clean.length > 40) return false;
  if (INVALID_TXN_ID_WORDS.has(clean.toLowerCase())) return false;
  if (!/\d/.test(clean)) return false; // Real UTR/txn IDs always contain digits
  if (/^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(clean)) return false; // Reject dates
  return /^[A-Za-z0-9_-]+$/.test(clean);
}

function isValidMerchantCandidate(candidate: string): boolean {
  const clean = sanitizeLine(candidate)
    .replace(/^[:\-.,\s]+|[:\-.,\s]+$/g, '')
    .trim();
  if (clean.length < 2 || clean.length > 64) return false;
  if (!/[A-Za-z]/.test(clean)) return false;
  if (NOISE_HEADER_PATTERN.test(clean)) return false;
  if (/^[₹$€£%]?\s*[\d,.\s]+$/.test(clean)) return false;
  if (/@[A-Za-z]/.test(clean)) return false; // Skip bare UPI IDs/emails
  if (/^\+?\d[\d\s-]{8,}$/.test(clean)) return false; // Skip phone numbers
  return true;
}

function stripUpiUiButtons(line: string): string {
  return line
    .replace(
      /\s*(?:pay\s*again|send\s*again|view\s*(?:history|details)|share\s*receipt|split\s*(?:expense|bill)|reorder|repeat|download|check\s*balance|need\s*help|powered\s*by).*$/i,
      ''
    )
    .trim();
}

async function runTesseract(
  buffer: Buffer,
  timeoutMs: number
): Promise<TesseractPassResult> {
  const result = await Promise.race([
    Tesseract.recognize(buffer, 'eng'),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`Tesseract OCR timeout after ${timeoutMs}ms`)), timeoutMs)
    ),
  ]);

  const text = result?.data?.text || '';
  const rawConf = Number(result?.data?.confidence ?? 0);
  const confidence = Number.isFinite(rawConf) && rawConf > 0
    ? Math.min(1, Math.max(0, rawConf / 100))
    : 0;

  return { text, confidence };
}

function detectDocumentType(
  rawText: string,
  avgConfidence: number,
  paymentApp: string | null,
  upiId: string | null,
  hasUtrOrTxnRef: boolean
): ReceiptDocumentType {
  const lower = rawText.toLowerCase();

  let upiScore = 0;
  if (paymentApp) upiScore += 3;
  if (upiId) upiScore += 2;
  if (hasUtrOrTxnRef) upiScore += 2;
  if (/\b(?:paid\s*to|sent\s*to|money\s*sent|debited\s*from|banking\s*name|transfer\s*to)\b/i.test(lower)) {
    upiScore += 2;
  }
  if (/\b(?:transaction\s*successful|payment\s*successful|upi\s*transaction|upi\s*ref|utr|pay\s*again|share\s*receipt|split\s*expense)\b/i.test(lower)) {
    upiScore += 2;
  }
  if (/\bT2[0-9]{20,}\b/.test(rawText)) {
    upiScore += 3;
  }

  let printedScore = 0;
  if (/\b(?:tax\s*invoice|gstin|gst\s*no|cgst|sgst|igst|hsn|sac\s*code)\b/i.test(lower)) {
    printedScore += 3;
  }
  if (/\b(?:sub\s*total|subtotal|grand\s*total|net\s*payable|round\s*off|tendered|change\s*due|thank\s*you\s*for\s*shopping|visit\s*again)\b/i.test(lower)) {
    printedScore += 2;
  }
  if (/\b(?:bill\s*no|invoice\s*no|receipt\s*no|order\s*id|table\s*no|kot|token\s*no|pos|cash\s*memo)\b/i.test(lower)) {
    printedScore += 2;
  }
  if (/\b(?:qty|rate|mrp|amount|particulars|description)\b/i.test(lower)) {
    printedScore += 1;
  }

  if (upiScore >= 3 && upiScore >= printedScore) return 'upi_screenshot';
  if (printedScore >= 3) return 'printed_bill';

  const nonEmptyLines = rawText
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 2);
  const alphaRatio =
    rawText.length > 0
      ? (rawText.match(/[A-Za-z0-9]/g)?.length ?? 0) / rawText.length
      : 0;

  if (
    avgConfidence < 0.62 ||
    alphaRatio < 0.45 ||
    (nonEmptyLines.length > 0 && nonEmptyLines.length <= 12 && printedScore < 2 && upiScore < 2)
  ) {
    return 'handwritten_bill';
  }

  if (printedScore >= 1) return 'printed_bill';
  if (upiScore >= 1) return 'upi_screenshot';
  return 'unknown';
}

function detectPaymentApp(rawText: string, upiId: string | null): string | null {
  for (const entry of PAYMENT_APP_PATTERNS) {
    if (entry.pattern.test(rawText)) return entry.app;
  }
  if (upiId) {
    for (const hint of VPA_APP_HINTS) {
      if (hint.suffix.test(upiId)) return hint.app;
    }
  }
  if (/\bT2[0-9]{20,24}\b/.test(rawText)) return 'PhonePe';
  return null;
}

function detectCurrency(rawText: string): string {
  if (/₹|\b(?:inr|rs\.?|rupees?)\b/i.test(rawText)) return 'INR';
  if (/\$\s*\d|\busd\b/i.test(rawText)) return 'USD';
  if (/€\s*\d|\beur\b/i.test(rawText)) return 'EUR';
  if (/£\s*\d|\bgbp\b/i.test(rawText)) return 'GBP';
  return 'INR';
}

function extractUpiId(rawText: string): string | null {
  const matches = rawText.matchAll(/\b([a-zA-Z0-9._-]{2,}@[a-zA-Z][a-zA-Z0-9.]{1,20})\b/g);
  for (const m of matches) {
    const candidate = m[1];
    if (!candidate) continue;
    if (EMAIL_DOMAIN_BLOCKLIST.test(candidate)) continue;
    if (/\.(?:com|in|org|net|co|io|edu|gov)$/i.test(candidate)) continue;
    return candidate.toLowerCase();
  }
  return null;
}

function extractTransactionId(rawText: string): string | null {
  const patterns: RegExp[] = [
    /(?:upi\s*(?:transaction|txn)\s*id|upi\s*ref(?:erence)?\s*(?:id|no\.?|number)?)\s*[:\-|#]?\s*\n?\s*([A-Za-z0-9_-]{6,40})/i,
    /\butr\s*(?:no\.?|number|id)?\s*[:\-|#]?\s*\n?\s*([A-Za-z0-9_-]{8,40})/i,
    /\b(?:transaction|txn)\s*(?:id|no\.?|number|ref(?:erence)?)\s*[:\-|#]?\s*\n?\s*([A-Za-z0-9_-]{6,40})/i,
    /\b(?:imps|neft|rtgs|rrn|bank)\s*ref(?:erence)?\s*(?:no\.?|id)?\s*[:\-|#]?\s*([A-Za-z0-9_-]{6,40})/i,
    /\b(?:ref(?:erence)?\s*(?:no\.?|id|number))\s*[:\-|#]?\s*([A-Za-z0-9_-]{8,40})/i,
    // PhonePe standalone txn id TyyMMdd...
    /\b(T2[0-9]{18,26})\b/,
    // Paytm / GPay long numeric reference near UPI keywords
    /(?:upi|gpay|paytm|bhim)[\s\S]{0,40}?\b(\d{12})\b/i,
  ];

  for (const pattern of patterns) {
    const match = rawText.match(pattern);
    if (match && match[1] && isValidTransactionId(match[1])) {
      return match[1].trim();
    }
  }
  return null;
}

function extractBillNumber(rawText: string, existingTxnId: string | null): string | null {
  const patterns: RegExp[] = [
    /\b(?:tax\s*invoice|invoice|inv|bill|receipt|cash\s*memo|memo|order|slip|token)\s*(?:no\.?|number|id|#)\s*[:\-|#]?\s*([A-Za-z0-9/_-]{2,32})/i,
    /\b(?:order\s*id)\s*[:\-|#]?\s*([A-Za-z0-9_-]{4,32})/i,
  ];

  for (const pattern of patterns) {
    const match = rawText.match(pattern);
    if (match && match[1]) {
      const candidate = match[1].trim().replace(/^[:\-.#]+|[:\-.#]+$/g, '');
      if (candidate.length < 2) continue;
      if (INVALID_TXN_ID_WORDS.has(candidate.toLowerCase())) continue;
      if (!/\d/.test(candidate)) continue;
      if (existingTxnId && candidate.toLowerCase() === existingTxnId.toLowerCase()) continue;
      return candidate;
    }
  }
  return null;
}

function extractDate(rawText: string): string | null {
  const today = dayjs();
  const dateRegexes: RegExp[] = [
    /\b(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})\b/,
    /\b(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})\b/,
    /\b(\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[\s,'"`\-]*\d{2,4})\b/i,
    /\b((?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2}[\s,'"`\-]*\d{2,4})\b/i,
    /\b(\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*)\b/i,
  ];

  const formats = [
    'YYYY-MM-DD',
    'YYYY/MM/DD',
    'YYYY.MM.DD',
    'DD-MM-YYYY',
    'DD/MM/YYYY',
    'DD.MM.YYYY',
    'DD-MM-YY',
    'DD/MM/YY',
    'D-M-YYYY',
    'D/M/YYYY',
    'D-M-YY',
    'D/M/YY',
    'DD MMM YYYY',
    'D MMM YYYY',
    'DD MMMM YYYY',
    'D MMMM YYYY',
    'DD MMM YY',
    'D MMM YY',
    'MMM DD YYYY',
    'MMMM DD YYYY',
    'MMM D YYYY',
    'DD MMM',
    'D MMM',
  ];

  for (const regex of dateRegexes) {
    const m = rawText.match(regex);
    if (!m || !m[1]) continue;
    const cleaned = m[1]
      .replace(/['"`]/g, ' ')
      .replace(/,/g, ' ')
      .replace(/\bsept\b/i, 'Sep')
      .replace(/\s+/g, ' ')
      .trim();

    const parsed = dayjs(cleaned, formats, true);
    const candidate = parsed.isValid() ? parsed : dayjs(cleaned, formats);
    if (candidate.isValid()) {
      // If year wasn't present (e.g. "14 Sep"), keep current year
      const hasYear = /\d{2,4}$/.test(cleaned) && cleaned.split(/[\s/-]/).length >= 3;
      const finalDate = hasYear ? candidate : candidate.year(today.year());
      if (finalDate.year() >= 2015 && finalDate.year() <= today.year() + 1) {
        return finalDate.format('YYYY-MM-DD');
      }
    }
  }

  // PhonePe txn ID embeds date: TyyMMddHHmmss...
  const phonePeTxn = rawText.match(/\bT(2[0-9])(0[1-9]|1[0-2])(0[1-9]|[12][0-9]|3[01])\d+/);
  if (phonePeTxn) {
    const candidateDate = `20${phonePeTxn[1]}-${phonePeTxn[2]}-${phonePeTxn[3]}`;
    if (dayjs(candidateDate, 'YYYY-MM-DD', true).isValid()) {
      return candidateDate;
    }
  }

  return null;
}

function extractTime(rawText: string): string | null {
  // 12-hour format with am/pm (most common in UPI screenshots & thermal bills)
  const twelveHour = rawText.match(/\b(0?[1-9]|1[0-2])[:.](\d{2})(?:[:.]\d{2})?\s*(am|pm)\b/i);
  if (twelveHour) {
    let hour = parseInt(twelveHour[1], 10);
    const minute = twelveHour[2];
    const meridiem = twelveHour[3].toLowerCase();
    if (meridiem === 'pm' && hour !== 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    return `${String(hour).padStart(2, '0')}:${minute}`;
  }

  // 24-hour format next to "time" keyword or HH:MM:SS
  const explicitTime = rawText.match(/\btime\s*[:\-]?\s*([01]?\d|2[0-3])[:.](\d{2})(?:[:.]\d{2})?\b/i);
  if (explicitTime) {
    return `${explicitTime[1].padStart(2, '0')}:${explicitTime[2]}`;
  }

  const hms = rawText.match(/\b([01]?\d|2[0-3]):([0-5]\d):[0-5]\d\b/);
  if (hms) {
    return `${hms[1].padStart(2, '0')}:${hms[2]}`;
  }

  // PhonePe txn ID embeds time: TyyMMddHHmmss...
  const phonePeTxn = rawText.match(/\bT2[0-9](?:0[1-9]|1[0-2])(?:0[1-9]|[12][0-9]|3[01])([01]\d|2[0-3])([0-5]\d)/);
  if (phonePeTxn) {
    return `${phonePeTxn[1]}:${phonePeTxn[2]}`;
  }

  return null;
}

function extractPaymentStatus(rawText: string): ReceiptPaymentStatus {
  if (/\b(?:failed|declined|unsuccessful|cancelled|canceled|reversed|not\s*completed)\b/i.test(rawText)) {
    return 'failed';
  }
  if (/\b(?:pending|processing|in\s*progress|awaiting|initiated)\b/i.test(rawText)) {
    return 'pending';
  }
  if (/\b(?:paid|sent|completed|successful|succeeded|debited|money\s*sent|received|credited)\b/i.test(rawText)) {
    return 'success';
  }
  return 'unknown';
}

function extractPaymentMode(rawText: string, docType: ReceiptDocumentType): ExpensePaymentMode {
  if (docType === 'upi_screenshot') return 'upi';
  if (/\b(?:credit\s*card|visa|mastercard|rupay\s*credit|amex|cc\s*ending)\b/i.test(rawText)) {
    return 'credit_card';
  }
  if (/\b(?:debit\s*card|atm\s*card|dc\s*ending|pos\s*debit)\b/i.test(rawText)) {
    return 'debit_card';
  }
  if (/\b(?:net\s*banking|neft|rtgs|imps)\b/i.test(rawText)) {
    return 'net_banking';
  }
  if (/\b(?:upi|gpay|google\s*pay|phonepe|paytm|bhim|utr|qr\s*pay)\b/i.test(rawText)) {
    return 'upi';
  }
  if (/\b(?:cash|cash\s*memo|cash\s*bill|cash\s*tendered)\b/i.test(rawText)) {
    return 'cash';
  }
  return docType === 'handwritten_bill' ? 'cash' : 'upi';
}

function extractNotes(rawText: string): string | null {
  const patterns: RegExp[] = [
    /\b(?:notes?|message|remark|remarks|narration|comment|purpose)\s*[:\-]\s*([^\n]+)/i,
    /\b(?:message|note|narration)\s*\n\s*([^\n]+)/i,
  ];
  for (const pattern of patterns) {
    const m = rawText.match(pattern);
    if (!m || !m[1]) continue;
    const cleaned = sanitizeLine(m[1]);
    if (
      cleaned.length >= 2 &&
      cleaned.length <= 120 &&
      !/^(?:add\s*a\s*note|transaction|debited|banking|transfer|paid|sent|completed|successful|upi\s*id|upi\s*ref|utr|to\s*:|from\s*:)/i.test(
        cleaned
      )
    ) {
      return cleaned;
    }
  }
  return null;
}

function extractMerchant(
  rawText: string,
  docType: ReceiptDocumentType
): { merchantName: string | null; paidToLineAmount: number | null } {
  let paidToLineAmount: number | null = null;

  // 1. Explicit "Paid to / Sent to / Transfer to" (highest precision for UPI screenshots)
  const paidToMatch = rawText.match(
    /(?:paid\s*to|sent\s*to|transfer(?:red)?\s*to|payment\s*to|debited\s*towards|towards|money\s*sent\s*to)\s*[:|\-]?\s*\n?\s*([^\n]+)/i
  );
  if (paidToMatch && paidToMatch[1]) {
    let line = stripUpiUiButtons(sanitizeLine(paidToMatch[1]));
    const nameWithAmt = line.match(
      /^(.+?)\s+([₹$€£%]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\s*$/
    );
    if (nameWithAmt) {
      const amt = normalizeNumberString(nameWithAmt[2]);
      if (amt !== null) paidToLineAmount = amt;
      line = nameWithAmt[1].trim();
    }
    if (isValidMerchantCandidate(line)) {
      return { merchantName: line, paidToLineAmount };
    }
  }

  // 2. PhonePe / Slice "Banking Name" or "Payee"
  const bankingMatch = rawText.match(
    /(?:banking\s*name|payee(?:\s*name)?|receiver(?:\s*name)?|beneficiary|merchant(?:\s*name)?|shop\s*name)\s*[:\-~]\s*([^\n]+)/i
  );
  if (bankingMatch && bankingMatch[1]) {
    const cleaned = stripUpiUiButtons(sanitizeLine(bankingMatch[1]));
    if (isValidMerchantCandidate(cleaned)) {
      return { merchantName: cleaned, paidToLineAmount };
    }
  }

  // 3. Known brands mentioned anywhere (excluding payment app names themselves)
  const lower = rawText.toLowerCase();
  const matchedBrand = KNOWN_BRANDS.find((b) => lower.includes(b));
  if (matchedBrand && docType !== 'upi_screenshot') {
    const titleCased = matchedBrand.replace(/\b\w/g, (c) => c.toUpperCase());
    return { merchantName: titleCased, paidToLineAmount };
  }

  // 4. For printed/handwritten bills, inspect top 6 non-noise lines for shop name
  const lines = rawText
    .split('\n')
    .map((l) => stripUpiUiButtons(sanitizeLine(l)))
    .filter((l) => l.length >= 2);

  if (docType === 'printed_bill' || docType === 'handwritten_bill') {
    for (const line of lines.slice(0, 8)) {
      if (isValidMerchantCandidate(line)) {
        return { merchantName: line, paidToLineAmount };
      }
    }
  }

  // 5. Fallback for UPI screenshots: known brand, else first clean candidate
  if (matchedBrand) {
    const titleCased = matchedBrand.replace(/\b\w/g, (c) => c.toUpperCase());
    return { merchantName: titleCased, paidToLineAmount };
  }

  for (const line of lines.slice(0, 10)) {
    if (isValidMerchantCandidate(line)) {
      return { merchantName: line, paidToLineAmount };
    }
  }

  return { merchantName: null, paidToLineAmount };
}

function extractLabeledAmount(rawText: string, labelPattern: RegExp): number | null {
  const regex = new RegExp(
    `(?:${labelPattern.source})\\s*[:\\-=]?\\s*(?:₹|rs\\.?|inr|\\$|€|£|%)?\\s*(\\d{1,3}(?:,\\d{2,3})*(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?)`,
    'i'
  );
  const match = rawText.match(regex);
  if (!match || !match[1]) return null;
  return normalizeNumberString(match[1]);
}

function extractAmounts(
  rawText: string,
  paidToLineAmount: number | null,
  cropText: string
): {
  amount: number | null;
  subtotal: number | null;
  taxAmount: number | null;
  discount: number | null;
} {
  // Helper: handle OCR reading '₹' as leading '2' or '7' ONLY when cross-checked or explicitly prefixed
  const reconcileRupeeMisread = (rawToken: string): number | null => {
    const plain = rawToken.replace(/[^0-9.]/g, '');
    const direct = normalizeNumberString(rawToken);
    if (direct === null) return null;

    if (
      !rawToken.includes(',') &&
      /^[27]\d{3,4}(?:\.\d{1,2})?$/.test(plain) &&
      direct >= 2000
    ) {
      const stripped = normalizeNumberString(plain.slice(1));
      if (stripped !== null) {
        const escaped = String(stripped).replace('.', '\\.');
        // Cross-check: confirm the smaller value actually appears elsewhere (or in the contrast crop)
        const pattern = new RegExp(`(?:^|[^0-9])${escaped}(?:[^0-9]|$)`);
        const occurrences = rawText.match(new RegExp(pattern, 'g'))?.length ?? 0;
        const inCrop = cropText ? pattern.test(cropText) : false;
        if (occurrences >= 1 || inCrop) {
          return stripped;
        }
      }
    }
    return direct;
  };

  // Explicit bill summary fields
  const subtotal = extractLabeledAmount(rawText, /sub\s*total|taxable\s*(?:value|amount)/);
  const discount = extractLabeledAmount(rawText, /(?:total\s*)?discount|you\s*saved|savings|less/);

  // Sum CGST + SGST if both present, else IGST / GST / VAT / Tax
  const cgst = extractLabeledAmount(rawText, /cgst(?:\s*@?\s*\d+(?:\.\d+)?%?)?/);
  const sgst = extractLabeledAmount(rawText, /sgst(?:\s*@?\s*\d+(?:\.\d+)?%?)?/);
  const igst = extractLabeledAmount(rawText, /igst(?:\s*@?\s*\d+(?:\.\d+)?%?)?/);
  let taxAmount: number | null = null;
  if (cgst !== null || sgst !== null) {
    taxAmount = Math.round(((cgst ?? 0) + (sgst ?? 0)) * 100) / 100;
  } else if (igst !== null) {
    taxAmount = igst;
  } else {
    taxAmount = extractLabeledAmount(rawText, /(?:total\s*)?(?:gst|vat|tax)(?:\s*@?\s*\d+(?:\.\d+)?%?)?/);
  }

  // Priority-ranked total extraction
  let amount: number | null = null;

  // 1. Explicit grand/net/bill total on printed receipts
  amount = extractLabeledAmount(
    rawText,
    /grand\s*total|net\s*(?:payable|amount|total)|total\s*(?:payable|amount|bill|due)|amount\s*paid|bill\s*total|final\s*total/
  );

  // 2. Amount extracted on the "Paid to <name> <amount>" line
  if (amount === null && paidToLineAmount !== null) {
    amount = paidToLineAmount;
  }

  // 3. UPI header "Paid ₹220" / "Sent ₹1,500" / "Debited ₹499"
  if (amount === null) {
    const paidMatch = rawText.match(
      /\b(?:paid|sent|debited|received)\s*([₹$€£%]?\s*(?:\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?))/i
    );
    if (paidMatch && paidMatch[1]) {
      amount = reconcileRupeeMisread(paidMatch[1]);
    }
  }

  // 4. Generic "Total <amount>" (avoiding subtotal lines)
  if (amount === null) {
    const lines = rawText.split('\n');
    for (const line of lines) {
      if (/sub\s*total|total\s*qty|total\s*items|total\s*tax|total\s*discount/i.test(line)) {
        continue;
      }
      const totalMatch = line.match(
        /\btotal\b\s*[:\-=]?\s*(?:₹|rs\.?|inr|\$|€|£|%)?\s*(\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/i
      );
      if (totalMatch && totalMatch[1]) {
        const val = normalizeNumberString(totalMatch[1]);
        if (val !== null) {
          amount = val;
          break;
        }
      }
    }
  }

  // 5. Explicit currency-symbol amount anywhere
  if (amount === null) {
    const currencyMatches = Array.from(
      rawText.matchAll(/(?:₹|\brs\.?|\binr|\$|€|£)\s*(\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/gi)
    )
      .map((m) => normalizeNumberString(m[1]))
      .filter((v): v is number => v !== null && v > 0);
    if (currencyMatches.length > 0) {
      amount = Math.max(...currencyMatches);
    }
  }

  // 6. Formatted decimal or comma-grouped number (exclude 10+ digit phone/UTR numbers)
  if (amount === null) {
    const formatted = Array.from(
      rawText.matchAll(/\b(\d{1,3}(?:,\d{2,3})+(?:\.\d{2})?|\d{1,6}\.\d{2})\b/g)
    )
      .map((m) => normalizeNumberString(m[1]))
      .filter((v): v is number => v !== null && v > 0 && v < 1_000_000);
    if (formatted.length > 0) {
      amount = Math.max(...formatted);
    }
  }

  // Sanity check: ignore obvious phone/UTR-sized accidental totals when subtotal exists
  if (amount !== null && subtotal !== null && amount > subtotal * 20) {
    amount = subtotal + (taxAmount ?? 0) - (discount ?? 0);
  }

  return { amount, subtotal, taxAmount, discount };
}

function extractLineItems(rawText: string, docType: ReceiptDocumentType): IExpenseLineItem[] {
  if (docType === 'upi_screenshot') return [];

  const items: IExpenseLineItem[] = [];
  const lines = rawText.split('\n');

  for (const rawLine of lines) {
    const line = sanitizeLine(rawLine);
    if (line.length < 4 || line.length > 90) continue;
    if (LINE_ITEM_EXCLUDE_PATTERN.test(line)) continue;
    if (/^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}/.test(line)) continue;

    // Pattern A: "Item Name  2  50.00  100.00" (name, qty, rate, total)
    const rowWithQtyPrice = line.match(
      /^([A-Za-z][A-Za-z0-9\s&().,/-]{1,42}?)\s+(\d{1,3})\s+[xX×*]?\s*(\d{1,5}(?:\.\d{1,2})?)\s+[₹$€£]?\s*(\d{1,6}(?:\.\d{1,2})?)$/
    );
    if (rowWithQtyPrice) {
      const name = rowWithQtyPrice[1].trim();
      const qty = parseInt(rowWithQtyPrice[2], 10);
      const price = normalizeNumberString(rowWithQtyPrice[3]);
      const total = normalizeNumberString(rowWithQtyPrice[4]);
      if (name.length >= 2 && total !== null && total < 500_000) {
        items.push({ name, qty, price, total });
        if (items.length >= 25) break;
        continue;
      }
    }

    // Pattern B: "Item Name   120.00" (must have decimal or currency symbol to avoid dates/street numbers)
    const simpleRow = line.match(
      /^([A-Za-z][A-Za-z0-9\s&().,/-]{2,42}?)\s+(?:([₹$€£])\s*)?(\d{1,6}(?:\.\d{2})?)$/
    );
    if (simpleRow) {
      const hasCurrency = Boolean(simpleRow[2]);
      const hasDecimal = simpleRow[3].includes('.');
      if (!hasCurrency && !hasDecimal) continue;
      const name = simpleRow[1].trim();
      const total = normalizeNumberString(simpleRow[3]);
      if (name.length >= 2 && total !== null && total < 500_000) {
        items.push({ name, qty: 1, price: total, total });
        if (items.length >= 25) break;
      }
    }
  }

  return items;
}

function suggestCategoryName(
  rawText: string,
  merchantName: string | null,
  categoryNames?: string[]
): string | null {
  if (!categoryNames || categoryNames.length === 0) return null;
  const hay = `${merchantName ?? ''} ${rawText}`;

  // Direct match against user's category name first
  for (const name of categoryNames) {
    const clean = name.trim();
    if (!clean || /^others?$/i.test(clean)) continue;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(hay)) {
      return name;
    }
  }

  // Keyword dictionary match mapped onto user's available categories
  for (const rule of CATEGORY_KEYWORDS) {
    if (!rule.words.test(hay)) continue;
    const matched = categoryNames.find((name) => {
      const lower = name.trim().toLowerCase();
      return rule.categoryHints.some((hint) => lower.includes(hint) || hint.includes(lower));
    });
    if (matched) return matched;
  }

  return null;
}

function computeCompositeConfidence(params: {
  ocrConfidence: number;
  documentType: ReceiptDocumentType;
  amount: number | null;
  merchantName: string | null;
  date: string | null;
  transactionId: string | null;
  billNumber: string | null;
}): number {
  let score = params.ocrConfidence * 0.55;
  if (params.amount !== null) score += 0.2;
  if (params.merchantName !== null) score += 0.12;
  if (params.date !== null) score += 0.06;
  if (params.transactionId !== null || params.billNumber !== null) score += 0.07;

  if (params.documentType === 'handwritten_bill') {
    score = Math.min(score, 0.62); // Always encourage human verification on handwritten bills
  }
  if (params.amount === null) {
    score = Math.min(score, 0.45);
  }
  return Math.round(Math.min(1, Math.max(0.1, score)) * 100) / 100;
}

function parseRawText(
  fullText: string,
  cropText: string,
  ocrConfidence: number,
  categoryNames?: string[]
): ExtractedReceiptData {
  const combined = cropText ? `${fullText}\n${cropText}` : fullText;
  const upiId = extractUpiId(combined);
  const paymentApp = detectPaymentApp(combined, upiId);
  const rawTransactionId = extractTransactionId(combined);
  const documentType = detectDocumentType(
    fullText || combined,
    ocrConfidence,
    paymentApp,
    upiId,
    Boolean(rawTransactionId)
  );

  // Enforce: shop/handwritten bills keep transactionId as null unless a genuine digital ref exists
  const transactionId =
    documentType === 'upi_screenshot'
      ? rawTransactionId
      : rawTransactionId && /^(?:T2\d{18,}|\d{12})$/.test(rawTransactionId)
        ? rawTransactionId
        : rawTransactionId && /\b(?:utr|upi\s*(?:ref|txn|transaction)|rrn|imps|neft)\b/i.test(combined)
          ? rawTransactionId
          : null;

  const billNumber = extractBillNumber(combined, transactionId);
  const { merchantName, paidToLineAmount } = extractMerchant(combined, documentType);
  const { amount, subtotal, taxAmount, discount } = extractAmounts(
    combined,
    paidToLineAmount,
    cropText
  );
  const date = extractDate(combined);
  const time = extractTime(combined);
  const paymentStatus = extractPaymentStatus(combined);
  const paymentMode = extractPaymentMode(combined, documentType);
  const currency = detectCurrency(combined);
  const notes = extractNotes(combined);
  const lineItems = extractLineItems(fullText, documentType);

  let transactionType: 'paid' | 'received' | 'unknown' = 'unknown';
  if (/\b(?:paid|sent|debited|transaction\s*successful|payment\s*successful)\b/i.test(combined)) {
    transactionType = 'paid';
  } else if (/\b(?:received|credited|money\s*received|payment\s*received|inward)\b/i.test(combined)) {
    transactionType = 'received';
  }

  const suggestedCategoryName = suggestCategoryName(combined, merchantName, categoryNames);
  const confidence = computeCompositeConfidence({
    ocrConfidence,
    documentType,
    amount,
    merchantName,
    date,
    transactionId,
    billNumber,
  });

  return {
    merchantName,
    amount,
    date,
    time,
    transactionId,
    billNumber,
    paymentApp,
    upiId,
    paymentMode,
    paymentStatus,
    documentType,
    transactionType,
    currency,
    subtotal,
    taxAmount,
    discount,
    lineItems,
    notes,
    suggestedCategoryName,
    confidence,
    // Non-fabricated backwards-compatible aliases
    merchant: merchantName,
    tax: taxAmount,
    invoiceNumber: billNumber,
    upiRef: transactionId,
  };
}

/**
 * Enhanced Tesseract.js OCR Provider
 * - Adaptive Sharp preprocessing (EXIF auto-rotate, dark-mode inversion, upscale/downscale, normalize + sharpen)
 * - Conditional Pass 2 (portrait payment-card crop or contrast-boosted thermal/handwritten pass)
 * - Multi-app UPI screenshot + printed shop bill + handwritten bill classification & parsing
 * - Zero fabricated defaults: missing values return null (transactionId is null on shop/handwritten bills)
 */
export class TesseractOCRProvider implements IOCRProvider {
  async processReceipt(
    filePath: string,
    originalNameOrOptions?: string | OCROptions
  ): Promise<{
    ocrText: string;
    extractedData: ExtractedReceiptData;
  }> {
    const options: OCROptions =
      typeof originalNameOrOptions === 'string'
        ? { originalName: originalNameOrOptions }
        : originalNameOrOptions ?? {};

    const ext = path.extname(filePath || options.originalName || '').toLowerCase();
    const isSupportedImage = !ext || SUPPORTED_IMAGE_EXTS.has(ext);

    let fullText = '';
    let cropText = '';
    let avgConfidence = 0;

    if (filePath && fs.existsSync(filePath) && isSupportedImage) {
      try {
        // 1. Auto-orient EXIF & inspect brightness + dimensions
        const oriented = await sharp(filePath).rotate().toBuffer();
        const meta = await sharp(oriented).metadata();
        const stats = await sharp(oriented).stats();
        const channels = stats.channels.slice(0, 3);
        const meanLuminance =
          channels.length > 0
            ? channels.reduce((sum, ch) => sum + ch.mean, 0) / channels.length
            : 255;

        const origWidth = meta.width ?? 1200;
        const origHeight = meta.height ?? 1600;
        const targetWidth =
          origWidth < 1000 ? Math.min(1800, origWidth * 2) : Math.min(2000, origWidth);

        // 2. Build Pass 1 image (invert dark-mode screenshots, grayscale, normalize, sharpen)
        let pipeline = sharp(oriented).resize({ width: targetWidth, withoutEnlargement: false });
        if (meanLuminance < 110) {
          pipeline = pipeline.negate({ alpha: false });
        }
        const pass1Buffer = await pipeline
          .grayscale()
          .normalize()
          .sharpen({ sigma: 1.0 })
          .png()
          .toBuffer();

        const pass1 = await runTesseract(pass1Buffer, 18000);
        fullText = pass1.text;
        avgConfidence = pass1.confidence;

        // Parse Pass 1 early to decide whether Pass 2 is even needed (keeps serverless fast!)
        const initialParsed = parseRawText(fullText, '', avgConfidence, options.categoryNames);
        const needsPass2 =
          avgConfidence < 0.72 ||
          initialParsed.amount === null ||
          initialParsed.merchantName === null ||
          (initialParsed.documentType === 'upi_screenshot' && initialParsed.transactionId === null);

        if (needsPass2) {
          try {
            const p1Meta = await sharp(pass1Buffer).metadata();
            const pw = p1Meta.width ?? targetWidth;
            const ph = p1Meta.height ?? origHeight;
            const aspect = pw > 0 ? ph / pw : 1;

            let pass2Buffer: Buffer;
            if (aspect >= 1.35) {
              // Portrait mobile screenshot: focus on upper-middle summary card with gentle contrast boost
              const top = Math.max(0, Math.floor(ph * 0.1));
              const cropH = Math.max(1, Math.min(ph - top, Math.floor(ph * 0.45)));
              pass2Buffer = await sharp(pass1Buffer)
                .extract({ left: 0, top, width: pw, height: cropH })
                .linear(1.25, -20)
                .sharpen({ sigma: 1.2 })
                .png()
                .toBuffer();
            } else {
              // Receipt photo / faded thermal / handwritten bill: strong contrast boost
              pass2Buffer = await sharp(pass1Buffer)
                .linear(1.45, -40)
                .sharpen({ sigma: 1.4 })
                .png()
                .toBuffer();
            }

            const pass2 = await runTesseract(pass2Buffer, 12000);
            if (pass2.text.trim()) {
              cropText = pass2.text;
              avgConfidence = Math.max(avgConfidence, (avgConfidence + pass2.confidence) / 2);
            }
          } catch (pass2Err) {
            console.warn('OCR Pass 2 skipped:', pass2Err);
          }
        }
      } catch (err) {
        console.error('Enhanced Tesseract OCR error:', err);
      }
    }

    const extractedData = parseRawText(
      fullText,
      cropText,
      avgConfidence,
      options.categoryNames
    );

    const ocrText = fullText.trim();
    return {
      ocrText,
      extractedData,
    };
  }
}

// Global OCR Engine Instance export
export const ocrProvider: IOCRProvider = new TesseractOCRProvider();
