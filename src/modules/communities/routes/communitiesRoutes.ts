import { Router } from "express";
import {
  createCommunity,
  getCommunityByName,
  listCommunities,
  banUserFromCommunity,
} from "../controllers/communitiesController";
import { authenticate } from "../../../middleware/authenticate";

const router = Router();

router.post("/", authenticate, createCommunity);
router.get("/:name", getCommunityByName);
router.get("/", listCommunities);
router.post("/:id/ban", authenticate, banUserFromCommunity);

export default router;
