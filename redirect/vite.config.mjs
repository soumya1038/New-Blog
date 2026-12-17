import { createRequire } from 'module';
import react from '@vitejs/plugin-react';
import { transform } from 'esbuild';
import { defineConfig, loadEnv, normalizePath } from 'vite';

const require = createRequire(import.meta.url);
const { allowedClientEnvKeys, scrubClientEnv } = require('./scripts/scrubClientEnv');
const srcJsFileRE = /\/src\/.*\.js$/;

const jsxInJsPlugin = (mode) => ({
  name: 'new-blog:jsx-in-js',
  enforce: 'pre',
  async transform(code, id) {
    const [filepath] = id.split('?');
    if (!srcJsFileRE.test(normalizePath(filepath))) {
      return null;
    }

    const result = await transform(code, {
      loader: 'jsx',
      jsx: 'automatic',
      jsxDev: mode !== 'production',
      sourcefile: filepath,
      sourcemap: true,
      target: 'es2020',
    });

    return {
      code: result.code,
      map: result.map || null,
    };
  },
});

const URL_ENV_PROTOCOLS = {
  REACT_APP_API_URL: ['http:', 'https:'],
  REACT_APP_SITE_URL: ['http:', 'https:'],
  REACT_APP_WHISPER_PROXY_WS_URL: ['ws:', 'wss:'],
  REACT_APP_LIVEKIT_WS_URL: ['ws:', 'wss:'],
};

const sanitizeClientEnvValue = (key, rawValue) => {
  const value = String(rawValue || '').trim();
  const allowedProtocols = URL_ENV_PROTOCOLS[key];
  if (!allowedProtocols) return rawValue || '';
  if (!value) return '';
  if (/^(false|true|null|undefined|none|off|nan|0|1)$/i.test(value)) {
    console.warn(`[vite] Ignoring invalid ${key}="${value}"; falling back to same-origin default.`);
    return '';
  }
  try {
    const parsed = new URL(value);
    if (!allowedProtocols.includes(parsed.protocol) || !parsed.hostname) {
      console.warn(`[vite] Ignoring invalid ${key}="${value}"; falling back to same-origin default.`);
      return '';
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    console.warn(`[vite] Ignoring invalid ${key}="${value}"; falling back to same-origin default.`);
    return '';
  }
};

const buildClientEnvDefinitions = (mode) => {
  scrubClientEnv();
  const loadedEnv = loadEnv(mode, process.cwd(), '');
  const env = { ...loadedEnv, ...process.env };
  const nodeEnv = mode === 'production' ? 'production' : 'development';
  const definitions = {
    'process.env.NODE_ENV': JSON.stringify(nodeEnv),
    'process.env.PUBLIC_URL': JSON.stringify(''),
    'process.env.npm_package_version': JSON.stringify(process.env.npm_package_version || ''),
  };

  allowedClientEnvKeys.forEach((key) => {
    definitions[`process.env.${key}`] = JSON.stringify(sanitizeClientEnvValue(key, env[key]));
  });

  return definitions;
};

export default defineConfig(({ mode }) => ({
  plugins: [
    jsxInJsPlugin(mode),
    react({
      include: /\.(js|jsx|ts|tsx)$/,
    }),
  ],
  define: buildClientEnvDefinitions(mode),
  publicDir: 'public',
  oxc: {
    include: /src\/.*\.(js|jsx|ts|tsx)$/,
    exclude: /node_modules/,
    jsx: {
      runtime: 'automatic',
      development: mode !== 'production',
    },
  },
  server: {
    port: 3000,
    strictPort: false,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
      '/socket.io': {
        target: 'http://localhost:5000',
        changeOrigin: true,
        ws: true,
      },
      '/uploads': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
  preview: {
    port: 3000,
    strictPort: false,
  },
  build: {
    outDir: 'build',
    sourcemap: false,
    emptyOutDir: true,
    rolldownOptions: {
      moduleTypes: {
        '.js': 'jsx',
      },
    },
  },
  test: {
    environment: 'node',
    globals: true,
  },
}));
