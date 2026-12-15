const jwt = require("jsonwebtoken");
const JWT_SECRET = process.env.JWT_SECRET;
const EFFECTIVE_JWT_SECRET = JWT_SECRET || "dev-insecure-jwt-secret";

if (process.env.NODE_ENV === "production" && !JWT_SECRET) {
  throw new Error("JWT_SECRET is required in production");
}

/** Verifies a JWT and returns its payload, or throws. Shared by HTTP and Socket.io auth. */
function verifyToken(token) {
  return jwt.verify(token, EFFECTIVE_JWT_SECRET);
}

function auth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader) return res.status(401).json({ error: "Unauthorized" });

  const token = authHeader.split(" ")[1];
  try {
    const decoded = verifyToken(token);
    req.userId = decoded.id;
    next();
  } catch {
    res.status(401).json({ error: "Invalid token" });
  }
}

module.exports = auth;
module.exports.verifyToken = verifyToken;
