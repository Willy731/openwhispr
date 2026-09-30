// Closing the control panel only hides it to the tray, so tools outside the app
// (the desktop entry's Quit action, GPU-mode switching) need another way to run a
// real quit. They launch a second instance with --quit: the single-instance lock
// forwards its argv to the primary, which then quits through before-quit and stops
// every sidecar (whisper-server, llama-server, qdrant, ...).
const QUIT_FLAG = "--quit";

function isQuitRequest(argv) {
  return Array.isArray(argv) && argv.includes(QUIT_FLAG);
}

module.exports = { QUIT_FLAG, isQuitRequest };
