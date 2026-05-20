const pty = require('node-pty');
const proc = pty.spawn('zsh', ['-c', 'unset TMUX; tmux attach-session -t mock-backend'], {
  name: 'xterm-256color',
  cols: 80,
  rows: 24,
});
proc.onData(data => process.stdout.write(data));
proc.onExit(({ exitCode }) => console.log('Exited with:', exitCode));
setTimeout(() => proc.kill(), 2000);
