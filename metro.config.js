const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Keep native build outputs out of Metro's file map and watcher.
config.resolver.blockList.push(
  /[\\/]android[\\/](?:\.gradle|\.kotlin|build|app[\\/](?:build|\.cxx))(?:[\\/]|$)/,
);

// One worker runs transforms in Metro itself, avoiding separate Node processes.
if (process.platform === 'win32') {
  config.maxWorkers = 1;
}

// expo-sqlite on web runs wa-sqlite: bundle its .wasm and serve the isolation headers it needs.
config.resolver.assetExts.push('wasm');
config.server.enhanceMiddleware = (middleware) => (req, res, next) => {
  res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  middleware(req, res, next);
};

module.exports = config;
