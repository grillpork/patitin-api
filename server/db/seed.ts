import { count, eq } from "drizzle-orm";
import { getDb } from "./index";
import {
  ingredients,
  posAutoDeductions,
  productCategories,
  products,
  purchaseOrderItems,
  purchaseOrders,
  staffMembers,
  stockReceiptItems,
  stockReceipts,
  stockRequisitionItems,
  stockRequisitions,
  type IngredientCategory,
  type StaffPermissionsJson,
  type StaffRole,
  type StaffShift,
} from "./schema";

async function seed() {
  const db = getDb();
  const now = new Date();
  const nowIso = now.toISOString();

  const defaultStaff: {
    id: string;
    code: string;
    fullName: string;
    nickname: string;
    username: string;
    password: string;
    role: StaffRole;
    phone: string;
    shift: StaffShift;
    permissions: StaffPermissionsJson;
  }[] = [
    {
      id: "staff-1",
      code: "EMP261227001",
      fullName: "ปิติพงศ์ รัตนากร",
      nickname: "ปิติ",
      username: "admin",
      password: "1234",
      role: "owner",
      phone: "081-234-5678",
      shift: "full",
      permissions: { pos: true, kds: true, stock: true, approve: true, staff: true },
    },
    {
      id: "staff-2",
      code: "EMP261227002",
      fullName: "ณัฐธิดา วงศ์สุวรรณ",
      nickname: "แพร",
      username: "manager",
      password: "1234",
      role: "admin",
      phone: "082-345-6789",
      shift: "full",
      permissions: { pos: true, kds: true, stock: true, approve: true, staff: true },
    },
    {
      id: "staff-3",
      code: "EMP261227003",
      fullName: "ธนกร เจริญสุข",
      nickname: "เจ",
      username: "barista",
      password: "1234",
      role: "barista",
      phone: "083-456-7890",
      shift: "morning",
      permissions: { pos: true, kds: true, stock: false, approve: false, staff: false },
    },
    {
      id: "staff-4",
      code: "EMP261227004",
      fullName: "กัญญาภัค ศรีสวัสดิ์",
      nickname: "มิ้นท์",
      username: "chef",
      password: "1234",
      role: "head-chef",
      phone: "084-567-8901",
      shift: "morning",
      permissions: { pos: false, kds: true, stock: true, approve: true, staff: false },
    },
    {
      id: "staff-5",
      code: "EMP261227005",
      fullName: "วรพล ตั้งใจดี",
      nickname: "ต้น",
      username: "warehouse",
      password: "1234",
      role: "stock",
      phone: "085-678-9012",
      shift: "afternoon",
      permissions: { pos: false, kds: false, stock: true, approve: true, staff: false },
    },
  ];

  for (const member of defaultStaff) {
    await db
      .insert(staffMembers)
      .values({ ...member, status: "active", createdAt: now })
      .onConflictDoNothing();
  }

  const seededItems: {
    id: string;
    sku: string;
    name: string;
    category: IngredientCategory;
    subcategory: string;
    unit: string;
    currentStock: number;
    minStock: number;
    costPerUnit: number;
    location: string;
    units: { name: string; multiplier: number }[];
    warehouses: { warehouse: string; quantity: number; updatedAt: string }[];
  }[] = [
    {
      id: "stk-1",
      sku: "SK261227001",
      name: "ผงมัทฉะอุจิเกรดพิธีการ",
      category: "beverage",
      subcategory: "ชาและมัทฉะ",
      unit: "กระปุก",
      currentStock: 14,
      minStock: 6,
      costPerUnit: 420,
      location: "บาร์เครื่องดื่ม",
      units: [
        { name: "กระปุก", multiplier: 1 },
        { name: "แพ็ก", multiplier: 6 },
        { name: "โหล", multiplier: 12 },
      ],
      warehouses: [
        { warehouse: "คลังหลัก", quantity: 10, updatedAt: nowIso },
        { warehouse: "บาร์เครื่องดื่ม", quantity: 4, updatedAt: nowIso },
      ],
    },
    {
      id: "stk-2",
      sku: "SK261227002",
      name: "นมโอ๊ต Barista 1L",
      category: "beverage",
      subcategory: "นมและไซรัป",
      unit: "กล่อง",
      currentStock: 8,
      minStock: 12,
      costPerUnit: 95,
      location: "ตู้เย็นวัตถุดิบ",
      units: [
        { name: "กล่อง", multiplier: 1 },
        { name: "แพ็ก", multiplier: 6 },
        { name: "ลัง", multiplier: 12 },
      ],
      warehouses: [
        { warehouse: "ตู้เย็นวัตถุดิบ", quantity: 6, updatedAt: nowIso },
        { warehouse: "บาร์เครื่องดื่ม", quantity: 2, updatedAt: nowIso },
      ],
    },
    {
      id: "stk-3",
      sku: "SK261227003",
      name: "เมล็ดกาแฟอาราบิก้าคั่วกลาง",
      category: "beverage",
      subcategory: "กาแฟ",
      unit: "กรัม",
      currentStock: 4500,
      minStock: 2000,
      costPerUnit: 0.72,
      location: "บาร์เครื่องดื่ม",
      units: [
        { name: "กรัม", multiplier: 1 },
        { name: "ถุง", multiplier: 500 },
        { name: "กก.", multiplier: 1000 },
      ],
      warehouses: [
        { warehouse: "คลังหลัก", quantity: 3500, updatedAt: nowIso },
        { warehouse: "บาร์เครื่องดื่ม", quantity: 1000, updatedAt: nowIso },
      ],
    },
    {
      id: "stk-8",
      sku: "SK261227008",
      name: "หลอดดูดรักษ์โลก",
      category: "packaging",
      subcategory: "หลอดและอุปกรณ์เสริม",
      unit: "ชิ้น",
      currentStock: 48,
      minStock: 36,
      costPerUnit: 1.5,
      location: "เคาน์เตอร์หน้าร้าน",
      units: [
        { name: "ชิ้น", multiplier: 1 },
        { name: "แพ็ก", multiplier: 12 },
        { name: "โหล", multiplier: 12 },
      ],
      warehouses: [
        { warehouse: "คลังหลัก", quantity: 36, updatedAt: nowIso },
        { warehouse: "เคาน์เตอร์หน้าร้าน", quantity: 12, updatedAt: nowIso },
      ],
    },
    {
      id: "stk-9",
      sku: "SK261227009",
      name: "แก้ว PET 16 ออนซ์ + ฝาเรียบ",
      category: "packaging",
      subcategory: "แก้วและฝา",
      unit: "ใบ",
      currentStock: 120,
      minStock: 150,
      costPerUnit: 2.8,
      location: "เคาน์เตอร์หน้าร้าน",
      units: [
        { name: "ใบ", multiplier: 1 },
        { name: "แถว", multiplier: 50 },
        { name: "ลัง", multiplier: 500 },
      ],
      warehouses: [
        { warehouse: "คลังหลัก", quantity: 70, updatedAt: nowIso },
        { warehouse: "เคาน์เตอร์หน้าร้าน", quantity: 50, updatedAt: nowIso },
      ],
    },
    {
      id: "stk-13",
      sku: "SK261227010",
      name: "กล่องอาหารคราฟท์ฝาใส 750ml",
      category: "packaging",
      subcategory: "กล่องและถ้วยอาหาร",
      unit: "ใบ",
      currentStock: 120,
      minStock: 50,
      costPerUnit: 4.5,
      location: "โซนครัวสุขภาพ",
      units: [
        { name: "ใบ", multiplier: 1 },
        { name: "แพ็ก", multiplier: 50 },
        { name: "ลัง", multiplier: 300 },
      ],
      warehouses: [
        { warehouse: "คลังหลัก", quantity: 80, updatedAt: nowIso },
        { warehouse: "โซนครัวสุขภาพ", quantity: 40, updatedAt: nowIso },
      ],
    },
    {
      id: "stk-14",
      sku: "SK261227011",
      name: "ชามสลัดพลาสติกใสพร้อมฝา 1000ml",
      category: "packaging",
      subcategory: "กล่องและถ้วยอาหาร",
      unit: "ใบ",
      currentStock: 95,
      minStock: 40,
      costPerUnit: 5.2,
      location: "โซนครัวสุขภาพ",
      units: [
        { name: "ใบ", multiplier: 1 },
        { name: "แพ็ก", multiplier: 50 },
        { name: "ลัง", multiplier: 300 },
      ],
      warehouses: [
        { warehouse: "คลังหลัก", quantity: 60, updatedAt: nowIso },
        { warehouse: "โซนครัวสุขภาพ", quantity: 35, updatedAt: nowIso },
      ],
    },
    {
      id: "stk-15",
      sku: "SK261227012",
      name: "ถ้วยน้ำจิ้ม/น้ำสลัด 2 ออนซ์ + ฝา",
      category: "packaging",
      subcategory: "กล่องและถ้วยอาหาร",
      unit: "ใบ",
      currentStock: 150,
      minStock: 60,
      costPerUnit: 1.2,
      location: "โซนครัวสุขภาพ",
      units: [
        { name: "ใบ", multiplier: 1 },
        { name: "แพ็ก", multiplier: 50 },
        { name: "ลัง", multiplier: 500 },
      ],
      warehouses: [
        { warehouse: "คลังหลัก", quantity: 100, updatedAt: nowIso },
        { warehouse: "โซนครัวสุขภาพ", quantity: 50, updatedAt: nowIso },
      ],
    },
    {
      id: "stk-16",
      sku: "SK261227013",
      name: "ถุงกระดาษหูหิ้วเดลิเวอรี (Grab/LINE MAN)",
      category: "packaging",
      subcategory: "ถุงและอุปกรณ์เดลิเวอรี",
      unit: "ใบ",
      currentStock: 110,
      minStock: 40,
      costPerUnit: 3.5,
      location: "เคาน์เตอร์หน้าร้าน",
      units: [
        { name: "ใบ", multiplier: 1 },
        { name: "แพ็ก", multiplier: 50 },
        { name: "ลัง", multiplier: 250 },
      ],
      warehouses: [
        { warehouse: "คลังหลัก", quantity: 70, updatedAt: nowIso },
        { warehouse: "เคาน์เตอร์หน้าร้าน", quantity: 40, updatedAt: nowIso },
      ],
    },
    {
      id: "stk-17",
      sku: "SK261227014",
      name: "ชุดช้อนส้อมกระดาษรักษ์โลก",
      category: "packaging",
      subcategory: "ถุงและอุปกรณ์เดลิเวอรี",
      unit: "ชุด",
      currentStock: 140,
      minStock: 50,
      costPerUnit: 2,
      location: "เคาน์เตอร์หน้าร้าน",
      units: [
        { name: "ชุด", multiplier: 1 },
        { name: "แพ็ก", multiplier: 50 },
        { name: "ลัง", multiplier: 500 },
      ],
      warehouses: [
        { warehouse: "คลังหลัก", quantity: 90, updatedAt: nowIso },
        { warehouse: "เคาน์เตอร์หน้าร้าน", quantity: 50, updatedAt: nowIso },
      ],
    },
  ];

  for (const item of seededItems) {
    await db
      .insert(ingredients)
      .values({ ...item, createdAt: now, updatedAt: now })
      .onConflictDoNothing();
  }

  const allProducts = await db
    .select({
      id: products.id,
      categoryKind: productCategories.kind,
    })
    .from(products)
    .leftJoin(productCategories, eq(products.categoryId, productCategories.id));

  const existingDeductions = await db.select().from(posAutoDeductions);
  const productsWithRules = new Set(existingDeductions.map((d) => d.productId));

  for (const product of allProducts) {
    if (productsWithRules.has(product.id)) continue;
    if (product.categoryKind === "food") {
      await db.insert(posAutoDeductions).values([
        {
          id: crypto.randomUUID(),
          productId: product.id,
          ingredientId: "stk-13",
          quantityPerUnit: 1,
          shortLabel: "กล่องอาหาร",
          warehouse: "โซนครัวสุขภาพ",
        },
        {
          id: crypto.randomUUID(),
          productId: product.id,
          ingredientId: "stk-17",
          quantityPerUnit: 1,
          shortLabel: "ช้อนส้อม",
          warehouse: "เคาน์เตอร์หน้าร้าน",
        },
      ]);
    } else {
      await db.insert(posAutoDeductions).values([
        {
          id: crypto.randomUUID(),
          productId: product.id,
          ingredientId: "stk-9",
          quantityPerUnit: 1,
          shortLabel: "แก้ว+ฝา",
          warehouse: "เคาน์เตอร์หน้าร้าน",
        },
        {
          id: crypto.randomUUID(),
          productId: product.id,
          ingredientId: "stk-8",
          quantityPerUnit: 1,
          shortLabel: "หลอด",
          warehouse: "เคาน์เตอร์หน้าร้าน",
        },
      ]);
    }
  }

  const poCount = (await db.select({ value: count() }).from(purchaseOrders))[0]?.value ?? 0;
  if (poCount === 0) {
    await db.insert(purchaseOrders).values({
      id: "po-seed-1",
      poNumber: "PO261227001",
      status: "ordered",
      orderDate: "2026-12-27",
      expectedDate: "2026-12-29",
      supplierName: "บริษัท มัทฉะอิมพอร์ต จำกัด",
      subtotal: 4920,
      grandTotal: 4920,
      note: "สั่งเติมสต็อกประจำสัปดาห์",
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(purchaseOrderItems).values([
      {
        id: "poi-seed-1",
        purchaseOrderId: "po-seed-1",
        ingredientId: "stk-1",
        itemName: "ผงมัทฉะอุจิเกรดพิธีการ",
        quantity: 1,
        unit: "แพ็ก",
        unitPrice: 2520,
        lineTotal: 2520,
        sortOrder: 0,
      },
      {
        id: "poi-seed-2",
        purchaseOrderId: "po-seed-1",
        ingredientId: "stk-2",
        itemName: "นมโอ๊ต Barista 1L",
        quantity: 2,
        unit: "ลัง",
        unitPrice: 1200,
        lineTotal: 2400,
        sortOrder: 1,
      },
    ]);
  }

  const recCount = (await db.select({ value: count() }).from(stockReceipts))[0]?.value ?? 0;
  if (recCount === 0) {
    await db.insert(stockReceipts).values({
      id: "rec-seed-1",
      receiptNumber: "REC261227001",
      status: "draft",
      documentDate: "2026-12-27",
      supplierName: "บจก. อีโคแพ็คเกจจิ้ง ไทย",
      referenceNo: "PO261227001",
      subtotal: 1400,
      grandTotal: 1400,
      note: "รอตรวจนับและรับเข้าคลัง",
      meta: { warehouse: "คลังหลัก", documentType: "pending" },
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(stockReceiptItems).values({
      id: "reci-seed-1",
      receiptId: "rec-seed-1",
      ingredientId: "stk-9",
      itemCode: "SK261227009",
      itemName: "แก้ว PET 16 ออนซ์ + ฝาเรียบ",
      quantity: 10,
      unit: "แถว",
      conversionFactor: 50,
      unitPrice: 140,
      lineTotal: 1400,
      lotNo: "L-261227",
      sortOrder: 0,
    });
  }

  const reqCount = (await db.select({ value: count() }).from(stockRequisitions))[0]?.value ?? 0;
  if (reqCount === 0) {
    await db.insert(stockRequisitions).values({
      id: "ro-seed-1",
      docNo: "RO261227001",
      status: "pending",
      warehouse: "คลังหลัก",
      destination: "บาร์เครื่องดื่ม",
      requester: "ธนกร เจริญสุข (เจ)",
      requisitionDate: "2026-12-27",
      note: "เบิกเติมหน้าบาร์รอบบ่าย",
      createdAt: now,
    });
    await db.insert(stockRequisitionItems).values({
      id: "roi-seed-1",
      requisitionId: "ro-seed-1",
      ingredientId: "stk-8",
      sku: "SK261227008",
      itemName: "หลอดดูดรักษ์โลก",
      quantity: 2,
      unitName: "แพ็ก",
      multiplier: 12,
      baseUnit: "ชิ้น",
      unitCost: 1.5,
      note: "",
    });
  }

  const summary = {
    staff_members: (await db.select({ value: count() }).from(staffMembers))[0]?.value ?? 0,
    ingredients: (await db.select({ value: count() }).from(ingredients))[0]?.value ?? 0,
    products: (await db.select({ value: count() }).from(products))[0]?.value ?? 0,
    pos_auto_deductions: (await db.select({ value: count() }).from(posAutoDeductions))[0]?.value ?? 0,
    purchase_orders: (await db.select({ value: count() }).from(purchaseOrders))[0]?.value ?? 0,
    stock_receipts: (await db.select({ value: count() }).from(stockReceipts))[0]?.value ?? 0,
    stock_requisitions: (await db.select({ value: count() }).from(stockRequisitions))[0]?.value ?? 0,
  };
  console.log(JSON.stringify(summary, null, 2));
}

seed();
