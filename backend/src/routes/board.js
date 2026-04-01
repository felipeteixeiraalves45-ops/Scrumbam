const router = require('express').Router();
const pool = require('../db');
const { auth, requirePapel } = require('../middlewares/auth');

// ── PROJETOS ────────────────────────────────────────────────

router.get('/projetos', auth, async (req, res) => {
  const [rows] = await pool.query(`
    SELECT p.*, u.nome as criado_por_nome
    FROM projetos p
    LEFT JOIN usuarios u ON u.id = p.criado_por
    WHERE p.workspace_id = 1 AND p.arquivado = 0
    ORDER BY p.criado_em DESC
  `);
  res.json(rows);
});

router.post('/projetos', auth, requirePapel('owner','admin','lead'), async (req, res) => {
  const { nome, descricao, cor, dark_ops } = req.body;
  const [r] = await pool.query(
    'INSERT INTO projetos (workspace_id, nome, descricao, cor, dark_ops, criado_por) VALUES (1,?,?,?,?,?)',
    [nome, descricao||'', cor||'#534AB7', dark_ops?1:0, req.usuario.id]
  );
  const projeto_id = r.insertId;

  // Colunas padrão
  await pool.query(`
    INSERT INTO colunas (projeto_id, nome, ordem, wip_limit, cor_header, cor_titulo, cor_badge, tipo) VALUES
    (?,?,0,0,'#F1EFE8','#2C2C2A','#D3D1C7','backlog'),
    (?,?,1,0,'#E6F1FB','#042C53','#B5D4F4','normal'),
    (?,?,2,3,'#EEEDFE','#26215C','#CECBF6','normal'),
    (?,?,3,0,'#FAEEDA','#412402','#FAC775','normal'),
    (?,?,4,0,'#EAF3DE','#173404','#C0DD97','done')
  `, [projeto_id,'Backlog', projeto_id,'A Fazer', projeto_id,'Em Progresso',
      projeto_id,'Review / QA', projeto_id,'Concluído']);

  const [proj] = await pool.query('SELECT * FROM projetos WHERE id = ?', [projeto_id]);
  res.status(201).json(proj[0]);
});

// ── COLUNAS ─────────────────────────────────────────────────

router.get('/projetos/:pid/colunas', auth, async (req, res) => {
  const [rows] = await pool.query(
    'SELECT * FROM colunas WHERE projeto_id = ? ORDER BY ordem',
    [req.params.pid]
  );
  res.json(rows);
});

router.put('/colunas/:id', auth, requirePapel('owner','admin','lead'), async (req, res) => {
  const { nome, wip_limit, cor_header, cor_titulo, cor_badge } = req.body;
  await pool.query(
    'UPDATE colunas SET nome=?,wip_limit=?,cor_header=?,cor_titulo=?,cor_badge=? WHERE id=?',
    [nome, wip_limit||0, cor_header||'#F1EFE8', cor_titulo||'#2C2C2A', cor_badge||'#D3D1C7', req.params.id]
  );
  res.json({ ok: true });
});

// ── SPRINTS ─────────────────────────────────────────────────

router.get('/projetos/:pid/sprints', auth, async (req, res) => {
  const [rows] = await pool.query(
    'SELECT * FROM sprints WHERE projeto_id = ? ORDER BY criado_em DESC',
    [req.params.pid]
  );
  res.json(rows);
});

router.post('/projetos/:pid/sprints', auth, requirePapel('owner','admin','lead'), async (req, res) => {
  const { nome, objetivo, data_inicio, data_fim, capacidade_pts } = req.body;
  const [r] = await pool.query(
    'INSERT INTO sprints (projeto_id, nome, objetivo, data_inicio, data_fim, capacidade_pts) VALUES (?,?,?,?,?,?)',
    [req.params.pid, nome, objetivo||'', data_inicio||null, data_fim||null, capacidade_pts||0]
  );
  const [sprint] = await pool.query('SELECT * FROM sprints WHERE id = ?', [r.insertId]);
  res.status(201).json(sprint[0]);
});

