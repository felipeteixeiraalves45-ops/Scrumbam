const router = require('express').Router();
const pool = require('../db');
const { auth, requirePapel } = require('../middlewares/auth');
const crypto = require('crypto');

// ── USUÁRIOS ─────────────────────────────────────────────────

router.get('/usuarios', auth, async (req, res) => {
  const [rows] = await pool.query(
    'SELECT id,nome,email,papel,avatar_iniciais,avatar_cor,avatar_txt,ativo,ultimo_login,criado_em FROM usuarios ORDER BY nome'
  );
  res.json(rows);
});

router.post('/usuarios', auth, requirePapel('owner','admin'), async (req, res) => {
  const { nome, email, senha, papel, avatar_iniciais, avatar_cor, avatar_txt } = req.body;
  const hash = crypto.createHash('sha256').update(senha).digest('hex');
  try {
    const [r] = await pool.query(
      'INSERT INTO usuarios (nome,email,senha_hash,papel,avatar_iniciais,avatar_cor,avatar_txt) VALUES (?,?,?,?,?,?,?)',
      [nome, email, hash, papel||'dev', avatar_iniciais||nome.slice(0,2).toUpperCase(), avatar_cor||'#EEEDFE', avatar_txt||'#3C3489']
    );
    await pool.query('INSERT INTO workspace_membros (workspace_id,usuario_id,papel) VALUES (1,?,?)', [r.insertId, papel||'dev']);
    const [u] = await pool.query('SELECT id,nome,email,papel,avatar_iniciais,avatar_cor,avatar_txt FROM usuarios WHERE id=?', [r.insertId]);
    res.status(201).json(u[0]);
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ erro: 'Email já cadastrado' });
    throw e;
  }
});

router.put('/usuarios/:id', auth, requirePapel('owner','admin'), async (req, res) => {
  const { nome, papel, ativo, avatar_cor, avatar_txt, avatar_iniciais } = req.body;
  await pool.query(
    'UPDATE usuarios SET nome=?,papel=?,ativo=?,avatar_cor=?,avatar_txt=?,avatar_iniciais=? WHERE id=?',
    [nome, papel, ativo?1:0, avatar_cor, avatar_txt, avatar_iniciais, req.params.id]
  );
  res.json({ ok: true });
});

// ── DASHBOARD / MÉTRICAS ─────────────────────────────────────

router.get('/projetos/:pid/dashboard', auth, async (req, res) => {
  const pid = req.params.pid;

  const [[sprint]] = await pool.query(
    'SELECT * FROM sprints WHERE projeto_id=? AND status=? LIMIT 1', [pid, 'ativo']
  );

  const [totalPorColuna] = await pool.query(
    `SELECT col.nome, col.tipo, COUNT(c.id) as total, COALESCE(SUM(c.pontos),0) as pts
     FROM colunas col LEFT JOIN cards c ON c.coluna_id=col.id
     WHERE col.projeto_id=? GROUP BY col.id`, [pid]
  );

  const [[bloqueados]] = await pool.query(
    'SELECT COUNT(*) as n FROM cards WHERE projeto_id=? AND bloqueado=1', [pid]
  );

  let sprintMetricas = null;
  if (sprint) {
    const [[pts]] = await pool.query(
      `SELECT COALESCE(SUM(pontos),0) as pts_total FROM cards WHERE sprint_id=?`, [sprint.id]
    );
    const [[ptsDone]] = await pool.query(
      `SELECT COALESCE(SUM(c.pontos),0) as pts_done FROM cards c JOIN colunas col ON col.id=c.coluna_id
       WHERE c.sprint_id=? AND col.tipo='done'`, [sprint.id]
    );
    const dias_restantes = sprint.data_fim
      ? Math.ceil((new Date(sprint.data_fim) - new Date()) / (1000*60*60*24))
      : null;

    sprintMetricas = {
      ...sprint,
      pts_total: pts.pts_total,
      pts_done: ptsDone.pts_done,
      progresso: pts.pts_total > 0 ? Math.round((ptsDone.pts_done / pts.pts_total) * 100) : 0,
      dias_restantes
    };
  }

  // Velocidade últimos 5 sprints
  const [velocidade] = await pool.query(
    `SELECT s.nome, COALESCE(sm.pts_entregues,0) as pts FROM sprints s
     LEFT JOIN sprint_metricas sm ON sm.sprint_id=s.id
     WHERE s.projeto_id=? AND s.status='fechado' ORDER BY s.fechado_em DESC LIMIT 5`, [pid]
  );

  // Lead time médio (últimos 30 dias)
  const [[lt]] = await pool.query(
    `SELECT AVG(TIMESTAMPDIFF(HOUR, criado_em, concluido_em)/24) as lead_time_avg
     FROM cards WHERE projeto_id=? AND concluido_em IS NOT NULL AND concluido_em >= DATE_SUB(NOW(),INTERVAL 30 DAY)`,
    [pid]
  );

  // Throughput semana atual
  const [[tp]] = await pool.query(
    `SELECT COUNT(*) as n FROM cards WHERE projeto_id=? AND concluido_em >= DATE_SUB(NOW(),INTERVAL 7 DAY)`,
    [pid]
  );

  res.json({
    colunasResumo: totalPorColuna,
    bloqueados: bloqueados.n,
    sprint: sprintMetricas,
    velocidade: velocidade.reverse(),
    lead_time_avg: parseFloat((lt.lead_time_avg || 0).toFixed(1)),
    throughput_semana: tp.n
  });
});

