const { spawnSync } = require('node:child_process');
const { VM_HOST, VM_USER, VM_SSH_KEY_PATH } = process.env;
if (!VM_HOST || !VM_USER || !VM_SSH_KEY_PATH) {
  console.error('Set VM_HOST, VM_USER and VM_SSH_KEY_PATH in your shell.');
  process.exit(1);
}
const command = process.argv.includes('--errors')
  ? 'sudo tail -n 50 -F /var/log/superapp/errors.log'
  : 'sudo journalctl -u superapp.service -n 50 --no-pager';
const result = spawnSync('ssh', ['-i', VM_SSH_KEY_PATH, '--', VM_USER + '@' + VM_HOST, command], { stdio: 'inherit' });
process.exit(result.status ?? 1);
