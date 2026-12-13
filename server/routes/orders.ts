import { desc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db";
import {
  orderItems,
  orders,
  productCategories,
  products,
  type OrderStatus,
  type OrderTypeValue,
  type PaymentMethodValue,
  type SweetnessValue,
  type TemperatureOption,
} from "../db/schema";
import {
  deductStockForOrder,
  restoreStockForVoidedOrder,
} from "../lib/stockDeduction";

const TAX_RATE = 0.07;
const ALLOWED_CREATE_STATUSES = new Set<OrderStatus>(["paid", "open"]);
const ALLOWED_ORDER_TYPES = new Set<OrderTypeValue>([
  "dine-in",
  "take-away",
  "delivery",
]);
const ALLOWED_PAYMENT_METHODS = new Set<PaymentMethodValue>(["cash", "qr"]);
const ALLOWED_TEMPERATURES = new Set<TemperatureOption>(["iced", "hot"]);
const ALLOWED_SWEETNESS = new Set<SweetnessValue>(["less", "normal", "extra"]);

interface ParsedLineInput {
  productId: string;
  quantity: number;
  temperature: TemperatureOption | null;
  sweetness: SweetnessValue;
  note: string | null;
}

function generateOrderNumber(now: Date): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 4).toUpperCase();
  return `ORD-${year}${month}${day}-${suffix}`;
}

function parseItems(value: unknown): ParsedLineInput[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const parsed: ParsedLineInput[] = [];

  for (const raw of value) {
    if (!raw || typeof raw !== "object") return null;
    const item = raw as Record<string, unknown>;
    const productId = typeof item.productId === "string" ? item.productId.trim() : "";
    const quantity = Number(item.quantity);
    if (!productId || !Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
      return null;
    }

    let temperature: TemperatureOption | null = null;
    if (item.temperature !== undefined && item.temperature !== null && item.temperature !== "") {
      if (
        typeof item.temperature !== "string" ||
        !ALLOWED_TEMPERATURES.has(item.temperature as TemperatureOption)
      ) {
        return null;
      }
      temperature = item.temperature as TemperatureOption;
    }

    const rawSweetness = item.sweetness ?? "normal";
    if (
      typeof rawSweetness !== "string" ||
      !ALLOWED_SWEETNESS.has(rawSweetness as SweetnessValue)
    ) {
      return null;
    }

    const note =
      typeof item.note === "string" && item.note.trim() ? item.note.trim() : null;

    parsed.push({
      productId,
      quantity,
      temperature,
      sweetness: rawSweetness as SweetnessValue,
      note,
    });
  }

  return parsed;
}

