# Guerreiros Mágicos RPG — notas de desenvolvimento

Sistema do Foundry VTT 14 (id `guerreirosmagicos`, repositório `rezendesjoao/guerreirosmagicos-rpg`). Nasceu só com a
ficha; a aparência veio da ficha do Império de Jade (`Desktop/ImperioJade/imperiodejade`), sem nada japonês, nas
cores da logo (céu azul, cristal, branco, violeta e magenta; dourado só no que brilha).

## Onde está cada coisa
- `module/config.mjs`: atributos físicos e mágicos, médias (Corpo, Mente, Defesa), notas F→S, as vinte disciplinas do
  boletim em quatro linhas de cinco, espaços iniciais do inventário.
- `module/data.mjs`: o personagem (tudo derivado sai em `prepareDerivedData`) e os quatro tipos de item: `arma`,
  `magia`, `objeto` (inventário: cada um ocupa um espaço) e `tecnica` (fica na disciplina do boletim).
- `module/sheets.mjs`: ficha de personagem (ApplicationV2: trilho, cabeçalho em todas as abas, uma parte por aba em
  `templates/parts/`) e ficha de item. Campos de item editados na própria linha levam `data-item-field` (o listener de
  `change` atualiza o item). Nota do boletim: clique sobe, botão direito desce.
- `module/guerreiros.mjs`: registro, ícone padrão por tipo e o cartão de chat do item (`toChat`).
- `styles/guerreiros.css`: tudo (janela, ficha, ficha de item, chat). `styles/fonts.css`: Cinzel e Cormorant Garamond
  do Google Fonts, Gelasio embutida.

## Regras que valem sempre
- Código e comentários em inglês; interface em `lang/pt-BR.json` (registrado também para `en`).
- Um campo `name` aparece uma vez só no formulário inteiro (as abas são partes do mesmo `<form>`).
- Médias (Corpo, Mente, Defesa) aparecem com meio ponto (3,5), como na ficha original do usuário.

## Teste local
- `Data/systems/guerreirosmagicos` é uma junção para esta pasta; o mundo de teste é o `guerreiros-teste`.
- Servidor sem janela: o `launcher.mjs` da Eternia com `ELECTRON_RUN_AS_NODE=1` e `--port=30037 --world=guerreiros-teste`;
  desligue no fim (ele trava o Data inteiro). O mundo começa pausado: despause antes dos prints.

## Release
1. `version` e `download` no `system.json`; entrada nova no CHANGELOG.
2. `node tools/package.mjs` (gera `dist/guerreirosmagicos.zip` e `dist/system.json`).
3. Commit, push e `gh release create vX.Y.Z dist/system.json dist/guerreirosmagicos.zip --repo rezendesjoao/guerreirosmagicos-rpg`.
