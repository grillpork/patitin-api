import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { getDb, type Database } from "../db";
import {
  ingredients,
  purchaseOrderItems,
  purchaseOrders,
  stockMovements,
  stockReceiptItems,
  stockReceipts,
  stockRequisitionItems,
  stockRequisitions,
  type IngredientCategory,
  type PurchaseOrderStatus,
  type StockReceiptStatus,
  type StockRequisitionStatus,
  type StockUnitJson,
  type WarehouseStockJson,
} from "../db/schema";

function generateDateCode(prefix: string, existingCodes: string[]): string {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const base = `${prefix}${yy}${mm}${dd}`;
  let maxSeq = 0;
  for (const code of existingCodes) {
    if (!code.startsWith(base)) continue;
    const parsed = Number.parseInt(code.slice(base.length), 10);
    if (Number.isFinite(parsed) && parsed > maxSeq) maxSeq = parsed;
  }
  return `${base}${String(maxSeq + 1).padStart(3, "0")}`;
}

function mapCategoryToUi(
  cat: IngredientCategory,
): "beverage" | "healthy-food" | "packaging" | "equipment" {
  if (cat === "packaging") return "packaging";
  if (cat === "equipment") return "equipment";
  if (cat === "healthy-food") return "healthy-food";
  return "beverage";
}

