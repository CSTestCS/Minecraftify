// Copies three.js runtime files into renderer/vendor so the app has no runtime npm deps.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const out = path.join(root, 'renderer', 'vendor');
fs.mkdirSync(out, { recursive: true });
const three = path.join(root, 'node_modules', 'three');
fs.copyFileSync(path.join(three, 'build', 'three.module.js'), path.join(out, 'three.module.js'));
const orbit = fs.readFileSync(path.join(three, 'examples', 'jsm', 'controls', 'OrbitControls.js'), 'utf8')
  .replace(/from\s+'three'/g, "from './three.module.js'");
fs.writeFileSync(path.join(out, 'OrbitControls.js'), orbit);
console.log('three.js vendored');