// ── ANALYTICS AVANÇADO ───────────────────────────────────────

router.get('/projetos/:pid/analytics', auth, requirePapel('owner','admin','lead'), async (req, res) => {
  const pid = req.params.pid;

  // Cumulative Flow Diagram — últimos 30 dias
  const [cfd] = await pool.query(
    `SELECT DATE(h.criado_em) as dia, col.nome as coluna, COUNT(*) as n
     FROM historico_movimentacoes h
     JOIN cards c ON c.id=h.card_id
     JOIN colunas col ON col.id=h.coluna_destino
     WHERE c.projeto_id=? AND h.tipo='mover' AND h.criado_em >= DATE_SUB(NOW(), INTERVAL 30 DAY)
     GROUP BY dia, col.nome ORDER BY dia`, [pid]
  );

  // Distribuição de lead time
  const [lt_dist] = await pool.query(
    `SELECT
       CASE WHEN TIMESTAMPDIFF(HOUR,criado_em,concluido_em)/24 <= 1 THEN '1d'
            WHEN TIMESTAMPDIFF(HOUR,criado_em,concluido_em)/24 <= 3 THEN '3d'
            WHEN TIMESTAMPDIFF(HOUR,criado_em,concluido_em)/24 <= 7 THEN '7d'
            ELSE '7d+' END as faixa,
       COUNT(*) as n
     FROM cards WHERE projeto_id=? AND concluido_em IS NOT NULL GROUP BY faixa`, [pid]
  );

  // Debt ratio
  const [[debt]] = await pool.query(
    `SELECT
       COUNT(*) as total,
       SUM(CASE WHEN tipo='debt' THEN 1 ELSE 0 END) as debt,
       SUM(CASE WHEN tipo='feature' THEN 1 ELSE 0 END) as feature
     FROM cards WHERE projeto_id=? AND sprint_id IS NOT NULL`, [pid]
  );

  // Scores de produtividade (owner/admin/lead only)
  const [scores] = await pool.query(
    `SELECT ps.*, u.nome, u.avatar_iniciais, u.avatar_cor, u.avatar_txt
     FROM produtividade_scores ps JOIN usuarios u ON u.id=ps.usuario_id
     WHERE ps.projeto_id=? ORDER BY ps.score_final DESC`, [pid]
  );

  res.json({ cfd, lt_dist, debt_ratio: debt, scores });
});

// ── NOTIFICAÇÕES ─────────────────────────────────────────────

router.get('/notificacoes', auth, async (req, res) => {
  const [rows] = await pool.query(
    'SELECT * FROM notificacoes WHERE usuario_id=? ORDER BY criado_em DESC LIMIT 50',
    [req.usuario.id]
  );
  res.json(rows);
});

router.put('/notificacoes/ler-todas', auth, async (req, res) => {
  await pool.query('UPDATE notificacoes SET lida=1 WHERE usuario_id=?', [req.usuario.id]);
  res.json({ ok: true });
});

router.put('/notificacoes/:id/ler', auth, async (req, res) => {
  await pool.query('UPDATE notificacoes SET lida=1 WHERE id=? AND usuario_id=?', [req.params.id, req.usuario.id]);
  res.json({ ok: true });
});

// ── AUDITORIA (owner/admin) ──────────────────────────────────

router.get('/auditoria', auth, requirePapel('owner','admin'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT a.*, u.nome as usuario_nome FROM auditoria a
     LEFT JOIN usuarios u ON u.id=a.usuario_id
     ORDER BY a.criado_em DESC LIMIT 200`
  );
  res.json(rows);
});

module.exports = router;