function serializeStockItem(row: typeof ingredients.$inferSelect) {
  const units: StockUnitJson[] =
    Array.isArray(row.units) && row.units.length > 0
      ? row.units
      : [{ name: row.unit, multiplier: 1 }];
  const warehouses: WarehouseStockJson[] =
    Array.isArray(row.warehouses) && row.warehouses.length > 0
      ? row.warehouses
      : [
          {
            warehouse: row.location || "คลังหลัก",
            quantity: row.currentStock,
            updatedAt: row.updatedAt.toISOString(),
          },
        ];

  return {
    id: row.id,
    sku: row.sku ?? row.id.slice(0, 10).toUpperCase(),
    name: row.name,
    category: mapCategoryToUi(row.category),
    subcategory: row.subcategory ?? undefined,
    quantity: row.currentStock,
    minStock: row.minStock,
    avgCost: row.costPerUnit,
    baseUnit: row.unit,
    units,
    location: row.location || "คลังหลัก",
    imageUrl: row.imageUrl ?? undefined,
    warehouses,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapReceiptStatusToUi(
  status: StockReceiptStatus,
  metaStatus?: string | null,
): "approved" | "pending" | "rejected" | "draft" | "cancelled" {
  if (
    metaStatus === "approved" ||
    metaStatus === "pending" ||
    metaStatus === "rejected" ||
    metaStatus === "draft" ||
    metaStatus === "cancelled"
  ) {
    return metaStatus;
  }
  if (status === "confirmed") return "approved";
  if (status === "cancelled") return "cancelled";
  return "draft";
}

function mapUiStatusToReceiptDb(
  status: "approved" | "pending" | "rejected" | "draft" | "cancelled",
): StockReceiptStatus {
  if (status === "approved") return "confirmed";
  if (status === "cancelled" || status === "rejected") return "cancelled";
  return "draft";
}

function applyWarehouseDelta(
  current: WarehouseStockJson[],
  warehouse: string,
  delta: number,
  nowIso: string,
): WarehouseStockJson[] {
  const idx = current.findIndex((entry) => entry.warehouse === warehouse);
  if (idx === -1) {
    return [
      ...current,
      { warehouse, quantity: Math.max(0, delta), updatedAt: nowIso },
    ];
  }
  return current.map((entry, i) =>
    i === idx
      ? {
          ...entry,
          quantity: Math.max(0, entry.quantity + delta),
          updatedAt: nowIso,
        }
      : entry,
  );
}

async function adjustItemStock(
  db: Database,
  params: {
    itemId: string;
    type: "in" | "out";
    baseQuantity: number;
    inputQuantity: number;
    inputUnit: string;
    warehouse: string;
    actionLabel: string;
    documentNo: string;
    supplierOrRef: string;
    actor: string;
    note: string;
    unitCost?: number;
  },
) {
  const rows = await db
    .select()
    .from(ingredients)
    .where(eq(ingredients.id, params.itemId));
  const item = rows[0];
  if (!item) return null;

  const delta =
    params.type === "in" ? params.baseQuantity : -params.baseQuantity;
  const nextQuantity = Math.max(0, item.currentStock + delta);
  const now = new Date();
  const nowIso = now.toISOString();
  const baseWarehouses: WarehouseStockJson[] =
    Array.isArray(item.warehouses) && item.warehouses.length > 0
      ? item.warehouses
      : [
          {
            warehouse: item.location || "คลังหลัก",
            quantity: item.currentStock,
            updatedAt: nowIso,
          },
        ];
  const nextWarehouses = applyWarehouseDelta(
    baseWarehouses,
    params.warehouse,
    delta,
    nowIso,
  );

  const nextCost =
    params.type === "in" && params.unitCost !== undefined && params.unitCost > 0
      ? params.unitCost
      : item.costPerUnit;

  const [updated] = await db
    .update(ingredients)
    .set({
      currentStock: nextQuantity,
      costPerUnit: nextCost,
      warehouses: nextWarehouses,
      updatedAt: now,
    })
    .where(eq(ingredients.id, item.id))
    .returning();

  const [movement] = await db
    .insert(stockMovements)
    .values({
      id: crypto.randomUUID(),
      ingredientId: item.id,
      type: params.type,
      actionLabel: params.actionLabel,
      documentNo: params.documentNo,
      warehouse: params.warehouse,
      supplierOrRef: params.supplierOrRef,
      actor: params.actor,
      inputQuantity: params.inputQuantity,
      inputUnit: params.inputUnit,
      quantity: params.baseQuantity,
      baseUnit: item.unit,
      balanceAfter: nextQuantity,
      note: params.note,
      createdAt: now,
    })
    .returning();

  return { item: updated, movement };
}

export const stockWorkspaceRoute = new Hono<{ Bindings: Env }>()
  .get("/items", async (c) => {
    const db = getDb(c.env);
    const rows = await db
      .select()
      .from(ingredients)
      .orderBy(desc(ingredients.updatedAt));
    return c.json({ items: rows.map(serializeStockItem) });
  })
  .post("/items", async (c) => {
    const body = (await c.req.json()) as {
      name?: string;
      sku?: string;
      category?: IngredientCategory;
      subcategory?: string;
      baseUnit?: string;
      units?: StockUnitJson[];
      quantity?: number;
      minStock?: number;
      avgCost?: number;
      location?: string;
      imageUrl?: string;
    };
    const name = (body.name ?? "").trim();
    if (!name) return c.json({ error: "กรุณาระบุชื่อรายการสินค้า" }, 400);

    const db = getDb(c.env);
    const existing = await db.select().from(ingredients);
    const sku =
      (body.sku ?? "").trim() ||
      generateDateCode(
        "SK",
        existing.map((i) => i.sku ?? ""),
      );
    const baseUnit = (body.baseUnit ?? "ชิ้น").trim() || "ชิ้น";
    const quantity = Number(body.quantity ?? 0);
    const location = (body.location ?? "คลังหลัก").trim() || "คลังหลัก";
    const now = new Date();

    const [created] = await db
      .insert(ingredients)
      .values({
        id: crypto.randomUUID(),
        sku,
        name,
        category: body.category ?? "beverage",
        subcategory: body.subcategory?.trim() || null,
        imageUrl: body.imageUrl?.trim() || null,
        unit: baseUnit,
        currentStock: quantity,
        minStock: Number(body.minStock ?? 0),
        costPerUnit: Number(body.avgCost ?? 0),
        location,
        units:
          body.units && body.units.length > 0
            ? body.units
            : [{ name: baseUnit, multiplier: 1 }],
        warehouses: [
          { warehouse: location, quantity, updatedAt: now.toISOString() },
        ],
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    return c.json({ item: serializeStockItem(created) }, 201);
  })
  .patch("/items/:id", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json()) as {
      name?: string;
      sku?: string;
      category?: IngredientCategory;
      subcategory?: string;
      baseUnit?: string;
      units?: StockUnitJson[];
      minStock?: number;
      avgCost?: number;
      location?: string;
      imageUrl?: string;
    };
    const db = getDb(c.env);
    const rows = await db
      .select()
      .from(ingredients)
      .where(eq(ingredients.id, id));
    const current = rows[0];
    if (!current) return c.json({ error: "ไม่พบรายการสินค้า" }, 404);

    const [updated] = await db
      .update(ingredients)
      .set({
        name: (body.name ?? current.name).trim(),
        sku: (body.sku ?? current.sku ?? "").trim() || current.sku,
        category: body.category ?? current.category,
        subcategory:
          body.subcategory !== undefined
            ? body.subcategory.trim() || null
            : current.subcategory,
        unit: (body.baseUnit ?? current.unit).trim() || current.unit,
        units: body.units ?? current.units,
        minStock: body.minStock ?? current.minStock,
        costPerUnit: body.avgCost ?? current.costPerUnit,
        location: (body.location ?? current.location).trim() || current.location,
        imageUrl:
          body.imageUrl !== undefined
            ? body.imageUrl.trim() || null
            : current.imageUrl,
        updatedAt: new Date(),
      })
      .where(eq(ingredients.id, id))
      .returning();

    return c.json({ item: serializeStockItem(updated) });
  })
  .delete("/items/:id", async (c) => {
    const id = c.req.param("id");
    const db = getDb(c.env);
    await db.delete(ingredients).where(eq(ingredients.id, id));
    return c.json({ ok: true });
  })
  .get("/movements", async (c) => {
    const db = getDb(c.env);
    const [moves, items] = await Promise.all([
      db.select().from(stockMovements).orderBy(desc(stockMovements.createdAt)),
      db.select().from(ingredients),
    ]);
    const itemMap = new Map(items.map((item) => [item.id, item]));
    return c.json({
      movements: moves.map((row) => {
        const item = itemMap.get(row.ingredientId);
        return {
          id: row.id,
          itemId: row.ingredientId,
          itemName: item?.name ?? row.ingredientId,
          type: row.type === "in" ? "in" : "out",
          actionLabel: row.actionLabel,
          documentNo: row.documentNo,
          warehouse: row.warehouse,
          supplierOrRef: row.supplierOrRef,
          actor: row.actor,
          inputQuantity: row.inputQuantity || row.quantity,
          inputUnit: row.inputUnit || row.baseUnit,
          baseQuantity: row.quantity,
          baseUnit: row.baseUnit || item?.unit || "ชิ้น",
          balanceAfter: row.balanceAfter,
          note: row.note ?? "",
          createdAt: row.createdAt.toISOString(),
        };
      }),
    });
  })
  .post("/movements", async (c) => {
    const body = (await c.req.json()) as {
      itemId: string;
      type: "in" | "out";
      quantity: number;
      unitName: string;
      warehouse?: string;
      note?: string;
    };
    const db = getDb(c.env);
    const rows = await db
      .select()
      .from(ingredients)
      .where(eq(ingredients.id, body.itemId));
    const item = rows[0];
    if (!item) return c.json({ error: "ไม่พบรายการสินค้า" }, 404);

    const unitOption = (item.units ?? []).find(
      (u) => u.name === body.unitName,
    );
    const multiplier = unitOption?.multiplier ?? 1;
    const baseQty = body.quantity * multiplier;
    if (body.type === "out" && baseQty > item.currentStock) {
      return c.json({ error: "จำนวนเบิกมากกว่ายอดคงเหลือในคลัง" }, 400);
    }

    const result = await adjustItemStock(db, {
      itemId: item.id,
      type: body.type,
      baseQuantity: baseQty,
      inputQuantity: body.quantity,
      inputUnit: body.unitName || item.unit,
      warehouse: body.warehouse || item.location || "คลังหลัก",
      actionLabel: body.type === "in" ? "รับเข้าคลัง" : "เบิกใช้งาน",
      documentNo: generateDateCode(body.type === "in" ? "ADJ" : "OUT", []),
      supplierOrRef: "-",
      actor: "ผู้ดูแลร้าน",
      note: body.note ?? "",
    });

    if (!result) return c.json({ error: "ไม่สามารถบันทึกได้" }, 500);
    return c.json({
      item: serializeStockItem(result.item),
      movement: {
        id: result.movement.id,
        itemId: result.movement.ingredientId,
        itemName: result.item.name,
        type: result.movement.type === "in" ? "in" : "out",
        actionLabel: result.movement.actionLabel,
        documentNo: result.movement.documentNo,
        warehouse: result.movement.warehouse,
        supplierOrRef: result.movement.supplierOrRef,
        actor: result.movement.actor,
        inputQuantity: result.movement.inputQuantity,
        inputUnit: result.movement.inputUnit,
        baseQuantity: result.movement.quantity,
        baseUnit: result.movement.baseUnit,
        balanceAfter: result.movement.balanceAfter,
        note: result.movement.note ?? "",
        createdAt: result.movement.createdAt.toISOString(),
      },
    });
  })
  .get("/receipts", async (c) => {
    const db = getDb(c.env);
    const [receipts, lines] = await Promise.all([
      db.select().from(stockReceipts).orderBy(desc(stockReceipts.createdAt)),
      db.select().from(stockReceiptItems),
    ]);
    const linesByReceipt = new Map<string, typeof lines>();
    for (const line of lines) {
      const list = linesByReceipt.get(line.receiptId) ?? [];
      list.push(line);
      linesByReceipt.set(line.receiptId, list);
    }

    return c.json({
      receipts: receipts.map((r) => {
        const meta = (r.meta ?? {}) as Record<string, string | null | undefined>;
        const uiStatus = mapReceiptStatusToUi(r.status, meta.uiStatus);
        const mappedItems = (linesByReceipt.get(r.id) ?? []).map((line) => ({
          id: line.id,
          itemId: line.ingredientId ?? "",
          sku: line.itemCode ?? "",
          itemName: line.itemName,
          quantity: line.quantity,
          unitName: line.unit,
          multiplier: line.conversionFactor,
          baseUnit: line.unit,
          unitPrice: line.unitPrice,
          discount: line.discount,
          lotNo: line.lotNo ?? "",
          expiryDate: line.expiryDate ?? "",
        }));
        const computedSubtotal =
          r.subtotal ||
          mappedItems.reduce(
            (sum, line) => sum + line.quantity * line.unitPrice - line.discount,
            0,
          );
        const computedGrandTotal = r.grandTotal || computedSubtotal;
        return {
          id: r.id,
          docNo: r.receiptNumber,
          status: uiStatus,
          warehouse: meta.warehouse ?? "คลังหลัก",
          supplier: r.supplierName,
          contactName: meta.contactName ?? "",
          referenceNo: r.referenceNo ?? "",
          docDate: r.documentDate,
          purpose: meta.documentType ?? "รับสินค้าเข้าคลัง",
          items: mappedItems,
          billDiscount: r.discount,
          shippingFee: r.shippingCost,
          vatEnabled: r.vatMode !== "none",
          vatRate: r.vatRate,
          subtotal: computedSubtotal,
          grandTotal: computedGrandTotal,
          note: r.note ?? "",
          rejectReason: meta.rejectionReason ?? undefined,
          createdBy: meta.createdBy ?? "ผู้ดูแลร้าน",
          createdAt: r.createdAt.toISOString(),
        };
      }),
    });
  })
  .post("/receipts", async (c) => {
    const body = (await c.req.json()) as {
      status: "approved" | "pending" | "draft";
      warehouse: string;
      supplier: string;
      contactName?: string;
      referenceNo?: string;
      poReference?: string;
      docDate?: string;
      documentDate?: string;
      purpose?: string;
      note?: string;
      vatEnabled?: boolean;
      vatMode?: "none" | "included" | "excluded";
      vatRate?: number;
      billDiscount?: number;
      shippingFee?: number;
      shippingCost?: number;
      otherCost?: number;
      items?: {
        itemId: string;
        sku: string;
        itemName: string;
        quantity: number;
        unitName: string;
        multiplier: number;
        baseUnit: string;
        unitPrice: number;
        discount: number;
        lotNo: string;
        expiryDate: string;
      }[];
      lines?: {
        itemId: string;
        sku: string;
        itemName: string;
        quantity: number;
        unitName: string;
        multiplier: number;
        baseUnit: string;
        unitPrice: number;
        discount: number;
        lotNo: string;
        expiryDate: string;
      }[];
    };

    const incomingItems = body.items ?? body.lines ?? [];
    const docDate =
      body.docDate ||
      body.documentDate ||
      new Date().toISOString().slice(0, 10);
    const referenceNo = body.referenceNo ?? body.poReference ?? "";
    const shippingFee = body.shippingFee ?? body.shippingCost ?? 0;
    const vatEnabled = body.vatEnabled ?? body.vatMode !== "none";
    const vatRate = body.vatRate ?? 7;

    const db = getDb(c.env);
    const existing = await db.select().from(stockReceipts);
    const docNo = generateDateCode(
      "REC",
      existing.map((r) => r.receiptNumber),
    );
    const subtotal = incomingItems.reduce(
      (sum, line) => sum + line.quantity * line.unitPrice - line.discount,
      0,
    );
    const afterDiscount = Math.max(0, subtotal - (body.billDiscount ?? 0));
    const vatAmount = vatEnabled ? afterDiscount * (vatRate / 100) : 0;
    const grandTotal =
      afterDiscount + vatAmount + shippingFee + (body.otherCost ?? 0);
    const now = new Date();
    const receiptId = crypto.randomUUID();

    await db.insert(stockReceipts).values({
      id: receiptId,
      receiptNumber: docNo,
      status: mapUiStatusToReceiptDb(body.status),
      documentDate: docDate,
      supplierName: body.supplier,
      referenceNo: referenceNo || null,
      subtotal: Math.round(subtotal),
      discount: Math.round(body.billDiscount ?? 0),
      shippingCost: Math.round(shippingFee),
      otherCost: Math.round(body.otherCost ?? 0),
      vatMode: vatEnabled ? "excluded" : "none",
      vatRate,
      grandTotal: Math.round(grandTotal),
      note: body.note ?? "",
      meta: {
        warehouse: body.warehouse,
        contactName: body.contactName ?? null,
        documentType: body.purpose ?? body.status,
        uiStatus: body.status,
      },
      confirmedAt: body.status === "approved" ? now : null,
      createdAt: now,
      updatedAt: now,
    });

    const createdItems = [];
    for (const [idx, line] of incomingItems.entries()) {
      const lineId = crypto.randomUUID();
      await db.insert(stockReceiptItems).values({
        id: lineId,
        receiptId,
        ingredientId: line.itemId || null,
        itemCode: line.sku,
        itemName: line.itemName,
        quantity: line.quantity,
        unit: line.unitName,
        conversionFactor: line.multiplier,
        unitPrice: Math.round(line.unitPrice),
        discount: Math.round(line.discount),
        lineTotal: Math.round(line.quantity * line.unitPrice - line.discount),
        lotNo: line.lotNo || null,
        expiryDate: line.expiryDate || null,
        sortOrder: idx,
      });
      createdItems.push({ id: lineId, ...line });

      if (body.status === "approved" && line.itemId) {
        await adjustItemStock(db, {
          itemId: line.itemId,
          type: "in",
          baseQuantity: line.quantity * line.multiplier,
          inputQuantity: line.quantity,
          inputUnit: line.unitName,
          warehouse: body.warehouse,
          actionLabel: "ใบรับสินค้า",
          documentNo: docNo,
          supplierOrRef: body.supplier,
          actor: "ผู้ดูแลร้าน",
          note: body.note ?? "",
          unitCost:
            line.multiplier > 0 ? line.unitPrice / line.multiplier : line.unitPrice,
        });
      }
    }

    return c.json(
      {
        receipt: {
          id: receiptId,
          docNo,
          status: body.status,
          warehouse: body.warehouse,
          supplier: body.supplier,
          contactName: body.contactName ?? "",
          referenceNo,
          docDate,
          purpose: body.purpose ?? "รับสินค้าเข้าคลัง",
          items: createdItems,
          billDiscount: body.billDiscount ?? 0,
          shippingFee,
          vatEnabled,
          vatRate,
          subtotal: Math.round(subtotal),
          grandTotal: Math.round(grandTotal),
          note: body.note ?? "",
          createdBy: "ผู้ดูแลร้าน",
          createdAt: now.toISOString(),
        },
      },
      201,
    );
  })
  .patch("/receipts/:id/status", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json()) as {
      status: "approved" | "pending" | "rejected" | "draft" | "cancelled";
      reason?: string;
    };
    const db = getDb(c.env);
    const rows = await db
      .select()
      .from(stockReceipts)
      .where(eq(stockReceipts.id, id));
    const current = rows[0];
    if (!current) return c.json({ error: "ไม่พบใบรับสินค้า" }, 404);

    const prevMeta = (current.meta ?? {}) as Record<
      string,
      string | null | undefined
    >;
    const prevUiStatus = mapReceiptStatusToUi(
      current.status,
      prevMeta.uiStatus ?? prevMeta.documentType,
    );
    const now = new Date();
    const nextMeta = {
      ...prevMeta,
      uiStatus: body.status,
      rejectionReason:
        body.status === "rejected"
          ? body.reason || "ไม่ผ่านการตรวจสอบ"
          : prevMeta.rejectionReason ?? null,
      rejectedBy:
        body.status === "rejected" ? "ผู้ดูแลร้าน" : prevMeta.rejectedBy ?? null,
      rejectedAt:
        body.status === "rejected"
          ? now.toISOString()
          : prevMeta.rejectedAt ?? null,
    };

    await db
      .update(stockReceipts)
      .set({
        status: mapUiStatusToReceiptDb(body.status),
        meta: nextMeta,
        confirmedAt: body.status === "approved" ? now : current.confirmedAt,
        updatedAt: now,
      })
      .where(eq(stockReceipts.id, id));

    if (prevUiStatus !== "approved" && body.status === "approved") {
      const lines = await db
        .select()
        .from(stockReceiptItems)
        .where(eq(stockReceiptItems.receiptId, id));
      for (const line of lines) {
        if (!line.ingredientId) continue;
        await adjustItemStock(db, {
          itemId: line.ingredientId,
          type: "in",
          baseQuantity: line.quantity * line.conversionFactor,
          inputQuantity: line.quantity,
          inputUnit: line.unit,
          warehouse: prevMeta.warehouse ?? "คลังหลัก",
          actionLabel: "ใบรับสินค้า",
          documentNo: current.receiptNumber,
          supplierOrRef: current.supplierName,
          actor: "ผู้ดูแลร้าน",
          note: current.note ?? "",
          unitCost:
            line.conversionFactor > 0
              ? line.unitPrice / line.conversionFactor
              : line.unitPrice,
        });
      }
    }

    return c.json({ ok: true });
  })
  .get("/requisitions", async (c) => {
    const db = getDb(c.env);
    const [reqs, lines] = await Promise.all([
      db
        .select()
        .from(stockRequisitions)
        .orderBy(desc(stockRequisitions.createdAt)),
      db.select().from(stockRequisitionItems),
    ]);
    const linesByReq = new Map<string, typeof lines>();
    for (const line of lines) {
      const list = linesByReq.get(line.requisitionId) ?? [];
      list.push(line);
      linesByReq.set(line.requisitionId, list);
    }

    return c.json({
      requisitions: reqs.map((req) => ({
        id: req.id,
        docNo: req.docNo,
        status: req.status,
        warehouse: req.warehouse,
        destination: req.destination,
        requestedBy: req.requester,
        docDate: req.requisitionDate,
        purpose: req.note || "เบิกใช้งานหน้าร้าน",
        note: req.note,
        rejectReason: req.rejectionReason ?? undefined,
        createdBy: req.requester || "ผู้ดูแลร้าน",
        createdAt: req.createdAt.toISOString(),
        items: (linesByReq.get(req.id) ?? []).map((line) => ({
          id: line.id,
          itemId: line.ingredientId ?? "",
          sku: line.sku,
          itemName: line.itemName,
          quantity: line.quantity,
          unitName: line.unitName,
          multiplier: line.multiplier,
          baseUnit: line.baseUnit,
          note: line.note,
        })),
      })),
    });
  })
  .post("/requisitions", async (c) => {
    const body = (await c.req.json()) as {
      status: StockRequisitionStatus;
      warehouse: string;
      destination: string;
      requestedBy?: string;
      requester?: string;
      docDate?: string;
      requisitionDate?: string;
      purpose?: string;
      note?: string;
      items?: {
        itemId: string;
        sku: string;
        itemName: string;
        quantity: number;
        unitName: string;
        multiplier: number;
        baseUnit: string;
        unitCost?: number;
        note?: string;
      }[];
      lines?: {
        itemId: string;
        sku: string;
        itemName: string;
        quantity: number;
        unitName: string;
        multiplier: number;
        baseUnit: string;
        unitCost?: number;
        note?: string;
      }[];
    };
    const incomingItems = body.items ?? body.lines ?? [];
    const requestedBy = body.requestedBy ?? body.requester ?? "ผู้ดูแลร้าน";
    const docDate =
      body.docDate ||
      body.requisitionDate ||
      new Date().toISOString().slice(0, 10);

    const db = getDb(c.env);
    const existing = await db.select().from(stockRequisitions);
    const docNo = generateDateCode(
      "RO",
      existing.map((r) => r.docNo),
    );
    const reqId = crypto.randomUUID();
    const now = new Date();

    await db.insert(stockRequisitions).values({
      id: reqId,
      docNo,
      status: body.status,
      warehouse: body.warehouse,
      destination: body.destination,
      requester: requestedBy,
      requisitionDate: docDate,
      note: body.note ?? body.purpose ?? "",
      createdAt: now,
    });

    const createdItems = [];
    for (const line of incomingItems) {
      const lineId = crypto.randomUUID();
      await db.insert(stockRequisitionItems).values({
        id: lineId,
        requisitionId: reqId,
        ingredientId: line.itemId || null,
        sku: line.sku,
        itemName: line.itemName,
        quantity: line.quantity,
        unitName: line.unitName,
        multiplier: line.multiplier,
        baseUnit: line.baseUnit,
        unitCost: line.unitCost ?? 0,
        note: line.note ?? "",
      });
      createdItems.push({
        id: lineId,
        itemId: line.itemId,
        sku: line.sku,
        itemName: line.itemName,
        quantity: line.quantity,
        unitName: line.unitName,
        multiplier: line.multiplier,
        baseUnit: line.baseUnit,
        note: line.note ?? "",
      });

      if (body.status === "approved" && line.itemId) {
        await adjustItemStock(db, {
          itemId: line.itemId,
          type: "out",
          baseQuantity: line.quantity * line.multiplier,
          inputQuantity: line.quantity,
          inputUnit: line.unitName,
          warehouse: body.warehouse,
          actionLabel: "ใบเบิกออก",
          documentNo: docNo,
          supplierOrRef: body.destination,
          actor: requestedBy,
          note: body.note ?? "",
        });
      }
    }

    return c.json(
      {
        requisition: {
          id: reqId,
          docNo,
          status: body.status,
          warehouse: body.warehouse,
          destination: body.destination,
          requestedBy,
          docDate,
          purpose: body.purpose ?? body.note ?? "เบิกใช้งานหน้าร้าน",
          items: createdItems,
          note: body.note ?? "",
          createdBy: requestedBy,
          createdAt: now.toISOString(),
        },
      },
      201,
    );
  })
  .patch("/requisitions/:id/status", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json()) as {
      status: StockRequisitionStatus;
      reason?: string;
    };
    const db = getDb(c.env);
    const rows = await db
      .select()
      .from(stockRequisitions)
      .where(eq(stockRequisitions.id, id));
    const current = rows[0];
    if (!current) return c.json({ error: "ไม่พบใบเบิกออก" }, 404);

    const now = new Date();
    await db
      .update(stockRequisitions)
      .set({
        status: body.status,
        rejectionReason:
          body.status === "rejected"
            ? body.reason || "ไม่อนุมัติการเบิก"
            : current.rejectionReason,
        rejectedBy:
          body.status === "rejected" ? "ผู้ดูแลร้าน" : current.rejectedBy,
        rejectedAt: body.status === "rejected" ? now : current.rejectedAt,
      })
      .where(eq(stockRequisitions.id, id));

    if (current.status !== "approved" && body.status === "approved") {
      const lines = await db
        .select()
        .from(stockRequisitionItems)
        .where(eq(stockRequisitionItems.requisitionId, id));
      for (const line of lines) {
        if (!line.ingredientId) continue;
        await adjustItemStock(db, {
          itemId: line.ingredientId,
          type: "out",
          baseQuantity: line.quantity * line.multiplier,
          inputQuantity: line.quantity,
          inputUnit: line.unitName,
          warehouse: current.warehouse,
          actionLabel: "ใบเบิกออก",
          documentNo: current.docNo,
          supplierOrRef: current.destination,
          actor: current.requester,
          note: current.note,
        });
      }
    }

    return c.json({ ok: true });
  })
  .get("/purchase-orders", async (c) => {
    const db = getDb(c.env);
    const [pos, lines] = await Promise.all([
      db.select().from(purchaseOrders).orderBy(desc(purchaseOrders.createdAt)),
      db.select().from(purchaseOrderItems),
    ]);
    const linesByPo = new Map<string, typeof lines>();
    for (const line of lines) {
      const list = linesByPo.get(line.purchaseOrderId) ?? [];
      list.push(line);
      linesByPo.set(line.purchaseOrderId, list);
    }

    return c.json({
      purchaseOrders: pos.map((po) => {
        const mappedItems = (linesByPo.get(po.id) ?? []).map((line) => ({
          id: line.id,
          itemId: line.ingredientId ?? "",
          sku: "",
          itemName: line.itemName,
          quantity: line.quantity,
          unitName: line.unit,
          multiplier: 1,
          baseUnit: line.unit,
          unitPrice: line.unitPrice,
          discount: 0,
        }));
        const computedSubtotal =
          po.subtotal ||
          mappedItems.reduce(
            (sum, line) => sum + line.quantity * line.unitPrice,
            0,
          );
        const computedGrandTotal = po.grandTotal || computedSubtotal;
        return {
          id: po.id,
          docNo: po.poNumber,
          status: po.status,
          supplier: po.supplierName,
          contactName: "",
          warehouse: "คลังหลัก",
          orderDate: po.orderDate,
          expectedDate: po.expectedDate ?? "",
          items: mappedItems,
          vatEnabled: false,
          vatRate: 7,
          subtotal: computedSubtotal,
          grandTotal: computedGrandTotal,
          note: po.note ?? "",
          createdBy: "ผู้ดูแลร้าน",
          createdAt: po.createdAt.toISOString(),
        };
      }),
    });
  })
  .post("/purchase-orders", async (c) => {
    const body = (await c.req.json()) as {
      status: PurchaseOrderStatus;
      warehouse?: string;
      supplier: string;
      contactName?: string;
      orderDate: string;
      expectedDate?: string;
      vatEnabled?: boolean;
      vatRate?: number;
      note?: string;
      items?: {
        itemId: string;
        sku?: string;
        itemName: string;
        quantity: number;
        unitName: string;
        multiplier?: number;
        baseUnit?: string;
        unitPrice: number;
        discount?: number;
      }[];
      lines?: {
        itemId: string;
        sku?: string;
        itemName: string;
        quantity: number;
        unitName: string;
        multiplier?: number;
        baseUnit?: string;
        unitPrice: number;
        discount?: number;
      }[];
    };
    const incomingItems = body.items ?? body.lines ?? [];
    const vatEnabled = body.vatEnabled ?? false;
    const vatRate = body.vatRate ?? 7;

    const db = getDb(c.env);
    const existing = await db.select().from(purchaseOrders);
    const docNo = generateDateCode(
      "PO",
      existing.map((p) => p.poNumber),
    );
    const poId = crypto.randomUUID();
    const now = new Date();
    const subtotal = incomingItems.reduce(
      (sum, line) =>
        sum + line.quantity * line.unitPrice - (line.discount ?? 0),
      0,
    );
    const grandTotal = vatEnabled
      ? subtotal + subtotal * (vatRate / 100)
      : subtotal;

    await db.insert(purchaseOrders).values({
      id: poId,
      poNumber: docNo,
      status: body.status,
      orderDate: body.orderDate,
      expectedDate: body.expectedDate || null,
      supplierName: body.supplier,
      subtotal: Math.round(subtotal),
      grandTotal: Math.round(grandTotal),
      note: body.note ?? "",
      createdAt: now,
      updatedAt: now,
    });

    const createdItems = [];
    for (const [idx, line] of incomingItems.entries()) {
      const lineId = crypto.randomUUID();
      await db.insert(purchaseOrderItems).values({
        id: lineId,
        purchaseOrderId: poId,
        ingredientId: line.itemId || null,
        itemName: line.itemName,
        quantity: line.quantity,
        unit: line.unitName,
        unitPrice: Math.round(line.unitPrice),
        lineTotal: Math.round(
          line.quantity * line.unitPrice - (line.discount ?? 0),
        ),
        sortOrder: idx,
      });
      createdItems.push({
        id: lineId,
        itemId: line.itemId,
        sku: line.sku ?? "",
        itemName: line.itemName,
        quantity: line.quantity,
        unitName: line.unitName,
        multiplier: line.multiplier ?? 1,
        baseUnit: line.baseUnit ?? line.unitName,
        unitPrice: line.unitPrice,
        discount: line.discount ?? 0,
      });
    }

    return c.json(
      {
        purchaseOrder: {
          id: poId,
          docNo,
          status: body.status,
          warehouse: body.warehouse ?? "คลังหลัก",
          supplier: body.supplier,
          contactName: body.contactName ?? "",
          orderDate: body.orderDate,
          expectedDate: body.expectedDate ?? "",
          items: createdItems,
          vatEnabled,
          vatRate,
          subtotal: Math.round(subtotal),
          grandTotal: Math.round(grandTotal),
          note: body.note ?? "",
          createdBy: "ผู้ดูแลร้าน",
          createdAt: now.toISOString(),
        },
      },
      201,
    );
  })
  .patch("/purchase-orders/:id/status", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json()) as { status: PurchaseOrderStatus };
    const db = getDb(c.env);
    await db
      .update(purchaseOrders)
      .set({ status: body.status, updatedAt: new Date() })
      .where(eq(purchaseOrders.id, id));
    return c.json({ ok: true });
  });
