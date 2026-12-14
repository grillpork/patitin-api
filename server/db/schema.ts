import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export type TemperatureOption = "iced" | "hot";
export type CategoryKind = "drink" | "food";
export type OrderStatus = "paid" | "open" | "voided";
export type OrderTypeValue = "dine-in" | "take-away" | "delivery";
export type PaymentMethodValue = "cash" | "qr";
export type SweetnessValue = "less" | "normal" | "extra";
export type IngredientUnit = "g" | "kg" | "ml" | "l" | "pcs";
export type IngredientCategory =
  | "tea_coffee"
  | "milk_dairy"
  | "syrup_sauce"
  | "topping"
  | "packaging"
  | "other";
export type StockMovementType = "in" | "out" | "adjust";
export type ExpenseCategory =
  | "rent"
  | "utilities"
  | "labor"
  | "delivery_gp"
  | "marketing"
  | "equipment"
  | "hidden"
  | "other";
export type ExpenseFrequency = "monthly" | "one_time";
export type StockReceiptStatus = "draft" | "confirmed" | "cancelled";
export type ReceiptVatMode = "none" | "included" | "excluded";

export const productCategories = sqliteTable("product_categories", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  kind: text("kind").$type<CategoryKind>().notNull().default("drink"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const products = sqliteTable("products", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  categoryId: text("category_id").references(() => productCategories.id, {
    onDelete: "set null",
  }),
  imageUrl: text("image_url"),
  temperatureOptions: text("temperature_options", { mode: "json" })
    .$type<TemperatureOption[]>()
    .notNull()
    .default([]),
  price: integer("price").notNull(),
  stock: integer("stock").notNull().default(0),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const orders = sqliteTable("orders", {
  id: text("id").primaryKey(),
  orderNumber: text("order_number").notNull().unique(),
  status: text("status").$type<OrderStatus>().notNull(),
  orderType: text("order_type").$type<OrderTypeValue>().notNull(),
  paymentMethod: text("payment_method").$type<PaymentMethodValue>(),
  subtotal: integer("subtotal").notNull(),
  discount: integer("discount").notNull().default(0),
  tax: integer("tax").notNull().default(0),
  total: integer("total").notNull(),
  receivedAmount: integer("received_amount"),
  changeAmount: integer("change_amount"),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
  paidAt: integer("paid_at", { mode: "timestamp" }),
  voidReason: text("void_reason"),
  voidedAt: integer("voided_at", { mode: "timestamp" }),
});

export const orderItems = sqliteTable("order_items", {
  id: text("id").primaryKey(),
  orderId: text("order_id")
    .notNull()
    .references(() => orders.id, { onDelete: "cascade" }),
  productId: text("product_id").references(() => products.id, {
    onDelete: "set null",
  }),
  productName: text("product_name").notNull(),
  unitPrice: integer("unit_price").notNull(),
  quantity: integer("quantity").notNull(),
  temperature: text("temperature").$type<TemperatureOption>(),
  sweetness: text("sweetness").$type<SweetnessValue>().notNull().default("normal"),
  note: text("note"),
  lineTotal: integer("line_total").notNull(),
});

export const ingredients = sqliteTable("ingredients", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  category: text("category").$type<IngredientCategory>().notNull().default("other"),
  imageUrl: text("image_url"),
  unit: text("unit").$type<IngredientUnit>().notNull(),
  currentStock: real("current_stock").notNull().default(0),
  minStock: real("min_stock").notNull().default(0),
  costPerUnit: integer("cost_per_unit").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const stockMovements = sqliteTable("stock_movements", {
  id: text("id").primaryKey(),
  ingredientId: text("ingredient_id")
    .notNull()
    .references(() => ingredients.id, { onDelete: "cascade" }),
  type: text("type").$type<StockMovementType>().notNull(),
  quantity: real("quantity").notNull(),
  balanceAfter: real("balance_after").notNull(),
  note: text("note"),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const productRecipes = sqliteTable("product_recipes", {
  id: text("id").primaryKey(),
  productId: text("product_id")
    .notNull()
    .references(() => products.id, { onDelete: "cascade" }),
  ingredientId: text("ingredient_id")
    .notNull()
    .references(() => ingredients.id, { onDelete: "cascade" }),
  quantity: real("quantity").notNull(),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const expenses = sqliteTable("expenses", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  category: text("category").$type<ExpenseCategory>().notNull().default("other"),
  frequency: text("frequency").$type<ExpenseFrequency>().notNull().default("monthly"),
  amount: integer("amount").notNull().default(0),
  monthKey: text("month_key").notNull(),
  note: text("note"),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const financeSettings = sqliteTable("finance_settings", {
  id: text("id").primaryKey(),
  targetMonthlyProfit: integer("target_monthly_profit").notNull().default(0),
  operatingDaysPerMonth: integer("operating_days_per_month").notNull().default(26),
  hiddenCostRateBps: integer("hidden_cost_rate_bps").notNull().default(0),
  hiddenCostMonthly: integer("hidden_cost_monthly").notNull().default(0),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const suppliers = sqliteTable("suppliers", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const stockReceipts = sqliteTable("stock_receipts", {
  id: text("id").primaryKey(),
  receiptNumber: text("receipt_number").notNull().unique(),
  status: text("status").$type<StockReceiptStatus>().notNull().default("draft"),
  documentDate: text("document_date").notNull(),
  supplierName: text("supplier_name").notNull(),
  referenceNo: text("reference_no"),
  attachmentUrl: text("attachment_url"),
  subtotal: integer("subtotal").notNull().default(0),
  discount: integer("discount").notNull().default(0),
  shippingCost: integer("shipping_cost").notNull().default(0),
  otherCost: integer("other_cost").notNull().default(0),
  vatMode: text("vat_mode").$type<ReceiptVatMode>().notNull().default("included"),
  vatRate: integer("vat_rate").notNull().default(7),
  vatAmount: integer("vat_amount").notNull().default(0),
  grandTotal: integer("grand_total").notNull().default(0),
  note: text("note"),
  confirmedAt: integer("confirmed_at", { mode: "timestamp" }),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const stockReceiptItems = sqliteTable("stock_receipt_items", {
  id: text("id").primaryKey(),
  receiptId: text("receipt_id")
    .notNull()
    .references(() => stockReceipts.id, { onDelete: "cascade" }),
  ingredientId: text("ingredient_id").references(() => ingredients.id, {
    onDelete: "set null",
  }),
  itemName: text("item_name").notNull(),
  quantity: real("quantity").notNull(),
  unit: text("unit").notNull(),
  unitPrice: integer("unit_price").notNull().default(0),
  discount: integer("discount").notNull().default(0),
  lineTotal: integer("line_total").notNull().default(0),
  lotNo: text("lot_no"),
  expiryDate: text("expiry_date"),
  sortOrder: integer("sort_order").notNull().default(0),
});

export type ProductCategory = typeof productCategories.$inferSelect;
export type NewProductCategory = typeof productCategories.$inferInsert;
export type Product = typeof products.$inferSelect;
export type NewProduct = typeof products.$inferInsert;
export type OrderRecord = typeof orders.$inferSelect;
export type OrderItemRecord = typeof orderItems.$inferSelect;
export type IngredientRecord = typeof ingredients.$inferSelect;
export type StockMovementRecord = typeof stockMovements.$inferSelect;
export type ProductRecipeRecord = typeof productRecipes.$inferSelect;
export type ExpenseRecord = typeof expenses.$inferSelect;
export type FinanceSettingsRecord = typeof financeSettings.$inferSelect;
export type SupplierRecord = typeof suppliers.$inferSelect;
export type StockReceiptRecord = typeof stockReceipts.$inferSelect;
export type StockReceiptItemRecord = typeof stockReceiptItems.$inferSelect;
