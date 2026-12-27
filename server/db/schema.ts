import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export type TemperatureOption = "iced" | "hot";
export type CategoryKind = "drink" | "food";
export type OrderStatus = "paid" | "open" | "voided";
export type OrderTypeValue = "dine-in" | "take-away" | "delivery";
export type PaymentMethodValue = "cash" | "qr";
export type SweetnessValue = "less" | "normal" | "extra";
export type IngredientUnit = string;
export type IngredientCategory =
  | "tea_coffee"
  | "milk_dairy"
  | "syrup_sauce"
  | "topping"
  | "packaging"
  | "beverage"
  | "healthy-food"
  | "equipment"
  | "other";
export type PosQueueStatus = "queued" | "preparing" | "ready" | "completed";
export type PosOrderChannel = "walk-in" | "grab" | "lineman";
export type StockRequisitionStatus =
  | "approved"
  | "pending"
  | "rejected"
  | "draft"
  | "cancelled";
export type StaffRole = "owner" | "admin" | "head-chef" | "barista" | "stock";
export type StaffStatus = "active" | "inactive";
export type StaffShift = "morning" | "afternoon" | "full";

export interface StockUnitJson {
  name: string;
  multiplier: number;
}

export interface WarehouseStockJson {
  warehouse: string;
  quantity: number;
  updatedAt: string;
}

export interface StaffPermissionsJson {
  pos: boolean;
  kds: boolean;
  stock: boolean;
  approve: boolean;
  staff: boolean;
}

export interface PosDeductionResultJson {
  itemId: string;
  itemName: string;
  deductedQuantity: number;
  baseUnit: string;
  balanceAfter: number;
  warehouse: string;
}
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
export type PurchaseOrderStatus = "draft" | "ordered" | "cancelled";

export interface ReceiptMeta {
  warehouse?: string | null;
  documentType?: string | null;
  contactName?: string | null;
  referenceDate?: string | null;
  purpose?: string | null;
  supplierAddress?: string | null;
  supplierPhone?: string | null;
  projectName?: string | null;
  projectDetail?: string | null;
  paymentDueDate?: string | null;
  deliveryDate?: string | null;
  deliveryAddress?: string | null;
  warrantyNote?: string | null;
  uiStatus?: string | null;
  rejectionReason?: string | null;
  rejectedBy?: string | null;
  rejectedAt?: string | null;
}

