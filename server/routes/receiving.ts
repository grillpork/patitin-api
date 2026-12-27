import { asc, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db";
import {
  ingredients,
  stockMovements,
  stockReceiptItems,
  stockReceipts,
  suppliers,
  type ReceiptMeta,
  type ReceiptVatMode,
} from "../db/schema";

const VALID_VAT_MODES: readonly ReceiptVatMode[] = ["none", "included", "excluded"];

interface ParsedReceiptItem {
  ingredientId: string | null;
  itemCode: string | null;
  itemName: string;
  warranty: string | null;
  quantity: number;
  unit: string;
  conversionFactor: number;
  unitPrice: number;
  discount: number;
  lineTotal: number;
  lotNo: string | null;
  expiryDate: string | null;
  sortOrder: number;
}

interface ParsedReceiptPayload {
  documentDate: string;
  supplierName: string;
  referenceNo: string | null;
  attachmentUrl: string | null;
  discount: number;
  shippingCost: number;
  otherCost: number;
  vatMode: ReceiptVatMode;
  vatRate: number;
  note: string | null;
  meta: ReceiptMeta | null;
  confirm: boolean;
  items: ParsedReceiptItem[];
}

function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function getTodayBangkokDate(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function computeNextReceiptNumber(existingNumbers: string[]): string {
  let maxSeq = 0;
  for (const num of existingNumbers) {
    const match = /^REC(\d+)$/i.exec(num.trim());
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }
  const nextSeq = Math.max(maxSeq, existingNumbers.length) + 1;
  return `REC${String(nextSeq).padStart(2, "0")}`;
}

function isVatMode(value: unknown): value is ReceiptVatMode {
  return typeof value === "string" && (VALID_VAT_MODES as readonly string[]).includes(value);
}

function optionalText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function optionalDate(value: unknown): string | null {
  const raw = typeof value === "string" ? value.trim() : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
}

function parseReceiptMeta(raw: unknown): ReceiptMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const meta: ReceiptMeta = {
    warehouse: optionalText(obj.warehouse),
    documentType: optionalText(obj.documentType),
    contactName: optionalText(obj.contactName),
    referenceDate: optionalDate(obj.referenceDate),
    purpose: optionalText(obj.purpose),
    supplierAddress: optionalText(obj.supplierAddress),
    supplierPhone: optionalText(obj.supplierPhone),
    projectName: optionalText(obj.projectName),
    projectDetail: optionalText(obj.projectDetail),
    paymentDueDate: optionalDate(obj.paymentDueDate),
    deliveryDate: optionalDate(obj.deliveryDate),
    deliveryAddress: optionalText(obj.deliveryAddress),
    warrantyNote: optionalText(obj.warrantyNote),
  };
  const hasAnyValue = Object.values(meta).some((v) => v !== null);
  return hasAnyValue ? meta : null;
}

function parseReceiptBody(body: unknown): { data?: ParsedReceiptPayload; error?: string } {
  if (!body || typeof body !== "object") {
    return { error: "Invalid request body" };
  }
  const rec = body as Record<string, unknown>;
  const supplierName = typeof rec.supplierName === "string" ? rec.supplierName.trim() : "";
  if (!supplierName) {
    return { error: "Supplier name is required" };
  }

  const rawDate = typeof rec.documentDate === "string" ? rec.documentDate.trim() : "";
  const documentDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : getTodayBangkokDate();

  const referenceNo =
    typeof rec.referenceNo === "string" && rec.referenceNo.trim()
      ? rec.referenceNo.trim()
      : null;
  const attachmentUrl =
    typeof rec.attachmentUrl === "string" && rec.attachmentUrl.trim()
      ? rec.attachmentUrl.trim()
      : null;
  const note = typeof rec.note === "string" && rec.note.trim() ? rec.note.trim() : null;
  const meta = parseReceiptMeta(rec.meta);

  const discount = Math.max(0, Math.round(Number(rec.discount ?? 0) || 0));
  const shippingCost = Math.max(0, Math.round(Number(rec.shippingCost ?? 0) || 0));
  const otherCost = Math.max(0, Math.round(Number(rec.otherCost ?? 0) || 0));
  const vatMode: ReceiptVatMode = isVatMode(rec.vatMode) ? rec.vatMode : "included";
  const rawVatRate = Number(rec.vatRate ?? 7);
  const vatRate = Number.isFinite(rawVatRate) ? Math.min(30, Math.max(0, Math.round(rawVatRate))) : 7;
  const confirm = rec.confirm === true;

  const rawItems = rec.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { error: "At least one item is required" };
  }

  const items: ParsedReceiptItem[] = [];
  for (let i = 0; i < rawItems.length; i++) {
    const raw = rawItems[i];
    if (!raw || typeof raw !== "object") {
      return { error: "Invalid item payload" };
    }
    const item = raw as Record<string, unknown>;
    const itemName = typeof item.itemName === "string" ? item.itemName.trim() : "";
    if (!itemName) {
      return { error: "Item name is required" };
    }
    const quantity = Number(item.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return { error: "Item quantity must be greater than 0" };
    }
    const unit = typeof item.unit === "string" && item.unit.trim() ? item.unit.trim() : "pcs";
    const rawFactor = Number(item.conversionFactor ?? 1);
    const conversionFactor =
      Number.isFinite(rawFactor) && rawFactor > 0 ? roundQty(rawFactor) : 1;
    const unitPrice = Math.max(0, Math.round(Number(item.unitPrice ?? 0) || 0));
    const itemDiscount = Math.max(0, Math.round(Number(item.discount ?? 0) || 0));
    const lineTotal = Math.max(0, Math.round(quantity * unitPrice) - itemDiscount);
    const ingredientId =
      typeof item.ingredientId === "string" && item.ingredientId.trim()
        ? item.ingredientId.trim()
        : null;
    const itemCode = optionalText(item.itemCode);
    const warranty = optionalText(item.warranty);
    const lotNo =
      typeof item.lotNo === "string" && item.lotNo.trim() ? item.lotNo.trim() : null;
    const rawExpiry = typeof item.expiryDate === "string" ? item.expiryDate.trim() : "";
    const expiryDate = /^\d{4}-\d{2}-\d{2}$/.test(rawExpiry) ? rawExpiry : null;

    items.push({
      ingredientId,
      itemCode,
      itemName,
      warranty,
      quantity: roundQty(quantity),
      unit,
      conversionFactor,
      unitPrice,
      discount: itemDiscount,
      lineTotal,
      lotNo,
      expiryDate,
      sortOrder: i,
    });
  }

  return {
    data: {
      documentDate,
      supplierName,
      referenceNo,
      attachmentUrl,
      discount,
      shippingCost,
      otherCost,
      vatMode,
      vatRate,
      note,
      meta,
      confirm,
      items,
    },
  };
}

