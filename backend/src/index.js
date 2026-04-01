const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const http = require('http');
const WebSocket = require('ws');
const cron = require('node-cron');
const path = require('path');

const app = express();
const server = http.createServer(app);

// ── WebSocket ────────────────────────────────────────────────
const wss = new WebSocket.Server({ server, path: '/ws' });
wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ evento: 'conectado', dados: { msg: 'Scrumban WS ativo' } }));
});

// ── Middlewares ──────────────────────────────────────────────
app.use(cors({ origin: '*' }));
app.use(express.json({ limit: '10mb' }));
app.use(morgan('dev'));

// Rate limiting simples
const rateMap = new Map();
app.use((req, res, next) => {
  const ip = req.ip;
  const now = Date.now();
  const entry = rateMap.get(ip) || { count: 0, reset: now + 60000 };
  if (now > entry.reset) { entry.count = 0; entry.reset = now + 60000; }
  entry.count++;
  rateMap.set(ip, entry);
  if (entry.count > 300) return res.status(429).json({ erro: 'Rate limit excedido' });
  next();
});

// ── Rotas ────────────────────────────────────────────────────
const authRoutes = require('./routes/auth');
const boardRoutes = require('./routes/board');
const { router: cardsRouter, setWss } = require('./routes/cards');
const usuariosRoutes = require('./routes/usuarios');

setWss(wss);

app.use('/api/auth', authRoutes);
app.use('/api', boardRoutes);
app.use('/api', cardsRouter);
app.use('/api', usuariosRoutes);

app.get('/api/status', (req, res) => res.json({ ok: true, app: 'scrumban', ts: new Date() }));

// ── Frontend estático ────────────────────────────────────────
app.use(express.static(path.join(__dirname, '../../public')));
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../../public/index.html'));
});

// ── Engine cron jobs ─────────────────────────────────────────
const { verificarAutomacoes, calcularRiscoAtraso } = require('./engine/automacoes');

cron.schedule('*/10 * * * *', async () => {
  await verificarAutomacoes();
  await calcularRiscoAtraso();
});

// ── Start ────────────────────────────────────────────────────
const PORT = process.env.PORT || 3010;
server.listen(PORT, () => {
  console.log(`\n  ✦ Scrumban App rodando em http://0.0.0.0:${PORT}`);
  console.log(`  ✦ WebSocket em ws://0.0.0.0:${PORT}/ws`);
  console.log(`  ✦ ${new Date().toLocaleString('pt-BR')}\n`);
});