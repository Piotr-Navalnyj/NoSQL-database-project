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

test("OpenAPI paths and methods match all backend routes", async () => {
  const serverSource = await readFile(new URL("src/server.js", backendRoot), "utf8");
  const openApiSource = await readFile(new URL("docs/openapi.json", repoRoot), "utf8");
  const openApi = JSON.parse(openApiSource);

  const routePattern = /app\.(get|post|patch|put|delete)\(\s*"([^"]+)"/g;
  const sourceRoutes = [...serverSource.matchAll(routePattern)].map(([, method, path]) =>
    `${path.replace(/:([A-Za-z0-9_]+)/g, "{$1}")} ${method}`
  ).sort();
  const documentedRoutes = Object.entries(openApi.paths)
    .flatMap(([path, operations]) =>
      Object.keys(operations)
        .filter((method) => ["get", "post", "patch", "put", "delete"].includes(method))
        .map((method) => `${path} ${method}`)
    )
    .sort();

  assert.deepEqual(documentedRoutes, sourceRoutes);
});

test("registration is documented to return a session and excludes admin self-assignment", async () => {
  const serverSource = await readFile(new URL("src/server.js", backendRoot), "utf8");
  const openApi = JSON.parse(await readFile(new URL("docs/openapi.json", repoRoot), "utf8"));
  const register = openApi.paths["/api/auth/register"].post;

  assert.equal(register.responses["201"].content["application/json"].schema.$ref,
    "#/components/schemas/SessionResponse");
  assert.match(serverSource, /res\.status\(201\)\.json\(\{ token, user:/);
  assert.match(serverSource, /requestedCaps\.includes\("admin"\)/);
  assert.doesNotMatch(serverSource, /x-user-id/);
});
