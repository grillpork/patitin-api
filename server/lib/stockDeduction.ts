import { eq, inArray } from "drizzle-orm";
import type { Database } from "../db";
import { ingredients, productRecipes, stockMovements } from "../db/schema";

interface OrderLineRef {
  productId: string | null;
  quantity: number;
}

function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

async function computeIngredientUsage(
  db: Database,
  items: OrderLineRef[],
): Promise<Map<string, number>> {
  const productQuantities = new Map<string, number>();
  for (const item of items) {
    if (!item.productId || item.quantity <= 0) continue;
    productQuantities.set(
      item.productId,
      (productQuantities.get(item.productId) ?? 0) + item.quantity,
    );
  }

  const productIds = Array.from(productQuantities.keys());
  if (productIds.length === 0) return new Map();

  const recipeRows = await db
    .select({
      productId: productRecipes.productId,
      ingredientId: productRecipes.ingredientId,
      quantity: productRecipes.quantity,
    })
    .from(productRecipes)
    .where(inArray(productRecipes.productId, productIds));

  const usageByIngredient = new Map<string, number>();
  for (const recipe of recipeRows) {
    const soldQty = productQuantities.get(recipe.productId) ?? 0;
    if (soldQty <= 0 || recipe.quantity <= 0) continue;
    const totalNeeded = roundQty(recipe.quantity * soldQty);
    if (totalNeeded <= 0) continue;
    usageByIngredient.set(
      recipe.ingredientId,
      roundQty((usageByIngredient.get(recipe.ingredientId) ?? 0) + totalNeeded),
    );
  }

  return usageByIngredient;
}

export async function deductStockForOrder(
  db: Database,
  orderNumber: string,
  items: OrderLineRef[],
): Promise<void> {
  const usage = await computeIngredientUsage(db, items);
  const ingredientIds = Array.from(usage.keys());
  if (ingredientIds.length === 0) return;

  const dbIngredients = await db
    .select({
      id: ingredients.id,
      currentStock: ingredients.currentStock,
    })
    .from(ingredients)
    .where(inArray(ingredients.id, ingredientIds));

  const now = new Date();
  for (const row of dbIngredients) {
    const usedQty = usage.get(row.id) ?? 0;
    if (usedQty <= 0) continue;
    const nextBalance = Math.max(0, roundQty(row.currentStock - usedQty));

    await db
      .update(ingredients)
      .set({
        currentStock: nextBalance,
        updatedAt: now,
      })
      .where(eq(ingredients.id, row.id));

    await db.insert(stockMovements).values({
      id: crypto.randomUUID(),
      ingredientId: row.id,
      type: "out",
      quantity: usedQty,
      balanceAfter: nextBalance,
      note: `ขายออเดอร์ ${orderNumber}`,
      createdAt: now,
    });
  }
}

export async function restoreStockForVoidedOrder(
  db: Database,
  orderNumber: string,
  items: OrderLineRef[],
): Promise<void> {
  const usage = await computeIngredientUsage(db, items);
  const ingredientIds = Array.from(usage.keys());
  if (ingredientIds.length === 0) return;

  const dbIngredients = await db
    .select({
      id: ingredients.id,
      currentStock: ingredients.currentStock,
    })
    .from(ingredients)
    .where(inArray(ingredients.id, ingredientIds));

  const now = new Date();
  for (const row of dbIngredients) {
    const restoredQty = usage.get(row.id) ?? 0;
    if (restoredQty <= 0) continue;
    const nextBalance = roundQty(row.currentStock + restoredQty);

    await db
      .update(ingredients)
      .set({
        currentStock: nextBalance,
        updatedAt: now,
      })
      .where(eq(ingredients.id, row.id));

    await db.insert(stockMovements).values({
      id: crypto.randomUUID(),
      ingredientId: row.id,
      type: "in",
      quantity: restoredQty,
      balanceAfter: nextBalance,
      note: `คืนสต็อกจากการยกเลิก ${orderNumber}`,
      createdAt: now,
    });
  }
}
