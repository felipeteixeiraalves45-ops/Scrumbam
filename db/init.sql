-- ============================================================
-- banco_scrumban — Scrumban App
-- Servidor: 192.168.2.25 | Criado: Março 2026
-- ============================================================

CREATE DATABASE IF NOT EXISTS banco_scrumban CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE banco_scrumban;

-- ============================================================
-- WORKSPACES
-- ============================================================
CREATE TABLE workspaces (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  nome          VARCHAR(100) NOT NULL,
  slug          VARCHAR(100) NOT NULL UNIQUE,
  descricao     TEXT,
  cor           VARCHAR(7) DEFAULT '#534AB7',
  dark_ops      TINYINT(1) DEFAULT 0,
  criado_em     DATETIME DEFAULT CURRENT_TIMESTAMP,
  atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- ============================================================
-- USUARIOS
-- ============================================================
CREATE TABLE usuarios (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  nome             VARCHAR(100) NOT NULL,
  email            VARCHAR(150) NOT NULL UNIQUE,
  senha_hash       VARCHAR(255) NOT NULL,
  papel            ENUM('owner','admin','lead','dev','qa','viewer') DEFAULT 'dev',
  avatar_iniciais  VARCHAR(3),
  avatar_cor       VARCHAR(7) DEFAULT '#EEEDFE',
  avatar_txt       VARCHAR(7) DEFAULT '#3C3489',
  ativo            TINYINT(1) DEFAULT 1,
  totp_secret      VARCHAR(100),
  totp_ativo       TINYINT(1) DEFAULT 0,
  ultimo_login     DATETIME,
  criado_em        DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ============================================================
-- MEMBROS DO WORKSPACE
-- ============================================================
CREATE TABLE workspace_membros (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  workspace_id  INT NOT NULL,
  usuario_id    INT NOT NULL,
  papel         ENUM('owner','admin','lead','dev','qa','viewer') DEFAULT 'dev',
  criado_em     DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ws_usr (workspace_id, usuario_id),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  FOREIGN KEY (usuario_id)   REFERENCES usuarios(id)   ON DELETE CASCADE
);

-- ============================================================
-- PROJETOS
-- ============================================================
CREATE TABLE projetos (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  workspace_id  INT NOT NULL,
  nome          VARCHAR(150) NOT NULL,
  descricao     TEXT,
  cor           VARCHAR(7) DEFAULT '#534AB7',
  dark_ops      TINYINT(1) DEFAULT 0,
  arquivado     TINYINT(1) DEFAULT 0,
  criado_por    INT,
  criado_em     DATETIME DEFAULT CURRENT_TIMESTAMP,
  atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  FOREIGN KEY (criado_por)   REFERENCES usuarios(id)   ON DELETE SET NULL
);

-- ============================================================
-- COLUNAS DO BOARD
-- ============================================================
CREATE TABLE colunas (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  projeto_id  INT NOT NULL,
  nome        VARCHAR(100) NOT NULL,
  ordem       INT DEFAULT 0,
  wip_limit   INT DEFAULT 0,
  cor_header  VARCHAR(7) DEFAULT '#F1EFE8',
  cor_titulo  VARCHAR(7) DEFAULT '#2C2C2A',
  cor_badge   VARCHAR(7) DEFAULT '#D3D1C7',
  tipo        ENUM('backlog','normal','done') DEFAULT 'normal',
  FOREIGN KEY (projeto_id) REFERENCES projetos(id) ON DELETE CASCADE
);

-- ============================================================
-- SPRINTS
-- ============================================================
CREATE TABLE sprints (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  projeto_id      INT NOT NULL,
  nome            VARCHAR(100) NOT NULL,
  objetivo        TEXT,
  data_inicio     DATE,
  data_fim        DATE,
  capacidade_pts  INT DEFAULT 0,
  status          ENUM('planejamento','ativo','fechado') DEFAULT 'planejamento',
  fechado_em      DATETIME,
  criado_em       DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (projeto_id) REFERENCES projetos(id) ON DELETE CASCADE
);

-- ============================================================
-- EPICOS
-- ============================================================
CREATE TABLE epicos (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  projeto_id  INT NOT NULL,
  nome        VARCHAR(150) NOT NULL,
  descricao   TEXT,
  cor         VARCHAR(7) DEFAULT '#534AB7',
  status      ENUM('aberto','em_andamento','fechado') DEFAULT 'aberto',
  data_inicio DATE,
  data_fim    DATE,
  criado_em   DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (projeto_id) REFERENCES projetos(id) ON DELETE CASCADE
);

-- ============================================================
-- LABELS
-- ============================================================
CREATE TABLE labels (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  projeto_id INT NOT NULL,
  nome       VARCHAR(80) NOT NULL,
  cor_bg     VARCHAR(7),
  cor_txt    VARCHAR(7),
  FOREIGN KEY (projeto_id) REFERENCES projetos(id) ON DELETE CASCADE
);

-- ============================================================
-- CARDS
-- ============================================================
CREATE TABLE cards (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  projeto_id      INT NOT NULL,
  coluna_id       INT NOT NULL,
  sprint_id       INT,
  epico_id        INT,
  titulo          VARCHAR(255) NOT NULL,
  descricao       TEXT,
  tipo            ENUM('feature','bug','debt','devops','task') DEFAULT 'task',
  prioridade      ENUM('critica','alta','media','baixa') DEFAULT 'media',
  pontos          INT DEFAULT 0,
  ordem           INT DEFAULT 0,
  bloqueado       TINYINT(1) DEFAULT 0,
  motivo_bloqueio TEXT,
  confidencial    TINYINT(1) DEFAULT 0,
  risco_atraso    DECIMAL(5,2) DEFAULT 0.00,
  data_inicio     DATE,
  data_fim        DATE,
  criado_por      INT,
  criado_em       DATETIME DEFAULT CURRENT_TIMESTAMP,
  atualizado_em   DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  concluido_em    DATETIME,
  FOREIGN KEY (projeto_id) REFERENCES projetos(id) ON DELETE CASCADE,
  FOREIGN KEY (coluna_id)  REFERENCES colunas(id)  ON DELETE CASCADE,
  FOREIGN KEY (sprint_id)  REFERENCES sprints(id)  ON DELETE SET NULL,
  FOREIGN KEY (epico_id)   REFERENCES epicos(id)   ON DELETE SET NULL,
  FOREIGN KEY (criado_por) REFERENCES usuarios(id) ON DELETE SET NULL
);

-- ============================================================
-- CARD → RESPONSÁVEIS (N:N)
-- ============================================================
CREATE TABLE card_responsaveis (
  card_id     INT NOT NULL,
  usuario_id  INT NOT NULL,
  PRIMARY KEY (card_id, usuario_id),
  FOREIGN KEY (card_id)    REFERENCES cards(id)    ON DELETE CASCADE,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
);

-- ============================================================
-- CARD → LABELS (N:N)
-- ============================================================
CREATE TABLE card_labels (
  card_id   INT NOT NULL,
  label_id  INT NOT NULL,
  PRIMARY KEY (card_id, label_id),
  FOREIGN KEY (card_id)  REFERENCES cards(id)  ON DELETE CASCADE,
  FOREIGN KEY (label_id) REFERENCES labels(id) ON DELETE CASCADE
);

-- ============================================================
-- DEPENDÊNCIAS ENTRE CARDS
-- ============================================================
CREATE TABLE card_dependencias (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  card_id    INT NOT NULL,
  depende_de INT NOT NULL,
  tipo       ENUM('bloqueia','relacionado','duplica') DEFAULT 'bloqueia',
  FOREIGN KEY (card_id)    REFERENCES cards(id) ON DELETE CASCADE,
  FOREIGN KEY (depende_de) REFERENCES cards(id) ON DELETE CASCADE
);

-- ============================================================
-- CHECKLIST
-- ============================================================
CREATE TABLE card_checklist (
  id        INT AUTO_INCREMENT PRIMARY KEY,
  card_id   INT NOT NULL,
  texto     VARCHAR(255) NOT NULL,
  concluido TINYINT(1) DEFAULT 0,
  ordem     INT DEFAULT 0,
  FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE
);

-- ============================================================
-- COMENTÁRIOS
-- ============================================================
CREATE TABLE comentarios (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  card_id       INT NOT NULL,
  usuario_id    INT NOT NULL,
  texto         TEXT NOT NULL,
  editado       TINYINT(1) DEFAULT 0,
  criado_em     DATETIME DEFAULT CURRENT_TIMESTAMP,
  atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (card_id)    REFERENCES cards(id)    ON DELETE CASCADE,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
);

-- ============================================================
-- HISTÓRICO DE MOVIMENTAÇÕES
-- ============================================================
CREATE TABLE historico_movimentacoes (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  card_id        INT NOT NULL,
  usuario_id     INT,
  coluna_origem  INT,
  coluna_destino INT,
  campo          VARCHAR(50),
  valor_anterior TEXT,
  valor_novo     TEXT,
  tipo           ENUM('mover','criar','editar','bloquear','desbloquear','comentar','concluir','reabrir') DEFAULT 'editar',
  criado_em      DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (card_id)    REFERENCES cards(id)    ON DELETE CASCADE,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
);

-- ============================================================
-- AUDITORIA (owner/admin only)
-- ============================================================
CREATE TABLE auditoria (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id   INT,
  workspace_id INT,
  projeto_id   INT,
  acao         VARCHAR(100) NOT NULL,
  entidade     VARCHAR(50),
  entidade_id  INT,
  payload      JSON,
  ip           VARCHAR(45),
  criado_em    DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
);

-- ============================================================
-- SESSÕES JWT ATIVAS
-- ============================================================
CREATE TABLE sessoes (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id  INT NOT NULL,
  token_hash  VARCHAR(255) NOT NULL UNIQUE,
  ip          VARCHAR(45),
  user_agent  TEXT,
  ativo       TINYINT(1) DEFAULT 1,
  criado_em   DATETIME DEFAULT CURRENT_TIMESTAMP,
  expira_em   DATETIME,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
);

-- ============================================================
-- AUTOMAÇÕES
-- ============================================================
CREATE TABLE automacoes (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  projeto_id  INT NOT NULL,
  nome        VARCHAR(150) NOT NULL,
  ativa       TINYINT(1) DEFAULT 1,
  gatilho     ENUM('card_movido','card_em_coluna_x_dias','sprint_fechado','pr_mergeado','card_criado') NOT NULL,
  condicoes   JSON,
  acoes       JSON,
  execucoes   INT DEFAULT 0,
  ultima_exec DATETIME,
  criado_em   DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (projeto_id) REFERENCES projetos(id) ON DELETE CASCADE
);

-- ============================================================
-- WEBHOOKS
-- ============================================================
CREATE TABLE webhooks (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  projeto_id INT NOT NULL,
  url        VARCHAR(500) NOT NULL,
  eventos    JSON,
  secret     VARCHAR(100),
  ativo      TINYINT(1) DEFAULT 1,
  criado_em  DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (projeto_id) REFERENCES projetos(id) ON DELETE CASCADE
);

-- ============================================================
-- NOTIFICAÇÕES
-- ============================================================
CREATE TABLE notificacoes (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id INT NOT NULL,
  tipo       VARCHAR(50),
  titulo     VARCHAR(255),
  mensagem   TEXT,
  lida       TINYINT(1) DEFAULT 0,
  link       VARCHAR(500),
  criado_em  DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
);

-- ============================================================
-- MÉTRICAS DE SPRINT (cache calculado)
-- ============================================================
CREATE TABLE sprint_metricas (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  sprint_id       INT NOT NULL UNIQUE,
  pts_planejados  INT DEFAULT 0,
  pts_entregues   INT DEFAULT 0,
  itens_entregues INT DEFAULT 0,
  lead_time_avg   DECIMAL(8,2) DEFAULT 0,
  cycle_time_avg  DECIMAL(8,2) DEFAULT 0,
  taxa_bloqueios  DECIMAL(5,2) DEFAULT 0,
  bugs_entregues  INT DEFAULT 0,
  debt_entregues  INT DEFAULT 0,
  carryover       INT DEFAULT 0,
  calculado_em    DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (sprint_id) REFERENCES sprints(id) ON DELETE CASCADE
);

-- ============================================================
-- SCORES DE PRODUTIVIDADE (invisível para membros)
-- ============================================================
CREATE TABLE produtividade_scores (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id      INT NOT NULL,
  projeto_id      INT NOT NULL,
  sprint_id       INT,
  pts_entregues   INT DEFAULT 0,
  taxa_retrabalho DECIMAL(5,2) DEFAULT 0,
  freq_bloqueios  INT DEFAULT 0,
  cycle_time_avg  DECIMAL(8,2) DEFAULT 0,
  pontualidade    DECIMAL(5,2) DEFAULT 0,
  score_final     DECIMAL(5,2) DEFAULT 0,
  calculado_em    DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  FOREIGN KEY (projeto_id) REFERENCES projetos(id) ON DELETE CASCADE
);

-- ============================================================
-- SEED DATA
-- ============================================================

INSERT INTO workspaces (nome, slug, descricao, cor) VALUES
  ('Workspace Principal', 'principal', 'Workspace padrão', '#534AB7');

-- admin@scrumban.local / admin123
INSERT INTO usuarios (nome, email, senha_hash, papel, avatar_iniciais, avatar_cor, avatar_txt) VALUES
  ('Administrador', 'admin@scrumban.local', SHA2('admin123', 256), 'owner', 'AD', '#EEEDFE', '#3C3489'),
  ('Diogo',         'diogo@scrumban.local',  SHA2('diogo123',  256), 'admin', 'DI', '#E6F1FB', '#042C53');

INSERT INTO workspace_membros (workspace_id, usuario_id, papel) VALUES
  (1, 1, 'owner'),
  (1, 2, 'admin');

INSERT INTO projetos (workspace_id, nome, descricao, cor, criado_por) VALUES
  (1, 'Projeto Demo', 'Board de demonstração do Scrumban', '#534AB7', 1);

INSERT INTO colunas (projeto_id, nome, ordem, wip_limit, cor_header, cor_titulo, cor_badge, tipo) VALUES
  (1, 'Backlog',      0, 0, '#F1EFE8', '#2C2C2A', '#D3D1C7', 'backlog'),
  (1, 'A Fazer',      1, 0, '#E6F1FB', '#042C53', '#B5D4F4', 'normal'),
  (1, 'Em Progresso', 2, 3, '#EEEDFE', '#26215C', '#CECBF6', 'normal'),
  (1, 'Review / QA',  3, 0, '#FAEEDA', '#412402', '#FAC775', 'normal'),
  (1, 'Concluído',    4, 0, '#EAF3DE', '#173404', '#C0DD97', 'done');

INSERT INTO sprints (projeto_id, nome, objetivo, data_inicio, data_fim, capacidade_pts, status) VALUES
  (1, 'Sprint 1', 'Entrega do MVP base', CURDATE(), DATE_ADD(CURDATE(), INTERVAL 14 DAY), 40, 'ativo');

INSERT INTO labels (projeto_id, nome, cor_bg, cor_txt) VALUES
  (1, 'urgente',   '#FCEBEB', '#501313'),
  (1, 'melhoria',  '#EEEDFE', '#3C3489'),
  (1, 'backend',   '#E6F1FB', '#042C53'),
  (1, 'frontend',  '#E1F5EE', '#04342C'),
  (1, 'infra',     '#FAEEDA', '#412402');

INSERT INTO cards (projeto_id, coluna_id, sprint_id, titulo, descricao, tipo, prioridade, pontos, ordem, criado_por) VALUES
  (1, 1, NULL, 'Melhorar documentação da API', 'Adicionar exemplos de uso em todos os endpoints', 'task', 'baixa', 2, 0, 1),
  (1, 1, NULL, 'Implementar 2FA via TOTP', 'Google Authenticator compatível', 'feature', 'alta', 5, 1, 1),
  (1, 2, 1, 'Setup inicial do projeto', 'Docker, Node, MySQL, estrutura de pastas', 'task', 'alta', 3, 0, 1),
  (1, 3, 1, 'Autenticação JWT', 'Login, refresh token, blacklist, sessões ativas', 'feature', 'alta', 5, 0, 1),
  (1, 3, 1, 'Board com drag and drop', 'Colunas configuráveis, WIP limit, swimlanes', 'feature', 'media', 8, 1, 1),
  (1, 4, 1, 'API de webhooks v2', 'PR #412 aberto — aguardando aprovação', 'feature', 'media', 8, 0, 1),
  (1, 4, 1, 'Fix paginação em tabelas grandes', 'Bug reportado na tela de relatórios', 'bug', 'baixa', 2, 1, 1),
  (1, 5, 1, 'Redesign da tela de login', 'Novo layout aprovado pelo time', 'feature', 'baixa', 5, 0, 1);

-- Card bloqueado demo
UPDATE cards SET bloqueado = 1, motivo_bloqueio = 'Aguardando aprovação do design' WHERE id = 5;

INSERT INTO automacoes (projeto_id, nome, gatilho, condicoes, acoes) VALUES
  (1, 'Auto-mover carryover no fechamento', 'sprint_fechado',
   '{}',
   '{"mover_nao_concluidos": "backlog", "adicionar_label": "carryover"}'),
  (1, 'Bloquear card parado 3+ dias em progresso', 'card_em_coluna_x_dias',
   '{"coluna_tipo": "normal", "dias": 3}',
   '{"bloquear": true, "motivo": "Parado em progresso por mais de 3 dias"}');