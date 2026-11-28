# Guerreiros Mágicos RPG — notas de desenvolvimento

Sistema do Foundry VTT 14 (id `guerreirosmagicos`, repositório `rezendesjoao/guerreirosmagicos-rpg`). A aparência
veio da ficha do Império de Jade (`Desktop/ImperioJade/imperiodejade`), sem nada japonês, nas cores da logo (céu azul,
cristal, branco, violeta e magenta; dourado só no que brilha). As regras são do usuário: `../GM_Reborn.txt` e
`../perguntas_respondidas.txt` (fora do repositório); o texto dele pode ir inteiro para os compêndios, com a
ortografia corrigida.

## Regras que a ficha segue
- Atributos: físicos Força, Agilidade (antes Reação), Precisão, Resiliência; mentais Sabedoria, Disciplina, Potência,
  Percepção (mental desde a 0.3). Criação: 5 físicos, 5 mentais, 5 livres, no máximo 7 por atributo antes da herança;
  os frutos dos marcos (`pontosExtra`) somam pontos e liberam passar de 7.
- Energia Vital (é a vida; PEVs) = 25 + Resiliência × 3; Mana Máxima = Sabedoria × 2; Barreira máxima = metade da
  Energia. A Mana zera no início do combate, ganha 1 por teste em que se passa (automático no ataque contra a Defesa
  dos alvos e na conjuração; botão nos testes) e 1 nas rodadas pares; pode ficar negativa; a cada 5, +1 em todas as
  rolagens (`manaBonus`). Manobra de Mana nunca dá Mana.
- Corpo e Mente = média de dois atributos, para baixo. Defesa = 10 + Agilidade + Percepção.
- Testes: sempre 3d6 + atributo (`TEST_DICE`, decisão dele em 2026-11-27); crítico = os três dados iguais.
  Crítico = todos os dados iguais; arma tem a linha Crítico. Falha Crítica e Supremo só com TODOS os dados da rolagem em 1 (ou no maior número), em qualquer rolagem. Crítico dobra o dano.
- Conjurar: Disciplina contra a dificuldade (0 = sem teste); falha = acidente mágico pela diferença (`ACCIDENTS`).
- Efeitos com acúmulo: status effects do Foundry com `flags.guerreirosmagicos.stacks` (`module/effects.mjs`; os
  dados saem de `src/data/efeitos.json` para `module/efeitos-data.mjs` no build). Os `mods` por acúmulo entram em
  `prepareDerivedData`; a manutenção (`maintenance`, no `updateCombat` de nova rodada, pelo mestre ativo) queima,
  regenera, dá barreira e tira 1 acúmulo dos que não são `state`.
- Automação dos efeitos (pedido do usuário em 2026-11-28: TODOS 100% automáticos, inclusive stacks): tudo passa
  pelos pipelines de `effects.mjs` — `applyEffect` (o HUD é desviado para ele no `preCreateActiveEffect`),
  `applyDamage` (com `ctx.type`/`ctx.source`; `source: "dot"` ignora RD), `applyHealing`, `applyBarrier`,
  `beginAction` (chamado em ataque, conjuração e manobra) e `maintenance`. Grade em `grid.mjs`: distância em
  quadrados com diagonal = 2 (regra da mesa), `preMoveToken` bloqueia Fedorento na cruz e Enraizado/Congelado/pedra;
  empurrões do sistema passam `{ gmForced: true }`. Escrita em documento de outro dono vai pelo socket
  (`system.json` tem `socket: true`) para o mestre ativo. Chaves de flag com uuid usam `flagKey` (ponto vira `_`).
