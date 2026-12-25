import nodemailer, { type SendMailOptions } from 'nodemailer';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';

dotenv.config();

export interface EmailOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: SendMailOptions['attachments'];
}

export interface WeeklyReviewTemplateData {
  userName: string;
  userEmail?: string;
  weekRange: string;
  currency: string;
  todaySpend: number;
  thisWeekSpend: number;
  prevWeekSpend: number;
  percentChange: number | null;
  isIncrease: boolean;
  topCategory: {
    name: string;
    amount: number;
    percentage: number;
    color?: string;
  } | null;
  topExpenses: Array<{
    title: string;
    amount: number;
    date: string;
    categoryName?: string;
  }>;
  monthlyBudget?: {
    limit: number;
    spentThisMonth: number;
    percentage: number;
  } | null;
  appUrl?: string;
}

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// Create Nodemailer Transporter
export const createTransporter = () => {
  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = Number(process.env.SMTP_PORT) || 587;
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!user || !pass) {
    console.warn('[EmailService] SMTP credentials not fully configured in environment variables.');
  }

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: user && pass ? { user, pass } : undefined,
  });
};

const resolveWeeklyChartAssetPath = (): string | null => {
  const candidates = [
    path.resolve(__dirname, '../../assets/mck.jpg'),
    path.resolve(process.cwd(), 'assets/mck.jpg'),
    path.resolve(process.cwd(), 'server/assets/mck.jpg'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
};

// Send Email Helper
export const sendEmail = async (options: EmailOptions): Promise<boolean> => {
  try {
    const transporter = createTransporter();
    const fromAddress = process.env.EMAIL_FROM || process.env.SMTP_USER || 'no-reply@fintro.app';

    const attachments = [...(options.attachments || [])];
    if (options.html.includes('cid:weekly-chart-graphic')) {
      const chartAssetPath = resolveWeeklyChartAssetPath();
      if (chartAssetPath) {
        attachments.push({
          filename: 'mck.jpg',
          path: chartAssetPath,
          cid: 'weekly-chart-graphic',
          contentDisposition: 'inline',
        });
      }
    }

    const info = await transporter.sendMail({
      from: fromAddress,
      to: options.to,
      subject: options.subject,
      html: options.html,
      text: options.text || options.subject,
      attachments: attachments.length > 0 ? attachments : undefined,
    });

    console.log(`[EmailService] Email sent successfully to ${options.to}. MessageId: ${info.messageId}`);
    return true;
  } catch (error: any) {
    console.error(`[EmailService] Failed to send email to ${options.to}:`, error.message);
    throw error;
  }
};

// Generate HTML Template for Weekly Review
export const generateWeeklyReviewEmailHtml = (data: WeeklyReviewTemplateData): string => {
  const {
    userName,
    userEmail,
    weekRange,
    currency,
    todaySpend,
    thisWeekSpend,
    prevWeekSpend,
    percentChange,
    isIncrease,
    topCategory,
    topExpenses,
    monthlyBudget,
    appUrl = process.env.APP_CLIENT_URL || 'http://localhost:5173',
  } = data;

  const safeUserName = escapeHtml(userName || 'there');
  const safeUserEmail = escapeHtml(userEmail || 'your Fintro account');
  const safeWeekRange = escapeHtml(weekRange);
  const safeAppUrl = appUrl.replace(/\/+$/, '');
  const currentYear = new Date().getFullYear();

  const formattedThisWeek = `${currency}${thisWeekSpend.toLocaleString()}`;
  const formattedToday = `${currency}${todaySpend.toLocaleString()}`;
  const formattedPrevWeek = `${currency}${prevWeekSpend.toLocaleString()}`;

  // Comparison badge styling
  let comparisonText = 'First active week';
  let comparisonBg = '#F3F4F6';
  let comparisonColor = '#52525B';

  if (percentChange !== null && prevWeekSpend > 0) {
    if (percentChange === 0) {
      comparisonText = '0% vs last week';
    } else if (isIncrease) {
      comparisonText = `+${percentChange.toFixed(1)}% vs last week`;
      comparisonBg = '#FFE4E6';
      comparisonColor = '#BE123C';
    } else {
      comparisonText = `-${percentChange.toFixed(1)}% vs last week`;
      comparisonBg = '#ECFCCB';
      comparisonColor = '#4D7C0F';
    }
  }

  const changeBadgeHtml = `<span style="display:inline-block; padding: 4px 10px; border-radius: 9999px; font-size: 11px; font-weight: 700; background-color: ${comparisonBg}; color: ${comparisonColor};">${comparisonText}</span>`;

  // Highest Spend Category block (Left column of Card 2)
  const topCatName = topCategory ? escapeHtml(topCategory.name) : 'No spend recorded';
  const topCatColor = topCategory?.color || '#84CC16';
  const topCatPercent = topCategory ? Math.min(Math.round(topCategory.percentage), 100) : 0;
  const topCategoryColHtml = topCategory && topCategory.amount > 0
    ? `
      <div style="font-size: 15px; font-weight: 700; color: #111827; margin-bottom: 4px;">
        <span style="display:inline-block; width: 9px; height: 9px; border-radius: 50%; background-color: ${topCatColor}; margin-right: 6px; vertical-align: middle;"></span>${topCatName}
      </div>
      <div style="font-size: 13px; font-weight: 600; color: #374151; margin-bottom: 8px;">
        ${currency}${topCategory.amount.toLocaleString()} &bull; ${topCategory.percentage.toFixed(0)}% of total
      </div>
      <div style="width: 100%; height: 6px; background-color: #E5E7EB; border-radius: 9999px; overflow: hidden;">
        <div style="width: ${topCatPercent}%; height: 6px; background-color: ${topCatColor}; border-radius: 9999px;"></div>
      </div>
    `
    : `
      <div style="font-size: 14px; font-weight: 600; color: #111827;">No category spend</div>
      <div style="font-size: 12px; color: #6B7280; margin-top: 2px;">Log expenses to see category insights</div>
    `;

  // Monthly Budget Status block (Right column of Card 2)
  let budgetColHtml = `
    <div style="font-size: 14px; font-weight: 600; color: #111827;">No budget limit set</div>
    <div style="font-size: 12px; color: #6B7280; margin-top: 2px;">Set a monthly limit in Settings</div>
  `;

  if (monthlyBudget && monthlyBudget.limit > 0) {
    const isOver = monthlyBudget.percentage > 100;
    const barColor = isOver ? '#E11D48' : monthlyBudget.percentage > 85 ? '#D97706' : '#65A30D';
    const pctWidth = Math.min(Math.round(monthlyBudget.percentage), 100);
    budgetColHtml = `
      <div style="font-size: 14px; font-weight: 700; color: #111827; margin-bottom: 4px;">
        ${currency}${monthlyBudget.spentThisMonth.toLocaleString()} / ${currency}${monthlyBudget.limit.toLocaleString()}
      </div>
      <div style="font-size: 13px; font-weight: 600; color: #374151; margin-bottom: 8px;">
        ${monthlyBudget.percentage.toFixed(0)}% of monthly limit utilized
      </div>
      <div style="width: 100%; height: 6px; background-color: #E5E7EB; border-radius: 9999px; overflow: hidden;">
        <div style="width: ${pctWidth}%; height: 6px; background-color: ${barColor}; border-radius: 9999px;"></div>
      </div>
    `;
  }

  // Top Expenses list (Bottom rows of Card 2)
  let topExpensesHtml = '';
  if (topExpenses && topExpenses.length > 0) {
    const listRows = topExpenses
      .map(
        (exp, idx) => `
        <tr>
          <td style="padding: 10px 0; ${idx < topExpenses.length - 1 ? 'border-bottom: 1px solid #E5E7EB;' : ''} font-size: 13px; font-weight: 600; color: #111827;">
            ${escapeHtml(exp.title)}
            <span style="display: block; font-size: 11px; font-weight: 500; color: #6B7280; margin-top: 2px;">
              ${escapeHtml(exp.date)}${exp.categoryName ? ' &bull; ' + escapeHtml(exp.categoryName) : ''}
            </span>
          </td>
          <td style="padding: 10px 0; ${idx < topExpenses.length - 1 ? 'border-bottom: 1px solid #E5E7EB;' : ''} text-align: right; font-size: 14px; font-weight: 700; color: #111827; vertical-align: middle; white-space: nowrap;">
            ${currency}${exp.amount.toLocaleString()}
          </td>
        </tr>
      `
      )
      .join('');

    topExpensesHtml = `
      <tr>
        <td style="padding-top: 18px; border-top: 1px solid #E5E7EB;">
          <div style="font-size: 12px; font-weight: 600; color: #9CA3AF; margin-bottom: 6px;">
            Top expenses this week
          </div>
          <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse: collapse;">
            <tbody>
              ${listRows}
            </tbody>
          </table>
        </td>
      </tr>
    `;
  }

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Your Weekly Financial Review</title>
</head>
<body style="margin: 0; padding: 0; background-color: #EFEFEF; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #111827; -webkit-font-smoothing: antialiased;">
  <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #EFEFEF; padding: 28px 12px;">
    <tr>
      <td align="center">
        <!-- Main Email Container -->
        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: 580px; background-color: #FFFFFF; border-radius: 24px; overflow: hidden; box-shadow: 0 4px 20px rgba(0, 0, 0, 0.05);">

          <!-- Top Hero Banner (Lime Accent Matching Reference) -->
          <tr>
            <td style="background-color: #DDFC56; padding: 28px 32px 0 32px;">
              <table width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <!-- Brand Wordmark & Intro Tag -->
                  <td valign="top" style="padding-bottom: 24px;">
                    <table cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td style="vertical-align: middle;">
                          <span style="display: inline-block; width: 22px; height: 14px; border: 2.5px solid #111827; border-radius: 9999px; position: relative; vertical-align: middle; margin-right: 6px; background-color: #FFFFFF;">
                            <span style="display: inline-block; width: 9px; height: 14px; background-color: #111827; border-radius: 9999px 0 0 9999px;"></span>
                          </span>
                        </td>
                        <td style="vertical-align: middle; font-size: 18px; font-weight: 800; color: #111827; letter-spacing: -0.03em;">
                          Fintro
                        </td>
                      </tr>
                    </table>

                    <div style="margin-top: 26px;">
                      <span style="display: inline-block; background-color: #111827; color: #DDFC56; font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; padding: 4px 10px; border-radius: 9999px;">
                        Sunday Digest
                      </span>
                      <div style="margin-top: 10px; font-size: 13px; font-weight: 700; color: #1F2937;">
                        ${safeWeekRange}
                      </div>
                    </div>
                  </td>

                  <!-- Right Side Hero Image (mck.jpg) -->
                  <td align="right" valign="bottom" style="width: 240px; padding-bottom: 14px;">
                    <table cellpadding="0" cellspacing="0" border="0" style="width: 230px; background-color: #FFFFFF; border: 2px solid #111827; border-radius: 16px; overflow: hidden; box-shadow: 0 8px 18px rgba(17, 24, 39, 0.08);">
                      <tr>
                        <td style="padding: 8px; background-color: #FFFFFF;">
                          <img
                            src="cid:weekly-chart-graphic"
                            alt="Weekly Spending Trend"
                            width="210"
                            style="display: block; width: 100%; max-width: 210px; height: auto; border-radius: 10px;"
                          />
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Subtle Curved Transition into White Body -->
          <tr>
            <td style="background-color: #DDFC56; padding: 0;">
              <table width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="background-color: #FFFFFF; height: 22px; border-top-left-radius: 28px; border-top-right-radius: 28px; font-size: 1px; line-height: 1px;">&nbsp;</td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Greeting & Summary Header -->
          <tr>
            <td style="padding: 8px 32px 24px 32px;">
              <h1 style="margin: 0 0 8px 0; font-size: 26px; font-weight: 800; color: #111827; letter-spacing: -0.025em;">
                Your weekly review is here!
              </h1>
              <p style="margin: 0; font-size: 14px; font-weight: 400; color: #6B7280; line-height: 1.55;">
                Hi <strong style="color: #111827;">${safeUserName}</strong>, please take a moment to review your weekly spending summary.
              </p>
            </td>
          </tr>

          <!-- Card 1: Weekly Summary (Matching "Invoice summary" card) -->
          <tr>
            <td style="padding: 0 24px 16px 24px;">
              <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #F7F7F8; border-radius: 20px;">
                <tr>
                  <td style="padding: 24px;">
                    <h2 style="margin: 0 0 18px 0; font-size: 18px; font-weight: 800; color: #111827; letter-spacing: -0.015em;">
                      Weekly summary
                    </h2>

                    <!-- Key-Value Metadata Rows -->
                    <table width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td style="padding: 9px 0; font-size: 13px; font-weight: 500; color: #9CA3AF;">
                          Week period
                        </td>
                        <td align="right" style="padding: 9px 0; font-size: 13px; font-weight: 700; color: #111827;">
                          ${safeWeekRange}
                        </td>
                      </tr>
                      <tr>
                        <td style="padding: 9px 0; font-size: 13px; font-weight: 500; color: #9CA3AF;">
                          Today's spend (Sunday)
                        </td>
                        <td align="right" style="padding: 9px 0; font-size: 13px; font-weight: 700; color: #111827;">
                          ${formattedToday}
                        </td>
                      </tr>
                      <tr>
                        <td style="padding: 9px 0; font-size: 13px; font-weight: 500; color: #9CA3AF;">
                          Previous week spend
                        </td>
                        <td align="right" style="padding: 9px 0; font-size: 13px; font-weight: 700; color: #111827;">
                          ${formattedPrevWeek}
                        </td>
                      </tr>
                      <tr>
                        <td style="padding: 9px 0 16px 0; font-size: 13px; font-weight: 500; color: #9CA3AF;">
                          Weekly change
                        </td>
                        <td align="right" style="padding: 9px 0 16px 0;">
                          ${changeBadgeHtml}
                        </td>
                      </tr>
                    </table>

                    <!-- Highlighted Total Spend Box (Matching "Selected plan" inner white card) -->
                    <div style="font-size: 13px; font-weight: 500; color: #9CA3AF; margin-bottom: 10px;">
                      Weekly spend total
                    </div>
                    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #FFFFFF; border: 1px solid #ECECEE; border-radius: 16px;">
                      <tr>
                        <td style="padding: 16px 18px;">
                          <table width="100%" cellpadding="0" cellspacing="0" border="0">
                            <tr>
                              <td width="48" valign="middle">
                                <div style="width: 40px; height: 40px; border-radius: 9999px; background-color: #F4FDE0; border: 1px solid #D9F99D; text-align: center; line-height: 40px; font-size: 16px; font-weight: 800; color: #65A30D;">
                                  ${escapeHtml(currency)}
                                </div>
                              </td>
                              <td valign="middle" style="padding-left: 8px;">
                                <div style="font-size: 12px; font-weight: 500; color: #6B7280;">
                                  Total spent this week
                                </div>
                                <div style="font-size: 24px; font-weight: 800; color: #111827; letter-spacing: -0.02em; margin-top: 2px;">
                                  ${formattedThisWeek}
                                </div>
                              </td>
                              <td align="right" valign="top">
                                <span style="font-size: 12px; font-weight: 600; color: #6B7280;">
                                  Weekly
                                </span>
                              </td>
                            </tr>
                          </table>
                        </td>
                      </tr>
                    </table>

                    <!-- Full-Width Vibrant Lime Pill CTA Button -->
                    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top: 18px;">
                      <tr>
                        <td align="center">
                          <a href="${safeAppUrl}/reports" target="_blank" style="display: block; width: 100%; box-sizing: border-box; background-color: #C9F93B; color: #111827; text-decoration: none; font-size: 14px; font-weight: 800; padding: 14px 20px; border-radius: 9999px; text-align: center;">
                            View full weekly report
                          </a>
                        </td>
                      </tr>
                    </table>

                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Card 2: Spending Insights & Top Expenses (Matching "Customer information" card) -->
          <tr>
            <td style="padding: 0 24px 16px 24px;">
              <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #F7F7F8; border-radius: 20px;">
                <tr>
                  <td style="padding: 24px;">
                    <h2 style="margin: 0 0 18px 0; font-size: 18px; font-weight: 800; color: #111827; letter-spacing: -0.015em;">
                      Spending insights
                    </h2>

                    <!-- Two-Column Insights Grid -->
                    <table width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td width="48%" valign="top" style="padding-bottom: 16px;">
                          <div style="font-size: 12px; font-weight: 500; color: #9CA3AF; margin-bottom: 6px;">
                            Highest spend category
                          </div>
                          ${topCategoryColHtml}
                        </td>
                        <td width="4%"></td>
                        <td width="48%" valign="top" style="padding-bottom: 16px;">
                          <div style="font-size: 12px; font-weight: 500; color: #9CA3AF; margin-bottom: 6px;">
                            Monthly budget status
                          </div>
                          ${budgetColHtml}
                        </td>
                      </tr>
                      ${topExpensesHtml}
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Card 3: Dark CTA Banner (Matching "Ready to check your invoice?" card) -->
          <tr>
            <td style="padding: 0 24px 28px 24px;">
              <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #141414; border-radius: 20px; overflow: hidden;">
                <tr>
                  <td style="padding: 28px 26px;">
                    <table width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td valign="middle" style="padding-right: 12px;">
                          <h3 style="margin: 0 0 8px 0; font-size: 20px; font-weight: 800; color: #FFFFFF; line-height: 1.25; letter-spacing: -0.02em;">
                            Ready to review your finances?
                          </h3>
                          <p style="margin: 0 0 20px 0; font-size: 12px; font-weight: 400; color: #A1A1AA; line-height: 1.5; max-width: 280px;">
                            See full analytics, manage category limits, and track all accounts in one place.
                          </p>
                          <a href="${safeAppUrl}" target="_blank" style="display: inline-block; background-color: #C9F93B; color: #111827; text-decoration: none; font-size: 13px; font-weight: 800; padding: 11px 22px; border-radius: 9999px;">
                            Go to dashboard
                          </a>
                        </td>
                        <!-- Subtle Geometric Accent (Dark Emblem Motif) -->
                        <td align="right" valign="middle" width="110" style="opacity: 0.22;">
                          <table cellpadding="0" cellspacing="0" border="0">
                            <tr>
                              <td style="width: 96px; height: 96px; border: 12px solid #52525B; border-radius: 26px; text-align: center; vertical-align: middle;">
                                <div style="width: 36px; height: 36px; border: 8px solid #71717A; border-radius: 9999px; margin: 0 auto;"></div>
                              </td>
                            </tr>
                          </table>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Footer Links & Preferences -->
          <tr>
            <td style="padding: 4px 32px 24px 32px; text-align: center;">
              <!-- Quick App Links -->
              <table align="center" cellpadding="0" cellspacing="0" border="0" style="margin: 0 auto 18px auto;">
                <tr>
                  <td style="padding: 0 12px;">
                    <a href="${safeAppUrl}" target="_blank" style="font-size: 12px; font-weight: 700; color: #111827; text-decoration: none;">Dashboard</a>
                  </td>
                  <td style="padding: 0 12px;">
                    <a href="${safeAppUrl}/expenses" target="_blank" style="font-size: 12px; font-weight: 700; color: #111827; text-decoration: none;">Expenses</a>
                  </td>
                  <td style="padding: 0 12px;">
                    <a href="${safeAppUrl}/reports" target="_blank" style="font-size: 12px; font-weight: 700; color: #111827; text-decoration: none;">Reports</a>
                  </td>
                  <td style="padding: 0 12px;">
                    <a href="${safeAppUrl}/settings" target="_blank" style="font-size: 12px; font-weight: 700; color: #111827; text-decoration: none;">Settings</a>
                  </td>
                </tr>
              </table>

              <p style="margin: 0 0 22px 0; font-size: 11px; font-weight: 400; color: #6B7280; line-height: 1.6;">
                This email was sent to <span style="color: #111827; font-weight: 600;">${safeUserEmail}</span>. Update your<br>
                settings to manage <a href="${safeAppUrl}/settings" target="_blank" style="color: #7CA800; font-weight: 700; text-decoration: underline;">notifications</a> or <a href="${safeAppUrl}/settings" target="_blank" style="color: #7CA800; font-weight: 700; text-decoration: underline;">email preferences</a>.
              </p>

              <!-- Centered Footer Brand Logo -->
              <table align="center" cellpadding="0" cellspacing="0" border="0" style="margin: 0 auto 20px auto;">
                <tr>
                  <td style="vertical-align: middle;">
                    <span style="display: inline-block; width: 20px; height: 13px; border: 2px solid #84CC16; border-radius: 9999px; vertical-align: middle; margin-right: 6px; background-color: #FFFFFF;">
                      <span style="display: inline-block; width: 8px; height: 13px; background-color: #84CC16; border-radius: 9999px 0 0 9999px;"></span>
                    </span>
                  </td>
                  <td style="vertical-align: middle; font-size: 16px; font-weight: 800; color: #111827; letter-spacing: -0.02em;">
                    Fintro
                  </td>
                </tr>
              </table>

              <!-- Bottom Copyright Bar -->
              <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top: 1px solid #E5E7EB; padding-top: 16px;">
                <tr>
                  <td align="left" style="font-size: 11px; color: #6B7280;">
                    &copy; ${currentYear} Fintro. All rights reserved.
                  </td>
                  <td align="right" style="font-size: 11px; font-weight: 700; color: #7CA800;">
                    <a href="${safeAppUrl}/reports" target="_blank" style="color: #7CA800; text-decoration: none;">Reports</a> &bull; <a href="${safeAppUrl}/settings" target="_blank" style="color: #7CA800; text-decoration: none;">Preferences</a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();
};

