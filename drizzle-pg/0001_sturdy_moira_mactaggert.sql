CREATE TABLE "pos_auto_deductions" (
	"id" text PRIMARY KEY NOT NULL,
	"product_id" text NOT NULL,
	"ingredient_id" text NOT NULL,
	"quantity_per_unit" double precision DEFAULT 1 NOT NULL,
	"short_label" text NOT NULL,
	"warehouse" text
);
--> statement-breakpoint
CREATE TABLE "staff_members" (
	"id" text PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"full_name" text NOT NULL,
	"nickname" text NOT NULL,
	"username" text NOT NULL,
	"password" text NOT NULL,
	"role" text DEFAULT 'barista' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"shift" text DEFAULT 'morning' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"permissions" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "staff_members_code_unique" UNIQUE("code"),
	CONSTRAINT "staff_members_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE "stock_requisition_items" (
	"id" text PRIMARY KEY NOT NULL,
	"requisition_id" text NOT NULL,
	"ingredient_id" text,
	"sku" text DEFAULT '' NOT NULL,
	"item_name" text NOT NULL,
	"quantity" double precision NOT NULL,
	"unit_name" text NOT NULL,
	"multiplier" double precision DEFAULT 1 NOT NULL,
	"base_unit" text NOT NULL,
	"unit_cost" double precision DEFAULT 0 NOT NULL,
	"note" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_requisitions" (
	"id" text PRIMARY KEY NOT NULL,
	"doc_no" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"warehouse" text NOT NULL,
	"destination" text NOT NULL,
	"requester" text NOT NULL,
	"requisition_date" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"rejection_reason" text,
	"rejected_by" text,
	"rejected_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "stock_requisitions_doc_no_unique" UNIQUE("doc_no")
);
--> statement-breakpoint
ALTER TABLE "ingredients" ALTER COLUMN "cost_per_unit" SET DATA TYPE double precision;--> statement-breakpoint
ALTER TABLE "ingredients" ADD COLUMN "sku" text;--> statement-breakpoint
ALTER TABLE "ingredients" ADD COLUMN "subcategory" text;--> statement-breakpoint
ALTER TABLE "ingredients" ADD COLUMN "location" text DEFAULT 'คลังหลัก' NOT NULL;--> statement-breakpoint
ALTER TABLE "ingredients" ADD COLUMN "units" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "ingredients" ADD COLUMN "warehouses" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "completed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "queue_number" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "queue_status" text DEFAULT 'queued';--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "channel" text DEFAULT 'walk-in';--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "deductions" jsonb DEFAULT '[]'::jsonb;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "ready_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "action_label" text DEFAULT 'ปรับปรุงสต็อก' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "document_no" text DEFAULT '-' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "warehouse" text DEFAULT 'คลังหลัก' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "supplier_or_ref" text DEFAULT '-' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "actor" text DEFAULT 'ระบบ' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "input_quantity" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "input_unit" text DEFAULT 'ชิ้น' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "base_unit" text DEFAULT 'ชิ้น' NOT NULL;--> statement-breakpoint
ALTER TABLE "pos_auto_deductions" ADD CONSTRAINT "pos_auto_deductions_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_auto_deductions" ADD CONSTRAINT "pos_auto_deductions_ingredient_id_ingredients_id_fk" FOREIGN KEY ("ingredient_id") REFERENCES "public"."ingredients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_requisition_items" ADD CONSTRAINT "stock_requisition_items_requisition_id_stock_requisitions_id_fk" FOREIGN KEY ("requisition_id") REFERENCES "public"."stock_requisitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_requisition_items" ADD CONSTRAINT "stock_requisition_items_ingredient_id_ingredients_id_fk" FOREIGN KEY ("ingredient_id") REFERENCES "public"."ingredients"("id") ON DELETE set null ON UPDATE no action;