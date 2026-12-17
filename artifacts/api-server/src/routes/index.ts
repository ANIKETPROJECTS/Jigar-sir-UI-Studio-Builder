import { Router, type IRouter } from "express";
import authRouter from "./auth";
import healthRouter from "./health";
import prismRouter from "./prism";
import usersRouter from "./users";
import prismActivityRouter from "./prism-activity";
import prismAnalyticsRouter from "./prism-analytics";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(prismRouter);
router.use(usersRouter);
router.use(prismActivityRouter);
router.use(prismAnalyticsRouter);

export default router;
