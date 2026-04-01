const pool = require('../db');

// Calcula score de produtividade de todos os membros de um projeto
async function calcularScores(projeto_id, sprint_id) {
  try {
    const [membros] = await pool.query(
      `SELECT DISTINCT cr.usuario_id FROM card_responsaveis cr
       JOIN cards c ON c.id=cr.card_id WHERE c.projeto_id=?`, [projeto_id]
    );

    for (const { usuario_id } of membros) {
      const where = sprint_id ? 'c.sprint_id=?' : '1=1';
      const params = sprint_id ? [projeto_id, usuario_id, sprint_id] : [projeto_id, usuario_id];

      const [[pts]] = await pool.query(
        `SELECT COALESCE(SUM(c.pontos),0) as n FROM cards c
         JOIN card_responsaveis cr ON cr.card_id=c.id
         JOIN colunas col ON col.id=c.coluna_id
         WHERE c.projeto_id=? AND cr.usuario_id=? AND col.tipo='done' AND ${where}`,
        params
      );

      const [[retrabalho]] = await pool.query(
        `SELECT COUNT(*) as n FROM historico_movimentacoes h
         JOIN cards c ON c.id=h.card_id
         JOIN card_responsaveis cr ON cr.card_id=c.id
         WHERE c.projeto_id=? AND cr.usuario_id=? AND h.tipo='reabrir'`,
        [projeto_id, usuario_id]
      );

      const [[bloqueios]] = await pool.query(
        `SELECT COUNT(*) as n FROM historico_movimentacoes h
         JOIN cards c ON c.id=h.card_id
         JOIN card_responsaveis cr ON cr.card_id=c.id
         WHERE c.projeto_id=? AND cr.usuario_id=? AND h.tipo='bloquear'`,
        [projeto_id, usuario_id]
      );

      const [[ct]] = await pool.query(
        `SELECT AVG(TIMESTAMPDIFF(HOUR,c.criado_em,c.concluido_em)/24) as avg
         FROM cards c JOIN card_responsaveis cr ON cr.card_id=c.id
         WHERE c.projeto_id=? AND cr.usuario_id=? AND c.concluido_em IS NOT NULL`,
        [projeto_id, usuario_id]
      );

      const score = Math.max(0, Math.min(100,
        (pts.n * 2) - (retrabalho.n * 5) - (bloqueios.n * 3)
      ));

      await pool.query(
        `INSERT INTO produtividade_scores
           (usuario_id,projeto_id,sprint_id,pts_entregues,taxa_retrabalho,freq_bloqueios,cycle_time_avg,score_final)
         VALUES (?,?,?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE
           pts_entregues=VALUES(pts_entregues), taxa_retrabalho=VALUES(taxa_retrabalho),
           freq_bloqueios=VALUES(freq_bloqueios), cycle_time_avg=VALUES(cycle_time_avg),
           score_final=VALUES(score_final), calculado_em=NOW()`,
        [usuario_id, projeto_id, sprint_id||null, pts.n, retrabalho.n, bloqueios.n,
         parseFloat((ct.avg||0).toFixed(2)), score]
      );
    }
  } catch (e) {
    console.error('[engine] Erro ao calcular scores:', e.message);
  }
}

// Executa automações de "card parado X dias"
async function verificarAutomacoes() {
  try {
    const [automacoes] = await pool.query(
      `SELECT a.* FROM automacoes a WHERE a.ativa=1 AND a.gatilho='card_em_coluna_x_dias'`
    );

    for (const auto of automacoes) {
      const cond = auto.condicoes || {};
      const dias = cond.dias || 3;
      const acoes = auto.acoes || {};

      const [cards] = await pool.query(
        `SELECT c.id FROM cards c
         JOIN colunas col ON col.id=c.coluna_id
         WHERE col.projeto_id=? AND col.tipo='normal' AND c.bloqueado=0
         AND c.atualizado_em <= DATE_SUB(NOW(), INTERVAL ? DAY)`,
        [auto.projeto_id, dias]
      );

      for (const { id } of cards) {
        if (acoes.bloquear) {
          await pool.query(
            'UPDATE cards SET bloqueado=1, motivo_bloqueio=? WHERE id=?',
            [acoes.motivo || `Parado por mais de ${dias} dias`, id]
          );
          await pool.query(
            'INSERT INTO historico_movimentacoes (card_id,tipo,valor_novo) VALUES (?,?,?)',
            [id, 'bloquear', `[Auto] ${acoes.motivo}`]
          );
        }
      }

      await pool.query('UPDATE automacoes SET execucoes=execucoes+1, ultima_exec=NOW() WHERE id=?', [auto.id]);
    }
  } catch (e) {
    console.error('[engine] Erro em automações:', e.message);
  }
}

// Calcula risco de atraso para cards ativos
async function calcularRiscoAtraso() {
  try {
    const [cards] = await pool.query(
      `SELECT c.id, c.tipo, c.pontos, cr.usuario_id,
         DATEDIFF(c.data_fim, NOW()) as dias_restantes
       FROM cards c
       JOIN colunas col ON col.id=c.coluna_id
       LEFT JOIN card_responsaveis cr ON cr.card_id=c.id
       WHERE col.tipo NOT IN ('done','backlog') AND c.data_fim IS NOT NULL AND c.concluido_em IS NULL`
    );

    for (const card of cards) {
      let risco = 0;

      if (card.dias_restantes <= 0) risco = 95;
      else if (card.dias_restantes <= 1) risco = 75;
      else if (card.dias_restantes <= 2) risco = 50;
      else if (card.pontos >= 8) risco += 25;

      // Histórico do responsável
      if (card.usuario_id) {
        const [[hist]] = await pool.query(
          `SELECT AVG(CASE WHEN c2.concluido_em > DATE_ADD(c2.criado_em, INTERVAL ? DAY) THEN 1 ELSE 0 END) as taxa_atraso
           FROM cards c2 JOIN card_responsaveis cr2 ON cr2.card_id=c2.id
           WHERE cr2.usuario_id=? AND c2.concluido_em IS NOT NULL LIMIT 20`,
          [card.pontos || 3, card.usuario_id]
        );
        risco += parseFloat((hist.taxa_atraso || 0) * 20);
      }

      risco = Math.min(100, Math.round(risco));
      await pool.query('UPDATE cards SET risco_atraso=? WHERE id=?', [risco, card.id]);
    }
  } catch (e) {
    console.error('[engine] Erro ao calcular risco:', e.message);
  }
}

module.exports = { calcularScores, verificarAutomacoes, calcularRiscoAtraso };