import { asc, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db";
import {
  ingredients,
  stockMovements,
  type IngredientCategory,
  type IngredientUnit,
  type StockMovementType,
} from "../db/schema";

const ALLOWED_UNITS = new Set<IngredientUnit>(["g", "kg", "ml", "l", "pcs"]);
const ALLOWED_CATEGORIES = new Set<IngredientCategory>([
  "tea_coffee",
  "milk_dairy",
  "syrup_sauce",
  "topping",
  "packaging",
  "other",
]);
const ALLOWED_MOVEMENTS = new Set<StockMovementType>(["in", "out", "adjust"]);

function parseCategory(value: unknown): IngredientCategory | undefined {
  if (value === undefined || value === null || value === "") return "other";
  if (
    typeof value === "string" &&
    ALLOWED_CATEGORIES.has(value as IngredientCategory)
  ) {
    return value as IngredientCategory;
  }
  return undefined;
}

function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function parseImageUrl(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("/")
  ) {
    return trimmed;
  }
  return undefined;
}

export const ingredientsRoute = new Hono<{ Bindings: Env }>()
  .get("/", async (c) => {
    try {
      const db = getDb(c.env);
      const rows = await db
        .select()
        .from(ingredients)
        .orderBy(asc(ingredients.name));

      return c.json({ ingredients: rows });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to list ingredients",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to load ingredients" }, 500);
    }
  })
  .post("/", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }

    if (!body || typeof body !== "object") {
      return c.json({ error: "Invalid request body" }, 400);
    }

    const record = body as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    if (!name) {
      return c.json({ error: "Ingredient name is required" }, 400);
    }

    if (
      typeof record.unit !== "string" ||
      !ALLOWED_UNITS.has(record.unit as IngredientUnit)
    ) {
      return c.json({ error: "Valid unit is required" }, 400);
    }
    const unit = record.unit as IngredientUnit;

    const currentStock =
      record.currentStock === undefined ? 0 : Number(record.currentStock);
    if (!Number.isFinite(currentStock) || currentStock < 0) {
      return c.json({ error: "Current stock must be a non-negative number" }, 400);
    }

    const minStock = record.minStock === undefined ? 0 : Number(record.minStock);
    if (!Number.isFinite(minStock) || minStock < 0) {
      return c.json({ error: "Minimum stock must be a non-negative number" }, 400);
    }

    const costPerUnit =
      record.costPerUnit === undefined ? 0 : Number(record.costPerUnit);
    if (
      !Number.isFinite(costPerUnit) ||
      !Number.isInteger(costPerUnit) ||
      costPerUnit < 0
    ) {
      return c.json({ error: "Cost per unit must be a non-negative integer" }, 400);
    }

    const imageUrl = parseImageUrl(record.imageUrl);
    if (imageUrl === undefined) {
      return c.json({ error: "Invalid image URL" }, 400);
    }

    const category = parseCategory(record.category);
    if (category === undefined) {
      return c.json({ error: "Invalid ingredient category" }, 400);
    }

    const now = new Date();
    const initialStock = roundQty(currentStock);
    const newIngredient = {
      id: crypto.randomUUID(),
      name,
      category,
      imageUrl,
      unit,
      currentStock: initialStock,
      minStock: roundQty(minStock),
      costPerUnit,
      createdAt: now,
      updatedAt: now,
    };

    try {
      const db = getDb(c.env);
      await db.insert(ingredients).values(newIngredient);

      if (initialStock > 0) {
        await db.insert(stockMovements).values({
          id: crypto.randomUUID(),
          ingredientId: newIngredient.id,
          type: "in",
          quantity: initialStock,
          balanceAfter: initialStock,
          note: "ยอดตั้งต้น",
          createdAt: now,
        });
      }

      return c.json({ ingredient: newIngredient }, 201);
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to create ingredient",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to create ingredient" }, 500);
    }
  })
  .patch("/:id", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Ingredient ID is required" }, 400);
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

    const record = body as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    if (!name) {
      return c.json({ error: "Ingredient name is required" }, 400);
    }

    if (
      typeof record.unit !== "string" ||
      !ALLOWED_UNITS.has(record.unit as IngredientUnit)
    ) {
      return c.json({ error: "Valid unit is required" }, 400);
    }
    const unit = record.unit as IngredientUnit;

    const minStock = Number(record.minStock ?? 0);
    if (!Number.isFinite(minStock) || minStock < 0) {
      return c.json({ error: "Minimum stock must be a non-negative number" }, 400);
    }

    const costPerUnit = Number(record.costPerUnit ?? 0);
    if (
      !Number.isFinite(costPerUnit) ||
      !Number.isInteger(costPerUnit) ||
      costPerUnit < 0
    ) {
      return c.json({ error: "Cost per unit must be a non-negative integer" }, 400);
    }

    const imageUrl = parseImageUrl(record.imageUrl);
    if (imageUrl === undefined) {
      return c.json({ error: "Invalid image URL" }, 400);
    }

    const category = parseCategory(record.category);
    if (category === undefined) {
      return c.json({ error: "Invalid ingredient category" }, 400);
    }

    try {
      const db = getDb(c.env);
      const existingRows = await db
        .select()
        .from(ingredients)
        .where(eq(ingredients.id, id));

      if (existingRows.length === 0) {
        return c.json({ error: "Ingredient not found" }, 404);
      }

      const updatedAt = new Date();
      const roundedMin = roundQty(minStock);
      await db
        .update(ingredients)
        .set({
          name,
          category,
          imageUrl,
          unit,
          minStock: roundedMin,
          costPerUnit,
          updatedAt,
        })
        .where(eq(ingredients.id, id));

      return c.json({
        ingredient: {
          ...existingRows[0],
          name,
          category,
          imageUrl,
          unit,
          minStock: roundedMin,
          costPerUnit,
          updatedAt,
        },
      });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to update ingredient",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to update ingredient" }, 500);
    }
  })
  .delete("/:id", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Ingredient ID is required" }, 400);
    }

    try {
      const db = getDb(c.env);
      const existingRows = await db
        .select({ id: ingredients.id })
        .from(ingredients)
        .where(eq(ingredients.id, id));

      if (existingRows.length === 0) {
        return c.json({ error: "Ingredient not found" }, 404);
      }

      await db.delete(ingredients).where(eq(ingredients.id, id));
      return c.json({ deletedId: id });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to delete ingredient",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to delete ingredient" }, 500);
    }
  })
  .get("/movements", async (c) => {
    const rawType = c.req.query("type")?.trim();
    const type = rawType === "in" || rawType === "out" || rawType === "adjust" ? rawType : null;

    try {
      const db = getDb(c.env);
      const query = db
        .select({
          id: stockMovements.id,
          ingredientId: stockMovements.ingredientId,
          ingredientName: ingredients.name,
          unit: ingredients.unit,
          type: stockMovements.type,
          quantity: stockMovements.quantity,
          balanceAfter: stockMovements.balanceAfter,
          note: stockMovements.note,
          createdAt: stockMovements.createdAt,
        })
        .from(stockMovements)
        .innerJoin(ingredients, eq(stockMovements.ingredientId, ingredients.id))
        .orderBy(desc(stockMovements.createdAt))
        .limit(500);
      const rows = type
        ? await query.where(eq(stockMovements.type, type))
        : await query;
      return c.json({ movements: rows });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to list stock movement ledger",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to load stock movements" }, 500);
    }
  })
  .get("/:id/movements", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Ingredient ID is required" }, 400);
    }

    try {
      const db = getDb(c.env);
      const rows = await db
        .select()
        .from(stockMovements)
        .where(eq(stockMovements.ingredientId, id))
        .orderBy(desc(stockMovements.createdAt))
        .limit(50);

      return c.json({ movements: rows });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to load stock movements",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to load stock movements" }, 500);
    }
  })
  .post("/:id/movements", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Ingredient ID is required" }, 400);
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

    const record = body as Record<string, unknown>;
    if (
      typeof record.type !== "string" ||
      !ALLOWED_MOVEMENTS.has(record.type as StockMovementType)
    ) {
      return c.json({ error: "Invalid movement type" }, 400);
    }
    const type = record.type as StockMovementType;

    const quantity = Number(record.quantity);
    if (!Number.isFinite(quantity) || (type === "adjust" ? quantity < 0 : quantity <= 0)) {
      return c.json(
        {
          error:
            type === "adjust"
              ? "Adjusted balance must be 0 or greater"
              : "Quantity must be greater than 0",
        },
        400,
      );
    }

    const note =
      typeof record.note === "string" && record.note.trim()
        ? record.note.trim().slice(0, 200)
        : null;

    try {
      const db = getDb(c.env);
      const existingRows = await db
        .select()
        .from(ingredients)
        .where(eq(ingredients.id, id));

      if (existingRows.length === 0) {
        return c.json({ error: "Ingredient not found" }, 404);
      }

      const current = existingRows[0];
      let nextBalance: number;
      const roundedQty = roundQty(quantity);

      if (type === "in") {
        nextBalance = roundQty(current.currentStock + roundedQty);
      } else if (type === "out") {
        if (roundedQty > current.currentStock) {
          return c.json({ error: "จำนวนเบิกออกมากกว่าสต็อกคงเหลือ" }, 400);
        }
        nextBalance = roundQty(current.currentStock - roundedQty);
      } else {
        nextBalance = roundedQty;
      }

      const now = new Date();
      const movement = {
        id: crypto.randomUUID(),
        ingredientId: id,
        type,
        quantity: roundedQty,
        balanceAfter: nextBalance,
        note,
        createdAt: now,
      };

      await db
        .update(ingredients)
        .set({ currentStock: nextBalance, updatedAt: now })
        .where(eq(ingredients.id, id));
      await db.insert(stockMovements).values(movement);

      return c.json(
        {
          ingredient: {
            ...current,
            currentStock: nextBalance,
            updatedAt: now,
          },
          movement,
        },
        201,
      );
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to record stock movement",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to update stock" }, 500);
    }
  });
