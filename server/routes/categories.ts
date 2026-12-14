import { and, asc, eq, ne } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db";
import {
  productCategories,
  products,
  type CategoryKind,
} from "../db/schema";

const ALLOWED_KINDS = new Set<CategoryKind>(["drink", "food"]);

function toSlug(name: string): string {
  const normalized = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u0E00-\u0E7F]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || crypto.randomUUID().slice(0, 8);
}

export const categoriesRoute = new Hono<{ Bindings: Env }>()
  .get("/", async (c) => {
    try {
      const db = getDb(c.env);
      const rows = await db
        .select()
        .from(productCategories)
        .orderBy(asc(productCategories.sortOrder), asc(productCategories.name));

      return c.json({ categories: rows });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to list categories",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to load categories" }, 500);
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
      return c.json({ error: "Category name is required" }, 400);
    }

    const sortOrder = record.sortOrder === undefined ? 0 : Number(record.sortOrder);
    if (!Number.isFinite(sortOrder) || !Number.isInteger(sortOrder)) {
      return c.json({ error: "Sort order must be an integer" }, 400);
    }

    const rawKind = record.kind === undefined ? "drink" : record.kind;
    if (
      typeof rawKind !== "string" ||
      !ALLOWED_KINDS.has(rawKind as CategoryKind)
    ) {
      return c.json({ error: "Category kind must be drink or food" }, 400);
    }
    const kind = rawKind as CategoryKind;

    const slug = toSlug(name);

    try {
      const db = getDb(c.env);
      const existing = await db
        .select()
        .from(productCategories)
        .where(eq(productCategories.slug, slug));

      if (existing.length > 0) {
        return c.json({ error: "Category already exists" }, 409);
      }

      const newCategory = {
        id: crypto.randomUUID(),
        name,
        slug,
        kind,
        sortOrder,
        createdAt: new Date(),
      };

      await db.insert(productCategories).values(newCategory);
      return c.json({ category: newCategory }, 201);
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to create category",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to create category" }, 500);
    }
  })
  .patch("/:id", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Category ID is required" }, 400);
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
      return c.json({ error: "Category name is required" }, 400);
    }

    const rawKind = record.kind === undefined ? "drink" : record.kind;
    if (
      typeof rawKind !== "string" ||
      !ALLOWED_KINDS.has(rawKind as CategoryKind)
    ) {
      return c.json({ error: "Category kind must be drink or food" }, 400);
    }
    const kind = rawKind as CategoryKind;
    const slug = toSlug(name);

    try {
      const db = getDb(c.env);
      const existing = await db
        .select()
        .from(productCategories)
        .where(eq(productCategories.id, id));

      if (existing.length === 0) {
        return c.json({ error: "Category not found" }, 404);
      }

      const duplicate = await db
        .select({ id: productCategories.id })
        .from(productCategories)
        .where(
          and(
            eq(productCategories.slug, slug),
            ne(productCategories.id, id),
          ),
        );

      if (duplicate.length > 0) {
        return c.json({ error: "Category name already exists" }, 409);
      }

      await db
        .update(productCategories)
        .set({ name, slug, kind })
        .where(eq(productCategories.id, id));

      return c.json({
        category: {
          ...existing[0],
          name,
          slug,
          kind,
        },
      });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to update category",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to update category" }, 500);
    }
  })
  .delete("/:id", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Category ID is required" }, 400);
    }

    try {
      const db = getDb(c.env);
      const existing = await db
        .select({ id: productCategories.id })
        .from(productCategories)
        .where(eq(productCategories.id, id));

      if (existing.length === 0) {
        return c.json({ error: "Category not found" }, 404);
      }

      await db
        .update(products)
        .set({ categoryId: null, updatedAt: new Date() })
        .where(eq(products.categoryId, id));

      await db.delete(productCategories).where(eq(productCategories.id, id));
      return c.json({ deletedId: id });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to delete category",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to delete category" }, 500);
    }
  });
