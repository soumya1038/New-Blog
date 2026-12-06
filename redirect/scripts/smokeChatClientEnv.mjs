import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { build } from 'vite';

const require = createRequire(import.meta.url);
const { isChatPhase2FeatureEnabled, isSavedMediaForwardEnabled, isDirectMediaForwardEnabled, isGroupMediaForwardEnabled, phase2FeatureEnvironment, phase3FeatureEnvironment } = require('../../backend/utils/chatFeatureFlags');
const groupClientSwitches = [phase3FeatureEnvironment.groupMediaForward, phase3FeatureEnvironment.topicMediaForward, phase3FeatureEnvironment.forumTopics];
const flags = [
  ...[...Object.values(phase2FeatureEnvironment), ...groupClientSwitches].map(key => `REACT_APP_${key}`),
  'REACT_APP_CHAT_REPLAY_REPAIR_ENABLED',
];
const entry = 'virtual:chat-config-test';
const unauthorizedKey = 'REACT_APP_UNAPPROVED_CHAT_FIXTURE';

const compile = async expected => {
  process.env[unauthorizedKey] = 'unused-fixture';
  const result = await build({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: fileURLToPath(new URL('../vite.config.mjs', import.meta.url)),
    mode: 'production',
    logLevel: 'silent',
    plugins: [{
      name: 'chat-config-test',
      configResolved({ define }) {
        assert.equal(define[`process.env.${unauthorizedKey}`], undefined);
        for (const key of [...Object.values(phase2FeatureEnvironment), ...groupClientSwitches]) {
          assert.equal(define[`process.env.${key}`], undefined);
        }
      },
      resolveId: id => id === entry ? `\0${entry}` : null,
      load: id => id === `\0${entry}`
        ? `globalThis.chatConfigFixture = [${flags.map(key => `process.env.${key}`).join(',')}];`
        : null,
    }],
    build: { write: false, rollupOptions: { input: entry } },
  });
  const chunk = result.output.find(item => item.type === 'chunk' && item.isEntry);
  const sandbox = {};
  runInNewContext(chunk.code, sandbox);
  assert.deepEqual(Array.from(sandbox.chatConfigFixture), expected);
};

const envExample = await readFile(new URL('../.env.example', import.meta.url), 'utf8');
const dockerfile = await readFile(new URL('../../Dockerfile', import.meta.url), 'utf8');
const documented = [...envExample.matchAll(/^(REACT_APP_CHAT_\w+)=false\r?$/gm)].map(match => match[1]);
assert.deepEqual(documented.sort(), [...flags].sort());
for (const key of flags) {
  assert.match(dockerfile, new RegExp(`^ARG ${key}=false\\r?$`, 'm'));
  process.env[key] = 'false';
}
assert.match(dockerfile, /COPY scripts\/sync-app-version\.js \/app\/scripts\/sync-app-version\.js/);
process.env[flags[0]] = 'not-a-boolean-fixture';
await compile(flags.map(() => 'false'));

for (const key of flags) process.env[key] = 'true';
for (const [feature, key] of Object.entries(phase2FeatureEnvironment)) {
  process.env[key] = 'false';
  assert.equal(isChatPhase2FeatureEnabled(feature), false);
}
await compile(flags.map(() => 'true'));
assert.equal(isSavedMediaForwardEnabled(), false);
assert.equal(isDirectMediaForwardEnabled(), false);
assert.equal(isGroupMediaForwardEnabled(), false);
for (const key of ['chatOrganization', 'richMessages', 'mediaPipeline', 'messageLifecycle', 'directMediaForward']) process.env[phase2FeatureEnvironment[key]] = 'true';
assert.equal(isDirectMediaForwardEnabled(), true);
assert.equal(isSavedMediaForwardEnabled(), false);
process.env[phase2FeatureEnvironment.mediaPipeline] = 'false';
assert.equal(isDirectMediaForwardEnabled(), false);
console.log(`Production compiler verified all ${flags.length} public chat switches, literal booleans, and independent server flags.`);