function computeTotals(payload: ParsedReceiptPayload) {
  const subtotal = payload.items.reduce((sum, item) => sum + item.lineTotal, 0);
  const afterDiscount = Math.max(0, subtotal - payload.discount);
  const taxableBase = afterDiscount + payload.shippingCost + payload.otherCost;
  let vatAmount = 0;
  let grandTotal = taxableBase;

  if (payload.vatMode === "included" && payload.vatRate > 0) {
    vatAmount = Math.round((taxableBase * payload.vatRate) / (100 + payload.vatRate));
    grandTotal = taxableBase;
  } else if (payload.vatMode === "excluded" && payload.vatRate > 0) {
    vatAmount = Math.round((taxableBase * payload.vatRate) / 100);
    grandTotal = taxableBase + vatAmount;
  }

  return { subtotal, vatAmount, grandTotal };
}

async function applyStockInForReceipt(
  db: ReturnType<typeof getDb>,
  receiptNumber: string,
  items: {
    ingredientId: string | null;
    quantity: number;
    unit: string;
    conversionFactor: number;
    lineTotal: number;
    lotNo: string | null;
  }[],
) {
  const now = new Date();
  for (const item of items) {
    if (!item.ingredientId || item.quantity <= 0) continue;
    const [ing] = await db
      .select()
      .from(ingredients)
      .where(eq(ingredients.id, item.ingredientId));
    if (!ing) continue;

    const factor = item.conversionFactor > 0 ? item.conversionFactor : 1;
    const stockQty = roundQty(item.quantity * factor);
    const nextStock = roundQty(ing.currentStock + stockQty);
    const batchUnitCost = stockQty > 0 ? Math.round(item.lineTotal / stockQty) : 0;
    let nextCostPerUnit = ing.costPerUnit;
    if (batchUnitCost > 0) {
      if (ing.currentStock > 0 && ing.costPerUnit > 0 && nextStock > 0) {
        nextCostPerUnit = Math.round(
          (ing.currentStock * ing.costPerUnit + item.lineTotal) / nextStock,
        );
      } else {
        nextCostPerUnit = batchUnitCost;
      }
    }

    await db
      .update(ingredients)
      .set({
        currentStock: nextStock,
        costPerUnit: nextCostPerUnit,
        updatedAt: now,
      })
      .where(eq(ingredients.id, ing.id));

    const packSuffix = factor !== 1 ? ` (${item.quantity} ${item.unit} × ${factor})` : "";
    const lotSuffix = item.lotNo ? ` · Lot ${item.lotNo}` : "";
    await db.insert(stockMovements).values({
      id: crypto.randomUUID(),
      ingredientId: ing.id,
      type: "in",
      quantity: stockQty,
      balanceAfter: nextStock,
      note: `รับเข้า ${receiptNumber}${packSuffix}${lotSuffix}`,
      createdAt: now,
    });
  }
}

