import { Router } from "express";
import {
  createCommunity,
  getCommunityByName,
  listCommunities,
  banUserFromCommunity,
  joinCommunity,
  leaveCommunity,
} from "../controllers/communitiesController";
import { authenticate, optionalAuthenticate } from "../../../middleware/authenticate";

const router = Router();

router.post("/", authenticate, createCommunity);
router.get("/:name", optionalAuthenticate, getCommunityByName);
router.get("/", optionalAuthenticate, listCommunities);
router.post("/:id/subscribe", authenticate, joinCommunity);
router.post("/:id/unsubscribe", authenticate, leaveCommunity);
router.post("/:id/ban", authenticate, banUserFromCommunity);

export default router;
