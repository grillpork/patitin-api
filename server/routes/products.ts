import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db";
import {
  productCategories,
  products,
  type CategoryKind,
  type TemperatureOption,
} from "../db/schema";

const ALLOWED_TEMPERATURES = new Set<TemperatureOption>(["iced", "hot"]);

function parseTemperatureOptions(value: unknown): TemperatureOption[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const parsed: TemperatureOption[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !ALLOWED_TEMPERATURES.has(item as TemperatureOption)) {
      return null;
    }
    if (!parsed.includes(item as TemperatureOption)) {
      parsed.push(item as TemperatureOption);
    }
  }
  return parsed;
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

export const productsRoute = new Hono<{ Bindings: Env }>()
  .get("/", async (c) => {
    try {
      const db = getDb(c.env);
      const rows = await db
        .select({
          id: products.id,
          name: products.name,
          description: products.description,
          categoryId: products.categoryId,
          categoryName: productCategories.name,
          categoryKind: productCategories.kind,
          imageUrl: products.imageUrl,
          temperatureOptions: products.temperatureOptions,
          price: products.price,
          stock: products.stock,
          isActive: products.isActive,
          createdAt: products.createdAt,
          updatedAt: products.updatedAt,
        })
        .from(products)
        .leftJoin(productCategories, eq(products.categoryId, productCategories.id))
        .where(eq(products.isActive, true))
        .orderBy(desc(products.createdAt));

      return c.json({ products: rows });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to list products",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to load products" }, 500);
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
      return c.json({ error: "Product name is required" }, 400);
    }

    const price = Number(record.price);
    if (!Number.isFinite(price) || !Number.isInteger(price) || price < 0) {
      return c.json({ error: "Price must be a non-negative integer" }, 400);
    }

    const stock = record.stock === undefined ? 0 : Number(record.stock);
    if (!Number.isFinite(stock) || !Number.isInteger(stock) || stock < 0) {
      return c.json({ error: "Stock must be a non-negative integer" }, 400);
    }

    const temperatureOptions = parseTemperatureOptions(record.temperatureOptions);
    if (temperatureOptions === null) {
      return c.json({ error: "Invalid temperature options" }, 400);
    }

    const imageUrl = parseImageUrl(record.imageUrl);
    if (imageUrl === undefined) {
      return c.json({ error: "Invalid image URL" }, 400);
    }

    const description =
      typeof record.description === "string" && record.description.trim()
        ? record.description.trim()
        : null;

    const categoryId =
      typeof record.categoryId === "string" && record.categoryId.trim()
        ? record.categoryId.trim()
        : null;

    if (!categoryId) {
      return c.json({ error: "Category is required" }, 400);
    }

    try {
      const db = getDb(c.env);
      let categoryName: string | null = null;
      let categoryKind: CategoryKind = "drink";

      if (categoryId) {
        const matched = await db
          .select({
            id: productCategories.id,
            name: productCategories.name,
            kind: productCategories.kind,
          })
          .from(productCategories)
          .where(eq(productCategories.id, categoryId));

        if (matched.length === 0) {
          return c.json({ error: "Selected category does not exist" }, 400);
        }
        categoryName = matched[0].name;
        categoryKind = matched[0].kind;
      }

      const effectiveTemperatureOptions =
        categoryKind === "food" ? [] : temperatureOptions;

      const now = new Date();
      const newProduct = {
        id: crypto.randomUUID(),
        name,
        description,
        categoryId,
        imageUrl,
        temperatureOptions: effectiveTemperatureOptions,
        price,
        stock,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };

      await db.insert(products).values(newProduct);
      return c.json(
        { product: { ...newProduct, categoryName, categoryKind } },
        201,
      );
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to create product",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to create product" }, 500);
    }
  })
  .patch("/:id", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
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

    const record = body as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    if (!name) {
      return c.json({ error: "Product name is required" }, 400);
    }

    const price = Number(record.price);
    if (!Number.isFinite(price) || !Number.isInteger(price) || price < 0) {
      return c.json({ error: "Price must be a non-negative integer" }, 400);
    }

    const temperatureOptions = parseTemperatureOptions(record.temperatureOptions);
    if (temperatureOptions === null) {
      return c.json({ error: "Invalid temperature options" }, 400);
    }

    const imageUrl = parseImageUrl(record.imageUrl);
    if (imageUrl === undefined) {
      return c.json({ error: "Invalid image URL" }, 400);
    }

    const categoryId =
      typeof record.categoryId === "string" && record.categoryId.trim()
        ? record.categoryId.trim()
        : null;
    if (!categoryId) {
      return c.json({ error: "Category is required" }, 400);
    }

    try {
      const db = getDb(c.env);
      const existingRows = await db
        .select()
        .from(products)
        .where(eq(products.id, id));
      if (existingRows.length === 0) {
        return c.json({ error: "Product not found" }, 404);
      }

      const matched = await db
        .select({
          id: productCategories.id,
          name: productCategories.name,
          kind: productCategories.kind,
        })
        .from(productCategories)
        .where(eq(productCategories.id, categoryId));

      if (matched.length === 0) {
        return c.json({ error: "Selected category does not exist" }, 400);
      }

      const categoryName = matched[0].name;
      const categoryKind = matched[0].kind;
      const effectiveTemperatureOptions =
        categoryKind === "food" ? [] : temperatureOptions;
      const updatedAt = new Date();

      await db
        .update(products)
        .set({
          name,
          categoryId,
          imageUrl,
          temperatureOptions: effectiveTemperatureOptions,
          price,
          updatedAt,
        })
        .where(eq(products.id, id));

      return c.json({
        product: {
          ...existingRows[0],
          name,
          categoryId,
          imageUrl,
          temperatureOptions: effectiveTemperatureOptions,
          price,
          updatedAt,
          categoryName,
          categoryKind,
        },
      });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to update product",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to update product" }, 500);
    }
  })
  .delete("/:id", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Product ID is required" }, 400);
    }

    try {
      const db = getDb(c.env);
      const existingRows = await db
        .select({ id: products.id })
        .from(products)
        .where(eq(products.id, id));
      if (existingRows.length === 0) {
        return c.json({ error: "Product not found" }, 404);
      }

      await db
        .update(products)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(products.id, id));

      return c.json({ deletedId: id });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to delete product",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to delete product" }, 500);
    }
  });
