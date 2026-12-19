// Runs API + Vite together for local development.
import { spawn } from 'node:child_process';
const procs = [
  spawn('npm', ['run', 'dev:api'], { stdio: 'inherit', env: { ...process.env, PORT: '8790' } }),
  spawn('npm', ['run', 'dev:web'], { stdio: 'inherit' }),
];
const stop = () => procs.forEach((p) => p.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
