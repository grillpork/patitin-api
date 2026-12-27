import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db";
import {
  ingredients,
  orderItems,
  orders,
  posAutoDeductions,
  productCategories,
  products,
  stockMovements,
  type PosDeductionResultJson,
  type PosOrderChannel,
  type PosQueueStatus,
  type SweetnessValue,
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

function mapCategory(
  categoryName: string | null,
  categoryKind: string | null,
  productName: string,
): "tea" | "coffee" | "ready-to-drink" | "healthy-food" {
  if (categoryKind === "food") return "healthy-food";
  const lower = `${categoryName ?? ""} ${productName}`.toLowerCase();
  if (
    lower.includes("coffee") ||
    lower.includes("espresso") ||
    lower.includes("americano") ||
    lower.includes("กาแฟ")
  ) {
    return "coffee";
  }
  if (lower.includes("ขวด") || lower.includes("bottle")) {
    return "ready-to-drink";
  }
  return "tea";
}

function mapSweetnessToDb(label?: string): SweetnessValue {
  if (!label) return "normal";
  if (
    label.includes("หวานน้อย") ||
    label.includes("ไม่หวาน") ||
    label.includes("25%") ||
    label.includes("50%")
  ) {
    return "less";
  }
  if (label.includes("หวานมาก")) {
    return "extra";
  }
  return "normal";
}

function mapSweetnessToUi(value: SweetnessValue | null) {
  if (value === "less") return "หวานน้อย";
  if (value === "extra") return "หวานมาก";
  if (value === "normal") return "หวานปกติ";
  return undefined;
}

export const posWorkspaceRoute = new Hono<{ Bindings: Env }>()
  .get("/menus", async (c) => {
    const db = getDb(c.env);
    const [productRows, deductionRows] = await Promise.all([
      db
        .select({
          id: products.id,
          name: products.name,
          description: products.description,
          categoryName: productCategories.name,
          categoryKind: productCategories.kind,
          imageUrl: products.imageUrl,
          temperatureOptions: products.temperatureOptions,
          price: products.price,
          isActive: products.isActive,
        })
        .from(products)
        .leftJoin(
          productCategories,
          eq(products.categoryId, productCategories.id),
        )
        .orderBy(desc(products.createdAt)),
      db.select().from(posAutoDeductions),
    ]);

    const rulesByProduct = new Map<string, typeof deductionRows>();
    for (const rule of deductionRows) {
      const list = rulesByProduct.get(rule.productId) ?? [];
      list.push(rule);
      rulesByProduct.set(rule.productId, list);
    }

    return c.json({
      menus: productRows.map((row) => {
        const category = mapCategory(row.categoryName, row.categoryKind, row.name);
        return {
          id: row.id,
          name: row.name,
          subtitle: row.description ?? row.categoryName ?? "",
          category,
          categoryName: row.categoryName ?? undefined,
          temperatureOptions: row.temperatureOptions ?? [],
          price: Math.round(row.price / 100),
          imageUrl: row.imageUrl ?? undefined,
          hasSweetness:
            (row.temperatureOptions?.length ?? 0) > 0 ||
            category === "tea" ||
            category === "coffee",
          active: row.isActive,
          autoDeductions: (rulesByProduct.get(row.id) ?? []).map((r) => ({
            itemId: r.ingredientId,
            quantityPerUnit: r.quantityPerUnit,
            shortLabel: r.shortLabel,
            warehouse: r.warehouse ?? undefined,
          })),
        };
      }),
    });
  })
  .post("/menus", async (c) => {
    const body = (await c.req.json()) as {
      name: string;
      subtitle?: string;
      category: "tea" | "coffee" | "ready-to-drink" | "healthy-food";
      price: number;
      imageUrl?: string;
      hasSweetness?: boolean;
      active?: boolean;
      autoDeductions?: {
        itemId: string;
        quantityPerUnit: number;
        shortLabel: string;
        warehouse?: string;
      }[];
    };
    const name = (body.name ?? "").trim();
    if (!name) return c.json({ error: "กรุณาระบุชื่อเมนู" }, 400);

    const db = getDb(c.env);
    const id = crypto.randomUUID();
    const now = new Date();
    await db.insert(products).values({
      id,
      name,
      description: body.subtitle?.trim() || null,
      imageUrl: body.imageUrl?.trim() || null,
      temperatureOptions: body.hasSweetness ? ["iced", "hot"] : [],
      price: Math.round(body.price * 100),
      stock: 0,
      isActive: body.active ?? true,
      createdAt: now,
      updatedAt: now,
    });

    for (const rule of body.autoDeductions ?? []) {
      await db.insert(posAutoDeductions).values({
        id: crypto.randomUUID(),
        productId: id,
        ingredientId: rule.itemId,
        quantityPerUnit: rule.quantityPerUnit,
        shortLabel: rule.shortLabel,
        warehouse: rule.warehouse ?? null,
      });
    }

    return c.json(
      {
        menu: {
          id,
          name,
          subtitle: body.subtitle ?? "",
          category: body.category,
          temperatureOptions: body.hasSweetness ? ["iced", "hot"] : [],
          price: body.price,
          imageUrl: body.imageUrl || undefined,
          hasSweetness: body.hasSweetness ?? false,
          active: body.active ?? true,
          autoDeductions: body.autoDeductions ?? [],
        },
      },
      201,
    );
  })
  .patch("/menus/:id", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json()) as {
      name: string;
      subtitle?: string;
      category: "tea" | "coffee" | "ready-to-drink" | "healthy-food";
      price: number;
      imageUrl?: string;
      hasSweetness?: boolean;
      active?: boolean;
      autoDeductions?: {
        itemId: string;
        quantityPerUnit: number;
        shortLabel: string;
        warehouse?: string;
      }[];
    };
    const db = getDb(c.env);
    await db
      .update(products)
      .set({
        name: body.name.trim(),
        description: body.subtitle?.trim() || null,
        imageUrl: body.imageUrl?.trim() || null,
        temperatureOptions: body.hasSweetness ? ["iced", "hot"] : [],
        price: Math.round(body.price * 100),
        isActive: body.active ?? true,
        updatedAt: new Date(),
      })
      .where(eq(products.id, id));

    await db
      .delete(posAutoDeductions)
      .where(eq(posAutoDeductions.productId, id));
    for (const rule of body.autoDeductions ?? []) {
      await db.insert(posAutoDeductions).values({
        id: crypto.randomUUID(),
        productId: id,
        ingredientId: rule.itemId,
        quantityPerUnit: rule.quantityPerUnit,
        shortLabel: rule.shortLabel,
        warehouse: rule.warehouse ?? null,
      });
    }

    return c.json({
      menu: {
        id,
        name: body.name.trim(),
        subtitle: body.subtitle ?? "",
        category: body.category,
        temperatureOptions: body.hasSweetness ? ["iced", "hot"] : [],
        price: body.price,
        imageUrl: body.imageUrl || undefined,
        hasSweetness: body.hasSweetness ?? false,
        active: body.active ?? true,
        autoDeductions: body.autoDeductions ?? [],
      },
    });
  })
  .patch("/menus/:id/toggle-active", async (c) => {
    const id = c.req.param("id");
    const db = getDb(c.env);
    const rows = await db.select().from(products).where(eq(products.id, id));
    const current = rows[0];
    if (!current) return c.json({ error: "ไม่พบเมนู" }, 404);
    const nextActive = !current.isActive;
    await db
      .update(products)
      .set({ isActive: nextActive, updatedAt: new Date() })
      .where(eq(products.id, id));
    return c.json({ active: nextActive });
  })
  .delete("/menus/:id", async (c) => {
    const id = c.req.param("id");
    const db = getDb(c.env);
    await db.delete(products).where(eq(products.id, id));
    return c.json({ ok: true });
  })
  .get("/orders", async (c) => {
    const db = getDb(c.env);
    const [orderRows, itemRows] = await Promise.all([
      db.select().from(orders).orderBy(desc(orders.createdAt)),
      db.select().from(orderItems),
    ]);
    const itemsByOrder = new Map<string, typeof itemRows>();
    for (const item of itemRows) {
      const list = itemsByOrder.get(item.orderId) ?? [];
      list.push(item);
      itemsByOrder.set(item.orderId, list);
    }

    return c.json({
      orders: orderRows.map((row, idx) => ({
        id: row.id,
        orderNo: row.orderNumber,
        queueNumber: row.queueNumber ?? orderRows.length - idx,
        channel: (row.channel ??
          (row.orderType === "delivery" ? "grab" : "walk-in")) as PosOrderChannel,
        queueStatus: (row.queueStatus ?? "completed") as PosQueueStatus,
        items: (itemsByOrder.get(row.id) ?? []).map((item) => ({
          menuItemId: item.productId ?? "",
          name: item.productName,
          quantity: item.quantity,
          unitPrice: Math.round(item.unitPrice / 100),
          temperature: item.temperature ?? undefined,
          sweetness: mapSweetnessToUi(item.sweetness),
          note: item.note ?? undefined,
          completed: item.completed,
        })),
        subtotal: Math.round(row.total / 100),
        paymentMethod: row.paymentMethod === "cash" ? "cash" : "promptpay",
        cashReceived:
          row.receivedAmount !== null && row.receivedAmount !== undefined
            ? Math.round(row.receivedAmount / 100)
            : undefined,
        change:
          row.changeAmount !== null && row.changeAmount !== undefined
            ? Math.round(row.changeAmount / 100)
            : undefined,
        deductions: (row.deductions ?? []) as PosDeductionResultJson[],
        createdAt: row.createdAt.toISOString(),
        startedAt: row.startedAt?.toISOString(),
        readyAt: row.readyAt?.toISOString(),
        completedAt: row.completedAt?.toISOString(),
      })),
    });
  })
  .post("/orders", async (c) => {
    const body = (await c.req.json()) as {
      channel?: PosOrderChannel;
      paymentMethod: "cash" | "promptpay";
      cashReceived?: number;
      items: {
        menuItemId: string;
        name: string;
        quantity: number;
        unitPrice: number;
        temperature?: "iced" | "hot";
        sweetness?: string;
        note?: string;
      }[];
      deductions: {
        itemId: string;
        quantity: number;
        warehouse?: string;
      }[];
    };
    if (!body.items || body.items.length === 0) {
      return c.json({ error: "กรุณาเลือกเมนูอย่างน้อย 1 รายการ" }, 400);
    }

    const db = getDb(c.env);
    const existingOrders = await db.select().from(orders);
    const orderNo = generateDateCode(
      "POS",
      existingOrders.map((o) => o.orderNumber),
    );
    const maxQueue = existingOrders.reduce(
      (max, o) => Math.max(max, o.queueNumber ?? 0),
      0,
    );
    const queueNumber = maxQueue + 1;
    const subtotalBaht = body.items.reduce(
      (sum, item) => sum + item.unitPrice * item.quantity,
      0,
    );
    const channel: PosOrderChannel = body.channel ?? "walk-in";
    const now = new Date();
    const nowIso = now.toISOString();

    const deductionResults: PosDeductionResultJson[] = [];
    for (const d of body.deductions ?? []) {
      const ingRows = await db
        .select()
        .from(ingredients)
        .where(eq(ingredients.id, d.itemId));
      const ing = ingRows[0];
      if (!ing) continue;
      if (ing.currentStock < d.quantity) {
        return c.json(
          { error: `สต็อก "${ing.name}" ไม่เพียงพอ (คงเหลือ ${ing.currentStock})` },
          400,
        );
      }
      const nextStock = Math.max(0, ing.currentStock - d.quantity);
      const targetWh = d.warehouse || ing.location || "เคาน์เตอร์หน้าร้าน";
      const prevWh: WarehouseStockJson[] =
        Array.isArray(ing.warehouses) && ing.warehouses.length > 0
          ? ing.warehouses
          : [{ warehouse: targetWh, quantity: ing.currentStock, updatedAt: nowIso }];
      const nextWh = prevWh.map((w) =>
        w.warehouse === targetWh
          ? { ...w, quantity: Math.max(0, w.quantity - d.quantity), updatedAt: nowIso }
          : w,
      );

      await db
        .update(ingredients)
        .set({ currentStock: nextStock, warehouses: nextWh, updatedAt: now })
        .where(eq(ingredients.id, ing.id));

      await db.insert(stockMovements).values({
        id: crypto.randomUUID(),
        ingredientId: ing.id,
        type: "out",
        actionLabel: "ขายหน้าร้าน (POS)",
        documentNo: orderNo,
        warehouse: targetWh,
        supplierOrRef: channel === "walk-in" ? "หน้าร้าน" : channel.toUpperCase(),
        actor: "POS อัตโนมัติ",
        inputQuantity: d.quantity,
        inputUnit: ing.unit,
        quantity: d.quantity,
        baseUnit: ing.unit,
        balanceAfter: nextStock,
        note: `ตัดสต็อกอัตโนมัติจากบิล ${orderNo}`,
        createdAt: now,
      });

      deductionResults.push({
        itemId: ing.id,
        itemName: ing.name,
        deductedQuantity: d.quantity,
        baseUnit: ing.unit,
        balanceAfter: nextStock,
        warehouse: targetWh,
      });
    }

    const orderId = crypto.randomUUID();
    const changeBaht =
      body.paymentMethod === "cash"
        ? Math.max(0, (body.cashReceived ?? 0) - subtotalBaht)
        : undefined;

    await db.insert(orders).values({
      id: orderId,
      orderNumber: orderNo,
      status: "paid",
      orderType: channel === "walk-in" ? "take-away" : "delivery",
      paymentMethod: body.paymentMethod === "cash" ? "cash" : "qr",
      subtotal: Math.round(subtotalBaht * 100),
      discount: 0,
      tax: 0,
      total: Math.round(subtotalBaht * 100),
      receivedAmount:
        body.paymentMethod === "cash"
          ? Math.round((body.cashReceived ?? 0) * 100)
          : null,
      changeAmount:
        changeBaht !== undefined ? Math.round(changeBaht * 100) : null,
      queueNumber,
      queueStatus: "queued",
      channel,
      deductions: deductionResults,
      createdAt: now,
      paidAt: now,
    });

    for (const item of body.items) {
      await db.insert(orderItems).values({
        id: crypto.randomUUID(),
        orderId,
        productId: item.menuItemId || null,
        productName: item.name,
        unitPrice: Math.round(item.unitPrice * 100),
        quantity: item.quantity,
        temperature: item.temperature ?? null,
        sweetness: mapSweetnessToDb(item.sweetness),
        note: item.note?.trim() || null,
        lineTotal: Math.round(item.unitPrice * item.quantity * 100),
        completed: false,
      });
    }

    return c.json(
      {
        order: {
          id: orderId,
          orderNo,
          queueNumber,
          channel,
          queueStatus: "queued" as PosQueueStatus,
          items: body.items.map((i) => ({ ...i, completed: false })),
          subtotal: subtotalBaht,
          paymentMethod: body.paymentMethod,
          cashReceived: body.cashReceived,
          change: changeBaht,
          deductions: deductionResults,
          createdAt: nowIso,
        },
      },
      201,
    );
  })
  .patch("/orders/:id/queue-status", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json()) as { status: PosQueueStatus };
    const db = getDb(c.env);
    const rows = await db.select().from(orders).where(eq(orders.id, id));
    const current = rows[0];
    if (!current) return c.json({ error: "ไม่พบออเดอร์" }, 404);

    const now = new Date();
    await db
      .update(orders)
      .set({
        queueStatus: body.status,
        startedAt:
          body.status === "preparing"
            ? (current.startedAt ?? now)
            : current.startedAt,
        readyAt: body.status === "ready" ? now : current.readyAt,
        completedAt: body.status === "completed" ? now : current.completedAt,
      })
      .where(eq(orders.id, id));

    if (body.status === "ready" || body.status === "completed") {
      await db
        .update(orderItems)
        .set({ completed: true })
        .where(eq(orderItems.orderId, id));
    }

    return c.json({ ok: true });
  })
  .patch("/orders/:id/items/:lineIndex/toggle", async (c) => {
    const id = c.req.param("id");
    const lineIndex = Number.parseInt(c.req.param("lineIndex"), 10);
    const db = getDb(c.env);
    const [orderRows, itemRows] = await Promise.all([
      db.select().from(orders).where(eq(orders.id, id)),
      db.select().from(orderItems).where(eq(orderItems.orderId, id)),
    ]);
    const order = orderRows[0];
    const target = itemRows[lineIndex];
    if (!order || !target) return c.json({ error: "ไม่พบรายการ" }, 404);

    const nextCompleted = !target.completed;
    await db
      .update(orderItems)
      .set({ completed: nextCompleted })
      .where(eq(orderItems.id, target.id));

    if ((order.queueStatus ?? "queued") === "queued" && nextCompleted) {
      await db
        .update(orders)
        .set({
          queueStatus: "preparing",
          startedAt: order.startedAt ?? new Date(),
        })
        .where(eq(orders.id, id));
    }

    return c.json({ ok: true });
  });