router.put('/sprints/:id/fechar', auth, requirePapel('owner','admin','lead'), async (req, res) => {
  const [sprint] = await pool.query('SELECT * FROM sprints WHERE id = ?', [req.params.id]);
  if (!sprint.length) return res.status(404).json({ erro: 'Sprint não encontrado' });

  // Carryover — cards não concluídos voltam ao backlog
  const [colunaBacklog] = await pool.query(
    'SELECT id FROM colunas WHERE projeto_id = ? AND tipo = ? LIMIT 1',
    [sprint[0].projeto_id, 'backlog']
  );
  if (colunaBacklog.length) {
    const [cardsAtivos] = await pool.query(
      `SELECT c.id FROM cards c
       JOIN colunas col ON col.id = c.coluna_id
       WHERE c.sprint_id = ? AND col.tipo != 'done'`,
      [req.params.id]
    );
    if (cardsAtivos.length) {
      const ids = cardsAtivos.map(c => c.id);
      await pool.query(
        `UPDATE cards SET coluna_id = ?, sprint_id = NULL WHERE id IN (${ids.map(() => '?').join(',')})`,
        [colunaBacklog[0].id, ...ids]
      );
    }
    // calcular métricas do sprint
    const [concluidos] = await pool.query(
      `SELECT COUNT(*) as total, COALESCE(SUM(pontos),0) as pts FROM cards
       WHERE sprint_id = ? AND concluido_em IS NOT NULL`, [req.params.id]
    );
    await pool.query(
      `INSERT INTO sprint_metricas (sprint_id, pts_entregues, itens_entregues, carryover)
       VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE pts_entregues=VALUES(pts_entregues),
       itens_entregues=VALUES(itens_entregues), carryover=VALUES(carryover), calculado_em=NOW()`,
      [req.params.id, concluidos[0].pts, concluidos[0].total, cardsAtivos.length]
    );
  }

  await pool.query('UPDATE sprints SET status = ?, fechado_em = NOW() WHERE id = ?', ['fechado', req.params.id]);
  res.json({ ok: true, carryover: cardsAtivos?.length || 0 });
});

// ── ÉPICOS ──────────────────────────────────────────────────

router.get('/projetos/:pid/epicos', auth, async (req, res) => {
  const [rows] = await pool.query(
    'SELECT * FROM epicos WHERE projeto_id = ? ORDER BY criado_em DESC',
    [req.params.pid]
  );
  res.json(rows);
});

router.post('/projetos/:pid/epicos', auth, async (req, res) => {
  const { nome, descricao, cor, data_inicio, data_fim } = req.body;
  const [r] = await pool.query(
    'INSERT INTO epicos (projeto_id, nome, descricao, cor, data_inicio, data_fim) VALUES (?,?,?,?,?,?)',
    [req.params.pid, nome, descricao||'', cor||'#534AB7', data_inicio||null, data_fim||null]
  );
  const [epico] = await pool.query('SELECT * FROM epicos WHERE id = ?', [r.insertId]);
  res.status(201).json(epico[0]);
});

// ── LABELS ──────────────────────────────────────────────────

router.get('/projetos/:pid/labels', auth, async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM labels WHERE projeto_id = ?', [req.params.pid]);
  res.json(rows);
});

router.post('/projetos/:pid/labels', auth, async (req, res) => {
  const { nome, cor_bg, cor_txt } = req.body;
  const [r] = await pool.query(
    'INSERT INTO labels (projeto_id, nome, cor_bg, cor_txt) VALUES (?,?,?,?)',
    [req.params.pid, nome, cor_bg||'#EEEDFE', cor_txt||'#3C3489']
  );
  res.status(201).json({ id: r.insertId, nome, cor_bg, cor_txt });
});

module.exports = router;