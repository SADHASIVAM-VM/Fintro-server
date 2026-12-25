import { Response } from 'express';
import { Expense } from '../models/Expense';
import { Income } from '../models/Income';
import { Budget } from '../models/Budget';
import { Emi } from '../models/Emi';
import { BorrowAccount } from '../models/BorrowAccount';
import { BorrowTransaction } from '../models/BorrowTransaction';
import { RoomRent } from '../models/RoomRent';
import { RoomBill } from '../models/RoomBill';
import { RoomPurchase } from '../models/RoomPurchase';
import { AuthenticatedRequest } from '../middleware/auth';
import { User } from '../models/User';
import { ActivityLog } from '../models/ActivityLog';
import { Category } from '../models/Category';
import { Account } from '../models/Account';
import dayjs from 'dayjs';

export const getDashboardData = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  if (!req.user) {
    res.status(401).json({ message: 'Unauthorized' });
    return;
  }

  const userId = req.user.id;
  const today = dayjs().format('YYYY-MM-DD');
  const currentMonth = dayjs().format('YYYY-MM');

  // Past 6 months list for charts
  const trendMonths = Array.from({ length: 6 }).map((_, i) =>
    dayjs().subtract(5 - i, 'month').format('YYYY-MM')
  );
  const trendStartDate = `${trendMonths[0]}-01`;

  // --- ADMIN ROLE CHECK ---
  if (req.user.role === 'admin') {
    try {
      const period = String(req.query.period || 'month').toLowerCase();
      const yesterday = dayjs().subtract(1, 'day').format('YYYY-MM-DD');

      // Period boundary computation
      let periodStart: string | null = null;
      let prevStart: string | null = null;
      let prevEnd: string | null = null;

      if (period === 'week') {
        periodStart = dayjs().subtract(6, 'day').format('YYYY-MM-DD');
        prevStart = dayjs().subtract(13, 'day').format('YYYY-MM-DD');
        prevEnd = dayjs().subtract(7, 'day').format('YYYY-MM-DD');
      } else if (period === 'month') {
        periodStart = dayjs().startOf('month').format('YYYY-MM-DD');
        prevStart = dayjs().subtract(1, 'month').startOf('month').format('YYYY-MM-DD');
        prevEnd = dayjs().subtract(1, 'month').endOf('month').format('YYYY-MM-DD');
      }

      const periodMatch: Record<string, any> = periodStart ? { date: { $gte: periodStart, $lte: today } } : {};
      const prevMatch: Record<string, any> | null =
        prevStart && prevEnd ? { date: { $gte: prevStart, $lte: prevEnd } } : null;

      const last5DaysStart = dayjs().subtract(4, 'day').format('YYYY-MM-DD');
      const last7DaysStart = dayjs().subtract(6, 'day').format('YYYY-MM-DD');

      const [
        totalUsers,
        totalCategoriesCount,
        totalAccountsCount,
        todayExpensesAgg,
        yesterdayExpensesAgg,
        periodExpensesAgg,
        prevPeriodExpensesAgg,
        periodIncomeAgg,
        prevPeriodIncomeAgg,
        categoryPie,
        globalExpensesRange,
        globalIncomesRange,
        recentExpenses,
        latestActivities,
      ] = await Promise.all([
        User.countDocuments({}),
        Category.countDocuments({}),
        Account.countDocuments({}),
        Expense.aggregate([
          { $match: { date: today } },
          { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
        ]),
        Expense.aggregate([
          { $match: { date: yesterday } },
          { $group: { _id: null, total: { $sum: '$amount' } } },
        ]),
        Expense.aggregate([
          ...(Object.keys(periodMatch).length ? [{ $match: periodMatch }] : []),
          { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
        ]),
        prevMatch
          ? Expense.aggregate([
              { $match: prevMatch },
              { $group: { _id: null, total: { $sum: '$amount' } } },
            ])
          : Promise.resolve([]),
        Income.aggregate([
          ...(Object.keys(periodMatch).length ? [{ $match: periodMatch }] : []),
          { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
        ]),
        prevMatch
          ? Income.aggregate([
              { $match: prevMatch },
              { $group: { _id: null, total: { $sum: '$amount' } } },
            ])
          : Promise.resolve([]),
        Expense.aggregate([
          ...(Object.keys(periodMatch).length ? [{ $match: periodMatch }] : []),
          {
            $lookup: {
              from: 'categories',
              localField: 'category',
              foreignField: '_id',
              as: 'catDoc',
            },
          },
          { $unwind: { path: '$catDoc', preserveNullAndEmptyArrays: true } },
          {
            $group: {
              _id: { $ifNull: ['$catDoc.name', 'Uncategorized'] },
              value: { $sum: '$amount' },
              count: { $sum: 1 },
              color: { $first: '$catDoc.color' },
            },
          },
          { $sort: { value: -1 } },
          {
            $project: {
              _id: 0,
              name: '$_id',
              value: 1,
              count: 1,
              color: { $ifNull: ['$color', '#94A3B8'] },
            },
          },
        ]),
        Expense.find({ date: { $gte: period === 'all' ? trendStartDate : last7DaysStart } })
          .select('amount date')
          .lean(),
        Income.find({ date: { $gte: period === 'all' ? trendStartDate : last7DaysStart } })
          .select('amount date')
          .lean(),
        Expense.find(periodMatch)
          .populate('category', 'name color icon')
          .populate('createdBy', 'name email avatar')
          .sort({ date: -1, createdAt: -1 })
          .limit(30)
          .lean(),
        ActivityLog.find({})
          .populate('user', 'name email avatar')
          .sort({ timestamp: -1 })
          .limit(10)
          .lean(),
      ]);

      const todaySpendSum = todayExpensesAgg[0]?.total || 0;
      const todaySpendCount = todayExpensesAgg[0]?.count || 0;
      const yesterdaySpendSum = yesterdayExpensesAgg[0]?.total || 0;
      const todayChangePercent =
        yesterdaySpendSum > 0
          ? Number((((todaySpendSum - yesterdaySpendSum) / yesterdaySpendSum) * 100).toFixed(1))
          : null;

      const totalExpensesSum = periodExpensesAgg[0]?.total || 0;
      const totalExpensesCount = periodExpensesAgg[0]?.count || 0;
      const prevExpensesSum = prevPeriodExpensesAgg[0]?.total || 0;
      const expensesChangePercent =
        prevMatch && prevExpensesSum > 0
          ? Number((((totalExpensesSum - prevExpensesSum) / prevExpensesSum) * 100).toFixed(1))
          : null;

      const totalIncomesSum = periodIncomeAgg[0]?.total || 0;
      const totalIncomesCount = periodIncomeAgg[0]?.count || 0;
      const prevIncomeSum = prevPeriodIncomeAgg[0]?.total || 0;
      const incomeChangePercent =
        prevMatch && prevIncomeSum > 0
          ? Number((((totalIncomesSum - prevIncomeSum) / prevIncomeSum) * 100).toFixed(1))
          : null;

      // Overview Bar Series (7 days for week/month, 6 months for all)
      const overviewSeries =
        period === 'all'
          ? trendMonths.map((m) => {
              const mExps = globalExpensesRange.filter((e) => e.date.startsWith(m));
              const mIncs = globalIncomesRange.filter((i) => i.date.startsWith(m));
              const expSum = mExps.reduce((sum, item) => sum + item.amount, 0);
              const incSum = mIncs.reduce((sum, item) => sum + item.amount, 0);
              return {
                label: dayjs(m + '-01').format('MMM'),
                fullLabel: dayjs(m + '-01').format('MMM YYYY'),
                value: expSum,
                income: incSum,
                savings: Math.max(0, incSum - expSum),
              };
            })
          : Array.from({ length: 7 }).map((_, i) => {
              const d = dayjs().subtract(6 - i, 'day');
              const dayStr = d.format('YYYY-MM-DD');
              const dayExps = globalExpensesRange.filter((e) => e.date === dayStr);
              const dayIncs = globalIncomesRange.filter((inc) => inc.date === dayStr);
              const expSum = dayExps.reduce((sum, item) => sum + item.amount, 0);
              const incSum = dayIncs.reduce((sum, item) => sum + item.amount, 0);
              return {
                label: d.format('ddd'),
                fullLabel: d.format('MMM DD, YYYY'),
                value: expSum,
                income: incSum,
                savings: Math.max(0, incSum - expSum),
              };
            });

      // Last 5 days mini sparkline heights for KPI cards
      const last5DaysExpenses = Array.from({ length: 5 }).map((_, i) => {
        const dStr = dayjs().subtract(4 - i, 'day').format('YYYY-MM-DD');
        return globalExpensesRange
          .filter((e) => e.date >= last5DaysStart && e.date === dStr)
          .reduce((sum, item) => sum + item.amount, 0);
      });

      const last5DaysIncome = Array.from({ length: 5 }).map((_, i) => {
        const dStr = dayjs().subtract(4 - i, 'day').format('YYYY-MM-DD');
        return globalIncomesRange
          .filter((inc) => inc.date >= last5DaysStart && inc.date === dStr)
          .reduce((sum, item) => sum + item.amount, 0);
      });

      res.status(200).json({
        isAdmin: true,
        period,
        stats: {
          todaySpend: {
            value: todaySpendSum,
            count: todaySpendCount,
            changePercent: todayChangePercent,
            spark: last5DaysExpenses,
          },
          totalExpenses: {
            value: totalExpensesSum,
            count: totalExpensesCount,
            changePercent: expensesChangePercent,
            spark: last5DaysExpenses,
          },
          totalIncome: {
            value: totalIncomesSum,
            count: totalIncomesCount,
            changePercent: incomeChangePercent,
            spark: last5DaysIncome,
          },
          totalUsers: {
            value: totalUsers,
            categoriesCount: totalCategoriesCount,
            accountsCount: totalAccountsCount,
          },
          totalCategories: { value: totalCategoriesCount },
        },
        charts: {
          expenseCategory: categoryPie,
          overviewSeries,
          monthlyTrend: overviewSeries,
        },
        recentActivity: {
          expenses: recentExpenses,
          activities: latestActivities,
        },
      });
      return;
    } catch (error: any) {
      res.status(500).json({ message: error.message || 'Error compiling admin stats' });
      return;
    }
  }

  // --- STANDARD USER ROLE FLOW ---
  try {
    // 1. TODAY'S EXPENSE
    const todayExpenses = await Expense.find({
      createdBy: userId,
      date: today,
    }).lean();
    const todayExpenseSum = todayExpenses.reduce((sum, item) => sum + item.amount, 0);

    // Calculate today-vs-yesterday comparison
    const yesterday = dayjs().subtract(1, 'day').format('YYYY-MM-DD');
    const yesterdayExpenses = await Expense.find({ createdBy: userId, date: yesterday }).lean();
    const yesterdaySum = yesterdayExpenses.reduce((sum, item) => sum + item.amount, 0);
    const todayVsYesterday = yesterdaySum > 0 ? Math.round(((todayExpenseSum - yesterdaySum) / yesterdaySum) * 100) : 0;

    // 2. MONTHLY EXPENSE
    const monthlyExpenses = await Expense.find({
      createdBy: userId,
      date: { $regex: `^${currentMonth}` },
    }).populate('category', 'name color icon').lean();
    const monthlyExpenseSum = monthlyExpenses.reduce((sum, item) => sum + item.amount, 0);

    // 3. MONTHLY INCOME
    const monthlyIncomes = await Income.find({
      createdBy: userId,
      date: { $regex: `^${currentMonth}` },
    }).lean();
    const monthlyIncomeSum = monthlyIncomes.reduce((sum, item) => sum + item.amount, 0);

    // 4. SAVINGS (Income - Expense)
    const netSavings = Math.max(0, monthlyIncomeSum - monthlyExpenseSum);

    // 5. BUDGET REMAINING
    const monthlyBudgets = await Budget.find({
      createdBy: userId,
      month: currentMonth,
    }).lean();
    const totalBudgetLimit = monthlyBudgets.reduce((sum, item) => sum + item.limitAmount, 0);
    const remainingBudget = Math.max(0, totalBudgetLimit - monthlyExpenseSum);
    const budgetUsedPercent = totalBudgetLimit > 0 ? Math.round((monthlyExpenseSum / totalBudgetLimit) * 100) : 0;

    // 6. UPCOMING EMIS
    const activeEmis = await Emi.find({ createdBy: userId }).lean();
    const upcomingEmiSum = activeEmis.reduce((sum, item) => {
      if (item.monthsPaid < item.monthsTotal) {
        return sum + item.monthlyEmi;
      }
      return sum;
    }, 0);

    // 7. BORROW VS LENT OUTSTANDING - Optimized to resolve N+1 queries
    const accounts = await BorrowAccount.find({ createdBy: userId }).lean();
    const accountIds = accounts.map(acc => acc._id);
    
    // Batch fetch all transactions for all accounts
    const allBorrowTxs = await BorrowTransaction.find({ account: { $in: accountIds } }).lean();
    
    // Map transactions to their account keys
    const txsByAccount = allBorrowTxs.reduce((map: any, tx) => {
      const key = tx.account.toString();
      if (!map[key]) map[key] = [];
      map[key].push(tx);
      return map;
    }, {});

    let borrowedOutstanding = 0;
    let lentOutstanding = 0;

    for (const acc of accounts) {
      const txs = txsByAccount[acc._id.toString()] || [];
      let totalB = 0;
      let totalL = 0;
      let paidB = 0;
      let paidL = 0;

      txs.forEach((t: any) => {
        if (t.type === 'borrowed') totalB += t.amount;
        else if (t.type === 'lent') totalL += t.amount;
        else if (t.type === 'paid_borrow') paidB += t.amount;
        else if (t.type === 'paid_lent') paidL += t.amount;
      });

      borrowedOutstanding += Math.max(0, totalB - paidB);
      lentOutstanding += Math.max(0, totalL - paidL);
    }

    // 8. ROOM STATUS & PURCHASES
    const roomRent = await RoomRent.findOne({ createdBy: userId, month: currentMonth }).lean();
    const roomBills = await RoomBill.find({ createdBy: userId, month: currentMonth }).lean();
    const todayPurchases = await RoomPurchase.countDocuments({ createdBy: userId, date: today });

    const rentStatus = roomRent ? (roomRent.isPaid ? 'Paid' : 'Pending') : 'Unassigned';
    const billsStatus = roomBills.length > 0
      ? (roomBills.every((b) => b.isPaid) ? 'All Paid' : 'Pending Dues')
      : 'No Bills';

    // 9. CHARTS DATA GENERATION
    // Category Breakdown in-memory using populated lean results
    const categoryMap: Record<string, { value: number; color: string; name: string }> = {};
    monthlyExpenses.forEach((exp: any) => {
      if (exp.category) {
        const catName = exp.category.name;
        const color = exp.category.color || '#cccccc';
        if (!categoryMap[catName]) {
          categoryMap[catName] = { name: catName, value: 0, color };
        }
        categoryMap[catName].value += exp.amount;
      }
    });
    const categoryPie = Object.values(categoryMap);

    // Monthly Trend (Past 6 Months)
    const userExpensesRange = await Expense.find({ createdBy: userId, date: { $gte: trendStartDate } })
      .select('amount date')
      .lean();

    const userIncomesRange = await Income.find({ createdBy: userId, date: { $gte: trendStartDate } })
      .select('amount date')
      .lean();

    const userPurchasesRange = await RoomPurchase.find({ createdBy: userId, date: { $gte: trendStartDate } })
      .select('price quantity date')
      .lean();

    const monthlyTrend = trendMonths.map((m) => {
      const mExps = userExpensesRange.filter(e => e.date.startsWith(m));
      const mIncs = userIncomesRange.filter(i => i.date.startsWith(m));
      const mPurchases = userPurchasesRange.filter(p => p.date.startsWith(m));

      const expSum = mExps.reduce((sum, item) => sum + item.amount, 0);
      const incSum = mIncs.reduce((sum, item) => sum + item.amount, 0);
      const purchaseSum = mPurchases.reduce((sum, item) => sum + ((item.price || 0) * (item.quantity || 1)), 0);

      const occupancyValues = [50, 52, 55, 58, 52, 54];
      const monthIndex = trendMonths.indexOf(m);
      const occupancy = monthIndex !== -1 ? occupancyValues[monthIndex] : 52;

      return {
        name: dayjs(m + '-01').format('MMM'),
        expenses: expSum,
        income: incSum,
        purchases: purchaseSum,
        savings: Math.max(0, incSum - expSum),
        occupancy,
      };
    });

    // Weekly Comparison Chart data
    const weekDays = Array.from({ length: 7 }).map((_, i) =>
      dayjs().subtract(6 - i, 'day')
    );
    const weeklyComparison = weekDays.map((day) => {
      const dayStr = day.format('YYYY-MM-DD');
      const prevDayStr = day.subtract(7, 'day').format('YYYY-MM-DD');

      const dayExps = userExpensesRange.filter(e => e.date === dayStr);
      const prevDayExps = userExpensesRange.filter(e => e.date === prevDayStr);

      return {
        dayLabel: day.format('MMM DD'),
        currentWeek: dayExps.reduce((sum, item) => sum + item.amount, 0),
        previousWeek: prevDayExps.reduce((sum, item) => sum + item.amount, 0),
      };
    });

    // 10. RECENT ACTIVITY LIST
    const latestExpenses = await Expense.find({ createdBy: userId })
      .populate('category', 'name color icon')
      .sort({ date: -1, createdAt: -1 })
      .limit(5)
      .lean();

    const latestRoomPurchases = await RoomPurchase.find({ createdBy: userId })
      .sort({ date: -1, createdAt: -1 })
      .limit(5)
      .lean();

    res.status(200).json({
      stats: {
        todayExpense: { value: todayExpenseSum, changePercent: todayVsYesterday },
        monthlyExpense: { value: monthlyExpenseSum, budgetUsedPercent, totalBudgetLimit },
        income: { value: monthlyIncomeSum },
        savings: { value: netSavings },
        remainingBudget: { value: remainingBudget },
        upcomingEmi: { value: upcomingEmiSum },
        borrowedOutstanding: { value: borrowedOutstanding },
        lentOutstanding: { value: lentOutstanding },
        roomRentStatus: { value: rentStatus },
        roomBillsStatus: { value: billsStatus },
        todayPurchases: { value: todayPurchases },
        occupiedRooms: { value: 42, total: 80, percent: 52 },
      },
      charts: {
        expenseCategory: categoryPie,
        monthlyTrend,
        weeklyComparison,
      },
      recentActivity: {
        expenses: latestExpenses,
        roomPurchases: latestRoomPurchases,
      },
    });
  } catch (error: any) {
    res.status(500).json({ message: error.message || 'Error compiling dashboard statistics' });
  }
};
