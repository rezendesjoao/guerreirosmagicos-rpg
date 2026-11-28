# Guerreiros Mágicos RPG — notas de desenvolvimento

Sistema do Foundry VTT 14 (id `guerreirosmagicos`, repositório `rezendesjoao/guerreirosmagicos-rpg`). A aparência
veio da ficha do Império de Jade (`Desktop/ImperioJade/imperiodejade`), sem nada japonês, nas cores da logo (céu azul,
cristal, branco, violeta e magenta; dourado só no que brilha). As regras são do usuário: `../GM_Reborn.txt` e
`../perguntas_respondidas.txt` (fora do repositório); o texto dele pode ir inteiro para os compêndios, com a
ortografia corrigida.

## Regras que a ficha segue
- Atributos: físicos Força, Agilidade (antes Reação), Precisão, Resiliência, Percepção; mentais Sabedoria,
  Disciplina, Potência. Criação: 10 físicos, 5 mentais, 5 livres, no máximo 7 por atributo antes da herança.
- Energia Vital (é a vida; PEVs) = 25 + Resiliência × 3; Mana Máxima = Sabedoria × 2; os dois somam o bônus da
  herança e um bônus manual. A Mana começa vazia e ganha 1 a cada teste em que se passa (botão no cartão).
- Corpo, Mente e Defesa = média de dois atributos, arredondada para baixo. Defesa é fixa (o ataque iguala ou supera).
- Testes: Nd6 + atributo (configuração `testDice`, 2 por padrão; o usuário falou em 2d6, mas o texto do crítico fala
  em 3 dados). Crítico = todos os dados iguais; arma tem a linha Crítico (quantos dados iguais do acerto). 1s = Falha
  Crítica, 6s = Acerto Crítico Supremo. Crítico dobra o dano com bônus.
- Dificuldades: 8, 10, 12, 14, 16, 18, 20 (`DIFFICULTIES`; o usuário chama a de 8 por outro nome, troquei por
  "Muito Fácil").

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
- `src/data/herancas.json` e `src/data/regras.json`: o texto do jogo (HTML). `node tools/build.mjs` gera
  `src/packs/` e compila `packs/` (herancas, regras, tabelas) com o CLI do Foundry da Eternia; `src/packs` e `packs`
  não vão para o git, o zip leva `packs`. Ids estáveis por nome.
- `styles/guerreiros.css`: tudo. `styles/fonts.css`: Cinzel e Cormorant Garamond (Google Fonts), Gelasio embutida.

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
