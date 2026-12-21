# Guerreiros Mágicos RPG — notas de desenvolvimento

Sistema do Foundry VTT 14 (id `guerreirosmagicos`, repositório `rezendesjoao/guerreirosmagicos-rpg`). A aparência
veio da ficha do Império de Jade (`Desktop/ImperioJade/imperiodejade`), sem nada japonês, nas cores da logo (céu azul,
cristal, branco, violeta e magenta; dourado só no que brilha). As regras são do usuário: `../GM_Reborn.txt` e
`../perguntas_respondidas.txt` (fora do repositório); o texto dele pode ir inteiro para os compêndios, com a
ortografia corrigida.

## Respostas do mestre (2026-12-02, `../respostas_do_mestre.txt`) — valem sobre o que estiver escrito abaixo
- Aplicadas na 1.0.0; o texto para a mesa está no diário **Regras da Mesa** (`regras.json`). Código em `module/combat.mjs`
  (iniciativa, estados 0 PEV/Mana, ações, oportunidade, Agarrar, descanso/cena/marco/XP/queda, grimórios) e espalhado em
  effects/rolls/spell-engine. Bônus de Mana só em testes; dobra no dano final; crítico passa por toda defesa e não ignora
  RD; magia ofensiva vence a Defesa (`Cast.beats`); dificuldade de efeito = total da rolagem; áreas pegam todos
  (`Cast.victim`/`spare`); adjacente = distância 1 (diagonal não); arma só nas distâncias do Alcance (`reachSet`,
  `REACH_MODS`); teto 10; neutro não é aliado nem inimigo (`foes`/`allies` em grid.mjs).
- Efeitos: `complex` (negativo complexo), `decays` (estado que perde acúmulo); mods com sufixo `Fixa` não multiplicam.
- Interpretações minhas a confirmar: Fogo Selvagem = 3 de dano por acúmulo; Vagareza = −1 de Movimento por acúmulo; Aríete
  e Investida Montada pedem corrida; performances resistidas com Mente contra 10 + Precisão; agarrar = ataque desarmado
  contra a Defesa; XP não é cumulativa entre ranques; preços todos meus; Macabra retirada (A5) embora X2 a confirme;
  7ª divindade não informada (a lista tem 7 nomes achados nos textos); Patrício soma 1.000 Zodia.
- Pendentes do mestre: imagem dos cones (M3), ingredientes (A12), textos vazios (T5: Bardabim, Salahmaleko, Mômaro,
  Gatuno…), X6, G5 (não entendeu), Película contra tique (E12), atributos de Leanan Sidhe e Val Leo.
- Conteúdo: `tools/bestiario.mjs` (+ `tools/roll20.mjs`), `tools/fichas.mjs`, `tools/mapas.py`, `tools/materiais.mjs`, `tools/maestrias.mjs` (agora lê `../Maestrias-atualizado.txt`);
  `legados.json` e `taros.json` vieram das respostas. Criaturas são `character` com `flags.criatura`.

## Pedido de 2026-12-21, segunda parte (1.9.0): magias por ranque
- `magias.json` reordenado pela lista do usuário (ranque/arcano/nível); as magias que ele não listou ficaram como estavam.
  Migração `to190` (migracao.mjs): renomeia (`RENAMED_190`), copia do pack as magias mudadas, refaz `escolhida` e troca
  as que viraram Técnica de Mana pela do pack maestrias.
- Técnicas de Mana em spells.mjs: `ARTS` (golpe na hora: acerto, dano final, dano da magia somado em `extraDano`, efeito ao
  acertar) + `manaStrike`; `artPayable`/`payArt` cobram `custo` em durabilidade (`wear`); castMods zera a Mana. `rollAttack`
  ganhou `dmgMod`, `extraDano`, `scale`, `hitsFlying`, `manaArt`.
- Zonas novas: incendio, peste, espinhos, gelochao, chamas, anel, vapores, esfinge (damageIn tira da durabilidade dela);
  `difficultAt` lê `z.cells`. gmOps `beastForm`/`beastBack` (Circe → Javaporco, Feitiçaria → Podorna; ator novo na pasta
  Invocações com os mesmos donos, volta no primeiro dano). Fio Herege na arma = marca `fioArma` (damageFormula/attackResolved).
- ESCOLHAS MINHAS a confirmar: Lâmina Lasciva, Lâmina Infernal e Pomo Corrupto continuam com custo 0 (a lista não deu
  número); as técnicas novas não têm teste de Disciplina; as convertidas continuam com o teste; a ficha do Javaporco
  (Bestiário, ranque E) é minha; Leque de Adagas pergunta quantas adagas vão em cada inimigo; Fusão Gnômica: passa por
  cima quem tem uma técnica com "Acrobacia" no nome; Miragem Estática = Eco Silencioso B.

## Pedido de 2026-12-21 (1.8.0)
- Elite/Boss: `module/superiores.mjs` (efeitos `elite`/`boss` em efeitos.json, mods `energiaPct` e `mana` lidos em data.mjs; hooks
  de preCreate/preDelete deixam só o mestre dar e só `{ gmSuperior: true }` tirar; `setSuperior`, `phasesOf`, `transcendentalOf`;
  combatente extra com flag `superior`). Flag `prontos` no efeito = números já na ficha (Bestiário): só muda turnos e ações.
- Habilidades das fichas: `habilidades-data.mjs` (puro, usado no build: `abilityKey`, `readAbility`, textos que faltavam),
  `habilidades-base.mjs` (quem tem o quê, ofertas, clique lido do texto), `habilidades-lista.mjs` (`ABILITY` por chave) e
  `habilidades.mjs` (gatilhos). Item `tecnica` com `chave` "criatura.<chave>"; `flags.ataque` = ataque especial que leva a arma;
  `flags.prontos` = número já somado na ficha. Estado em `flags.fichaHab` (some no fim do combate). Gatilhos novos:
  `lastBreath` (applyDamage), `interposed`; `damaged` recebe `before`; attackMods aceita `critDice` e `flags`.
