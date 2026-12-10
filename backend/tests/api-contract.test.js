import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const backendRoot = new URL("../", import.meta.url);
const repoRoot = new URL("../../", import.meta.url);

test("MongoDB listings schema uses valid bsonType and enums", async () => {
  const schemaSource = await readFile(new URL("database/mongo/autoportalas.js", repoRoot), "utf8");

  assert.doesNotMatch(schemaSource, /bsonType:\s*(?:FUELS|GEARBOXES|BODY_TYPES|DRIVETRAINS)\b/);
  assert.match(schemaSource, /fuel:\s*\{\s*bsonType:\s*"string",\s*enum:\s*FUELS\s*\}/);
  assert.match(schemaSource, /gearbox:\s*\{\s*bsonType:\s*"string",\s*enum:\s*GEARBOXES\s*\}/);
  assert.match(schemaSource, /bodyType:\s*\{\s*bsonType:\s*"string",\s*enum:\s*BODY_TYPES\s*\}/);
  assert.match(schemaSource, /drivetrain:\s*\{\s*bsonType:\s*"string",\s*enum:\s*DRIVETRAINS\s*\}/);
});

test("OpenAPI document is valid JSON and documents core API routes", async () => {
  const openApiSource = await readFile(new URL("docs/openapi.json", repoRoot), "utf8");
  const openApi = JSON.parse(openApiSource);

  assert.equal(openApi.openapi, "3.0.3");
  assert.ok(openApi.paths);

  for (const path of [
    "/api/health",
    "/api/auth/register",
    "/api/auth/login",
    "/api/listings",
    "/api/listings/{id}",
    "/api/favorites",
    "/api/conversations",
    "/api/listings/{id}/report",
    "/api/analytics/overview",
    "/api/admin/reports"
  ]) {
    assert.ok(openApi.paths[path], `Missing OpenAPI path: ${path}`);
  }
});

test("documented core routes exist in backend source", async () => {
  const serverSource = await readFile(new URL("src/server.js", backendRoot), "utf8");

  for (const route of [
    "/api/health",
    "/api/auth/register",
    "/api/auth/login",
    "/api/listings",
    "/api/favorites",
    "/api/conversations",
    "/api/listings/:id/report",
    "/api/analytics/overview",
    "/api/admin/reports"
  ]) {
    assert.ok(serverSource.includes(`"${route}`) || serverSource.includes(`"${route}/`),
      `Route missing from server source: ${route}`);
  }
});
