import "dotenv/config";

// Accept "curatorsrow.com" as well as "https://curatorsrow.com".
const raw = (process.env.BASE_URL ?? "http://localhost:3000").trim().replace(/\/+$/, "");
export const BASE_URL = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;

// Curators Row is paused (Dec 2026): visitors see one quiet page, and the daily follower email is held.
// Set PAUSED=off to reopen it. Nothing is deleted.
export const PAUSED = (process.env.PAUSED ?? "on").trim().toLowerCase() !== "off";
