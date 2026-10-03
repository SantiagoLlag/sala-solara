// Inyecta gate/gate.js como middleware edge al inicio del ruteo de Vercel (antes del filesystem).
import fs from 'node:fs';
import path from 'node:path';
const out = '.vercel/output';
const fn = path.join(out, 'functions', '_gate.func');
fs.mkdirSync(fn, { recursive: true });
fs.copyFileSync('gate/gate.js', path.join(fn, 'index.js'));
fs.writeFileSync(path.join(fn, '.vc-config.json'), JSON.stringify({ runtime: 'edge', entrypoint: 'index.js' }, null, 2));
const cfgPath = path.join(out, 'config.json');
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
cfg.routes = cfg.routes.filter((r) => r.middlewarePath !== '_gate');
cfg.routes.unshift({ src: '/(.*)', middlewarePath: '_gate', continue: true });
fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
console.log('gate inyectado en', cfgPath);
