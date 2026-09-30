const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../../src/helpers/quitRequest.js");

// External tools (the desktop "Quit" action, GPU-mode switching) quit the running
// instance by launching a second one with --quit; the single-instance lock hands
// that argv to the primary, which must run its normal teardown (sidecars included).
test("a launch carrying --quit is a quit request", async () => {
  const { isQuitRequest, QUIT_FLAG } = await load();
  assert.equal(QUIT_FLAG, "--quit");
  assert.equal(
    isQuitRequest([
      "/opt/electron",
      "--ozone-platform=x11",
      "/home/u/openwhispr",
      "--quit",
    ]),
    true
  );
});

test("ordinary launches and look-alike arguments are not quit requests", async () => {
  const { isQuitRequest } = await load();
  assert.equal(isQuitRequest(["/opt/electron", "/home/u/openwhispr"]), false);
  assert.equal(isQuitRequest(["/opt/electron", "openwhispr://quit"]), false);
  assert.equal(isQuitRequest(["/opt/electron", "--quiet"]), false);
  assert.equal(isQuitRequest(["/opt/electron", "--quit-after=5"]), false);
  assert.equal(isQuitRequest(undefined), false);
});
