const test = require("node:test");
const assert = require("node:assert/strict");
const { getMonitorApiResponse } = require("../monitoring");

test("monitor account reads only synthetic data for supported API routes", () => {
    const result = getMonitorApiResponse("GET", "/api/case_info");

    assert.equal(result.status, 200);
    assert.equal(result.body.data.name, "監控測試個案小安");
});

test("monitor account receives synthetic module data without real file links", () => {
    const result = getMonitorApiResponse("GET", "/api/iep");

    assert.equal(result.status, 200);
    assert.match(result.body.data[0].filename, /虛構資料/);
    assert.equal(result.body.data[0].file_link, "#");
});

test("monitor account cannot write or read APIs outside the synthetic allowlist", () => {
    const writeResult = getMonitorApiResponse("POST", "/api/messages");
    const unknownResult = getMonitorApiResponse("GET", "/api/private-data");

    assert.equal(writeResult.status, 403);
    assert.equal(unknownResult.status, 404);
});