export const productCategories = pgTable("product_categories", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  kind: text("kind").$type<CategoryKind>().notNull().default("drink"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const products = pgTable("products", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  categoryId: text("category_id").references(() => productCategories.id, {
    onDelete: "set null",
  }),
  imageUrl: text("image_url"),
  temperatureOptions: jsonb("temperature_options")
    .$type<TemperatureOption[]>()
    .notNull()
    .default([]),
  price: integer("price").notNull(),
  stock: integer("stock").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const orders = pgTable("orders", {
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
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  voidReason: text("void_reason"),
  voidedAt: timestamp("voided_at", { withTimezone: true }),
  queueNumber: integer("queue_number"),
  queueStatus: text("queue_status").$type<PosQueueStatus>().default("queued"),
  channel: text("channel").$type<PosOrderChannel>().default("walk-in"),
  deductions: jsonb("deductions").$type<PosDeductionResultJson[]>().default([]),
  startedAt: timestamp("started_at", { withTimezone: true }),
  readyAt: timestamp("ready_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
});

export const orderItems = pgTable("order_items", {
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
  sweetness: text("sweetness")
    .$type<SweetnessValue>()
    .notNull()
    .default("normal"),
  note: text("note"),
  lineTotal: integer("line_total").notNull(),
  completed: boolean("completed").notNull().default(false),
});

export const ingredients = pgTable("ingredients", {
  id: text("id").primaryKey(),
  sku: text("sku"),
  name: text("name").notNull(),
  category: text("category")
    .$type<IngredientCategory>()
    .notNull()
    .default("other"),
  subcategory: text("subcategory"),
  imageUrl: text("image_url"),
  unit: text("unit").$type<IngredientUnit>().notNull(),
  currentStock: doublePrecision("current_stock").notNull().default(0),
  minStock: doublePrecision("min_stock").notNull().default(0),
  costPerUnit: doublePrecision("cost_per_unit").notNull().default(0),
  location: text("location").notNull().default("คลังหลัก"),
  units: jsonb("units").$type<StockUnitJson[]>().notNull().default([]),
  warehouses: jsonb("warehouses")
    .$type<WarehouseStockJson[]>()
    .notNull()
    .default([]),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const stockMovements = pgTable("stock_movements", {
  id: text("id").primaryKey(),
  ingredientId: text("ingredient_id")
    .notNull()
    .references(() => ingredients.id, { onDelete: "cascade" }),
  type: text("type").$type<StockMovementType>().notNull(),
  actionLabel: text("action_label").notNull().default("ปรับปรุงสต็อก"),
  documentNo: text("document_no").notNull().default("-"),
  warehouse: text("warehouse").notNull().default("คลังหลัก"),
  supplierOrRef: text("supplier_or_ref").notNull().default("-"),
  actor: text("actor").notNull().default("ระบบ"),
  inputQuantity: doublePrecision("input_quantity").notNull().default(0),
  inputUnit: text("input_unit").notNull().default("ชิ้น"),
  quantity: doublePrecision("quantity").notNull(),
  baseUnit: text("base_unit").notNull().default("ชิ้น"),
  balanceAfter: doublePrecision("balance_after").notNull(),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const productRecipes = pgTable("product_recipes", {
  id: text("id").primaryKey(),
  productId: text("product_id")
    .notNull()
    .references(() => products.id, { onDelete: "cascade" }),
  ingredientId: text("ingredient_id")
    .notNull()
    .references(() => ingredients.id, { onDelete: "cascade" }),
  quantity: doublePrecision("quantity").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const expenses = pgTable("expenses", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  category: text("category")
    .$type<ExpenseCategory>()
    .notNull()
    .default("other"),
  frequency: text("frequency")
    .$type<ExpenseFrequency>()
    .notNull()
    .default("monthly"),
  amount: integer("amount").notNull().default(0),
  monthKey: text("month_key").notNull(),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const financeSettings = pgTable("finance_settings", {
  id: text("id").primaryKey(),
  targetMonthlyProfit: integer("target_monthly_profit").notNull().default(0),
  operatingDaysPerMonth: integer("operating_days_per_month")
    .notNull()
    .default(26),
  hiddenCostRateBps: integer("hidden_cost_rate_bps").notNull().default(0),
  hiddenCostMonthly: integer("hidden_cost_monthly").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const suppliers = pgTable("suppliers", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const purchaseOrders = pgTable("purchase_orders", {
  id: text("id").primaryKey(),
  poNumber: text("po_number").notNull().unique(),
  status: text("status")
    .$type<PurchaseOrderStatus>()
    .notNull()
    .default("draft"),
  orderDate: text("order_date").notNull(),
  expectedDate: text("expected_date"),
  supplierName: text("supplier_name").notNull(),
  subtotal: integer("subtotal").notNull().default(0),
  discount: integer("discount").notNull().default(0),
  shippingCost: integer("shipping_cost").notNull().default(0),
  grandTotal: integer("grand_total").notNull().default(0),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const purchaseOrderItems = pgTable("purchase_order_items", {
  id: text("id").primaryKey(),
  purchaseOrderId: text("purchase_order_id")
    .notNull()
    .references(() => purchaseOrders.id, { onDelete: "cascade" }),
  ingredientId: text("ingredient_id").references(() => ingredients.id, {
    onDelete: "set null",
  }),
  itemName: text("item_name").notNull(),
  quantity: doublePrecision("quantity").notNull(),
  unit: text("unit").notNull(),
  unitPrice: integer("unit_price").notNull().default(0),
  discount: integer("discount").notNull().default(0),
  lineTotal: integer("line_total").notNull().default(0),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const stockReceipts = pgTable("stock_receipts", {
  id: text("id").primaryKey(),
  receiptNumber: text("receipt_number").notNull().unique(),
  status: text("status")
    .$type<StockReceiptStatus>()
    .notNull()
    .default("draft"),
  documentDate: text("document_date").notNull(),
  supplierName: text("supplier_name").notNull(),
  referenceNo: text("reference_no"),
  attachmentUrl: text("attachment_url"),
  subtotal: integer("subtotal").notNull().default(0),
  discount: integer("discount").notNull().default(0),
  shippingCost: integer("shipping_cost").notNull().default(0),
  otherCost: integer("other_cost").notNull().default(0),
  vatMode: text("vat_mode")
    .$type<ReceiptVatMode>()
    .notNull()
    .default("included"),
  vatRate: integer("vat_rate").notNull().default(7),
  vatAmount: integer("vat_amount").notNull().default(0),
  grandTotal: integer("grand_total").notNull().default(0),
  note: text("note"),
  meta: jsonb("meta").$type<ReceiptMeta | null>(),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const stockReceiptItems = pgTable("stock_receipt_items", {
  id: text("id").primaryKey(),
  receiptId: text("receipt_id")
    .notNull()
    .references(() => stockReceipts.id, { onDelete: "cascade" }),
  ingredientId: text("ingredient_id").references(() => ingredients.id, {
    onDelete: "set null",
  }),
  itemCode: text("item_code"),
  itemName: text("item_name").notNull(),
  warranty: text("warranty"),
  quantity: doublePrecision("quantity").notNull(),
  unit: text("unit").notNull(),
  conversionFactor: doublePrecision("conversion_factor").notNull().default(1),
  unitPrice: integer("unit_price").notNull().default(0),
  discount: integer("discount").notNull().default(0),
  lineTotal: integer("line_total").notNull().default(0),
  lotNo: text("lot_no"),
  expiryDate: text("expiry_date"),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const posAutoDeductions = pgTable("pos_auto_deductions", {
  id: text("id").primaryKey(),
  productId: text("product_id")
    .notNull()
    .references(() => products.id, { onDelete: "cascade" }),
  ingredientId: text("ingredient_id")
    .notNull()
    .references(() => ingredients.id, { onDelete: "cascade" }),
  quantityPerUnit: doublePrecision("quantity_per_unit").notNull().default(1),
  shortLabel: text("short_label").notNull(),
  warehouse: text("warehouse"),
});

export const stockRequisitions = pgTable("stock_requisitions", {
  id: text("id").primaryKey(),
  docNo: text("doc_no").notNull().unique(),
  status: text("status")
    .$type<StockRequisitionStatus>()
    .notNull()
    .default("pending"),
  warehouse: text("warehouse").notNull(),
  destination: text("destination").notNull(),
  requester: text("requester").notNull(),
  requisitionDate: text("requisition_date").notNull(),
  note: text("note").notNull().default(""),
  rejectionReason: text("rejection_reason"),
  rejectedBy: text("rejected_by"),
  rejectedAt: timestamp("rejected_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const stockRequisitionItems = pgTable("stock_requisition_items", {
  id: text("id").primaryKey(),
  requisitionId: text("requisition_id")
    .notNull()
    .references(() => stockRequisitions.id, { onDelete: "cascade" }),
  ingredientId: text("ingredient_id").references(() => ingredients.id, {
    onDelete: "set null",
  }),
  sku: text("sku").notNull().default(""),
  itemName: text("item_name").notNull(),
  quantity: doublePrecision("quantity").notNull(),
  unitName: text("unit_name").notNull(),
  multiplier: doublePrecision("multiplier").notNull().default(1),
  baseUnit: text("base_unit").notNull(),
  unitCost: doublePrecision("unit_cost").notNull().default(0),
  note: text("note").notNull().default(""),
});

export const staffMembers = pgTable("staff_members", {
  id: text("id").primaryKey(),
  code: text("code").notNull().unique(),
  fullName: text("full_name").notNull(),
  nickname: text("nickname").notNull(),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
  role: text("role").$type<StaffRole>().notNull().default("barista"),
  phone: text("phone").notNull().default(""),
  shift: text("shift").$type<StaffShift>().notNull().default("morning"),
  status: text("status").$type<StaffStatus>().notNull().default("active"),
  permissions: jsonb("permissions").$type<StaffPermissionsJson>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
});

export type PosAutoDeductionRecord = typeof posAutoDeductions.$inferSelect;
export type StockRequisitionRecord = typeof stockRequisitions.$inferSelect;
export type StockRequisitionItemRecord =
  typeof stockRequisitionItems.$inferSelect;
export type StaffMemberRecord = typeof staffMembers.$inferSelect;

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
export type PurchaseOrderRecord = typeof purchaseOrders.$inferSelect;
export type PurchaseOrderItemRecord = typeof purchaseOrderItems.$inferSelect;
export type StockReceiptRecord = typeof stockReceipts.$inferSelect;
export type StockReceiptItemRecord = typeof stockReceiptItems.$inferSelect;