async function reverseStockInForReceipt(
  db: ReturnType<typeof getDb>,
  receiptNumber: string,
  items: { ingredientId: string | null; quantity: number; conversionFactor: number }[],
) {
  const now = new Date();
  for (const item of items) {
    if (!item.ingredientId || item.quantity <= 0) continue;
    const [ing] = await db
      .select()
      .from(ingredients)
      .where(eq(ingredients.id, item.ingredientId));
    if (!ing) continue;

    const factor = item.conversionFactor > 0 ? item.conversionFactor : 1;
    const stockQty = roundQty(item.quantity * factor);
    const nextStock = roundQty(Math.max(0, ing.currentStock - stockQty));
    await db
      .update(ingredients)
      .set({
        currentStock: nextStock,
        updatedAt: now,
      })
      .where(eq(ingredients.id, ing.id));

    await db.insert(stockMovements).values({
      id: crypto.randomUUID(),
      ingredientId: ing.id,
      type: "out",
      quantity: stockQty,
      balanceAfter: nextStock,
      note: `ยกเลิกใบรับเข้า ${receiptNumber}`,
      createdAt: now,
    });
  }
}

async function ensureSupplierExists(
  db: ReturnType<typeof getDb>,
  rawName: string,
) {
  const name = rawName.trim();
  if (!name) return;
  const existing = await db.select({ name: suppliers.name }).from(suppliers);
  const normalized = name.toLowerCase();
  if (existing.some((row) => row.name.trim().toLowerCase() === normalized)) {
    return;
  }
  const now = new Date();
  await db
    .insert(suppliers)
    .values({
      id: crypto.randomUUID(),
      name,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();
}

export const receivingRoute = new Hono<{ Bindings: Env }>()
  .get("/suppliers", async (c) => {
    try {
      const db = getDb(c.env);
      const [savedSuppliers, receiptSuppliers] = await Promise.all([
        db.select().from(suppliers).orderBy(asc(suppliers.name)),
        db.select({ supplierName: stockReceipts.supplierName }).from(stockReceipts),
      ]);

      const seen = new Set<string>();
      const list: { id: string; name: string }[] = [];

      for (const row of savedSuppliers) {
        const trimmed = row.name.trim();
        if (!trimmed) continue;
        const key = trimmed.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        list.push({ id: row.id, name: trimmed });
      }

      for (const row of receiptSuppliers) {
        const trimmed = row.supplierName.trim();
        if (!trimmed) continue;
        const key = trimmed.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        list.push({ id: `receipt:${key}`, name: trimmed });
      }

      list.sort((a, b) => a.name.localeCompare(b.name, "th"));

      return c.json({ suppliers: list });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to list suppliers",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to load suppliers" }, 500);
    }
  })
  .post("/suppliers", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }

    const rawName =
      body && typeof body === "object" && "name" in body && typeof body.name === "string"
        ? body.name.trim()
        : "";
    if (!rawName) {
      return c.json({ error: "Supplier name is required" }, 400);
    }

    try {
      const db = getDb(c.env);
      const existing = await db.select().from(suppliers);
      const duplicate = existing.find(
        (row) => row.name.trim().toLowerCase() === rawName.toLowerCase(),
      );
      if (duplicate) {
        return c.json({ error: "Supplier already exists", supplier: duplicate }, 409);
      }

      const now = new Date();
      const [created] = await db
        .insert(suppliers)
        .values({
          id: crypto.randomUUID(),
          name: rawName,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      return c.json({ supplier: { id: created.id, name: created.name } }, 201);
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to create supplier",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to create supplier" }, 500);
    }
  })
  .get("/", async (c) => {
    try {
      const db = getDb(c.env);
      const [receipts, allItems] = await Promise.all([
        db.select().from(stockReceipts).orderBy(desc(stockReceipts.createdAt)),
        db.select().from(stockReceiptItems).orderBy(asc(stockReceiptItems.sortOrder)),
      ]);

      const itemsByReceipt = new Map<string, (typeof allItems)[number][]>();
      for (const item of allItems) {
        const list = itemsByReceipt.get(item.receiptId) ?? [];
        list.push(item);
        itemsByReceipt.set(item.receiptId, list);
      }

      const result = receipts.map((receipt) => {
        const items = itemsByReceipt.get(receipt.id) ?? [];
        return {
          ...receipt,
          itemCount: items.length,
          items,
        };
      });

      return c.json({ receipts: result });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to list stock receipts",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to load stock receipts" }, 500);
    }
  })
  .get("/:id", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Receipt ID is required" }, 400);
    }

    try {
      const db = getDb(c.env);
      const [receipt] = await db
        .select()
        .from(stockReceipts)
        .where(eq(stockReceipts.id, id));
      if (!receipt) {
        return c.json({ error: "Receipt not found" }, 404);
      }

      const items = await db
        .select()
        .from(stockReceiptItems)
        .where(eq(stockReceiptItems.receiptId, id))
        .orderBy(asc(stockReceiptItems.sortOrder));

      return c.json({ receipt: { ...receipt, itemCount: items.length, items } });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to load stock receipt",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to load stock receipt" }, 500);
    }
  })
  .post("/", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }

    const parsed = parseReceiptBody(body);
    if (parsed.error || !parsed.data) {
      return c.json({ error: parsed.error ?? "Invalid request" }, 400);
    }

    const payload = parsed.data;
    const { subtotal, vatAmount, grandTotal } = computeTotals(payload);

    try {
      const db = getDb(c.env);
      const id = crypto.randomUUID();
      const existingRows = await db
        .select({ receiptNumber: stockReceipts.receiptNumber })
        .from(stockReceipts);
      const receiptNumber = computeNextReceiptNumber(
        existingRows.map((row) => row.receiptNumber),
      );
      const now = new Date();
      const status = payload.confirm ? "confirmed" : "draft";

      const [created] = await db
        .insert(stockReceipts)
        .values({
          id,
          receiptNumber,
          status,
          documentDate: payload.documentDate,
          supplierName: payload.supplierName,
          referenceNo: payload.referenceNo,
          attachmentUrl: payload.attachmentUrl,
          subtotal,
          discount: payload.discount,
          shippingCost: payload.shippingCost,
          otherCost: payload.otherCost,
          vatMode: payload.vatMode,
          vatRate: payload.vatRate,
          vatAmount,
          grandTotal,
          note: payload.note,
          meta: payload.meta,
          confirmedAt: payload.confirm ? now : null,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      const itemRows = payload.items.map((item) => ({
        id: crypto.randomUUID(),
        receiptId: id,
        ingredientId: item.ingredientId,
        itemCode: item.itemCode,
        itemName: item.itemName,
        warranty: item.warranty,
        quantity: item.quantity,
        unit: item.unit,
        conversionFactor: item.conversionFactor,
        unitPrice: item.unitPrice,
        discount: item.discount,
        lineTotal: item.lineTotal,
        lotNo: item.lotNo,
        expiryDate: item.expiryDate,
        sortOrder: item.sortOrder,
      }));

      await db.insert(stockReceiptItems).values(itemRows);
      await ensureSupplierExists(db, payload.supplierName);

      if (payload.confirm) {
        await applyStockInForReceipt(db, receiptNumber, itemRows);
      }

      return c.json(
        {
          receipt: {
            ...created,
            itemCount: itemRows.length,
            items: itemRows,
          },
        },
        201,
      );
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to create stock receipt",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to create stock receipt" }, 500);
    }
  })
  .put("/:id", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Receipt ID is required" }, 400);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }

    const parsed = parseReceiptBody(body);
    if (parsed.error || !parsed.data) {
      return c.json({ error: parsed.error ?? "Invalid request" }, 400);
    }

    const payload = parsed.data;
    const { subtotal, vatAmount, grandTotal } = computeTotals(payload);

    try {
      const db = getDb(c.env);
      const [existing] = await db
        .select()
        .from(stockReceipts)
        .where(eq(stockReceipts.id, id));
      if (!existing) {
        return c.json({ error: "Receipt not found" }, 404);
      }
      if (existing.status !== "draft") {
        return c.json({ error: "Only draft receipts can be edited" }, 409);
      }

      const now = new Date();
      const nextStatus = payload.confirm ? "confirmed" : "draft";

      const [updated] = await db
        .update(stockReceipts)
        .set({
          status: nextStatus,
          documentDate: payload.documentDate,
          supplierName: payload.supplierName,
          referenceNo: payload.referenceNo,
          attachmentUrl: payload.attachmentUrl,
          subtotal,
          discount: payload.discount,
          shippingCost: payload.shippingCost,
          otherCost: payload.otherCost,
          vatMode: payload.vatMode,
          vatRate: payload.vatRate,
          vatAmount,
          grandTotal,
          note: payload.note,
          meta: payload.meta,
          confirmedAt: payload.confirm ? now : null,
          updatedAt: now,
        })
        .where(eq(stockReceipts.id, id))
        .returning();

      await db.delete(stockReceiptItems).where(eq(stockReceiptItems.receiptId, id));

      const itemRows = payload.items.map((item) => ({
        id: crypto.randomUUID(),
        receiptId: id,
        ingredientId: item.ingredientId,
        itemCode: item.itemCode,
        itemName: item.itemName,
        warranty: item.warranty,
        quantity: item.quantity,
        unit: item.unit,
        conversionFactor: item.conversionFactor,
        unitPrice: item.unitPrice,
        discount: item.discount,
        lineTotal: item.lineTotal,
        lotNo: item.lotNo,
        expiryDate: item.expiryDate,
        sortOrder: item.sortOrder,
      }));

      await db.insert(stockReceiptItems).values(itemRows);
      await ensureSupplierExists(db, payload.supplierName);

      if (payload.confirm) {
        await applyStockInForReceipt(db, existing.receiptNumber, itemRows);
      }

      return c.json({
        receipt: {
          ...updated,
          itemCount: itemRows.length,
          items: itemRows,
        },
      });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to update stock receipt",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to update stock receipt" }, 500);
    }
  })
  .post("/:id/confirm", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Receipt ID is required" }, 400);
    }

    try {
      const db = getDb(c.env);
      const [existing] = await db
        .select()
        .from(stockReceipts)
        .where(eq(stockReceipts.id, id));
      if (!existing) {
        return c.json({ error: "Receipt not found" }, 404);
      }
      if (existing.status !== "draft") {
        return c.json({ error: "Only draft receipts can be confirmed" }, 409);
      }

      const items = await db
        .select()
        .from(stockReceiptItems)
        .where(eq(stockReceiptItems.receiptId, id))
        .orderBy(asc(stockReceiptItems.sortOrder));

      if (items.length === 0) {
        return c.json({ error: "Cannot confirm an empty receipt" }, 400);
      }

      const now = new Date();
      const [updated] = await db
        .update(stockReceipts)
        .set({
          status: "confirmed",
          confirmedAt: now,
          updatedAt: now,
        })
        .where(eq(stockReceipts.id, id))
        .returning();

      await applyStockInForReceipt(db, existing.receiptNumber, items);

      return c.json({
        receipt: {
          ...updated,
          itemCount: items.length,
          items,
        },
      });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to confirm stock receipt",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to confirm stock receipt" }, 500);
    }
  })
  .post("/:id/cancel", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Receipt ID is required" }, 400);
    }

    try {
      const db = getDb(c.env);
      const [existing] = await db
        .select()
        .from(stockReceipts)
        .where(eq(stockReceipts.id, id));
      if (!existing) {
        return c.json({ error: "Receipt not found" }, 404);
      }
      if (existing.status === "cancelled") {
        return c.json({ error: "Receipt is already cancelled" }, 409);
      }

      const items = await db
        .select()
        .from(stockReceiptItems)
        .where(eq(stockReceiptItems.receiptId, id))
        .orderBy(asc(stockReceiptItems.sortOrder));

      const now = new Date();
      const [updated] = await db
        .update(stockReceipts)
        .set({
          status: "cancelled",
          updatedAt: now,
        })
        .where(eq(stockReceipts.id, id))
        .returning();

      if (existing.status === "confirmed") {
        await reverseStockInForReceipt(db, existing.receiptNumber, items);
      }

      return c.json({
        receipt: {
          ...updated,
          itemCount: items.length,
          items,
        },
      });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to cancel stock receipt",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to cancel stock receipt" }, 500);
    }
  })
  .delete("/:id", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Receipt ID is required" }, 400);
    }

    try {
      const db = getDb(c.env);
      const [existing] = await db
        .select()
        .from(stockReceipts)
        .where(eq(stockReceipts.id, id));
      if (!existing) {
        return c.json({ error: "Receipt not found" }, 404);
      }
      if (existing.status === "confirmed") {
        return c.json({ error: "Confirmed receipts must be cancelled instead of deleted" }, 409);
      }

      await db.delete(stockReceipts).where(eq(stockReceipts.id, id));
      return c.json({ ok: true, id });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to delete stock receipt",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to delete stock receipt" }, 500);
    }
  });
