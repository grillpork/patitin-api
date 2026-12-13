import { asc, desc, eq, inArray, or } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db";
import {
  expenses,
  financeSettings,
  ingredients,
  orderItems,
  orders,
  productCategories,
  productRecipes,
  products,
  type ExpenseCategory,
  type ExpenseFrequency,
} from "../db/schema";

const VALID_EXPENSE_CATEGORIES: readonly ExpenseCategory[] = [
  "rent",
  "utilities",
  "labor",
  "delivery_gp",
  "marketing",
  "equipment",
  "hidden",
  "other",
];

const VALID_EXPENSE_FREQUENCIES: readonly ExpenseFrequency[] = ["monthly", "one_time"];

const MONTH_KEY_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

function getCurrentBangkokDateInfo(): { monthKey: string; day: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const year = parts.find((p) => p.type === "year")?.value ?? "2026";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = Number(parts.find((p) => p.type === "day")?.value ?? "1");
  return { monthKey: `${year}-${month}`, day };
}

function getCurrentBangkokMonthKey(): string {
  return getCurrentBangkokDateInfo().monthKey;
}

function getBangkokDayOfMonth(date: Date): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
  }).formatToParts(date);
  return Number(parts.find((p) => p.type === "day")?.value ?? "1");
}

function getDaysInMonth(monthKey: string): number {
  const [yearStr, monthStr] = monthKey.split("-");
  return new Date(Number(yearStr), Number(monthStr), 0).getDate();
}

