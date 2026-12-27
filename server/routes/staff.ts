import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db";
import {
  staffMembers,
  type StaffPermissionsJson,
  type StaffRole,
  type StaffShift,
  type StaffStatus,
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

function serializeStaff(row: typeof staffMembers.$inferSelect) {
  return {
    id: row.id,
    code: row.code,
    fullName: row.fullName,
    nickname: row.nickname,
    username: row.username,
    role: row.role,
    phone: row.phone,
    shift: row.shift,
    status: row.status,
    permissions: row.permissions,
    createdAt: row.createdAt.toISOString(),
  };
}

export const staffRoute = new Hono<{ Bindings: Env }>()
  .get("/", async (c) => {
    const db = getDb(c.env);
    const rows = await db
      .select()
      .from(staffMembers)
      .orderBy(desc(staffMembers.createdAt));
    return c.json({ staff: rows.map(serializeStaff) });
  })
  .post("/login", async (c) => {
    const body = (await c.req.json()) as {
      username?: string;
      password?: string;
    };
    const username = (body.username ?? "").trim().toLowerCase();
    const password = (body.password ?? "").trim();
    if (!username || !password) {
      return c.json({ error: "กรุณากรอกชื่อผู้ใช้และรหัสผ่าน" }, 400);
    }

    const db = getDb(c.env);
    const rows = await db
      .select()
      .from(staffMembers)
      .where(eq(staffMembers.username, username));
    const found = rows[0];
    if (!found || found.password !== password) {
      return c.json({ error: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" }, 401);
    }
    if (found.status === "inactive") {
      return c.json(
        { error: "บัญชีพนักงานนี้ถูกปิดใช้งาน กรุณาติดต่อผู้ดูแลร้าน" },
        403,
      );
    }
    return c.json({ staff: serializeStaff(found) });
  })
  .post("/", async (c) => {
    const body = (await c.req.json()) as {
      fullName?: string;
      nickname?: string;
      username?: string;
      password?: string;
      role?: StaffRole;
      phone?: string;
      shift?: StaffShift;
      status?: StaffStatus;
      permissions?: StaffPermissionsJson;
    };
    const fullName = (body.fullName ?? "").trim();
    const username = (body.username ?? "").trim().toLowerCase();
    const password = (body.password ?? "").trim();
    if (!fullName) {
      return c.json({ error: "กรุณากรอกชื่อ-นามสกุลพนักงาน" }, 400);
    }
    if (!username) {
      return c.json({ error: "กรุณากำหนดชื่อผู้ใช้สำหรับเข้าสู่ระบบ" }, 400);
    }
    if (password.length < 4) {
      return c.json({ error: "กรุณากำหนดรหัสผ่านอย่างน้อย 4 ตัวอักษร" }, 400);
    }

    const db = getDb(c.env);
    const all = await db.select().from(staffMembers);
    if (all.some((item) => item.username.toLowerCase() === username)) {
      return c.json({ error: `ชื่อผู้ใช้ "${username}" ถูกใช้งานแล้ว` }, 409);
    }

    const [created] = await db
      .insert(staffMembers)
      .values({
        id: crypto.randomUUID(),
        code: generateDateCode(
          "EMP",
          all.map((item) => item.code),
        ),
        fullName,
        nickname: (body.nickname ?? "").trim() || fullName.split(" ")[0] || fullName,
        username,
        password,
        role: body.role ?? "barista",
        phone: (body.phone ?? "").trim(),
        shift: body.shift ?? "morning",
        status: body.status ?? "active",
        permissions: body.permissions ?? {
          pos: true,
          kds: true,
          stock: false,
          approve: false,
          staff: false,
        },
      })
      .returning();

    return c.json({ staff: serializeStaff(created) }, 201);
  })
  .patch("/:id", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json()) as {
      fullName?: string;
      nickname?: string;
      username?: string;
      password?: string;
      role?: StaffRole;
      phone?: string;
      shift?: StaffShift;
      status?: StaffStatus;
      permissions?: StaffPermissionsJson;
    };
    const db = getDb(c.env);
    const existingRows = await db
      .select()
      .from(staffMembers)
      .where(eq(staffMembers.id, id));
    const current = existingRows[0];
    if (!current) {
      return c.json({ error: "ไม่พบข้อมูลพนักงาน" }, 404);
    }

    const fullName = (body.fullName ?? current.fullName).trim();
    const username = (body.username ?? current.username).trim().toLowerCase();
    const nextPassword = (body.password ?? "").trim();
    if (nextPassword.length > 0 && nextPassword.length < 4) {
      return c.json({ error: "รหัสผ่านใหม่ต้องมีอย่างน้อย 4 ตัวอักษร" }, 400);
    }

    const all = await db.select().from(staffMembers);
    if (
      all.some(
        (item) => item.id !== id && item.username.toLowerCase() === username,
      )
    ) {
      return c.json({ error: `ชื่อผู้ใช้ "${username}" ถูกใช้งานแล้ว` }, 409);
    }

    const [updated] = await db
      .update(staffMembers)
      .set({
        fullName,
        nickname: (body.nickname ?? current.nickname).trim() || fullName,
        username,
        password: nextPassword || current.password,
        role: body.role ?? current.role,
        phone: (body.phone ?? current.phone).trim(),
        shift: body.shift ?? current.shift,
        status: body.status ?? current.status,
        permissions: body.permissions ?? current.permissions,
      })
      .where(eq(staffMembers.id, id))
      .returning();

    return c.json({ staff: serializeStaff(updated) });
  })
  .patch("/:id/toggle-status", async (c) => {
    const id = c.req.param("id");
    const db = getDb(c.env);
    const rows = await db
      .select()
      .from(staffMembers)
      .where(eq(staffMembers.id, id));
    const current = rows[0];
    if (!current) {
      return c.json({ error: "ไม่พบข้อมูลพนักงาน" }, 404);
    }
    const nextStatus: StaffStatus =
      current.status === "active" ? "inactive" : "active";
    const [updated] = await db
      .update(staffMembers)
      .set({ status: nextStatus })
      .where(eq(staffMembers.id, id))
      .returning();
    return c.json({ staff: serializeStaff(updated) });
  })
  .delete("/:id", async (c) => {
    const id = c.req.param("id");
    const db = getDb(c.env);
    const rows = await db
      .select()
      .from(staffMembers)
      .where(eq(staffMembers.id, id));
    if (rows[0]?.username === "admin") {
      return c.json({ error: "ไม่สามารถลบบัญชีผู้ดูแลหลักได้" }, 400);
    }
    await db.delete(staffMembers).where(eq(staffMembers.id, id));
    return c.json({ ok: true });
  });
