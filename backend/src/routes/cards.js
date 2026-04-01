const router = require('express').Router();
const pool = require('../db');
const { auth } = require('../middlewares/auth');

// Emite evento WebSocket (importado no index.js)
function broadcast(wss, evento, dados) {
  if (!wss) return;
  const msg = JSON.stringify({ evento, dados });
  wss.clients.forEach(c => { if (c.readyState === 1) c.send(msg); });
}

let _wss = null;
function setWss(wss) { _wss = wss; }

// ── LISTAR CARDS DO PROJETO ──────────────────────────────────
router.get('/projetos/:pid/cards', auth, async (req, res) => {
  const { coluna_id, sprint_id, responsavel_id, tipo, prioridade, bloqueado, busca } = req.query;

  let where = 'c.projeto_id = ?';
  const params = [req.params.pid];

  // Dark ops: não-owner/admin só veem cards não-confidenciais
  if (!['owner','admin','lead'].includes(req.usuario.papel)) {
    where += ' AND c.confidencial = 0';
  }
  if (coluna_id)       { where += ' AND c.coluna_id = ?';   params.push(coluna_id); }
  if (sprint_id)       { where += ' AND c.sprint_id = ?';   params.push(sprint_id); }
  if (tipo)            { where += ' AND c.tipo = ?';         params.push(tipo); }
  if (prioridade)      { where += ' AND c.prioridade = ?';   params.push(prioridade); }
  if (bloqueado != null && bloqueado !== '') { where += ' AND c.bloqueado = ?'; params.push(bloqueado); }
  if (busca)           { where += ' AND c.titulo LIKE ?';    params.push(`%${busca}%`); }
  if (responsavel_id)  { where += ' AND EXISTS (SELECT 1 FROM card_responsaveis cr WHERE cr.card_id = c.id AND cr.usuario_id = ?)'; params.push(responsavel_id); }

  const [cards] = await pool.query(`
    SELECT c.*,
      (SELECT JSON_ARRAYAGG(JSON_OBJECT('id',u.id,'nome',u.nome,'iniciais',u.avatar_iniciais,'cor',u.avatar_cor,'txt',u.avatar_txt))
       FROM card_responsaveis cr JOIN usuarios u ON u.id=cr.usuario_id WHERE cr.card_id=c.id) as responsaveis,
      (SELECT JSON_ARRAYAGG(JSON_OBJECT('id',l.id,'nome',l.nome,'cor_bg',l.cor_bg,'cor_txt',l.cor_txt))
       FROM card_labels cl JOIN labels l ON l.id=cl.label_id WHERE cl.card_id=c.id) as labels,
      (SELECT COUNT(*) FROM card_checklist ch WHERE ch.card_id=c.id) as checklist_total,
      (SELECT COUNT(*) FROM card_checklist ch WHERE ch.card_id=c.id AND ch.concluido=1) as checklist_feito,
      (SELECT COUNT(*) FROM comentarios co WHERE co.card_id=c.id) as total_comentarios
    FROM cards c
    WHERE ${where}
    ORDER BY c.coluna_id, c.ordem
  `, params);

  res.json(cards);
});

// ── DETALHE DO CARD ──────────────────────────────────────────
router.get('/cards/:id', auth, async (req, res) => {
  const [cards] = await pool.query('SELECT * FROM cards WHERE id = ?', [req.params.id]);
  if (!cards.length) return res.status(404).json({ erro: 'Card não encontrado' });
  const card = cards[0];

  const [responsaveis] = await pool.query(
    `SELECT u.id,u.nome,u.avatar_iniciais,u.avatar_cor,u.avatar_txt
     FROM card_responsaveis cr JOIN usuarios u ON u.id=cr.usuario_id WHERE cr.card_id=?`,
    [card.id]
  );
  const [labels] = await pool.query(
    `SELECT l.* FROM card_labels cl JOIN labels l ON l.id=cl.label_id WHERE cl.card_id=?`,
    [card.id]
  );
  const [checklist] = await pool.query(
    'SELECT * FROM card_checklist WHERE card_id=? ORDER BY ordem',
    [card.id]
  );
  const [comentarios] = await pool.query(
    `SELECT co.*,u.nome as autor_nome,u.avatar_iniciais,u.avatar_cor,u.avatar_txt
     FROM comentarios co JOIN usuarios u ON u.id=co.usuario_id WHERE co.card_id=? ORDER BY co.criado_em`,
    [card.id]
  );
  const [historico] = await pool.query(
    `SELECT h.*,u.nome as usuario_nome FROM historico_movimentacoes h
     LEFT JOIN usuarios u ON u.id=h.usuario_id WHERE h.card_id=? ORDER BY h.criado_em DESC LIMIT 50`,
    [card.id]
  );
  const [dependencias] = await pool.query(
    `SELECT cd.*, c.titulo as card_titulo FROM card_dependencias cd
     JOIN cards c ON c.id=cd.depende_de WHERE cd.card_id=?`,
    [card.id]
  );

  res.json({ ...card, responsaveis, labels, checklist, comentarios, historico, dependencias });
});

