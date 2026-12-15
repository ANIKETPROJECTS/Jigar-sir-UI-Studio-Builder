import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { getPrismSqlPool } from "../lib/prism-sql";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

router.get("/readyz", async (_req, res) => {
  const pool = getPrismSqlPool();
  if (!pool) {
    res.status(503).json({ status: "not_ready" });
    return;
  }

  try {
    await pool.request().query("SELECT 1 AS ready");
    res.json({ status: "ok" });
  } catch {
    res.status(503).json({ status: "not_ready" });
  }
});

export default router;