function getMonthBounds(monthKey: string): { start: Date; end: Date } {
  const [yearStr, monthStr] = monthKey.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextMonthKey = `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}`;
  return {
    start: new Date(`${monthKey}-01T00:00:00+07:00`),
    end: new Date(`${nextMonthKey}-01T00:00:00+07:00`),
  };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function isExpenseCategory(value: unknown): value is ExpenseCategory {
  return typeof value === "string" && (VALID_EXPENSE_CATEGORIES as readonly string[]).includes(value);
}

function isExpenseFrequency(value: unknown): value is ExpenseFrequency {
  return typeof value === "string" && (VALID_EXPENSE_FREQUENCIES as readonly string[]).includes(value);
}

export const financeRoute = new Hono<{ Bindings: Env }>()
  .get("/summary", async (c) => {
    const rawMonth = c.req.query("month")?.trim();
    const month = rawMonth && MONTH_KEY_REGEX.test(rawMonth) ? rawMonth : getCurrentBangkokMonthKey();

    try {
      const db = getDb(c.env);
      const { start, end } = getMonthBounds(month);

      const [
        paidOrders,
        activeProducts,
        allCategories,
        recipeRows,
        monthExpenses,
        settingsRows,
      ] = await Promise.all([
        db.select().from(orders).where(eq(orders.status, "paid")),
        db
          .select()
          .from(products)
          .where(eq(products.isActive, true))
          .orderBy(asc(products.name)),
        db.select().from(productCategories),
        db
          .select({
            productId: productRecipes.productId,
            quantity: productRecipes.quantity,
            costPerUnit: ingredients.costPerUnit,
          })
          .from(productRecipes)
          .innerJoin(ingredients, eq(productRecipes.ingredientId, ingredients.id)),
        db
          .select()
          .from(expenses)
          .where(or(eq(expenses.frequency, "monthly"), eq(expenses.monthKey, month)))
          .orderBy(desc(expenses.createdAt)),
        db.select().from(financeSettings).where(eq(financeSettings.id, "default")),
      ]);

      const settingsRow = settingsRows[0];
      const settings = {
        targetMonthlyProfit: settingsRow?.targetMonthlyProfit ?? 0,
        operatingDaysPerMonth: Math.max(1, settingsRow?.operatingDaysPerMonth ?? 26),
        hiddenCostRateBps: Math.max(0, settingsRow?.hiddenCostRateBps ?? 0),
      };

      const ordersInMonth = paidOrders.filter((order) => {
        const ts = order.paidAt ?? order.createdAt;
        return ts >= start && ts < end;
      });

      const orderIdsInMonth = ordersInMonth.map((o) => o.id);
      const itemsInMonth =
        orderIdsInMonth.length > 0
          ? await db
              .select()
              .from(orderItems)
              .where(inArray(orderItems.orderId, orderIdsInMonth))
          : [];

      const recipeCostByProduct = new Map<string, number>();
      const hasRecipeSet = new Set<string>();
      for (const row of recipeRows) {
        hasRecipeSet.add(row.productId);
        const lineCost = Math.round(row.quantity * row.costPerUnit);
        recipeCostByProduct.set(
          row.productId,
          (recipeCostByProduct.get(row.productId) ?? 0) + lineCost,
        );
      }

      const categoryNameById = new Map<string, string>();
      for (const cat of allCategories) {
        categoryNameById.set(cat.id, cat.name);
      }

      let grossRevenue = 0;
      let vatTotal = 0;
      const dailyNetRevMap = new Map<number, number>();
      for (const order of ordersInMonth) {
        grossRevenue += order.total;
        vatTotal += order.tax;
        const orderDay = getBangkokDayOfMonth(order.paidAt ?? order.createdAt);
        const orderNet = order.total - order.tax;
        dailyNetRevMap.set(orderDay, (dailyNetRevMap.get(orderDay) ?? 0) + orderNet);
      }
      const netRevenue = grossRevenue - vatTotal;

      const daysInMonth = getDaysInMonth(month);
      const todayInfo = getCurrentBangkokDateInfo();
      const maxActiveDay =
        month === todayInfo.monthKey
          ? todayInfo.day
          : month < todayInfo.monthKey
            ? daysInMonth
            : 0;
      let runningNetRevenue = 0;
      const dailySeries = Array.from({ length: daysInMonth }, (_, idx) => {
        const day = idx + 1;
        const dayRev = dailyNetRevMap.get(day) ?? 0;
        const isPastOrToday = day <= maxActiveDay;
        if (isPastOrToday) {
          runningNetRevenue += dayRev;
        }
        return {
          date: `${month}-${String(day).padStart(2, "0")}`,
          day,
          dailyNetRevenue: dayRev,
          cumulativeNetRevenue: isPastOrToday ? runningNetRevenue : null,
        };
      });

      let totalCupsSold = 0;
      let cogs = 0;
      const soldQtyByProduct = new Map<string, number>();
      const grossRevByProduct = new Map<string, number>();

      for (const item of itemsInMonth) {
        totalCupsSold += item.quantity;
        if (item.productId) {
          const unitCost = recipeCostByProduct.get(item.productId) ?? 0;
          cogs += unitCost * item.quantity;
          soldQtyByProduct.set(
            item.productId,
            (soldQtyByProduct.get(item.productId) ?? 0) + item.quantity,
          );
          grossRevByProduct.set(
            item.productId,
            (grossRevByProduct.get(item.productId) ?? 0) + item.lineTotal,
          );
        }
      }

      const applicableExpenses = monthExpenses.filter(
        (exp) => exp.frequency === "monthly" || exp.monthKey === month,
      );

      let fixedExpenses = 0;
      let oneTimeExpenses = 0;
      for (const exp of applicableExpenses) {
        if (exp.frequency === "monthly") {
          fixedExpenses += exp.amount;
        } else {
          oneTimeExpenses += exp.amount;
        }
      }

      const hiddenCostBuffer = Math.round((netRevenue * settings.hiddenCostRateBps) / 10000);
      const baseExpenses = fixedExpenses + oneTimeExpenses;
      const totalExpenses = baseExpenses + hiddenCostBuffer;

      const grossProfit = netRevenue - cogs;
      const grossMarginPct = netRevenue > 0 ? round1((grossProfit / netRevenue) * 100) : 0;
      const netProfit = grossProfit - totalExpenses;
      const netMarginPct = netRevenue > 0 ? round1((netProfit / netRevenue) * 100) : 0;

      const menuProfitability = activeProducts
        .map((product) => {
          const netPrice = Math.round((product.price * 100) / 107);
          const recipeCost = recipeCostByProduct.get(product.id) ?? 0;
          const hasRecipe = hasRecipeSet.has(product.id);
          const profitPerUnit = netPrice - recipeCost;
          const marginPct = netPrice > 0 ? round1((profitPerUnit / netPrice) * 100) : 0;
          const soldQty = soldQtyByProduct.get(product.id) ?? 0;
          const grossProductRev = grossRevByProduct.get(product.id) ?? 0;
          const revenue = Math.round((grossProductRev * 100) / 107);
          const totalProfit = soldQty * profitPerUnit;
          return {
            productId: product.id,
            productName: product.name,
            categoryName: product.categoryId
              ? (categoryNameById.get(product.categoryId) ?? "-")
              : "-",
            price: product.price,
            netPrice,
            recipeCost,
            hasRecipe,
            profitPerUnit,
            marginPct,
            soldQty,
            revenue,
            totalProfit,
          };
        })
        .sort((a, b) => b.totalProfit - a.totalProfit || b.marginPct - a.marginPct);

      let avgSellingPrice = 0;
      let avgCogsPerCup = 0;
      if (totalCupsSold > 0) {
        avgSellingPrice = Math.round(netRevenue / totalCupsSold);
        avgCogsPerCup = Math.round(cogs / totalCupsSold);
      } else if (menuProfitability.length > 0) {
        avgSellingPrice = Math.round(
          menuProfitability.reduce((sum, p) => sum + p.netPrice, 0) / menuProfitability.length,
        );
        const withRecipe = menuProfitability.filter((p) => p.hasRecipe);
        if (withRecipe.length > 0) {
          avgCogsPerCup = Math.round(
            withRecipe.reduce((sum, p) => sum + p.recipeCost, 0) / withRecipe.length,
          );
        }
      }

      const cogsRatio = avgSellingPrice > 0 ? avgCogsPerCup / avgSellingPrice : 0;
      const hiddenRatio = settings.hiddenCostRateBps / 10000;
      const contributionRatio = Math.max(0, 1 - cogsRatio - hiddenRatio);
      const avgContributionPerCup = Math.max(0, Math.round(avgSellingPrice * contributionRatio));

      const operatingDays = settings.operatingDaysPerMonth;
      const breakEvenRevenueMonthly =
        contributionRatio > 0 && baseExpenses > 0
          ? Math.ceil(baseExpenses / contributionRatio)
          : 0;
      const breakEvenRevenueDaily =
        operatingDays > 0 ? Math.ceil(breakEvenRevenueMonthly / operatingDays) : 0;
      const breakEvenCupsMonthly =
        avgContributionPerCup > 0 && baseExpenses > 0
          ? Math.ceil(baseExpenses / avgContributionPerCup)
          : 0;
      const breakEvenCupsDaily =
        operatingDays > 0 ? Math.ceil(breakEvenCupsMonthly / operatingDays) : 0;

      const targetTotalBase = baseExpenses + settings.targetMonthlyProfit;
      const goalRevenueMonthly =
        contributionRatio > 0 && targetTotalBase > 0
          ? Math.ceil(targetTotalBase / contributionRatio)
          : 0;
      const goalRevenueDaily =
        operatingDays > 0 ? Math.ceil(goalRevenueMonthly / operatingDays) : 0;
      const goalCupsMonthly =
        avgContributionPerCup > 0 && targetTotalBase > 0
          ? Math.ceil(targetTotalBase / avgContributionPerCup)
          : 0;
      const goalCupsDaily =
        operatingDays > 0 ? Math.ceil(goalCupsMonthly / operatingDays) : 0;

      const breakEvenProgressPct =
        breakEvenRevenueMonthly > 0
          ? Math.min(999, round1((netRevenue / breakEvenRevenueMonthly) * 100))
          : netRevenue > 0
            ? 100
            : 0;

      return c.json({
        month,
        kpis: {
          orderCount: ordersInMonth.length,
          totalCupsSold,
          grossRevenue,
          vatTotal,
          netRevenue,
          cogs,
          grossProfit,
          grossMarginPct,
          fixedExpenses,
          oneTimeExpenses,
          hiddenCostBuffer,
          totalExpenses,
          netProfit,
          netMarginPct,
        },
        breakEven: {
          avgSellingPrice,
          avgCogsPerCup,
          avgContributionPerCup,
          contributionMarginPct: round1(contributionRatio * 100),
          breakEvenRevenueMonthly,
          breakEvenRevenueDaily,
          breakEvenCupsMonthly,
          breakEvenCupsDaily,
          breakEvenProgressPct,
          goalRevenueMonthly,
          goalRevenueDaily,
          goalCupsMonthly,
          goalCupsDaily,
        },
        settings,
        expenses: applicableExpenses,
        menuProfitability,
        dailySeries,
      });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to load finance summary",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to load finance summary" }, 500);
    }
  })
  .post("/expenses", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }

    if (!body || typeof body !== "object") {
      return c.json({ error: "Invalid request body" }, 400);
    }

    const data = body as Record<string, unknown>;
    const name = typeof data.name === "string" ? data.name.trim() : "";
    if (!name) {
      return c.json({ error: "Expense name is required" }, 400);
    }

    const category: ExpenseCategory = isExpenseCategory(data.category) ? data.category : "other";
    const frequency: ExpenseFrequency = isExpenseFrequency(data.frequency)
      ? data.frequency
      : "monthly";
    const rawAmount = typeof data.amount === "number" ? data.amount : Number(data.amount);
    if (!Number.isFinite(rawAmount) || rawAmount < 0) {
      return c.json({ error: "Amount must be a non-negative number" }, 400);
    }
    const amount = Math.round(rawAmount);

    const rawMonth = typeof data.monthKey === "string" ? data.monthKey.trim() : "";
    const monthKey = MONTH_KEY_REGEX.test(rawMonth) ? rawMonth : getCurrentBangkokMonthKey();
    const note = typeof data.note === "string" && data.note.trim() ? data.note.trim() : null;

    try {
      const db = getDb(c.env);
      const id = crypto.randomUUID();
      const now = new Date();
      const [created] = await db
        .insert(expenses)
        .values({
          id,
          name,
          category,
          frequency,
          amount,
          monthKey,
          note,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      return c.json({ expense: created }, 201);
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to create expense",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to create expense" }, 500);
    }
  })
  .patch("/expenses/:id", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Expense ID is required" }, 400);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }

    if (!body || typeof body !== "object") {
      return c.json({ error: "Invalid request body" }, 400);
    }

    const data = body as Record<string, unknown>;
    const updates: Partial<typeof expenses.$inferInsert> = {
      updatedAt: new Date(),
    };

    if ("name" in data) {
      const name = typeof data.name === "string" ? data.name.trim() : "";
      if (!name) {
        return c.json({ error: "Expense name cannot be empty" }, 400);
      }
      updates.name = name;
    }

    if ("category" in data) {
      if (!isExpenseCategory(data.category)) {
        return c.json({ error: "Invalid expense category" }, 400);
      }
      updates.category = data.category;
    }

    if ("frequency" in data) {
      if (!isExpenseFrequency(data.frequency)) {
        return c.json({ error: "Invalid expense frequency" }, 400);
      }
      updates.frequency = data.frequency;
    }

    if ("amount" in data) {
      const rawAmount = typeof data.amount === "number" ? data.amount : Number(data.amount);
      if (!Number.isFinite(rawAmount) || rawAmount < 0) {
        return c.json({ error: "Amount must be a non-negative number" }, 400);
      }
      updates.amount = Math.round(rawAmount);
    }

    if ("monthKey" in data) {
      const rawMonth = typeof data.monthKey === "string" ? data.monthKey.trim() : "";
      if (!MONTH_KEY_REGEX.test(rawMonth)) {
        return c.json({ error: "Invalid monthKey format (YYYY-MM)" }, 400);
      }
      updates.monthKey = rawMonth;
    }

    if ("note" in data) {
      updates.note =
        typeof data.note === "string" && data.note.trim() ? data.note.trim() : null;
    }

    try {
      const db = getDb(c.env);
      const [updated] = await db
        .update(expenses)
        .set(updates)
        .where(eq(expenses.id, id))
        .returning();

      if (!updated) {
        return c.json({ error: "Expense not found" }, 404);
      }

      return c.json({ expense: updated });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to update expense",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to update expense" }, 500);
    }
  })
  .delete("/expenses/:id", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Expense ID is required" }, 400);
    }

    try {
      const db = getDb(c.env);
      const [deleted] = await db
        .delete(expenses)
        .where(eq(expenses.id, id))
        .returning();

      if (!deleted) {
        return c.json({ error: "Expense not found" }, 404);
      }

      return c.json({ ok: true, id: deleted.id });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to delete expense",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to delete expense" }, 500);
    }
  })
  .put("/settings", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }

    if (!body || typeof body !== "object") {
      return c.json({ error: "Invalid request body" }, 400);
    }

    const data = body as Record<string, unknown>;
    const rawTarget =
      typeof data.targetMonthlyProfit === "number"
        ? data.targetMonthlyProfit
        : Number(data.targetMonthlyProfit ?? 0);
    const rawDays =
      typeof data.operatingDaysPerMonth === "number"
        ? data.operatingDaysPerMonth
        : Number(data.operatingDaysPerMonth ?? 26);
    const rawHiddenBps =
      typeof data.hiddenCostRateBps === "number"
        ? data.hiddenCostRateBps
        : Number(data.hiddenCostRateBps ?? 0);

    if (!Number.isFinite(rawTarget) || rawTarget < 0) {
      return c.json({ error: "targetMonthlyProfit must be a non-negative number" }, 400);
    }
    if (!Number.isFinite(rawDays) || rawDays < 1 || rawDays > 31) {
      return c.json({ error: "operatingDaysPerMonth must be between 1 and 31" }, 400);
    }
    if (!Number.isFinite(rawHiddenBps) || rawHiddenBps < 0 || rawHiddenBps > 5000) {
      return c.json({ error: "hiddenCostRateBps must be between 0 and 5000" }, 400);
    }

    const targetMonthlyProfit = Math.round(rawTarget);
    const operatingDaysPerMonth = Math.round(rawDays);
    const hiddenCostRateBps = Math.round(rawHiddenBps);

    try {
      const db = getDb(c.env);
      const now = new Date();
      const [existing] = await db
        .select()
        .from(financeSettings)
        .where(eq(financeSettings.id, "default"));

      if (existing) {
        const [updated] = await db
          .update(financeSettings)
          .set({
            targetMonthlyProfit,
            operatingDaysPerMonth,
            hiddenCostRateBps,
            updatedAt: now,
          })
          .where(eq(financeSettings.id, "default"))
          .returning();
        return c.json({ settings: updated });
      }

      const [created] = await db
        .insert(financeSettings)
        .values({
          id: "default",
          targetMonthlyProfit,
          operatingDaysPerMonth,
          hiddenCostRateBps,
          updatedAt: now,
        })
        .returning();
      return c.json({ settings: created });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to save finance settings",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to save finance settings" }, 500);
    }
  })
  .patch("/menu-prices", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }

    if (!body || typeof body !== "object") {
      return c.json({ error: "Invalid request body" }, 400);
    }

    const rawUpdates = (body as { updates?: unknown }).updates;
    if (!Array.isArray(rawUpdates) || rawUpdates.length === 0) {
      return c.json({ error: "updates array is required" }, 400);
    }

    const updates: { productId: string; price: number }[] = [];
    for (const item of rawUpdates) {
      if (!item || typeof item !== "object") {
        return c.json({ error: "Invalid price update item" }, 400);
      }
      const rec = item as Record<string, unknown>;
      const productId = typeof rec.productId === "string" ? rec.productId.trim() : "";
      const price = Number(rec.price);
      if (!productId || !Number.isFinite(price) || price < 0) {
        return c.json({ error: "Each update requires productId and non-negative price" }, 400);
      }
      updates.push({ productId, price: Math.round(price) });
    }

    try {
      const db = getDb(c.env);
      const now = new Date();
      for (const item of updates) {
        await db
          .update(products)
          .set({ price: item.price, updatedAt: now })
          .where(eq(products.id, item.productId));
      }
      return c.json({ ok: true, updatedCount: updates.length });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to update menu prices",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to update menu prices" }, 500);
    }
  });
