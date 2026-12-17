import { createRequire } from 'module';
import react from '@vitejs/plugin-react';
import { transform } from 'esbuild';
import { defineConfig, loadEnv, normalizePath } from 'vite';

const require = createRequire(import.meta.url);
const { allowedClientEnvKeys, publicChatFlagEnvKeys, scrubClientEnv } = require('./scripts/scrubClientEnv');
const srcJsFileRE = /\/src\/.*\.js$/;

const jsxInJsPlugin = () => ({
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

const buildClientEnvDefinitions = (mode) => {
  scrubClientEnv();
  // The rehearsal uses this checkout's React code without the regular app's API override.
  const env = mode === 'apie' ? {} : { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  const nodeEnv = mode === 'production' ? 'production' : 'development';
  const definitions = {
    'process.env.NODE_ENV': JSON.stringify(nodeEnv),
    'process.env.PUBLIC_URL': JSON.stringify(''),
    'process.env.npm_package_version': JSON.stringify(process.env.npm_package_version || ''),
  };

  allowedClientEnvKeys.forEach((key) => {
    const value = publicChatFlagEnvKeys.has(key) ? String(env[key] === 'true') : env[key] || '';
    definitions[`process.env.${key}`] = JSON.stringify(value);
  });

  return definitions;
};

const proxyPort = Number(process.env.APIE_LOCAL_PROXY_PORT);
const defaultProxy = `http://127.0.0.1:${Number.isInteger(proxyPort) && proxyPort >= 1024 && proxyPort <= 65535 ? proxyPort : 5000}`;

export default defineConfig(({ mode, command }) => {
  if (mode === 'apie' && command !== 'serve') throw new Error('APIE rehearsal is development only.');
  const localProxy = mode === 'apie' ? 'http://127.0.0.1:5603' : defaultProxy;
  return {
  ...(mode === 'apie' && { envDir: false, cacheDir: 'node_modules/.vite-apie' }),
  plugins: [
    jsxInJsPlugin(),
    react({
      include: /\.(js|jsx|ts|tsx)$/,
    }),
  ],
  define: buildClientEnvDefinitions(mode),
  publicDir: 'public',
  oxc: {
    include: /src\/.*\.(js|jsx|ts|tsx)$/,
    exclude: /node_modules/,
    jsx: 'react-jsx',
  },
  optimizeDeps: {
    rolldownOptions: {
      moduleTypes: {
        '.js': 'jsx',
      },
    },
  },
  server: {
    port: 3000,
    strictPort: false,
    proxy: {
      '/api': {
        target: localProxy,
        changeOrigin: true,
      },
      '/socket.io': {
        target: localProxy,
        changeOrigin: true,
        ws: true,
      },
      '/uploads': {
        target: localProxy,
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
  };
});