- Áreas que não são retângulo: `pickArea({ cellsOf })`, `crossCells`, `coneFrom`, `outlineOf`; zona aceita `cells`.
- `dangerSense`/`easeExtra` (monstros-data) = Instinto de Perigo; `Cast.typed` para magia que fere mais um Tipo.
- Divindades: `details.divindade` e `divindade2`; leia sempre por `deityNames`/`deityKeys`. Tipo espelhado: `system.tipoAtual`.
- Teste: num token não vinculado novo, o Foundry 14.371 perde a 1ª escrita de `delta.system` na operação seguinte (visto sem
  nenhum hook do sistema); com `animate: true`, `doc.x` só muda ao fim da animação.
- ESCOLHAS MINHAS a confirmar: Peste/Vazio = quem passa em Corpo não sofre nada; Transcendental volta a cada turno do Boss;
  Elite não tem Rápida; Volumoso/Robusto = +10 PEV; "aliado no esquadrão" vale para qualquer aliado fora de esquadrão;
  Aura de Pressão = 3 espaços; textos de `ABILITY_TEXTS`; Runa Chave ficou no ranque D.

## Pedido de 2026-12-15 (1.7.0)
- Forja: `module/forja.mjs` (`ForgeBench`, `forgeService`, `durabilityOf`/`durabilityMax`/`wear`, `rollTrait`, `forgeChips`,
  `FORGE_MATERIALS`/`FORGE_TEXTS`, `reservoir`); configuração `forjaAberta` (jogador só com ela ligada; mestre de graça).
  Arma ganhou `system.durabilidade` (null = cheia) e `system.forja` {vezes, afiar, balancear, enferrujada, tracos,
  efeitos}. Efeito de material entra em `system.propriedades` (weapons.mjs já roda os antigos; os novos — Radiante, Maré
  Mágica, Hipnagogia, Reservatório, Incandescente, Magmática, Basáltica, Glacial, Boreal, Zéfira — estão em forja.mjs).
  `rollDamage` lê `wmods.half`/`wmods.minimize`; `rollApplied` aceita `minimize`.
- Ranque da ficha: `SHEET_RANKS`/`rankForPoints` (config), `system.ranque` (blank = automático), derivados
  `pontosAtributos`/`ranqueAuto`/`ranqueAtual`/`ranqueInfo`; PEV do ranque só com `flags.criatura.porRanque` (monstro feito
  pelo botão). Sobe sozinho (hook em monstros.mjs). Barra `gm-rankbar` na aba Ficha (select só para o mestre).
- Unidades e Esquadrão: `module/esquadrao.mjs` (flag `unidade`; flags de token `esquadrao` {membros, antigos} e `lider`;
  gmOps squadJoin/Leave/Disband/Delay; efeito de estado `esquadrao`). Cimélio/Mímico = `kind.object` e barra cinza.
- Pedras dos Arcanos: `ARCANO_STONES`/`stoneFor`/`askStone` (rolls.mjs), flag `gem` na mensagem → `Cast.gem` maximiza
  `roll`/`dice`, vence a Defesa e tira o teste dos efeitos.
- Técnicas de Mana: `magias.json` com `tecnica: true` → pack maestrias (pasta Técnicas de Mana, `flags.magia`), catálogo
  as põe nas quatro listas (`manaArts`), `Item.asSpell()`/`asSpellItem`. Migração `to170` converte as fichas.
- `spellCount` novo (1 no ranque, 2 depois). Compêndio `itens` (build lê os literais de alchemy.mjs por regex).
- Áreas: `module/areas.mjs` (botão gmClearAreas); `boxFor` em spells.mjs. Efeito `perdido` (efeitos.json).
- ESCOLHAS MINHAS a confirmar: Molhado conduz para os Molhados encostados e para quem usa (1 Choque cada); Pedra =
  acúmulos fixos não mudam (só os tirados em dado); "A para S" da tabela de magias lido como 1 de A e 1 de S; PEV do
  ranque só em monstros; Lágrimas 5×5; preços e textos de Liga Vulcânica/Mistralita; Moldar Terra dura até o fim do
  combate; Familiar fica Oculto ×3 ao começar o combate; durabilidade por disciplina/peso; Durável/Frágil podem levar
  a 10. `tools/armas.mjs` não tem a Serenata ×3 (rodar de novo desfaz).

## Pedido de 2026-12-14 (1.6.0)
- Criação 5/5/5 (`CREATION`); fichas antigas têm `flags.criacaoBase` = `OLD_CREATION` (migracao `to160`, fichas TF no build);
  `pointState`/`denyValue` recebem a base.
- `module/grupo.mjs`: configuração `grupo` (ids), botão Grupo (aba Atores), `preCreateToken` (grupo FRIENDLY, criatura
  HOSTILE), HUD de lado; Montaria: flags `montaria` (token do cavaleiro → id da montaria), `montadoEm` (ator),
  `voadorMontaria`; gmOps `mountUp`/`dismount`; `moveToken` da montaria leva os cavaleiros; `preUpdateToken`/`preMoveToken`
  prendem o cavaleiro no espaço dela. Voador alcança Voador (`targetBlock`, `beginAction`).
- Série de golpes (`strikesOf`/`strikeSeries`/`applySeries` em rolls.mjs; `rollAttack` com `opts.collect`, `rollApplied`
  com `collect`): Ágil = 2, `system.golpes`, "Número de Golpes:", "ataca N vezes", "Acerto: a; b". O botão Ágil saiu.
