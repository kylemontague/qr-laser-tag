const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writeLocalNetwork } = require('../plugins/with-local-dev-network');

test('local certificate trust is debug-only and cleans up old main-source configuration', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrlt-network-'));
  try {
    const main = path.join(dir, 'app/src/main/res/xml');
    fs.mkdirSync(main, { recursive: true });
    fs.writeFileSync(path.join(main, 'network_security_config.xml'), 'legacy trust');
    writeLocalNetwork(dir, true);
    assert.equal(fs.existsSync(path.join(main, 'network_security_config.xml')), false);
    const manifest = path.join(dir, 'app/src/debug/AndroidManifest.xml');
    const xml = fs.readFileSync(manifest, 'utf8');
    assert.match(xml, /@xml\/qrlt_local_network/);
    assert.ok(fs.existsSync(path.join(dir, 'app/src/debug/res/xml/qrlt_local_network.xml')));
    writeLocalNetwork(dir, true);
    assert.equal(fs.readFileSync(manifest, 'utf8'), xml, 'prebuild is idempotent');
    writeLocalNetwork(dir, false);
    assert.doesNotMatch(fs.readFileSync(manifest, 'utf8'), /android:networkSecurityConfig=/);
    assert.equal(fs.existsSync(path.join(dir, 'app/src/debug/res/xml/qrlt_local_network.xml')), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