- Habilidades das heranças em `module/abilities.mjs` (pedido de 2026-11-28: todas automáticas ao clique ou reação).
  Quem tem o quê sai dos nomes dos itens `heranca` e `linhagem` (`bloodOf`, `ABILITIES`). Elas se penduram nos gatilhos
  de `effects.mjs` (`onTrigger`/`fire`/`filter`: effectIn, effectLanded, damageIn, damaged, healIn, healed,
  barrierGiven, castMods, accident, castButtons, rollButtons, cast, maintenance, combatStart, combatEnd, mindFail,
  manaPartner) e os botões de chat delas ficam em `CHAT_ACTIONS`. Estado em `flags.guerreirosmagicos.hab.<id>`
  (`recarga`, `usado`); fio em `flags.fio`. Mana gasta sempre por `spendMana` (Shanti). Interpretações: nível no arcano
  = nota da Maestria da disciplina (F = 1 … S = 7); Anti-Cura impede toda cura; Restauração dá 2 Álgido; o painel
  oculto do navegador trava animações de token (teste com `animate: false`).
- Manobras de Mana em `module/maneuvers.mjs`: reconhecidas pelo nome (`KEYS`); as de próximo golpe/magia ficam em
  `flags.guerreirosmagicos.armadas` e são gastas pelos gatilhos attackMods, castMods, barrierIn, damageIn e
  resistBonus; reações viram botões via attackReactions e castButtons. A faixa da ficha é `maneuversView`.
- Magias em `module/spells.mjs` (pedido de 2026-11-28: o compêndio inteiro, ranques E a B, 100% automático), por
  nome (`spellKey`, `SPELL_RUN`); a maquinaria em `module/spell-engine.mjs`: `Cast` (alvos, `roll`, `hit`, `fx`,
  `heal`, `barrier`, cartão de Resolução com botões `spellAct`), grade (área N×N = raio floor(N/2), mínimo 1, em
  Chebyshev; cone/linha a partir do conjurador na direção do alvo; projétil acerta o primeiro no caminho), zonas
  (flag `zones` da cena + Drawing; `ZONES[kind].tick/enter/end`), invocações (atores na pasta Invocações, flag
  `summon`; `object` bloqueia passagem) e marcas (`flags.guerreirosmagicos.magia.<chave>`, `until` = rodada do fim).
  `castMagic` chama `resolve` logo após o teste; sem alvo, o botão Resolver magia fica. Os dados vêm de
  `tools/magias-novas.mjs` (gera `src/data/magias.json`; rode-o de novo só para recriar). Gatilhos novos em
  `effects.mjs`: action (beginAction), roundStart (fim da manutenção), keepStack; `ATTACK_TARGET_MODS` em
  attackMods (com `onHit`); `gmOp`/`registerGMOp` para o que só o mestre cria. Testes: um mundo com Mago/inimigos e
  `SPELL_RUN[chave].resolve(item, null)` com os diálogos respondidos (todas as 153 sem erro em 2026-11-28).
- Escolhas minhas nas magias (confirmar com o usuário): áreas ofensivas só pegam o outro lado e as de ajuda só o
  seu; resistência = 10 + Disciplina (Incêndio, Glifo, Necromancia e Feitiçaria usam o total do teste do
  conjurador); Derrubado = −2 Defesa até se mover; Agarrado = não anda nem evade (ataques somam a Agilidade dele);
  Fogo Selvagem = 1 por acúmulo na manutenção e 1 Queimadura nos adjacentes; Peste Ígnea dobra, queima e ativa o
  Fogo Selvagem na hora; Gavinhas = 2 Enraizado; poça de ácido = Pot por manutenção e ao entrar, 3 rodadas;
  durações não escritas = 3 rodadas (Borrasca, Ar Estagnado, Muralha de Gelo, Névoa Fétida…); Totem com
  durabilidade 10 + Sab×2; Lufada leva 1 a 3 quadrados; Kyrie Profanum devolve o d4 a quem feriu; Mortalha cura na
  hora o mesmo que a Regeneração; Super Derretimento centrado no conjurador (que não queima); Bolha Mágica com custo
  3, alcance 4, dif. 12 (o handout só tem a linha do efeito); a versão B do Eco Silencioso virou "Miragem Estática"
  (nome do encantamento); Ventríloquo ficou fora (handout vazio); Mordida do Wendigo só dá Anti-Cura (o handout não
  tem dano).
- Escolhas minhas onde o texto não fecha (confirmar com o usuário): Congelado aos 9 de Geladura (o texto do Congelado
  diz 5); Molhado −2 de Calor por acúmulo; Choque testa Mente contra 12; resistência padrão = 10 + Disciplina do
  usuário; Retaliar só quando o ataque acerta; Coral cura o tanto de dano que causou.