- `Cast.hit` deixa o dano pendente (`pending` nas flags, botão `spellApplyDamage` → `applyPendingDamage`); `{ now: true }`
  aplica na hora. `pickArea` (prévia no mouse) + `areaFor` nas magias; zona: `color`/`ownColor`/`alpha`, `difficult`
  (lido em `difficultAt`); cor do arcano em `ARCANO_COLORS`.
- `magias.json` editado à mão nesta versão (e as Notas do GM tiradas também de `tools/magias-novas.mjs`, que NÃO tem as
  mudanças de 1.6.0: não rode de novo sem portar). Ágil: texto em `armas.json` (idem `tools/armas.mjs`).
- ESCOLHAS MINHAS a confirmar: Cobra/Anátema = alvo + adjacentes a ele; Circe = alvo à distância 4, javali até a próxima
  rodada, investe até 6 espaços no aliado mais próximo; piscina de sangue e Pequena Chama com 3×3/3 rodadas; Lâmina
  Infernal tem a mesma frase da Lasciva (como veio); "notas do GM" das histórias de NPCs ficaram.

## Pedido de 2026-12-07 (1.3.0)
- Divindades em `module/divindades.mjs`: `DEITIES` (cor, glow, alcunhas, domínios, símbolo, texto), `runeSVG` (runas em SVG
  inline, um glifo por divindade dentro da moldura comum), `deityKey` (lê "Leharin", "Belialruin"…). Só Belialluin veio com
  texto do usuário (escrevi "Belialluin", ele usou também "Belialruin"); os outros têm o que os livros dizem — DOMÍNIOS E
  TEXTOS DOS OUTROS SÃO MEUS, a confirmar/substituir pelo mestre. `GODS` em config.mjs ganhou Belialluin.
- Areia Divina do grupo: configuração de mundo `areiaGrupo` {value, max} (o `system.areia` do ator ficou sem uso). Só o
  mestre escreve; o jogador gasta por `gmOp("spendSand")`. O milagre é um `broadcast("miracle")` (novo em effects.mjs:
  `onBroadcast`/`broadcast`, para todos os clientes): a runa vira textura (SVG → canvas) num PIXI.Container dentro de
  `canvas.primary` (sortLayer 650: acima dos tiles, abaixo dos tokens) e toca `assets/sons/milagre.wav` (sintetizado por
  `python -I tools/som-milagre.py`). `endScene` chama `refillSand`.
- Fórmulas: `module/formula.mjs` (`tidyFormula`) roda no fim de `resolveFormula` ("2d8 + (8) + floor((8)/2)" → "2d8 + 12").
  Prévia do ataque em `module/previa.mjs` (`attackPreview`, `hitChance` exato por enumeração dos dados com o crítico
  da arma e a falha crítica; sem os bônus decididos pelas técnicas no ataque); a barra do token usa `previewTooltip`.
- Propriedades das armas: `armas-data.mjs` ganhou `properties` (build), `propertyChips` em weapons.mjs; a aba Arsenal mostra
  etiquetas com o texto no tooltip.
- Cores das escolas: classes `gm-arc gm-arc--<arcano>` (variável `--arc` em criacao.css); "Arcano" do usuário = `ruina`,
  "Barreira" = `protecao`. Catálogo de magias ganhou `arcano`.
- Desfazer (`module/desfazer.mjs`, só no cliente do mestre): retrato (`toObject`) de cada ator; a cada mudança de ator,
  item ou efeito guarda o retrato anterior; mudanças a menos de 1,5 s viram uma ação (30 guardadas). Restaura por
  diferença com "-=chave" (update com `recursive: false` quebra em token não vinculado), itens e efeitos apagados e
  recriados com `keepId`; opções `gmUndo/gmPiped/gmRule`. Não desfaz posição de token, zonas, invocações nem chat.
