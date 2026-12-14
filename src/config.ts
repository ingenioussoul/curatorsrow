import "dotenv/config";

// Accept "curatorsrow.com" as well as "https://curatorsrow.com".
const raw = (process.env.BASE_URL ?? "http://localhost:3000").trim().replace(/\/+$/, "");
export const BASE_URL = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
