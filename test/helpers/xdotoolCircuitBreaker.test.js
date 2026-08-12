const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const childProcess = require("node:child_process");

const clipboardModulePath = require.resolve("../../src/helpers/clipboard");

const originalLoad = Module._load;

function loadClipboardManager({ spawnSync } = {}) {
  delete require.cache[clipboardModulePath];

  Module._load = function loadWithMocks(request, parent, isMain) {
    if (request === "electron") {
      return {
        clipboard: {
          readText: () => "",
          availableFormats: () => [],
        },
        systemPreferences: {
          isTrustedAccessibilityClient: () => true,
        },
      };
    }
    if (request === "child_process" && spawnSync) {
      return { ...childProcess, spawnSync };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    return require("../../src/helpers/clipboard");
  } finally {
    Module._load = originalLoad;
  }
}

function createSpawnSync(calls, xdotoolResult) {
  return function fakeSpawnSync(command, args = []) {
    calls.push({ command, args });
    if (command === "xdotool") {
      return xdotoolResult;
    }
    return { status: 0, signal: null, stdout: Buffer.from(""), stderr: Buffer.from("") };
  };
}

const xdotoolCalls = (calls) => calls.filter((c) => c.command === "xdotool");

test("xdotool is disabled for the session after dying by signal", () => {
  const calls = [];
  const ClipboardManager = loadClipboardManager({
    spawnSync: createSpawnSync(calls, {
      status: null,
      signal: "SIGABRT",
      stdout: Buffer.from(""),
      stderr: Buffer.from(""),
    }),
  });
  const manager = new ClipboardManager();

  const first = manager._runXdotool(["getactivewindow"]);
  assert.equal(first, null);
  assert.equal(xdotoolCalls(calls).length, 1);
  assert.equal(manager._xdotoolBroken, true);

  const second = manager._runXdotool(["getactivewindow", "getwindowclassname"]);
  assert.equal(second, null);
  assert.equal(xdotoolCalls(calls).length, 1, "must not spawn xdotool again after a signal death");
});

test("healthy xdotool results pass through and keep xdotool enabled", () => {
  const calls = [];
  const ClipboardManager = loadClipboardManager({
    spawnSync: createSpawnSync(calls, {
      status: 0,
      signal: null,
      stdout: Buffer.from("12345\n"),
      stderr: Buffer.from(""),
    }),
  });
  const manager = new ClipboardManager();

  const first = manager._runXdotool(["getactivewindow"]);
  assert.equal(first.status, 0);
  assert.equal(first.stdout.toString().trim(), "12345");
  assert.ok(!manager._xdotoolBroken);

  const second = manager._runXdotool(["getactivewindow"]);
  assert.equal(second.status, 0);
  assert.equal(xdotoolCalls(calls).length, 2, "healthy xdotool keeps being spawned");
});

const selectionManagerPath = require.resolve("../../src/helpers/selectionManager");

function loadSelectionManager({ execFile, spawn } = {}) {
  delete require.cache[selectionManagerPath];

  Module._load = function loadWithMocks(request, parent, isMain) {
    if (request === "electron") {
      return { clipboard: { readText: () => "", writeText: () => {} } };
    }
    if (request === "child_process" && (execFile || spawn)) {
      return {
        ...childProcess,
        ...(execFile ? { execFile } : {}),
        ...(spawn ? { spawn } : {}),
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    return require("../../src/helpers/selectionManager");
  } finally {
    Module._load = originalLoad;
  }
}

test("selectionManager reports xdotool signal deaths and stops probing", async () => {
  const calls = [];
  const SelectionManager = loadSelectionManager({
    execFile(command, args, opts, callback) {
      calls.push({ command, args });
      if (command === "xdotool" && args[0] === "getactivewindow") {
        return process.nextTick(() => callback(null, "6291459\n", ""));
      }
      if (command === "xdotool") {
        const error = new Error("xdotool was killed");
        error.signal = "SIGABRT";
        error.killed = true;
        return process.nextTick(() => callback(error, "", ""));
      }
      return process.nextTick(() => callback(new Error(`unexpected: ${command}`), "", ""));
    },
  });

  const clipboardManager = {
    _xdotoolBroken: false,
    commandExists: (cmd) => cmd === "xdotool",
    _isWayland: () => false,
    resolveLinuxFastPasteBinary: () => null,
    xdotoolUsable() {
      return !this._xdotoolBroken;
    },
    markXdotoolBroken() {
      this._xdotoolBroken = true;
    },
  };

  const previousDisplay = process.env.DISPLAY;
  process.env.DISPLAY = ":0";
  try {
    const manager = new SelectionManager({
      clipboardManager,
      textEditMonitor: {},
      platform: "linux",
    });

    const target = await manager._getLinuxTarget();
    assert.equal(target.kind, "x11-window");
    assert.equal(target.windowClass, null, "class probe failed, so class is unknown");
    assert.equal(clipboardManager._xdotoolBroken, true, "signal death must be reported");
    const callsAfterFirst = xdotoolCalls(calls).length;

    await manager._getLinuxTarget();
    assert.equal(
      xdotoolCalls(calls).length,
      callsAfterFirst,
      "must not spawn xdotool again once the breaker is tripped"
    );
  } finally {
    if (previousDisplay === undefined) delete process.env.DISPLAY;
    else process.env.DISPLAY = previousDisplay;
  }
});

test("Wayland target capture pays the AT-SPI scan at most once", async () => {
  const spawns = [];
  const { EventEmitter } = require("node:events");
  const SelectionManager = loadSelectionManager({
    execFile(command, args, opts, callback) {
      return process.nextTick(() => callback(new Error(`unexpected execFile: ${command}`), "", ""));
    },
    spawn(command, args) {
      spawns.push({ command, args });
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      process.nextTick(() => child.emit("close", 1));
      return child;
    },
  });

  const clipboardManager = {
    commandExists: () => false,
    _isWayland: () => true,
    resolveLinuxFastPasteBinary: () => "/fake/linux-fast-paste",
    xdotoolUsable: () => true,
    markXdotoolBroken: () => {},
  };

  const manager = new SelectionManager({
    clipboardManager,
    textEditMonitor: {},
    platform: "linux",
  });

  await manager._getLinuxTarget();
  const atspiScans = spawns.filter((s) => s.args?.includes("--atspi-target"));
  assert.equal(
    atspiScans.length,
    1,
    "a failed AT-SPI scan must not be retried in the same capture"
  );
});

test("ordinary non-zero exits do not trip the breaker", () => {
  const calls = [];
  const ClipboardManager = loadClipboardManager({
    spawnSync: createSpawnSync(calls, {
      status: 1,
      signal: null,
      stdout: Buffer.from(""),
      stderr: Buffer.from("XGetInputFocus failed\n"),
    }),
  });
  const manager = new ClipboardManager();

  const first = manager._runXdotool(["getactivewindow"]);
  assert.equal(first.status, 1);
  assert.ok(!manager._xdotoolBroken, "a clean non-zero exit is not a crash");

  manager._runXdotool(["getactivewindow"]);
  assert.equal(xdotoolCalls(calls).length, 2);
});