export const ordersRoute = new Hono<{ Bindings: Env }>()
  .get("/", async (c) => {
    try {
      const db = getDb(c.env);
      const orderRows = await db
        .select()
        .from(orders)
        .orderBy(desc(orders.createdAt))
        .limit(200);

      if (orderRows.length === 0) {
        return c.json({ orders: [] });
      }

      const orderIds = orderRows.map((row) => row.id);
      const itemRows = await db
        .select({
          id: orderItems.id,
          orderId: orderItems.orderId,
          productId: orderItems.productId,
          productName: orderItems.productName,
          imageUrl: products.imageUrl,
          categoryKind: productCategories.kind,
          unitPrice: orderItems.unitPrice,
          quantity: orderItems.quantity,
          temperature: orderItems.temperature,
          sweetness: orderItems.sweetness,
          note: orderItems.note,
          lineTotal: orderItems.lineTotal,
        })
        .from(orderItems)
        .leftJoin(products, eq(orderItems.productId, products.id))
        .leftJoin(productCategories, eq(products.categoryId, productCategories.id))
        .where(inArray(orderItems.orderId, orderIds));

      const itemsByOrder = new Map<string, typeof itemRows>();
      for (const item of itemRows) {
        const list = itemsByOrder.get(item.orderId) ?? [];
        list.push(item);
        itemsByOrder.set(item.orderId, list);
      }

      return c.json({
        orders: orderRows.map((row) => ({
          ...row,
          items: itemsByOrder.get(row.id) ?? [],
        })),
      });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to list orders",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to load orders" }, 500);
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
    if (
      typeof record.status !== "string" ||
      !ALLOWED_CREATE_STATUSES.has(record.status as OrderStatus)
    ) {
      return c.json({ error: "Invalid order status" }, 400);
    }
    const status = record.status as OrderStatus;

    if (
      typeof record.orderType !== "string" ||
      !ALLOWED_ORDER_TYPES.has(record.orderType as OrderTypeValue)
    ) {
      return c.json({ error: "Invalid order type" }, 400);
    }
    const orderType = record.orderType as OrderTypeValue;

    const rawDiscount = record.discount === undefined ? 0 : Number(record.discount);
    if (!Number.isFinite(rawDiscount) || !Number.isInteger(rawDiscount) || rawDiscount < 0) {
      return c.json({ error: "Discount must be a non-negative integer" }, 400);
    }

    let paymentMethod: PaymentMethodValue | null = null;
    if (status === "paid") {
      if (
        typeof record.paymentMethod !== "string" ||
        !ALLOWED_PAYMENT_METHODS.has(record.paymentMethod as PaymentMethodValue)
      ) {
        return c.json({ error: "Payment method is required for paid orders" }, 400);
      }
      paymentMethod = record.paymentMethod as PaymentMethodValue;
    }

    const parsedItems = parseItems(record.items);
    if (!parsedItems) {
      return c.json({ error: "Order must contain valid items" }, 400);
    }

    try {
      const db = getDb(c.env);
      const uniqueProductIds = Array.from(
        new Set(parsedItems.map((item) => item.productId)),
      );
      const dbProducts = await db
        .select({
          id: products.id,
          name: products.name,
          price: products.price,
        })
        .from(products)
        .where(inArray(products.id, uniqueProductIds));

      const productMap = new Map(dbProducts.map((p) => [p.id, p]));
      for (const item of parsedItems) {
        if (!productMap.has(item.productId)) {
          return c.json({ error: "One or more products do not exist" }, 400);
        }
      }

      const orderId = crypto.randomUUID();
      const lineRecords = parsedItems.map((item) => {
        const product = productMap.get(item.productId)!;
        return {
          id: crypto.randomUUID(),
          orderId,
          productId: product.id,
          productName: product.name,
          unitPrice: product.price,
          quantity: item.quantity,
          temperature: item.temperature,
          sweetness: item.sweetness,
          note: item.note,
          lineTotal: product.price * item.quantity,
        };
      });

      const subtotal = lineRecords.reduce((sum, line) => sum + line.lineTotal, 0);
      const discount = Math.min(rawDiscount, subtotal);
      const taxable = Math.max(0, subtotal - discount);
      const tax = Math.round(taxable * TAX_RATE);
      const total = taxable + tax;

      let receivedAmount: number | null = null;
      let changeAmount: number | null = null;

      if (status === "paid") {
        if (paymentMethod === "cash") {
          const received = Number(record.receivedAmount);
          if (!Number.isFinite(received) || !Number.isInteger(received) || received < total) {
            return c.json({ error: "Received cash is less than total payment" }, 400);
          }
          receivedAmount = received;
          changeAmount = received - total;
        } else {
          receivedAmount = total;
          changeAmount = 0;
        }
      }

      const now = new Date();
      const orderRecord = {
        id: orderId,
        orderNumber: generateOrderNumber(now),
        status,
        orderType,
        paymentMethod,
        subtotal,
        discount,
        tax,
        total,
        receivedAmount,
        changeAmount,
        createdAt: now,
        paidAt: status === "paid" ? now : null,
      };

      await db.insert(orders).values(orderRecord);
      await db.insert(orderItems).values(lineRecords);

      if (status === "paid") {
        await deductStockForOrder(db, orderRecord.orderNumber, lineRecords);
      }

      return c.json({ order: orderRecord, items: lineRecords }, 201);
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to create order",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to save order" }, 500);
    }
  })
  .patch("/:id/pay", async (c) => {
    const orderId = c.req.param("id")?.trim();
    if (!orderId) {
      return c.json({ error: "Order ID is required" }, 400);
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
      typeof record.paymentMethod !== "string" ||
      !ALLOWED_PAYMENT_METHODS.has(record.paymentMethod as PaymentMethodValue)
    ) {
      return c.json({ error: "Valid payment method is required" }, 400);
    }
    const paymentMethod = record.paymentMethod as PaymentMethodValue;

    try {
      const db = getDb(c.env);
      const existingRows = await db
        .select()
        .from(orders)
        .where(eq(orders.id, orderId));

      if (existingRows.length === 0) {
        return c.json({ error: "Order not found" }, 404);
      }

      const existing = existingRows[0];
      if (existing.status !== "open") {
        return c.json({ error: "Only open bills can be paid" }, 409);
      }

      let receivedAmount = existing.total;
      let changeAmount = 0;

      if (paymentMethod === "cash") {
        const received = Number(record.receivedAmount);
        if (
          !Number.isFinite(received) ||
          !Number.isInteger(received) ||
          received < existing.total
        ) {
          return c.json({ error: "Received cash is less than total payment" }, 400);
        }
        receivedAmount = received;
        changeAmount = received - existing.total;
      }

      const paidAt = new Date();
      await db
        .update(orders)
        .set({
          status: "paid",
          paymentMethod,
          receivedAmount,
          changeAmount,
          paidAt,
        })
        .where(eq(orders.id, orderId));

      const settledItems = await db
        .select({
          productId: orderItems.productId,
          quantity: orderItems.quantity,
        })
        .from(orderItems)
        .where(eq(orderItems.orderId, orderId));

      await deductStockForOrder(db, existing.orderNumber, settledItems);

      return c.json({
        order: {
          ...existing,
          status: "paid" as const,
          paymentMethod,
          receivedAmount,
          changeAmount,
          paidAt,
        },
      });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to settle order",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to settle order" }, 500);
    }
  })
  .delete("/:id", async (c) => {
    const orderId = c.req.param("id")?.trim();
    if (!orderId) {
      return c.json({ error: "Order ID is required" }, 400);
    }

    try {
      const db = getDb(c.env);
      const existingRows = await db
        .select({ id: orders.id, status: orders.status })
        .from(orders)
        .where(eq(orders.id, orderId));

      if (existingRows.length === 0) {
        return c.json({ error: "Order not found" }, 404);
      }

      if (existingRows[0].status !== "open") {
        return c.json({ error: "Only open bills can be cancelled" }, 409);
      }

      await db.delete(orders).where(eq(orders.id, orderId));
      return c.json({ deletedId: orderId });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to cancel order",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to cancel order" }, 500);
    }
  })
  .patch("/:id/void", async (c) => {
    const orderId = c.req.param("id")?.trim();
    if (!orderId) {
      return c.json({ error: "Order ID is required" }, 400);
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
    const reason = typeof record.reason === "string" ? record.reason.trim() : "";
    if (!reason || reason.length > 200) {
      return c.json({ error: "Void reason is required (max 200 chars)" }, 400);
    }

    try {
      const db = getDb(c.env);
      const existingRows = await db
        .select()
        .from(orders)
        .where(eq(orders.id, orderId));

      if (existingRows.length === 0) {
        return c.json({ error: "Order not found" }, 404);
      }

      const existing = existingRows[0];
      if (existing.status === "voided") {
        return c.json({ error: "Order is already voided" }, 409);
      }
      if (existing.status !== "paid") {
        return c.json({ error: "Only paid orders can be voided" }, 400);
      }

      const voidedAt = new Date();
      await db
        .update(orders)
        .set({
          status: "voided",
          voidReason: reason,
          voidedAt,
        })
        .where(eq(orders.id, orderId));

      const voidedItems = await db
        .select({
          productId: orderItems.productId,
          quantity: orderItems.quantity,
        })
        .from(orderItems)
        .where(eq(orderItems.orderId, orderId));

      await restoreStockForVoidedOrder(db, existing.orderNumber, voidedItems);

      return c.json({
        order: {
          ...existing,
          status: "voided" as const,
          voidReason: reason,
          voidedAt,
        },
      });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to void order",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to void order" }, 500);
    }
  });
