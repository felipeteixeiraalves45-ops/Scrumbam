const router = require('express').Router();
const pool = require('../db');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { auth, JWT_SECRET } = require('../middlewares/auth');

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { email, senha } = req.body;
  if (!email || !senha) return res.status(400).json({ erro: 'Email e senha obrigatórios' });

  const [rows] = await pool.query('SELECT * FROM usuarios WHERE email = ? AND ativo = 1', [email]);
  if (!rows.length) return res.status(401).json({ erro: 'Credenciais inválidas' });

  const user = rows[0];

  // Suporte a senha SHA256 (legado) e bcrypt
  let ok = false;
  if (user.senha_hash.startsWith('$2')) {
    ok = await bcrypt.compare(senha, user.senha_hash);
  } else {
    ok = user.senha_hash === crypto.createHash('sha256').update(senha).digest('hex');
  }
  if (!ok) return res.status(401).json({ erro: 'Credenciais inválidas' });

  const token = jwt.sign(
    { id: user.id, email: user.email, nome: user.nome, papel: user.papel,
      avatar_iniciais: user.avatar_iniciais, avatar_cor: user.avatar_cor, avatar_txt: user.avatar_txt },
    JWT_SECRET,
    { expiresIn: '8h' }
  );

  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const expira = new Date(Date.now() + 8 * 3600 * 1000);
  const ip = req.ip || req.connection.remoteAddress;
  const ua = req.headers['user-agent'] || '';

  await pool.query(
    'INSERT INTO sessoes (usuario_id, token_hash, ip, user_agent, expira_em) VALUES (?,?,?,?,?)',
    [user.id, hash, ip, ua, expira]
  );

  await pool.query('UPDATE usuarios SET ultimo_login = NOW() WHERE id = ?', [user.id]);

  res.json({
    token,
    usuario: {
      id: user.id, nome: user.nome, email: user.email, papel: user.papel,
      avatar_iniciais: user.avatar_iniciais,
      avatar_cor: user.avatar_cor,
      avatar_txt: user.avatar_txt
    }
  });
});

// POST /api/auth/logout
router.post('/logout', auth, async (req, res) => {
  const token = req.headers.authorization.slice(7);
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  await pool.query('UPDATE sessoes SET ativo = 0 WHERE token_hash = ?', [hash]);
  res.json({ ok: true });
});

// GET /api/auth/sessoes — lista sessões ativas do usuário
router.get('/sessoes', auth, async (req, res) => {
  const [rows] = await pool.query(
    'SELECT id, ip, user_agent, criado_em, expira_em FROM sessoes WHERE usuario_id = ? AND ativo = 1 ORDER BY criado_em DESC',
    [req.usuario.id]
  );
  res.json(rows);
});

// DELETE /api/auth/sessoes/:id — encerrar sessão remota
router.delete('/sessoes/:id', auth, async (req, res) => {
  await pool.query('UPDATE sessoes SET ativo = 0 WHERE id = ? AND usuario_id = ?', [req.params.id, req.usuario.id]);
  res.json({ ok: true });
});

// GET /api/auth/me
router.get('/me', auth, async (req, res) => {
  const [rows] = await pool.query('SELECT id,nome,email,papel,avatar_iniciais,avatar_cor,avatar_txt FROM usuarios WHERE id = ?', [req.usuario.id]);
  res.json(rows[0]);
});

module.exports = router;