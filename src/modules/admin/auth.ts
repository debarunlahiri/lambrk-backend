import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

const secret = () =>
  process.env.ADMIN_JWT_SECRET || process.env.JWT_SECRET || "default-secret";
const AUDIENCE = "lambrk-admin";

export interface AdminRequest extends Request {
  admin?: { adminId: string; email: string };
}

export const signAdminToken = (adminId: string, email: string): string =>
  jwt.sign({ adminId, email, role: "admin" }, secret(), {
    audience: AUDIENCE,
    expiresIn: (process.env.ADMIN_JWT_EXPIRES_IN || "12h") as any,
  });

export const requireAdmin = (
  req: AdminRequest,
  res: Response,
  next: NextFunction,
): void => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res
      .status(401)
      .json({ success: false, error: "Authorization header required" });
    return;
  }
  try {
    const d = jwt.verify(header.substring(7), secret(), {
      audience: AUDIENCE,
    }) as any;
    if (d.role !== "admin") throw new Error("not admin");
    req.admin = { adminId: d.adminId, email: d.email };
    next();
  } catch {
    res.status(401).json({ success: false, error: "Invalid or expired token" });
  }
};