- Alquimia: `module/alquimia-bancada.mjs` (ApplicationV2 sem template) usa `benchView`/`craftAtBench`/`useProduct`/`isProduct`
  de alchemy.mjs. Jogador: só com os materiais (não exige a técnica — pedido literal "apenas permitir criar se tiver os
  itens"); mestre: sem materiais e sem ação. `GuerreirosItem.use()` de um produto = `useProduct` (Ação de Movimento).
  Kombucha nova se chama "Kombucha Vermelha" (antes "Kombucha: Kombucha Vermelha"). Barra do token: grupo Itens.
- Monstros: `module/monstros-data.mjs` (puro: `CREATURE_TYPES`, `TRAININGS`, `creatureTypes`, `typeBonus` lido em
  data.mjs) e `module/monstros.mjs` (gatilhos effectIn/damageIn/healIn/maintenance, Montaria ≥ 2×2, botões "Monstro" e
  "Desfazer" na aba Atores, `editCreatureTypes`, `toggleTraining`). Tipos = flag `tipos` (marcados pelo mestre) ou, sem
  ela, lidos do `details.tipo` e da herança (Folkas → Entomoflora, Dracun Squama → Réptil, como o usuário escreveu: vale
  também para jogadores). Bônus de Goblinóides/Daemon só com a flag (as fichas do Bestiário já vêm com os números finais).
  No pack herancas: pasta "Tipos de Criatura" (heranca com `flags.tipoCriatura`; o drop marca a flag, o catálogo do
  assistente os ignora). Treinamentos em `flags.treinos` (na ficha do dono do familiar ou da criatura).
- ESCOLHAS MINHAS a confirmar: Entomoflora regenera Resiliência (mín. 1) por manutenção, no chão (elevação 0, sem Voador);
  "técnicas que invocam as chamas" = dano de Calor; "terra" = magias do arcano Terra; morto-vivo cura normal com magias
  Proibidas, `ctx.negative` e descanso; dreno de vida de vampiro (se passar por applyHealing) também fere; o segundo
  "Montaria" da lista do usuário (bilhetes e objetos leves) virou "Mensageiro"; Réptil sem regra mecânica (o texto não deu).

## Pedido de 2026-12-10 (1.5.0)
- História: `system.biografia` ganhou `aparencia`, `personalidade`, `objetivos`, `lacos` (`BIO_CATEGORIES` em sheets.mjs;
  troca de página sem render, `_bioCat`). Histórico: `module/historico.mjs` (`HistoryWindow`, `LOG_KINDS`, `logKind` lê
  linhas antigas pelo texto); `log(actor, text, changes, options, kind)` grava `k`; `logItem` (lock.mjs) para itens
  usados (`GuerreirosItem.use`), fabricados (`craftAtBench`) e trocados (`tradeGive`). Guarda 300 linhas.
- Arcanos: `ARCANOS` em config.mjs na ordem pedida, `bySpellOrder`/`arcanoRank`; `ruina` aparece como "Ruína" (desde a 1.8.0; antes
  "Arcana"). Compêndios magias/grimórios com pasta por arcano no topo (`arcSort` no build) e modo manual de ordenação
  posto em `core.collectionSortingModes` (migracao.mjs).
- Migrações: `module/migracao.mjs` (configuração `migracao`, passos por versão) — Erudito→Pesquisador (legado),
  texto do Aparar, Selvageria Lupina sem a restrição (também tirada do `canCast`), nomes de perfumes/bombas
  (`productName`/`renameOldProducts` em alchemy.mjs). A técnica "Erudito" (Conhecimento B) continua com esse nome.
- Manobras: `maneuverInfo`/`maneuverTip` em maneuvers.mjs; cartão novo em `useManeuver` (rolls.mjs).
- Fichas TF (mesmo dia): `tools/fichas-tf.mjs` lê `Downloads/Fichas-Jogadores-TF-e-O-Bando.md` → `src/data/fichas-tf.json`
  (macros já traduzidas voltam ao formato Roll20 e passam por `itemOf`; Boletim = notas da Maestria + técnicas do
  compêndio pelo nome, as que faltam entram só com o nome; inventário vira `objeto`; Kzar = cópia do Lucien, Camille = do
  Rosado). `mdToHtml` mudou para roll20.mjs (fichas.json sai idêntico). No pack personagens: pasta "GM - TF" / Jogadores TF
  (fichas regradas com `flags.criacao`, `pontosExtra.livres` = o que passa de 21, magias com `escolhida`, token aliado) e
  O Bando (+ Homens de Ghengis Khan), NPCs neutros; "Inventário Comum (TF)" é um ator com os itens do grupo.
- Atributos: `GM.Attr.what.<chave>` (textos MEUS, tirados do que a ficha calcula). Opções e menu ⋮ brancos em
  guerreiros.css (o ContextMenu do cabeçalho mora dentro da janela e herdava a tinta da ficha).

## Pedido de 2026-12-08 (1.4.0) — segunda metade do `Downloads/o_que_fazer_gm.txt`
- Manutenção = fase entre rodadas: `GuerreirosCombat.nextRound` sobe a rodada com `turn: null` (`inMaintenance` em
  combat.mjs); o hook de rodada nova roda a `maintenance` como antes; sair = `nextTurn` (turno 0 da mesma rodada).
  `beginAction` nega ação na Manutenção; banner no `renderCombatTracker`; cartão público.
- Estados: limiar < 50%, quasemorto ≤ 10, inconsciente (nome "Abatido") ≤ −1 (Vingador −10), atordoado = 0.
- Descanso: `copiesOf` (ficha + tokens não vinculados). Personagem de jogador ganha `actorLink` (token-barras,
  `barrasTokens` versão 2, que também põe `displayBars: ALWAYS` em tudo). Diagonal: `core.gridDiagonals` = RECTILINEAR.
- Arma em mãos: flag `emMaos` (ids) no ator, `drawWeapon`/`handsOf` em weapons.mjs, gatilho `weaponGate` (primeira é de
  graça). Não bloqueia nada além de cobrar a Ação de Movimento.
- `spellTip` (rolls.mjs) = texto inteiro da magia; `toChat` de magia ganhou os números. Virar token: `flipTokens`, tecla H.
  Ícones no hover: `showEffects` (token-barras), estados bons em `GOOD_STATES`.
- Shanti: `spendMana` pergunta de quem sai; Tocha fora do compartilhamento. Interpor: botão só para aliado, revalidado.
- Manobras para todos: `ensureManeuvers` (createActor + uma vez por mundo, `manobrasTodas`).
- Alquimia: `RECIPE_EFFECT`, `recipeColor`, `productInfo`, `isConsumable`, `ingredientColor` em alchemy.mjs (cores dos
  ingredientes INVENTADAS POR MIM; kombucha usa a cor do nome). Inventário em Consumíveis/Itens-Chave (flag `consumivel`
  manual vence). Troca: `module/troca.mjs` (`openTrade`, gmOp `tradeGive`).
- Cartas do Destino: `module/taros-arte.mjs` (cores/emblema FA por carta, MEUS) no wizard e no diário "Cartas do
  Destino" (build). Itens de legado: `module/legados-itens.mjs` (textos MEUS). Ordem das heranças: `HERITAGE_ORDER`.
- A confirmar: "Abatido" = o antigo Inconsciente; Atordoado ficou só no 0; troca é só "dar" (sem aceite do outro).

## Criação e crescimento (2026-12-02, pedido do usuário: "bem rígido")
- `module/criacao/`: `rules.mjs` (puro: `pointState`, `poolFor`, `denyValue`, `openSlots`, `isBlank`, `isRuled`), `wizard.mjs`
  (motor do Império/Eternia com cara própria: céu em tela cheia, astrolábio; `frame: false`, `styles/criacao.css`,
  `templates/criacao`), `growth.mjs` (`raiseRank`, `eatFruit`, `TechniquePicker`, `pendingPicks`), `lock.mjs` (hooks que
  barram o jogador; `log` grava junto o `flags.historico`; `once` evita clique duplo), `catalog.mjs`.
- O que cresce a ficha passa `{ gmRule: true }` nas options (objeto novo a cada chamada: o Foundry escreve nele). O mestre é
  livre e destrava a edição na ficha com `flags.livre`. Criaturas e invocações ficam fora (`isRuled`).
- Baixar atributo (2026-12-07, pedido do usuário): botão − em cada atributo da ficha regrada (`refundPoint` em lock.mjs,
  para o dono e o mestre): o ponto volta ao conjunto de onde saiu (o livre do fruto primeiro, depois o do grupo, senão a
  criação), com linha no histórico. Digitar um número menor continua barrado. Depois (mesmo dia) o atributo virou
  "− número +" sempre visível (`step` no contexto; o + fica apagado sem ponto); em ficha livre (criatura ou destravada
  pelo mestre) os dois só somam/tiram 1 (`#stepAttr`), sem perguntar.
- `pontosGastos` separa o que saiu de fruto; a criação (7/7/7) é contada sem ele. XP ganho = livre + gasto (derivado).
- XP pelo mestre (2026-12-07, pedido do usuário): na aba Maestria (o antigo Boletim), o lápis ao lado do XP livre
  (`adjustXp` em sheets.mjs, só `game.user.isGM`, ficha regrada e já criada) pergunta o novo XP livre e grava por `log`
  (`GM.Log.xpSet`). Continuam valendo o campo com a ficha destravada e o botão XP da lista de Atores (`giveXP`).
- Configurações do mundo: `criacaoExp` (70, decisão do usuário), `criacaoArmas` (2), `criacaoZodia` (0), `tecnicasPorRanque` (1), `criacaoMestre`.
  ESCOLHAS MINHAS a confirmar com o mestre: essas quantias iniciais, 1 técnica por ranque, todas as 17 manobras para todos,
  Fruto da Maestria = 10 XP.

- Magias por Maestria (1.0.4, regra do usuário): `spellCount` = ranque da disciplina − ranque da magia + 1 (cumulativo);
  `ARCANOS[].disciplina` liga a escola à Maestria; a magia escolhida leva `flags.escolhida` ("energia.E"), a de grimório não.
  Jogador não cria magia à mão nem apaga a escolhida (lock.mjs).

## Mapas e Personagens (1.1.0, pedido de 2026-12-02)
- `tools/mapas.py` (Python: Pillow + numpy; `python -I tools/mapas.py <zip>`, `MAPAS_REUSE=1` reaproveita os webp já
  feitos) lê o zip do Roll20 (nomes em cp437), converte para `assets/mapas/<pasta>/*.webp` + `thumbs/` e escreve
  `src/data/mapas.json`. A lista `SCENES` diz pasta, nome, fundo e peças (tiles ocultos); `SAME_AS` são as cópias
  idênticas deixadas de fora; o script para se sobrar imagem sem cena. Grade: autocorrelação das bordas, 12 a 40
  quadrados no lado menor (grade fina de 40 a 90 só com pontuação 1,3× maior); sem padrão, 20 quadrados (estimada).
  Cena com 100 px por quadrado (a imagem é esticada), `tokenVision: false`. Nomes "Nova página" renomeados por mim
  (Taverna, Templo Submerso na Selva, Ruínas do Jardim, Sala do Ritual).
- `tools/fichas.mjs` lê `../fichas-professores-assistentes-alunos.txt` → `src/data/fichas.json`; o leitor de macros é o
  do Bestiário, agora em `tools/roll20.mjs` (o `bestiario.json` sai idêntico). HP = o maior entre HP/Max Hp e Energia
  Vital (quatro fichas discordam); Viridea, Prof. Brugavez e Jasper vieram sem atributos no export.
- Retratos (2026-12-03, lista do usuário): `src/data/retratos.json` (nome → URL do Roll20, com CORS `*`) vira `img` e
  `prototypeToken.texture.src` (anel ligado, `cover`); nome sem retrato avisa no build e fica `mystery-man`.
- Imagens locais (1.1.3, pedido do usuário: não depender do Roll20): `python -I tools/imagens.py <pasta fora do repo>`
  baixa todo link `files.d20.io` de `src/data/*.json` (o maior tamanho: original → max) e grava
  `assets/imagens/<id do Roll20>.webp` (lado ≤ 1024, q85; pula o que já existe). `localImage` no build troca o link
  pelo arquivo (Bestiário, Personagens, Materiais); link sem cópia fica remoto e o build avisa.
- `build.mjs`: packs `personagens` (Actor, flag `npc`, `actorLink`) e `mapas` (Scene). `isRuled`/`isBlank` ignoram `npc`.

## Borda dos tokens do Bestiário (1.0.2)
- `module/token-borda.mjs`: anel dinâmico do Foundry (`prototypeToken.ring`) com subclasses do anel e do shader (bit 0x40)
  só para `flags.criatura`: corte circular, fundo branco (pedido do usuário), imagem dentro do círculo, altas alinhadas ao topo, anel ocupando o quadrado (`FILL`). O `build.mjs`
  põe o anel no pack; `dressOldTokens` veste uma vez por mundo (configuração `bordaBestiario`) as já importadas.

- 1.0.3: o anel é o do sistema (`assets/tokens/border-token-base.png` + `.json`, config `guerreirosmagicos`, padrão de
  `core.dynamicTokenRing`) e todo token com anel é cortado; o bit 0x80 troca o bege pela cor (`ring.colors.ring`; sem ela,
  `mainColor`, lida dos pixels da imagem). Botão no Token HUD (`chooseColor`). Com outro anel escolhido nas configurações,
  só as criaturas são cortadas.

- Recortes (2026-12-07, pedido do usuário: tokens cortados errado, ex. Lobo Gigante sem cabeça): o shader encaixa o lado
  menor no círculo, então imagem larga perdia as pontas. `python -I tools/tokens.py [--sheet <pasta>] [--only <id|nome>]`
  grava `assets/tokens/recortes/<id>.webp` (512², quadrado no que está desenhado: fundo = cor da borda; largo ou pouco alto =
  inteiro no círculo; alto = do topo, mais aperto quanto mais alto; pintura sem fundo = quadrado do lado menor). `FRAMES`
  corrige à mão. `tokenImage` no build usa o recorte no token (a ficha fica com a imagem inteira); `useCutPictures`
  troca uma vez por mundo (configuração `recortesTokens`) nos atores e tokens já importados. Rode de novo se entrar imagem nova.

## Barras e nome dos tokens (1.1.4, pedido de 2026-12-03)
- `module/token-barras.mjs`: `CONFIG.Token.objectClass` = `GuerreirosToken` (estende o que já estiver lá). Três barras empilhadas
  ACIMA do token, de cima para baixo: Barreira (só com valor > 0; não é barra do Foundry, redesenhada nos hooks
  `updateActor`/`updateToken`), Energia Vital (`bar1`) e Mana (`bar2`, some com máximo 0); a dica de elevação sobe acima
  delas. Nome sempre visível para todos (`_refreshState`; token secreto continua secreto). `preCreateActor`/`preCreateToken`
  forçam `TOKEN_DEFAULTS` (displayName ALWAYS, bar1 energia, bar2 mana; displayBars NONE vira OWNER); `setOldTokens` acerta
  atores e tokens do mundo uma vez (configuração `barrasTokens`). O `guerreiros.mjs` é CRLF: edição por script com `
` não casa.

## Barra de ações do token (2026-12-07, pedido do usuário: "estilo Token Action HUD")
- `module/token-acoes.mjs` (`registerTokenActions` no init) + `styles/token-acoes.css` + `GM.TokenActions` no lang: com UM
  token de `character` controlado e `actor.isOwner` (mestre sempre), um `<section id="gm-token-actions">` dentro do
  `#ui-bottom`, no lugar da hotbar de macros do Foundry, que o CSS esconde (`#hotbar { display: none }`, pedido do
  usuário: "use essa nova no lugar"; os atalhos 1–0 de macro seguem funcionando). Os painéis abrem sobre a barra
  inteira, a partir da borda esquerda. Categorias Ataques (armas sem a flag
  `desarmado`, Ataque Desarmado, Agarrar), Magias, Técnicas (`techniquesView(...).active`) e Manobras (`maneuversView`);
  vazias somem. Passar o mouse abre o painel, clicar na categoria fixa. Clique = `item.use()`, `unarmed(actor).use()`
  ou `grapple(actor)`, iguais à ficha. Redesenha (debounce) em controlToken e nas mudanças do ator, itens e efeitos.

## Regras que a ficha segue
- Atributos: físicos Força, Agilidade (antes Reação), Precisão, Resiliência; mentais Sabedoria, Disciplina, Potência,
  Percepção (mental desde a 0.3). Criação: 5 físicos, 5 mentais, 5 livres (era 7/7/7 até a 1.5), no máximo 7 por atributo antes da herança;
  os frutos dos marcos (`pontosExtra`) somam pontos e liberam passar de 7.
- Energia Vital (é a vida; PEVs) = 25 + Resiliência × 3; Mana Máxima = Sabedoria × 2; Barreira máxima = metade da
  Energia. A Mana zera no início do combate, ganha 1 por teste em que se passa (automático no ataque contra a Defesa
  dos alvos e na conjuração; botão nos testes) e 1 nas rodadas pares; pode ficar negativa; a cada 5, +1 em todos os
  testes (`manaBonus`). Manobra de Mana nunca dá Mana.
- Corpo e Mente = média de dois atributos, para baixo. Defesa = 10 + (Agilidade + Percepção) / 2.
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
- Maestrias em `module/masteries.mjs` + `module/alchemy.mjs` (pedido de 2026-11-28: todas, ranques E a B, 100%
  automáticas). Texto: `tools/maestrias.mjs` lê `Downloads/maestrias.md` e gera `src/data/maestrias.json` (rode de novo
  só para recriar; correções de ortografia e tipo/custo errados ficam em `FIXES`/`OVERRIDES`); `build.mjs` faz o pack
  `maestrias` (pasta por disciplina, subpasta por ranque). Item `tecnica` ganhou `chave` (ex. `laminas.corte-duplo`),
  `ranque`, `tipo`, `custo`, `recurso` (`pev` | `recurso`), `notas`. Quem tem o quê = itens `tecnica` pela `chave`
  (ou pelo nome, `keyOf`). Estado em `flags.guerreirosmagicos.tec.<chave com _>` (`armed`, `used` = chave de
  turno/rodada/combate); marcas em flags `tecMuralha`, `tecMarca`, `tecJuntos`, `tecCoordD`, `tecCacada`, `tecCasulo`,
  `tecOrdem`, `tecTemp` (acúmulos "até o próximo turno", tirados no `roundStart`), parceiro animal em `tecPartner`.
  Gatilhos novos: `attackResolved` (rollAttack, com `auto` para linhas no cartão), `testFailed` (resist), `testMods`
  (rollTest), `resistBonus` agora recebe `(id, ctx)`, `TARGET_RULES.sees/blocks` (targetBlock). `rollAttack(item, opts)`
  aceita `targets`, `hitMod`, `extra`, `half`, `opportunity`, `technique`, `label`, `free`; `attackMods` pode pôr
  `pen`, `autoHit`, `forceCrit`, `maximize`; por alvo, `autoHit` e `mult`. Dano da arma leva `penetracao`,
  `itemUuid`, `weaponTipo`; `perTarget.dice` negativo tira dados; `onlyUuids` limita o cartão. Rastreador de
  movimento por turno (`WALK`, no `moveToken` de todo cliente); reações a quem anda (Bastione, Linha, Intercepção,
  Interditar, Tiro de Aviso, Salto Mortal) saem num cartão sussurrado ao dono. Botões: `data-gm-action="mastery"`,
  `OPS[op]`, uma vez por cartão (`flags.mUsed`). O botão Renovar do mestre também zera `flags.tec`.
- Escolhas minhas nas maestrias (CONFIRMAR com o usuário):
  - Gerais: PEV = Energia Vital (custo recusado se não houver PEV suficiente); "recurso" = Mana ou PEV à escolha
    (como nas magias); técnica cujo texto nomeia a ação a gasta (`useTechnique`, devolvida se cancelar); passivas de uma disciplina só
    valem com arma daquela disciplina (Lâminas, Hastes, Impacto, Vetorial, Escudos), pelo `tipo`/nome da arma
    (`catOf`); "corpo a corpo" = arma não Vetorial com alcance ≤ 2; teste de Corpo/Mente pedido por técnica física =
    10 + Precisão do usuário (as de Fé usam 10 + Disciplina); "teste de Precisão contra o Corpo do alvo" = 3d6 +
    Precisão do usuário vira a dificuldade do Corpo do alvo; "o alvo para imediatamente" = 1 Enraizado; "até o início
    do seu próximo turno" = até a próxima manutenção; "próximo" sem número = 6 espaços.
  - Texto que não fecha: Wugenji agora age pelas propriedades Iaijutsu e Bushido (`weapons.mjs`); Dragooneiro dá
    Acrobática às hastes (`CONFIG.GM.acrobatic`); Vingador "Hoje Não…" = Inconsciente só a −10 (`hardToDown`). Notas "- 1 Mana" do Bastione/Dragooneiro = ganha 1 Mana (só a varredura dá; o salto não é detectável).
    Bruto do Devastador: arremesso de 1d4 se falhar no Corpo, +1 espaço por recurso num botão. Asceta: o dreno vale
    em ataques de Impacto. Acupuntura: tronco dá +1 sem teste; vale em qualquer arma. Saque Rápido = 3 Bravura no
    primeiro ataque de Lâminas de cada combate. Sicário: Padrão com duas lâminas + Rápida no mesmo alvo devolve a Rápida.
  - Hastes: Interditar virou clique/botão quando um inimigo anda a até alcance+3; Intercepção = ataque e, se acertar,
    ele para; Perfurar pergunta quem do caminho entra (filtro `attackTargets`, `opts.through`). Carga e Investida Montada precisam do deslocamento
    rastreado no turno (2 em linha reta / 3 montado).
  - Vetorial: Flechas Gêmeas = −3 de iniciativa e marcar dois alvos; Granada = zona de 5×5 (2 em volta) que estoura
    com 4d8 físico quando um inimigo entra ou é detonada; Postura do Atirador dura até se mover; Disparo Calculado
    pergunta quantas ações foram gastas; Finta do Pistoleiro: só Chicote→Disparo (acerto garantido) e
    Disparo→Chicote (+3 no Laçar), rolamento e salto (botões) são automáticos; chicote/pistola/arco são reconhecidos pelo nome ou tipo da arma.
  - Performáticas: B sem texto (Bardabim, Salahmaleko, Mômaro) entraram como "a definir"; Melodia Cativante =
    Desavisado até a próxima rodada; Acalanto = Pacificado; Estouro Harmônico = cone 1/3/5; dano sonoro = mágico.
  - Escudos: Legião usa o Interpor do cartão (+1 Fortificar por aliado na rodada, sai na manutenção); Muralha de
    Escudos = 3 sombras-objeto por 3 rodadas; Muralha Viva = −2 para acertar quem está nela; Aparar automático em
    todo golpe corpo a corpo, segurando escudo; Gâmbito/Apartar: "frente" = na direção do inimigo mais próximo;
    Dissipação vale em todo acerto com escudo do Templário; Templário diz "título de Herói" no handout (erro?).
  - Magias: Hidromante pergunta na conjuração de magia de Água; Condensação = +1 dado (pelo mecanismo do Fio
    Carmesim) e 1 Geladura em quem a magia ferir; Vaporização = 3 Ofuscado em quem está na área (3×3 se a magia não
    disser). "Geral E-D-C" (1 ponto de arcano por ranque) não tem onde morar: ficou só informativo.
  - Busca/Subterfúgio/Conhecimento/Influência: teste de Busca = 3d6 + Percepção (um rolamento com todas as técnicas
    de Busca); Conhecimento = Sabedoria; Influência pergunta o atributo (Sabedoria por padrão, lembra a última);
    Nada se Esconde rola com vantagem (4d6, ficam 3) e ataca normalmente Oculto/Invisível; "das Sombras" perdeu a primeira
    palavra no handout (ficou "Das Sombras"); "não sabe da sua presença" = alvo Desavisado ou usuário Invisível;
    Passo Silencioso dá Invisível = total/5; Desaparecer na Multidão vale sempre (passiva) em batalha; Mãos Leves
    rouba um `objeto` aleatório; Gatuno, Pioneiro, Peregrino, Mecânico, Erudito sem texto. Línguas entraram como
    fala (só quem conhece lê); Influência com alvo: Mente contra o total, humor em `flags.tecHumor` até o fim da cena.
  - Alquimia: materiais = itens `objeto` pelo nome; produto = `objeto` "Bomba: Bomba Incendiária"; perfume 3×3
    (Perfurmista 5×5: o 4×4 não tem centro) e quem entra na nuvem durante as rodadas também recebe (não repete a
    cada rodada); tóxico gasta no próximo ataque que acertar; revestimento dura 3 acertos; Espirro virou efeito novo
    sem regra (só marca); Suspensão Volátil não gasta ingrediente e só pega inimigos; grupos do Transmutar
    (`GROUPS`) inventados por mim; Kombucha "complexa" = lista `COMPLEX`; Amarela/Ocre só avisam a ação extra;
    Bomba Hidráulica cria a zona `poca` (conta como água para as magias).
  - Animais/Fé/Autoridade: parceiro e ave são escolhidos com um alvo marcado (`tecPartner`); Alfa: 2 animais
    adjacentes à Presa = 2 Quebrado uma vez por rodada; Caçada Coordenada dá a Precisão de quem acertou e propaga o
    crítico na rodada; Coordenação Animal (C) = +1d no próximo ataque do parceiro; Ninguém Fica para Trás: depois
    do turno volta ao PEV de antes se não foi curado; Heróis Nunca Morrem usa o maior entre Corpo e Mente, uma vez por
    sessão (Renovar); Devoção transfere 50% sempre; Profecia: 3d6 guardados, até 3 vezes por sessão, botões nos
    cartões de teste/ataque/magia; Pequena Prece +1 também; Distração = inimigos adjacentes a você têm −2 para acertar
    você; Formação Defensiva = −2 para acertar aliados adjacentes a você; Forma Selvagem = criatura do Bestiário do
    tipo da divindade e do ranque de Fé (`flags.tecForma`); Cura Clerical = ranque de Fé + 3 usos (F = 3).
    Mesalfos vêm do Bestiário (`summonCreature`); Familiares/Mímicos (sem ficha) viram perfil simples por ranque.
- `module/classes.mjs` (pedido de 2026-12-02: "tudo que for só texto" das classes e heranças automatizado): reembrulha
  técnicas do `MASTERY` com `TOOLS` de masteries.mjs (Erudito, línguas, Influência, treinos, Garupa, invocações, Forma
  Selvagem, Rito/`consagrado`, Perfurar/Flechas Gêmeas, Finta, Instinto de Perigo, vantagem `mods.advantage` em
  rollTest). Terreno difícil: `difficultAt`/`ignoresTerrain` (grid.mjs, `CONFIG.GM.surefoot`), custo em `WALK.cost`;
  `gmFree` nas options de movimento = não gasta a ação de movimento. Escolhas minhas: vantagem = 4d6 fica 3; Itens
  Improvisados são de uso único; Familiar/Mímico com 10/15/20 PEV por ranque E/D/C.
- Armas em `module/weapons.mjs` (pedido de 2026-11-28: as armas dos handouts por ranque de Maestria, propriedades
  automáticas). Texto: `tools/armas.mjs` lê `Downloads/armas_reliquias.md` e gera `src/data/armas.json` (armas,
  tabelas por ranque, canções, propriedades); `build.mjs` faz o pack `armas` (pasta por disciplina, subpasta por
  ranque, pasta Partituras), o diário "Armas" (`weaponPages`) e `module/armas-data.mjs` (as canções). Arma ganhou
  `disciplina` e `duasMaos`; `catOf` lê primeiro a flag `modo` (híbridas) e depois `disciplina`. Gatilhos novos:
  `weaponGate` (antes do ataque), `damageFormula` (rollDamage, agora async; pode pôr `ctx`), `ignoreRD`,
  `maneuverCost`; `damaged` recebe `raw`; attackMods tem `hitDice`. Estado nas flags da arma (`quebrada`,
  `descarregada`, `arremessada`, `sacada`, `saque`, `modo`) e do personagem (`armaUso`, `semVoo`, `semRetorno`).
- Escolhas minhas nas armas (CONFIRMAR com o usuário): o ranque vem da tabela "por Ranque" (Canhão B e Leques
  Gêmeos B, as fichas dizem C; Faixa de Dança F, a ficha diz E; Machado Duplo D, Cestus D e Tekkõ B sem ranque na
  ficha); arma acima da nota só avisa, não bloqueia; partitura acima da nota não pode ser performada; Cruel segue a
  nota do mestre (rerrola 1 e 2 uma vez); "sentenciado" (Executora) = alvo no Limiar da Morte (≤ 50%); Clandestina
  e Afobada contam por combate; Arremessável marca a arma como arremessada quando algum alvo está além do alcance
  dela; Interceptadora = 1 Enraizado; Ancoradora/Seladora/Macabra testam contra 10 + Precisão; Embainhar (botão no
  cartão) e o saque que abate regeneram 5 PEV; Iaijutsu é um botão sussurrado na manutenção; Concentração e Macabra
  mandam cartão sussurrado com o ataque de oportunidade; performances incluem o próprio músico em "aliados".
  Narrativas: Companheira, Duas Mãos, Leve/Média/Pesada (a ficha não sabe a mão), Multiuso, Munição Mágica,
  Repulsora; Vajra-mushti (Impacto A) não tem ficha.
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
- Todo `DialogV2` do sistema leva `classes: ["guerreirosmagicos", "gm-dialog"]` (cristal e céu da ficha em guerreiros.css;
  sem a classe `gm-dialog`, a tinta azul-marinho da ficha cai no fundo escuro do Foundry e fica ilegível). Escolhas lado a
  lado: `<div class="gm-picks"><label class="gm-pick"><input type="checkbox">…</label></div>`.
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
