const jwt = require('jsonwebtoken');
const pool = require('../db');

const JWT_SECRET = process.env.JWT_SECRET || 'scrumban_secret_2026';

async function auth(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ erro: 'Token não fornecido' });
  }
  const token = header.slice(7);
  try {
    const decoded = jwt.verify(token, JWT_SECRET);

    // verifica sessão ativa
    const hash = require('crypto').createHash('sha256').update(token).digest('hex');
    const [rows] = await pool.query(
      'SELECT id FROM sessoes WHERE token_hash = ? AND ativo = 1 AND (expira_em IS NULL OR expira_em > NOW())',
      [hash]
    );
    if (!rows.length) return res.status(401).json({ erro: 'Sessão expirada ou revogada' });

    req.usuario = decoded;
    next();
  } catch (e) {
    return res.status(401).json({ erro: 'Token inválido' });
  }
}

function requirePapel(...papeis) {
  return (req, res, next) => {
    if (!papeis.includes(req.usuario?.papel)) {
      return res.status(403).json({ erro: 'Permissão insuficiente' });
    }
    next();
  };
}

module.exports = { auth, requirePapel, JWT_SECRET };