// ── CRIAR CARD ───────────────────────────────────────────────
router.post('/projetos/:pid/cards', auth, async (req, res) => {
  const { coluna_id, sprint_id, epico_id, titulo, descricao, tipo, prioridade, pontos,
          data_inicio, data_fim, responsaveis, labels, confidencial } = req.body;

  const [r] = await pool.query(
    `INSERT INTO cards (projeto_id,coluna_id,sprint_id,epico_id,titulo,descricao,tipo,prioridade,pontos,
     data_inicio,data_fim,confidencial,criado_por)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [req.params.pid, coluna_id, sprint_id||null, epico_id||null,
     titulo, descricao||'', tipo||'task', prioridade||'media', pontos||0,
     data_inicio||null, data_fim||null, confidencial?1:0, req.usuario.id]
  );
  const id = r.insertId;

  if (responsaveis?.length) {
    for (const uid of responsaveis) {
      await pool.query('INSERT IGNORE INTO card_responsaveis VALUES (?,?)', [id, uid]);
    }
  }
  if (labels?.length) {
    for (const lid of labels) {
      await pool.query('INSERT IGNORE INTO card_labels VALUES (?,?)', [id, lid]);
    }
  }

  await pool.query(
    'INSERT INTO historico_movimentacoes (card_id,usuario_id,tipo) VALUES (?,?,?)',
    [id, req.usuario.id, 'criar']
  );

  const [card] = await pool.query('SELECT * FROM cards WHERE id = ?', [id]);
  broadcast(_wss, 'card_criado', card[0]);
  res.status(201).json(card[0]);
});

// ── EDITAR CARD ──────────────────────────────────────────────
router.put('/cards/:id', auth, async (req, res) => {
  const { titulo, descricao, tipo, prioridade, pontos, sprint_id, epico_id,
          data_inicio, data_fim, confidencial } = req.body;

  await pool.query(
    `UPDATE cards SET titulo=?,descricao=?,tipo=?,prioridade=?,pontos=?,sprint_id=?,epico_id=?,
     data_inicio=?,data_fim=?,confidencial=? WHERE id=?`,
    [titulo, descricao||'', tipo, prioridade, pontos||0, sprint_id||null, epico_id||null,
     data_inicio||null, data_fim||null, confidencial?1:0, req.params.id]
  );

  await pool.query(
    'INSERT INTO historico_movimentacoes (card_id,usuario_id,tipo,campo,valor_novo) VALUES (?,?,?,?,?)',
    [req.params.id, req.usuario.id, 'editar', 'titulo', titulo]
  );

  const [card] = await pool.query('SELECT * FROM cards WHERE id = ?', [req.params.id]);
  broadcast(_wss, 'card_editado', card[0]);
  res.json(card[0]);
});

// ── MOVER CARD (drag and drop) ───────────────────────────────
router.put('/cards/:id/mover', auth, async (req, res) => {
  const { coluna_id, ordem, sprint_id } = req.body;
  const [atual] = await pool.query('SELECT * FROM cards WHERE id = ?', [req.params.id]);
  if (!atual.length) return res.status(404).json({ erro: 'Card não encontrado' });

  // Verificar WIP limit
  const [col] = await pool.query('SELECT * FROM colunas WHERE id = ?', [coluna_id]);
  if (col.length && col[0].wip_limit > 0) {
    const [count] = await pool.query(
      'SELECT COUNT(*) as n FROM cards WHERE coluna_id = ? AND id != ?',
      [coluna_id, req.params.id]
    );
    if (count[0].n >= col[0].wip_limit) {
      return res.status(422).json({ erro: 'WIP Limit atingido nesta coluna', wip_limit: col[0].wip_limit });
    }
  }

  const concluido_em = col[0]?.tipo === 'done' ? 'NOW()' : 'NULL';

  await pool.query(
    `UPDATE cards SET coluna_id=?,ordem=?,sprint_id=COALESCE(?,sprint_id),
     concluido_em=${concluido_em} WHERE id=?`,
    [coluna_id, ordem||0, sprint_id||null, req.params.id]
  );

  await pool.query(
    `INSERT INTO historico_movimentacoes (card_id,usuario_id,tipo,coluna_origem,coluna_destino)
     VALUES (?,?,?,?,?)`,
    [req.params.id, req.usuario.id, 'mover', atual[0].coluna_id, coluna_id]
  );

  const [card] = await pool.query('SELECT * FROM cards WHERE id = ?', [req.params.id]);
  broadcast(_wss, 'card_movido', card[0]);
  res.json(card[0]);
});

// ── BLOQUEAR / DESBLOQUEAR ───────────────────────────────────
router.put('/cards/:id/bloquear', auth, async (req, res) => {
  const { motivo } = req.body;
  await pool.query('UPDATE cards SET bloqueado=1, motivo_bloqueio=? WHERE id=?', [motivo||'', req.params.id]);
  await pool.query(
    'INSERT INTO historico_movimentacoes (card_id,usuario_id,tipo,valor_novo) VALUES (?,?,?,?)',
    [req.params.id, req.usuario.id, 'bloquear', motivo||'']
  );
  broadcast(_wss, 'card_bloqueado', { id: parseInt(req.params.id), motivo });
  res.json({ ok: true });
});

router.put('/cards/:id/desbloquear', auth, async (req, res) => {
  await pool.query('UPDATE cards SET bloqueado=0, motivo_bloqueio=NULL WHERE id=?', [req.params.id]);
  await pool.query(
    'INSERT INTO historico_movimentacoes (card_id,usuario_id,tipo) VALUES (?,?,?)',
    [req.params.id, req.usuario.id, 'desbloquear']
  );
  broadcast(_wss, 'card_desbloqueado', { id: parseInt(req.params.id) });
  res.json({ ok: true });
});

// ── RESPONSÁVEIS ─────────────────────────────────────────────
router.put('/cards/:id/responsaveis', auth, async (req, res) => {
  const { ids } = req.body; // array de user ids
  await pool.query('DELETE FROM card_responsaveis WHERE card_id = ?', [req.params.id]);
  for (const uid of (ids||[])) {
    await pool.query('INSERT IGNORE INTO card_responsaveis VALUES (?,?)', [req.params.id, uid]);
  }
  res.json({ ok: true });
});

// ── LABELS DO CARD ───────────────────────────────────────────
router.put('/cards/:id/labels', auth, async (req, res) => {
  const { ids } = req.body;
  await pool.query('DELETE FROM card_labels WHERE card_id = ?', [req.params.id]);
  for (const lid of (ids||[])) {
    await pool.query('INSERT IGNORE INTO card_labels VALUES (?,?)', [req.params.id, lid]);
  }
  res.json({ ok: true });
});

// ── CHECKLIST ────────────────────────────────────────────────
router.get('/cards/:id/checklist', auth, async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM card_checklist WHERE card_id=? ORDER BY ordem', [req.params.id]);
  res.json(rows);
});

router.post('/cards/:id/checklist', auth, async (req, res) => {
  const { texto } = req.body;
  const [r] = await pool.query('INSERT INTO card_checklist (card_id, texto, ordem) VALUES (?,?,(SELECT COALESCE(MAX(ordem),0)+1 FROM card_checklist cc WHERE cc.card_id=?))', [req.params.id, texto, req.params.id]);
  res.status(201).json({ id: r.insertId, card_id: req.params.id, texto, concluido: 0 });
});

router.put('/checklist/:id', auth, async (req, res) => {
  const { concluido, texto } = req.body;
  await pool.query('UPDATE card_checklist SET concluido=?,texto=? WHERE id=?', [concluido?1:0, texto, req.params.id]);
  res.json({ ok: true });
});

router.delete('/checklist/:id', auth, async (req, res) => {
  await pool.query('DELETE FROM card_checklist WHERE id=?', [req.params.id]);
  res.json({ ok: true });
});

// ── COMENTÁRIOS ──────────────────────────────────────────────
router.get('/cards/:id/comentarios', auth, async (req, res) => {
  const [rows] = await pool.query(
    `SELECT co.*,u.nome as autor_nome,u.avatar_iniciais,u.avatar_cor,u.avatar_txt
     FROM comentarios co JOIN usuarios u ON u.id=co.usuario_id WHERE co.card_id=? ORDER BY co.criado_em`,
    [req.params.id]
  );
  res.json(rows);
});

router.post('/cards/:id/comentarios', auth, async (req, res) => {
  const { texto } = req.body;
  const [r] = await pool.query(
    'INSERT INTO comentarios (card_id,usuario_id,texto) VALUES (?,?,?)',
    [req.params.id, req.usuario.id, texto]
  );
  await pool.query(
    'INSERT INTO historico_movimentacoes (card_id,usuario_id,tipo) VALUES (?,?,?)',
    [req.params.id, req.usuario.id, 'comentar']
  );
  broadcast(_wss, 'comentario', { card_id: req.params.id, usuario: req.usuario.nome });
  res.status(201).json({ id: r.insertId });
});

// ── DELETAR CARD ─────────────────────────────────────────────
router.delete('/cards/:id', auth, async (req, res) => {
  await pool.query('DELETE FROM cards WHERE id=?', [req.params.id]);
  broadcast(_wss, 'card_deletado', { id: parseInt(req.params.id) });
  res.json({ ok: true });
});

module.exports = { router, setWss };