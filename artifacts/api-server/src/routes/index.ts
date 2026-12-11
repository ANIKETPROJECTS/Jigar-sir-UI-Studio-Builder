import { Router, type IRouter } from "express";
import authRouter from "./auth";
import healthRouter from "./health";
import prismRouter from "./prism";
import usersRouter from "./users";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(prismRouter);
router.use(usersRouter);

export default router;
