import { Hono } from "hono";
import { cors } from "hono/cors";
import { categoriesRoute } from "./routes/categories";
import { financeRoute } from "./routes/finance";
import { ingredientsRoute } from "./routes/ingredients";
import { ordersRoute } from "./routes/orders";
import { posWorkspaceRoute } from "./routes/posWorkspace";
import { productsRoute } from "./routes/products";
import { purchaseOrdersRoute } from "./routes/purchaseOrders";
import { receivingRoute } from "./routes/receiving";
import { recipesRoute } from "./routes/recipes";
import { staffRoute } from "./routes/staff";
import { stockWorkspaceRoute } from "./routes/stockWorkspace";
import { uploadsRoute } from "./routes/uploads";

export const app = new Hono<{ Bindings: Env }>()
  .basePath("/api")
  .use(
    "*",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization"],
    }),
  )
  .get("/health", (c) => c.json({ ok: true }))
  .route("/categories", categoriesRoute)
  .route("/finance", financeRoute)
  .route("/ingredients", ingredientsRoute)
  .route("/orders", ordersRoute)
  .route("/products", productsRoute)
  .route("/purchase-orders", purchaseOrdersRoute)
  .route("/receiving", receivingRoute)
  .route("/recipes", recipesRoute)
  .route("/uploads", uploadsRoute)
  .route("/staff", staffRoute)
  .route("/stock-workspace", stockWorkspaceRoute)
  .route("/pos-workspace", posWorkspaceRoute);

export type AppType = typeof app;
