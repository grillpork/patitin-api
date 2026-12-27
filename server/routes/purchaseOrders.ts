import { asc, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db";
import { purchaseOrderItems, purchaseOrders, type PurchaseOrderStatus } from "../db/schema";

const VALID_STATUSES = new Set<PurchaseOrderStatus>(["draft", "ordered", "cancelled"]);

interface ParsedPurchaseOrderItem {
  ingredientId: string | null;
  itemName: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  discount: number;
  lineTotal: number;
  sortOrder: number;
}

interface ParsedPurchaseOrder {
  orderDate: string;
  expectedDate: string | null;
  supplierName: string;
  discount: number;
  shippingCost: number;
  note: string | null;
  status: PurchaseOrderStatus;
  items: ParsedPurchaseOrderItem[];
}

function optionalText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function validDate(value: unknown): string | null {
  const raw = typeof value === "string" ? value.trim() : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
}

function getTodayDate(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function nextPoNumber(existing: string[]): string {
  let max = 0;
  for (const value of existing) {
    const match = /^PO(\d+)$/i.exec(value.trim());
    if (match) max = Math.max(max, Number.parseInt(match[1], 10));
  }
  return `PO${String(Math.max(max, existing.length) + 1).padStart(2, "0")}`;
}

function parseBody(body: unknown): { data?: ParsedPurchaseOrder; error?: string } {
  if (!body || typeof body !== "object") return { error: "Invalid request body" };
  const record = body as Record<string, unknown>;
  const supplierName = typeof record.supplierName === "string" ? record.supplierName.trim() : "";
  if (!supplierName) return { error: "Supplier name is required" };

  const rawItems = record.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { error: "At least one item is required" };
  }

  const items: ParsedPurchaseOrderItem[] = [];
  for (let index = 0; index < rawItems.length; index += 1) {
    const raw = rawItems[index];
    if (!raw || typeof raw !== "object") return { error: "Invalid item payload" };
    const item = raw as Record<string, unknown>;
    const itemName = typeof item.itemName === "string" ? item.itemName.trim() : "";
    const quantity = Number(item.quantity);
    if (!itemName) return { error: "Item name is required" };
    if (!Number.isFinite(quantity) || quantity <= 0) return { error: "Item quantity must be greater than 0" };

    const unitPrice = Math.max(0, Math.round(Number(item.unitPrice ?? 0) || 0));
    const discount = Math.max(0, Math.round(Number(item.discount ?? 0) || 0));
    const lineTotal = Math.max(0, Math.round(quantity * unitPrice) - discount);
    items.push({
      ingredientId: optionalText(item.ingredientId),
      itemName,
      quantity: Math.round(quantity * 1000) / 1000,
      unit: optionalText(item.unit) ?? "pcs",
      unitPrice,
      discount,
      lineTotal,
      sortOrder: index,
    });
  }

  const statusValue = typeof record.status === "string" ? record.status : "draft";
  const status = VALID_STATUSES.has(statusValue as PurchaseOrderStatus)
    ? (statusValue as PurchaseOrderStatus)
    : "draft";
  const discount = Math.max(0, Math.round(Number(record.discount ?? 0) || 0));
  const shippingCost = Math.max(0, Math.round(Number(record.shippingCost ?? 0) || 0));

  return {
    data: {
      orderDate: validDate(record.orderDate) ?? getTodayDate(),
      expectedDate: validDate(record.expectedDate),
      supplierName,
      discount,
      shippingCost,
      note: optionalText(record.note),
      status,
      items,
    },
  };
}

function computeTotals(payload: ParsedPurchaseOrder) {
  const subtotal = payload.items.reduce((sum, item) => sum + item.lineTotal, 0);
  const grandTotal = Math.max(0, subtotal - payload.discount) + payload.shippingCost;
  return { subtotal, grandTotal };
}

export const purchaseOrdersRoute = new Hono<{ Bindings: Env }>()
  .get("/", async (c) => {
    try {
      const db = getDb(c.env);
      const rows = await db.select().from(purchaseOrders).orderBy(desc(purchaseOrders.createdAt));
      const allItems = await db.select().from(purchaseOrderItems).orderBy(asc(purchaseOrderItems.sortOrder));
      const itemMap = new Map<string, (typeof allItems)[number][]>();
      for (const item of allItems) {
        const list = itemMap.get(item.purchaseOrderId) ?? [];
        list.push(item);
        itemMap.set(item.purchaseOrderId, list);
      }
      return c.json({
        purchaseOrders: rows.map((row) => ({
          ...row,
          itemCount: itemMap.get(row.id)?.length ?? 0,
          items: itemMap.get(row.id) ?? [],
        })),
      });
    } catch (error) {
      console.error(JSON.stringify({ message: "failed to list purchase orders", error: error instanceof Error ? error.message : String(error) }));
      return c.json({ error: "Failed to load purchase orders" }, 500);
    }
  })
  .post("/", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }
    const parsed = parseBody(body);
    if (parsed.error || !parsed.data) return c.json({ error: parsed.error ?? "Invalid request" }, 400);

    try {
      const db = getDb(c.env);
      const existing = await db.select({ poNumber: purchaseOrders.poNumber }).from(purchaseOrders);
      const payload = parsed.data;
      const { subtotal, grandTotal } = computeTotals(payload);
      const id = crypto.randomUUID();
      const now = new Date();
      const poNumber = nextPoNumber(existing.map((row) => row.poNumber));
      const [created] = await db.insert(purchaseOrders).values({
        id,
        poNumber,
        status: payload.status === "ordered" ? "ordered" : "draft",
        orderDate: payload.orderDate,
        expectedDate: payload.expectedDate,
        supplierName: payload.supplierName,
        subtotal,
        discount: payload.discount,
        shippingCost: payload.shippingCost,
        grandTotal,
        note: payload.note,
        createdAt: now,
        updatedAt: now,
      }).returning();
      const itemRows = payload.items.map((item) => ({ id: crypto.randomUUID(), purchaseOrderId: id, ...item }));
      await db.insert(purchaseOrderItems).values(itemRows);
      return c.json({ purchaseOrder: { ...created, itemCount: itemRows.length, items: itemRows } }, 201);
    } catch (error) {
      console.error(JSON.stringify({ message: "failed to create purchase order", error: error instanceof Error ? error.message : String(error) }));
      return c.json({ error: "Failed to create purchase order" }, 500);
    }
  })
  .put("/:id", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) return c.json({ error: "Purchase order ID is required" }, 400);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }
    const parsed = parseBody(body);
    if (parsed.error || !parsed.data) return c.json({ error: parsed.error ?? "Invalid request" }, 400);

    try {
      const db = getDb(c.env);
      const [existing] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, id));
      if (!existing) return c.json({ error: "Purchase order not found" }, 404);
      if (existing.status !== "draft") return c.json({ error: "Only draft purchase orders can be edited" }, 409);
      const payload = parsed.data;
      const { subtotal, grandTotal } = computeTotals(payload);
      const now = new Date();
      const [updated] = await db.update(purchaseOrders).set({
        status: payload.status === "ordered" ? "ordered" : "draft",
        orderDate: payload.orderDate,
        expectedDate: payload.expectedDate,
        supplierName: payload.supplierName,
        subtotal,
        discount: payload.discount,
        shippingCost: payload.shippingCost,
        grandTotal,
        note: payload.note,
        updatedAt: now,
      }).where(eq(purchaseOrders.id, id)).returning();
      await db.delete(purchaseOrderItems).where(eq(purchaseOrderItems.purchaseOrderId, id));
      const itemRows = payload.items.map((item) => ({ id: crypto.randomUUID(), purchaseOrderId: id, ...item }));
      await db.insert(purchaseOrderItems).values(itemRows);
      return c.json({ purchaseOrder: { ...updated, itemCount: itemRows.length, items: itemRows } });
    } catch (error) {
      console.error(JSON.stringify({ message: "failed to update purchase order", error: error instanceof Error ? error.message : String(error) }));
      return c.json({ error: "Failed to update purchase order" }, 500);
    }
  })
  .post("/:id/cancel", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) return c.json({ error: "Purchase order ID is required" }, 400);
    try {
      const db = getDb(c.env);
      const [existing] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, id));
      if (!existing) return c.json({ error: "Purchase order not found" }, 404);
      if (existing.status === "cancelled") return c.json({ error: "Purchase order is already cancelled" }, 409);
      const [updated] = await db.update(purchaseOrders).set({ status: "cancelled", updatedAt: new Date() }).where(eq(purchaseOrders.id, id)).returning();
      const items = await db.select().from(purchaseOrderItems).where(eq(purchaseOrderItems.purchaseOrderId, id)).orderBy(asc(purchaseOrderItems.sortOrder));
      return c.json({ purchaseOrder: { ...updated, itemCount: items.length, items } });
    } catch (error) {
      console.error(JSON.stringify({ message: "failed to cancel purchase order", error: error instanceof Error ? error.message : String(error) }));
      return c.json({ error: "Failed to cancel purchase order" }, 500);
    }
  })
  .delete("/:id", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) return c.json({ error: "Purchase order ID is required" }, 400);
    try {
      const db = getDb(c.env);
      const [existing] = await db.select({ id: purchaseOrders.id, status: purchaseOrders.status }).from(purchaseOrders).where(eq(purchaseOrders.id, id));
      if (!existing) return c.json({ error: "Purchase order not found" }, 404);
      if (existing.status !== "draft") return c.json({ error: "Only draft purchase orders can be deleted" }, 409);
      await db.delete(purchaseOrders).where(eq(purchaseOrders.id, id));
      return c.json({ deletedId: id });
    } catch (error) {
      console.error(JSON.stringify({ message: "failed to delete purchase order", error: error instanceof Error ? error.message : String(error) }));
      return c.json({ error: "Failed to delete purchase order" }, 500);
    }
  });
