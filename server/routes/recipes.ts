import { asc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db";
import { ingredients, productRecipes, products } from "../db/schema";

function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export const recipesRoute = new Hono<{ Bindings: Env }>()
  .get("/", async (c) => {
    const productId = c.req.query("productId")?.trim() || null;

    try {
      const db = getDb(c.env);
      const baseQuery = db
        .select({
          id: productRecipes.id,
          productId: productRecipes.productId,
          ingredientId: productRecipes.ingredientId,
          quantity: productRecipes.quantity,
          ingredientName: ingredients.name,
          unit: ingredients.unit,
          costPerUnit: ingredients.costPerUnit,
          currentStock: ingredients.currentStock,
        })
        .from(productRecipes)
        .innerJoin(ingredients, eq(productRecipes.ingredientId, ingredients.id));

      const rows = productId
        ? await baseQuery
            .where(eq(productRecipes.productId, productId))
            .orderBy(asc(ingredients.name))
        : await baseQuery.orderBy(asc(ingredients.name));

      const recipes = rows.map((row) => ({
        ...row,
        lineCost: Math.round(row.quantity * row.costPerUnit),
      }));

      return c.json({ recipes });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to load recipes",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to load recipes" }, 500);
    }
  })
  .put("/:productId", async (c) => {
    const productId = c.req.param("productId")?.trim();
    if (!productId) {
      return c.json({ error: "Product ID is required" }, 400);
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

    const rawItems = (body as { items?: unknown }).items;
    if (!Array.isArray(rawItems)) {
      return c.json({ error: "items array is required" }, 400);
    }

    const mergedByIngredient = new Map<string, number>();
    for (const raw of rawItems) {
      if (!raw || typeof raw !== "object") {
        return c.json({ error: "Invalid recipe item" }, 400);
      }
      const rec = raw as Record<string, unknown>;
      const ingredientId =
        typeof rec.ingredientId === "string" ? rec.ingredientId.trim() : "";
      const qty = Number(rec.quantity);
      if (!ingredientId || !Number.isFinite(qty) || qty <= 0) {
        return c.json(
          { error: "Each recipe item needs a valid ingredient and quantity > 0" },
          400,
        );
      }
      mergedByIngredient.set(
        ingredientId,
        roundQty((mergedByIngredient.get(ingredientId) ?? 0) + qty),
      );
    }

    try {
      const db = getDb(c.env);
      const productRows = await db
        .select({ id: products.id })
        .from(products)
        .where(eq(products.id, productId));
      if (productRows.length === 0) {
        return c.json({ error: "Product not found" }, 404);
      }

      const ingredientIds = Array.from(mergedByIngredient.keys());
      let ingredientMap = new Map<
        string,
        { id: string; name: string; unit: string; costPerUnit: number; currentStock: number }
      >();

      if (ingredientIds.length > 0) {
        const dbIngredients = await db
          .select({
            id: ingredients.id,
            name: ingredients.name,
            unit: ingredients.unit,
            costPerUnit: ingredients.costPerUnit,
            currentStock: ingredients.currentStock,
          })
          .from(ingredients)
          .where(inArray(ingredients.id, ingredientIds));

        ingredientMap = new Map(dbIngredients.map((item) => [item.id, item]));
        for (const id of ingredientIds) {
          if (!ingredientMap.has(id)) {
            return c.json({ error: "One or more ingredients do not exist" }, 400);
          }
        }
      }

      await db
        .delete(productRecipes)
        .where(eq(productRecipes.productId, productId));

      const now = new Date();
      const inserted = ingredientIds.map((ingredientId) => ({
        id: crypto.randomUUID(),
        productId,
        ingredientId,
        quantity: mergedByIngredient.get(ingredientId)!,
        createdAt: now,
      }));

      if (inserted.length > 0) {
        await db.insert(productRecipes).values(inserted);
      }

      const items = inserted.map((row) => {
        const ing = ingredientMap.get(row.ingredientId)!;
        return {
          id: row.id,
          productId: row.productId,
          ingredientId: row.ingredientId,
          quantity: row.quantity,
          ingredientName: ing.name,
          unit: ing.unit,
          costPerUnit: ing.costPerUnit,
          currentStock: ing.currentStock,
          lineCost: Math.round(row.quantity * ing.costPerUnit),
        };
      });

      const totalCost = items.reduce((sum, item) => sum + item.lineCost, 0);
      return c.json({ productId, items, totalCost });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to save recipe",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to save recipe" }, 500);
    }
  });