- Dificuldades: 8, 10, 12, 14, 16, 18, 20 (`DIFFICULTIES`; a de 8 chamei de "Muito Fácil").

## Onde está cada coisa
- `module/config.mjs`: atributos, nomes que uma fórmula aceita (`FORMULA_NAMES`), criação, fórmulas das reservas,
  dificuldades, tamanhos, notas F→S, as vinte disciplinas da Maestria (quatro linhas de cinco).
- `module/data.mjs`: o personagem (tudo derivado em `prepareDerivedData`, incluindo os bônus do item `linhagem`) e os
  itens `arma`, `magia`, `objeto`, `tecnica`, `heranca` (Herança Sanguínea) e `linhagem` (Tipo de Herança: bônus,
  `livres` + `escolhidos`, tamanho, `capital`, `escolha` com opções). `migrateData` leva fichas da 0.1 (reacao,
  boletim, vida, atributo da arma).
- `module/rolls.mjs`: testes, ataque, dano, conjuração, critério de crítico (`critOf`) e os botões dos cartões
  (`renderChatMessageHTML`).
- `module/sheets.mjs`: ficha de personagem (trilho, cabeçalho, uma parte por aba em `templates/parts/`; `attr.hbs` é o
  parcial `gm-attr`) e ficha de item. `_onDropItem` cuida da herança: o tipo traz a herança do mesmo compêndio, pergunta
  as escolhas (`askHeritageChoices`) e troca a anterior. `_processFormData` segura o máximo de 7.
- Magia: `frase`, `custo` (Mana ou Energia Vital, escolha no cartão), `conjuracao`, `reacao`, `dificuldade`, `nivel`,
  `ranque`, `efeito` (resumo da tabela) e `rolagens` [{rotulo, formula, unidade}], digitadas na ficha do item como
  linhas "Rótulo = fórmula" (`MagicData.parseRolagens`). A Mana zera no `combatStart` (o mestre ativo faz).
- `src/data/*.json` (heranças, regras, magias, manobras, armas, efeitos) (do `Magias_Ranque_E.txt` do usuário, em
  Downloads): o texto do jogo. `node tools/build.mjs` gera
  `src/packs/` e compila `packs/` (herancas, regras, tabelas) com o CLI do Foundry da Eternia; `src/packs` e `packs`
  não vão para o git, o zip leva `packs`. Ids estáveis por nome.
- `styles/guerreiros.css`: ficha e itens; `styles/chat.css`: os cartões (mensagens com a classe `gm-message`, posta no `renderChatMessageHTML` de `rolls.mjs`). `styles/fonts.css`: Cinzel e Cormorant Garamond (Google Fonts), Gelasio embutida.

## Regras de código
- Código e comentários em inglês; interface em `lang/pt-BR.json` (registrado também para `en`).
- Um campo `name` aparece uma vez só no formulário inteiro (as abas são partes do mesmo `<form>`).
- `<prose-mirror>` só quando dá para editar (com `toggled`); sem edição, `<div class="gm-prose">` com o HTML
  enriquecido (o editor desativado sem `toggled` aparece vazio).

## Teste local
- `Data/systems/guerreirosmagicos` é uma junção para esta pasta; o mundo de teste é o `guerreiros-teste`.
- Servidor sem janela: o `launcher.mjs` da Eternia com `ELECTRON_RUN_AS_NODE=1` e `--port=30037 --world=guerreiros-teste`;
  desligue no fim (ele trava o Data inteiro e os packs). O mundo começa pausado: despause antes dos prints.

## Release
1. `version` e `download` no `system.json`; entrada nova no CHANGELOG; `node tools/build.mjs` (Foundry desligado).
2. `node tools/package.mjs` (gera `dist/guerreirosmagicos.zip` e `dist/system.json`).
3. Commit, push e `gh release create vX.Y.Z dist/system.json dist/guerreirosmagicos.zip --repo rezendesjoao/guerreirosmagicos-rpg`.
